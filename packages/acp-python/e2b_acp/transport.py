import asyncio
import inspect
from collections import deque
from typing import Any, Deque, Dict, Optional

from e2b import AsyncCommandHandle, AsyncSandbox, CommandExitException
from e2b.connection_config import Username
from e2b.envd.versions import ENVD_ENVD_CLOSE

from .consts import DEFAULT_STOP_TIMEOUT, READ_QUEUE_MESSAGES, STDERR_TAIL_CHARS
from .exceptions import ACPException
from .types import ACPAgentResult, JsonRpcMessage, StderrHandler
from .utils import (
    LineSplitter,
    encode_message,
    parse_agent_line,
    restrict_client_capabilities,
)


class ACPTransport:
    """
    ACP over the stdin/stdout of an agent process in the sandbox.

    It implements the transport interface of the `agent-client-protocol`
    package (`send`, `receive`, `close`).
    """

    def __init__(
        self,
        sandbox: AsyncSandbox,
        max_message_bytes: int,
        on_stderr: Optional[StderrHandler],
    ):
        self._commands = sandbox.commands
        self._lines = LineSplitter(max_message_bytes)
        self._on_stderr = on_stderr
        self._stderr_tail = ""

        # Messages for the client. receive() and the reader hand them over
        # through the deque, so a cancelled receive() never loses one.
        self._pending: Deque[Any] = deque()
        self._readable = asyncio.Event()
        self._space = asyncio.Event()
        self._space.set()

        self._write_lock = asyncio.Lock()
        self._handle_ready: asyncio.Future[AsyncCommandHandle[None]] = (
            asyncio.get_running_loop().create_future()
        )
        self._handle: Optional[AsyncCommandHandle[None]] = None
        self._exit_task: Optional[asyncio.Task[Optional[ACPAgentResult]]] = None
        self._close_task: Optional[asyncio.Task[None]] = None

        self._ended = False
        self._error: Optional[BaseException] = None
        # Set only once the process exit status is known.
        self._exit: Optional[ACPAgentResult] = None
        # Set by close(): the exit that follows is expected, and output after
        # it is not delivered.
        self._closing = False

    @property
    def pid(self) -> int:
        assert self._handle is not None
        return self._handle.pid

    async def send(self, message: JsonRpcMessage) -> None:
        await self._write(restrict_client_capabilities(message))

    async def receive(self) -> Optional[JsonRpcMessage]:
        while True:
            if self._pending:
                message = self._pending.popleft()
                if len(self._pending) < READ_QUEUE_MESSAGES:
                    self._space.set()
                return message
            if self._ended:
                if self._error is not None:
                    raise self._error
                return None
            self._readable.clear()
            await self._readable.wait()

    async def close(
        self,
        timeout: float = DEFAULT_STOP_TIMEOUT,
        request_timeout: Optional[float] = None,
    ) -> None:
        # Only a known exit status means the process is gone. A failed output
        # stream can leave it running.
        if self._exit is not None or self._exit_task is None:
            return

        self._closing = True
        # Unblock the reader if it waits for the client.
        self._space.set()

        try:
            exit = await asyncio.wait_for(self._stop_and_wait(request_timeout), timeout)
        except Exception:
            exit = None
        if exit is None and self._exit is None:
            await self.kill()

    async def kill(self) -> bool:
        assert self._handle is not None
        # Output waiting for the client would otherwise keep the handle from
        # seeing the exit.
        self._closing = True
        self._space.set()
        return await self._handle.kill()

    async def wait(self) -> ACPAgentResult:
        assert self._exit_task is not None
        exit = await asyncio.shield(self._exit_task)
        if exit is None:
            assert self._error is not None
            raise self._error
        return exit

    async def start(
        self,
        cmd: str,
        envs: Optional[Dict[str, str]],
        user: Optional[Username],
        cwd: Optional[str],
        request_timeout: Optional[float],
    ) -> None:
        try:
            handle = await self._commands.run(
                cmd,
                background=True,
                envs=envs,
                user=user,
                cwd=cwd,
                on_stdout=self._handle_stdout,
                on_stderr=self._handle_stderr,
                stdin=True,
                timeout=0,
                request_timeout=request_timeout,
                retain_output=False,
            )
        except BaseException:
            self._handle_ready.cancel()
            raise
        self._handle = handle
        self._exit_task = asyncio.create_task(self._watch_exit(handle))
        self._handle_ready.set_result(handle)

    async def _close_quietly(self) -> None:
        # Output can arrive before start() returns, so wait for the handle.
        # The stream already failed with the real error.
        try:
            await asyncio.shield(self._handle_ready)
        except asyncio.CancelledError:
            if self._handle_ready.cancelled():
                return
            raise
        try:
            await self.close()
        except Exception:
            pass

    async def _stop_and_wait(
        self, request_timeout: Optional[float]
    ) -> Optional[ACPAgentResult]:
        await self._end_input(request_timeout)
        assert self._exit_task is not None
        return await asyncio.shield(self._exit_task)

    async def _write(self, message: Any) -> None:
        line = encode_message(message)
        handle = await asyncio.shield(self._handle_ready)
        # Client messages, replies to the agent and EOF share one ordered
        # write path, so concurrent writes never interleave.
        async with self._write_lock:
            await handle.send_stdin(line)

    async def _end_input(self, request_timeout: Optional[float] = None) -> None:
        handle = await asyncio.shield(self._handle_ready)
        async with self._write_lock:
            if self._commands._envd_version >= ENVD_ENVD_CLOSE:
                await handle.close_stdin(request_timeout=request_timeout)
            else:
                await handle.kill()

    def _end(self, error: Optional[BaseException] = None) -> None:
        if not self._ended:
            self._ended = True
            self._error = error
        self._readable.set()
        self._space.set()

    async def _deliver(self, line: str) -> None:
        if self._closing or self._ended:
            return
        message, replies = parse_agent_line(line)
        for reply in replies:
            try:
                await self._write(reply)
            except Exception:
                pass
        if message is None:
            return
        # Stop reading agent output until the client catches up.
        while len(self._pending) >= READ_QUEUE_MESSAGES and not (
            self._closing or self._ended
        ):
            self._space.clear()
            await self._space.wait()
        if self._closing or self._ended:
            return
        self._pending.append(message)
        self._readable.set()

    async def _handle_stdout(self, data: str) -> None:
        if self._closing or self._ended:
            return
        try:
            lines = self._lines.push(data)
        except ACPException as e:
            self._end(e)
            if self._close_task is None:
                self._close_task = asyncio.create_task(self._close_quietly())
            return
        for line in lines:
            await self._deliver(line)

    async def _handle_stderr(self, data: str) -> None:
        self._stderr_tail = (self._stderr_tail + data)[-STDERR_TAIL_CHARS:]
        if self._on_stderr:
            result = self._on_stderr(data)
            if inspect.isawaitable(result):
                await result

    async def _watch_exit(
        self, handle: AsyncCommandHandle[None]
    ) -> Optional[ACPAgentResult]:
        try:
            result = await handle.wait()
            exit = ACPAgentResult(exit_code=result.exit_code, error=result.error)
        except CommandExitException as e:
            exit = ACPAgentResult(exit_code=e.exit_code, error=e.error)
        except Exception as e:
            # The output stream failed. The process may still be running, but
            # nothing can talk to it any more.
            self._end(e)
            try:
                await self.kill()
            except Exception:
                # The stream already failed with the real error.
                pass
            return None

        # A message over the limit ends the stream before the agent exits;
        # wait() raises it instead of returning the exit that follows.
        output_error = self._error
        self._exit = exit
        try:
            await self._deliver(self._lines.flush())
        except ACPException as e:
            self._end(e)
        if exit.exit_code != 0 and not self._closing:
            message = f"ACP agent exited with code {exit.exit_code}"
            if exit.error:
                message += f": {exit.error}"
            if self._stderr_tail:
                message += f"\n{self._stderr_tail}"
            self._end(ACPException(message))
        else:
            self._end()
        return None if output_error is not None else exit
