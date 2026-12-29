import asyncio
import json
import subprocess
import sys
import time
from types import SimpleNamespace

import pytest
from e2b.envd.versions import Version

from e2b import CommandExitException
from e2b_acp import ACPException, AsyncACPAgent
from e2b_acp.consts import READ_QUEUE_MESSAGES
from e2b_acp.transport import ACPTransport


class FakeAgent:
    """A command handle driven by the test instead of a sandbox."""

    def __init__(self, close_stdin=None):
        self.writes = []
        self.active = 0
        self.max_active = 0
        self.killed = 0
        self.exit = asyncio.get_running_loop().create_future()
        # Like the SDK handle, the exit is seen only after output callbacks return.
        self._output = asyncio.Lock()
        self._close_stdin = close_stdin
        self.close_stdin_request_timeouts = []
        self.handle = SimpleNamespace(
            pid=42,
            send_stdin=self._send_stdin,
            close_stdin=self._close,
            kill=self._kill,
            wait=self._wait,
        )
        self.sandbox = SimpleNamespace(
            commands=SimpleNamespace(_envd_version=Version("0.9.0"), run=self._run)
        )

    async def _run(self, cmd, on_stdout, **kwargs):
        self.on_stdout = on_stdout
        return self.handle

    async def _send_stdin(self, data):
        self.active += 1
        self.max_active = max(self.max_active, self.active)
        await asyncio.sleep(0.002)
        self.writes.append(data)
        self.active -= 1

    async def _close(self, request_timeout=None):
        self.close_stdin_request_timeouts.append(request_timeout)
        if self._close_stdin:
            await self._close_stdin()

    async def _kill(self):
        self.killed += 1
        self.exit_with(-1)
        return True

    async def _wait(self):
        try:
            return await asyncio.shield(self.exit)
        finally:
            async with self._output:
                pass

    def exit_with(self, code):
        if self.exit.done():
            return
        if code == 0:
            self.exit.set_result(SimpleNamespace(exit_code=0, error=None))
        else:
            self.exit.set_exception(
                CommandExitException(stdout="", stderr="", exit_code=code, error=None)
            )

    async def emit(self, message):
        async with self._output:
            await self.on_stdout(json.dumps(message) + "\n")


async def start(agent):
    transport = ACPTransport(agent.sandbox, 1024, None)
    await transport.start("agent", None, None, None, None)
    return transport


async def hang():
    await asyncio.Event().wait()


async def test_writes_and_replies_never_overlap():
    agent = FakeAgent()
    transport = await start(agent)

    await asyncio.gather(
        *(
            transport.send({"jsonrpc": "2.0", "id": i, "method": "echo"})
            for i in range(10)
        ),
        *(
            agent.emit(
                {"jsonrpc": "2.0", "id": f"fs-{i}", "method": "fs/read_text_file"}
            )
            for i in range(10)
        ),
    )

    assert len(agent.writes) == 20
    assert agent.max_active == 1


async def test_cancelled_receive_does_not_lose_a_message():
    agent = FakeAgent()
    transport = await start(agent)

    waiting = asyncio.create_task(transport.receive())
    await asyncio.sleep(0)
    await agent.emit({"jsonrpc": "2.0", "method": "update"})
    # Let the waiting receive() wake up, then cancel it.
    await asyncio.sleep(0)
    waiting.cancel()
    await asyncio.gather(waiting, return_exceptions=True)

    if waiting.cancelled():
        # The message stayed queued for the next receive().
        message = await asyncio.wait_for(transport.receive(), 1)
    else:
        message = waiting.result()
    assert message["method"] == "update"


async def test_a_failed_output_stream_kills_the_agent():
    agent = FakeAgent()
    transport = await start(agent)

    agent.exit.set_exception(RuntimeError("output stream broke"))

    with pytest.raises(RuntimeError, match="output stream broke"):
        await asyncio.wait_for(transport.receive(), 1)
    with pytest.raises(RuntimeError, match="output stream broke"):
        await transport.wait()
    assert agent.killed == 1


async def test_close_timeout_covers_a_hung_eof_and_then_kills():
    agent = FakeAgent(close_stdin=hang)
    transport = await start(agent)

    started = time.monotonic()
    await transport.close(timeout=0.05)

    assert time.monotonic() - started < 1
    assert agent.killed == 1


async def test_close_raises_when_the_agent_could_not_be_killed():
    agent = FakeAgent(close_stdin=hang)

    async def fail():
        raise RuntimeError("kill failed")

    agent.handle.kill = fail
    transport = await start(agent)

    with pytest.raises(RuntimeError, match="kill failed"):
        await transport.close(timeout=0.05)


async def test_close_keeps_buffered_messages_and_drops_later_ones():
    agent = FakeAgent()
    transport = await start(agent)

    await agent.emit({"jsonrpc": "2.0", "method": "before"})
    closing = asyncio.create_task(transport.close(timeout=0.05))
    await asyncio.sleep(0)
    await agent.emit({"jsonrpc": "2.0", "method": "after"})
    agent.exit_with(0)
    await closing

    assert (await transport.receive())["method"] == "before"
    assert await transport.receive() is None


async def test_close_releases_a_reader_blocked_on_a_full_queue():
    agent = FakeAgent()
    transport = await start(agent)
    for i in range(READ_QUEUE_MESSAGES):
        await agent.emit({"jsonrpc": "2.0", "method": "update", "params": i})

    # The next message waits for room in the queue.
    blocked = asyncio.create_task(agent.emit({"jsonrpc": "2.0", "method": "late"}))
    await asyncio.sleep(0.01)
    assert not blocked.done()

    closing = asyncio.create_task(transport.close(timeout=0.05))
    await asyncio.wait_for(blocked, 1)
    agent.exit_with(0)
    await closing

    received = []
    while (message := await transport.receive()) is not None:
        received.append(message["method"])
    assert "late" not in received
    assert len(received) == READ_QUEUE_MESSAGES


async def test_kill_lets_wait_see_the_exit_while_output_waits_for_the_client():
    agent = FakeAgent()
    transport = await start(agent)
    for i in range(READ_QUEUE_MESSAGES):
        await agent.emit({"jsonrpc": "2.0", "method": "update", "params": i})

    # The read queue is full, so this callback waits for the client.
    asyncio.create_task(agent.emit({"jsonrpc": "2.0", "method": "late"}))
    await asyncio.sleep(0.01)
    await transport.kill()

    exit = await asyncio.wait_for(transport.wait(), 1)
    assert exit.exit_code == -1


async def test_start_kills_the_agent_when_the_client_factory_raises():
    agent = FakeAgent()

    def factory(conn):
        raise RuntimeError("no client")

    with pytest.raises(RuntimeError, match="no client"):
        await AsyncACPAgent(agent.sandbox, "agent", factory).start()
    assert agent.killed == 1


async def test_start_passes_the_agent_connection_to_the_client_factory():
    agent = FakeAgent()
    updates = []

    class Client:
        async def session_update(self, session_id, update, **kwargs):
            updates.append(update)

    connections = []

    def factory(conn):
        connections.append(conn)
        return Client()

    acp_agent = AsyncACPAgent(agent.sandbox, "agent", factory)
    await acp_agent.start()
    assert connections == [acp_agent.connection]

    await agent.emit(
        {
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": "s",
                "update": {"sessionUpdate": "plan", "entries": []},
            },
        }
    )
    for _ in range(100):
        if updates:
            break
        await asyncio.sleep(0.01)
    assert len(updates) == 1
    await acp_agent.kill()


def test_import_does_not_warn():
    # Python 3.14 evaluates annotations lazily, so this catches a deprecated
    # name in an annotation only on older Pythons, such as 3.11 in CI.
    subprocess.run(
        [sys.executable, "-W", "error::DeprecationWarning", "-c", "import e2b_acp"],
        check=True,
    )


async def test_stop_passes_the_request_timeout_to_close_stdin():
    agent = FakeAgent()
    acp_agent = AsyncACPAgent(agent.sandbox, "agent", SimpleNamespace())
    await acp_agent.start()

    await acp_agent.stop(timeout=0.05, request_timeout=7)

    assert agent.close_stdin_request_timeouts == [7]


async def test_wait_raises_after_a_message_over_the_limit():
    async def exit_on_eof():
        agent.exit_with(0)

    agent = FakeAgent(close_stdin=exit_on_eof)
    transport = await start(agent)

    await agent.emit({"jsonrpc": "2.0", "method": "x" * 2000})

    with pytest.raises(ACPException, match="exceeds the limit"):
        await asyncio.wait_for(transport.wait(), 1)


async def test_output_over_the_limit_before_start_returns_still_closes_the_agent():
    eof_sent = asyncio.Event()

    async def exit_on_eof():
        eof_sent.set()
        agent.exit_with(0)

    agent = FakeAgent(close_stdin=exit_on_eof)
    run = agent.sandbox.commands.run

    async def run_with_early_oversized_output(*args, **kwargs):
        handle = await run(*args, **kwargs)
        await kwargs["on_stdout"]("x" * 2000)
        # Let the event loop run scheduled tasks before commands.run() returns,
        # as happens when stdout arrives while commands.run() is still awaiting.
        await asyncio.sleep(0)
        return handle

    agent.sandbox.commands.run = run_with_early_oversized_output
    transport = ACPTransport(agent.sandbox, 1024, None)
    await transport.start("agent", None, None, None, None)

    await asyncio.wait_for(eof_sent.wait(), 1)
    with pytest.raises(ACPException, match="exceeds the limit"):
        await asyncio.wait_for(transport.receive(), 1)
    with pytest.raises(ACPException, match="exceeds the limit"):
        await asyncio.wait_for(transport.wait(), 1)
    assert len(agent.close_stdin_request_timeouts) == 1
    assert agent.writes == []


async def test_output_over_the_limit_before_failed_start_does_not_close_or_warn():
    agent = FakeAgent()
    loop = asyncio.get_running_loop()
    loop_errors = []
    previous_handler = loop.get_exception_handler()
    loop.set_exception_handler(lambda _loop, ctx: loop_errors.append(ctx))

    async def failing_run(*args, **kwargs):
        await kwargs["on_stdout"]("x" * 2000)
        await asyncio.sleep(0)
        raise RuntimeError("start failed")

    agent.sandbox.commands.run = failing_run
    acp_agent = AsyncACPAgent(
        agent.sandbox, "agent", SimpleNamespace(), max_message_bytes=1024
    )

    try:
        with pytest.raises(RuntimeError, match="start failed"):
            await acp_agent.start()

        # Let any scheduled background close task settle cleanly.
        await asyncio.sleep(0)
        await asyncio.sleep(0)
    finally:
        loop.set_exception_handler(previous_handler)

    assert loop_errors == []
    assert agent.close_stdin_request_timeouts == []
    assert agent.killed == 0


async def test_exit_after_oversized_partial_line_does_not_send_parse_error_reply():
    agent = FakeAgent()
    transport = await start(agent)

    # Emit an oversized partial line (no trailing newline) and exit immediately
    # before the background close task runs.
    await agent.on_stdout("x" * 2000)
    agent.exit_with(0)

    with pytest.raises(ACPException, match="exceeds the limit"):
        await asyncio.wait_for(transport.wait(), 1)
    with pytest.raises(ACPException, match="exceeds the limit"):
        await asyncio.wait_for(transport.receive(), 1)
    assert agent.writes == []


async def test_an_agent_that_is_not_started_has_nothing_to_stop():
    agent = FakeAgent()
    acp_agent = AsyncACPAgent(agent.sandbox, "agent", SimpleNamespace())

    await acp_agent.stop()
    assert await acp_agent.kill() is False
    with pytest.raises(RuntimeError, match=r"call start\(\) first"):
        acp_agent.connection
    with pytest.raises(RuntimeError, match=r"call start\(\) first"):
        await acp_agent.wait()


async def test_start_can_be_called_only_once():
    agent = FakeAgent()
    acp_agent = AsyncACPAgent(agent.sandbox, "agent", SimpleNamespace())
    await acp_agent.start()

    with pytest.raises(RuntimeError, match="already started"):
        await acp_agent.start()
    await acp_agent.kill()


def hold_start(agent):
    """Hold commands.run until released, so a test can act while start() is running."""
    run = agent.sandbox.commands.run
    release = asyncio.Event()

    async def held(*args, **kwargs):
        await release.wait()
        return await run(*args, **kwargs)

    agent.sandbox.commands.run = held
    return release


async def test_stop_during_start_stops_the_agent_once_it_has_started():
    async def close_stdin():
        agent.exit_with(0)

    agent = FakeAgent(close_stdin=close_stdin)
    release = hold_start(agent)
    acp_agent = AsyncACPAgent(agent.sandbox, "agent", SimpleNamespace())

    starting = asyncio.create_task(acp_agent.start())
    stopping = asyncio.create_task(acp_agent.stop())
    await asyncio.sleep(0)
    release.set()
    await starting
    await asyncio.wait_for(stopping, 1)

    assert len(agent.close_stdin_request_timeouts) == 1


async def test_kill_during_start_kills_the_agent_once_it_has_started():
    agent = FakeAgent()
    release = hold_start(agent)
    acp_agent = AsyncACPAgent(agent.sandbox, "agent", SimpleNamespace())

    starting = asyncio.create_task(acp_agent.start())
    killing = asyncio.create_task(acp_agent.kill())
    await asyncio.sleep(0)
    release.set()
    await starting

    assert await asyncio.wait_for(killing, 1) is True
    assert agent.killed == 1


async def test_stop_and_kill_after_a_failed_start_do_nothing():
    agent = FakeAgent()

    async def run(*args, **kwargs):
        raise RuntimeError("no sandbox")

    agent.sandbox.commands.run = run
    acp_agent = AsyncACPAgent(agent.sandbox, "agent", SimpleNamespace())
    with pytest.raises(RuntimeError, match="no sandbox"):
        await acp_agent.start()

    await acp_agent.stop()
    assert await acp_agent.kill() is False
