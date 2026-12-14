import asyncio
import logging
from typing import Any, cast

import pytest

from connectrpc.code import Code
from connectrpc.errors import ConnectError
from packaging.version import Version
from protobuf import Oneof

from e2b.connection_config import REQUEST_ID_HEADER, ConnectionConfig
from e2b.envd.process import process_pb
from e2b.exceptions import TimeoutException
from e2b.sandbox.commands.command_handle import CommandExitException, PtySize
from e2b.sandbox_async.commands.command import Commands as AsyncCommands
from e2b.sandbox_async.commands.command_handle import AsyncCommandHandle
from e2b.sandbox_async.commands.pty import Pty as AsyncPty
from e2b.sandbox_sync.commands.command import Commands as SyncCommands
from e2b.sandbox_sync.commands.command_handle import CommandHandle
from e2b.sandbox_sync.commands.pty import Pty as SyncPty

EMOJI = "😀"
EMOJI_BYTES = EMOJI.encode("utf-8")  # 4 bytes


def _stdout_event(data: bytes) -> process_pb.StartResponse:
    return process_pb.StartResponse(
        event=process_pb.ProcessEvent(
            event=Oneof(
                "data", process_pb.ProcessEvent.DataEvent(output=Oneof("stdout", data))
            )
        )
    )


def _stderr_event(data: bytes) -> process_pb.StartResponse:
    return process_pb.StartResponse(
        event=process_pb.ProcessEvent(
            event=Oneof(
                "data", process_pb.ProcessEvent.DataEvent(output=Oneof("stderr", data))
            )
        )
    )


def _end_event(exit_code: int = 0) -> process_pb.StartResponse:
    return process_pb.StartResponse(
        event=process_pb.ProcessEvent(
            event=Oneof(
                "end",
                process_pb.ProcessEvent.EndEvent(
                    exit_code=exit_code, exited=True, status="exited"
                ),
            )
        )
    )


async def _kill() -> bool:
    return True


class _AsyncControllableEvents:
    """Async event source that delivers items on demand.

    Lets a test hold the handle's event-handling task blocked waiting for the
    next event (idle between bursts), then push a late event after
    ``disconnect()`` to confirm it never reaches the callback — the transport
    condition that triggers the JS SDK leak.
    """

    def __init__(self):
        self._queue: asyncio.Queue = asyncio.Queue()
        self._closed = False

    def __aiter__(self):
        return self

    async def __anext__(self):
        if self._closed and self._queue.empty():
            raise StopAsyncIteration
        item = await self._queue.get()
        if item is None:
            raise StopAsyncIteration
        return item

    def push(self, event):
        self._queue.put_nowait(event)

    async def aclose(self):
        # Intentionally does NOT unblock a read that is already suspended on
        # the queue: this models the JS-leak transport condition where the
        # stream stays open past the close request. The only thing that stops
        # the handle's event loop here is task cancellation in disconnect().
        self._closed = True


async def test_async_disconnect_stops_callbacks():
    events = _AsyncControllableEvents()
    chunks = []
    handle = AsyncCommandHandle(
        pid=1,
        handle_kill=_kill,
        # The handle only async-iterates and aclose()s the stream; this stand-in
        # satisfies both without being a real async generator.
        events=cast(Any, events),
        on_stdout=chunks.append,
    )

    # First burst is delivered to the live subscriber.
    events.push(_stdout_event(b"a"))
    for _ in range(200):
        if chunks == ["a"]:
            break
        await asyncio.sleep(0.005)
    assert chunks == ["a"]

    # disconnect() cancels the event-handling task and closes the stream, so
    # once it returns the callback must not fire again.
    await handle.disconnect()

    # A late event (stdout arriving after disconnect) must never reach the
    # callback.
    events.push(_stdout_event(b"b"))
    await asyncio.sleep(0.05)
    assert chunks == ["a"]


def test_sync_has_no_background_subscription():
    # The sync handle has no detached event-handling task: events are consumed
    # only while the caller iterates (e.g. inside wait()), so there is no
    # subscription that could keep firing after disconnect().
    consumed = []

    def events():
        consumed.append("started")
        yield _stdout_event(b"a")
        yield _end_event()

    handle = CommandHandle(pid=1, handle_kill=lambda: True, events=events())

    # Nothing is consumed until the caller iterates.
    assert consumed == []

    # disconnect() just closes the (un-started) stream — still nothing consumed.
    handle.disconnect()
    assert consumed == []


def test_sync_records_result_before_yielding_flushed_chunk():
    # A consumer that stops iterating right after the end event's flushed chunk
    # must still observe the exit code: the result is recorded before the
    # flushed chunk is yielded.
    def events():
        yield _stdout_event(b"a" + EMOJI_BYTES[:2])
        yield _end_event(0)

    handle = CommandHandle(pid=1, handle_kill=lambda: True, events=events())
    iterator = iter(handle)
    assert next(iterator) == ("a", None, None)
    # The end event flushes a trailing replacement character; pull just that
    # chunk and then stop iterating.
    next(iterator)
    iterator.close()

    assert handle._result is not None
    assert handle._result.exit_code == 0
    assert handle._result.stdout == "a�"


def test_sync_decodes_multibyte_chars_split_across_chunks():
    def events():
        yield _stdout_event(b"a" + EMOJI_BYTES[:2])
        yield _stdout_event(EMOJI_BYTES[2:] + b"b")
        yield _stderr_event(EMOJI_BYTES[:3])
        yield _stderr_event(EMOJI_BYTES[3:])
        yield _end_event()

    chunks = []
    handle = CommandHandle(pid=1, handle_kill=lambda: True, events=events())
    result = handle.wait(on_stdout=chunks.append)

    assert result.stdout == f"a{EMOJI}b"
    assert result.stderr == EMOJI
    assert "�" not in result.stdout
    assert "�" not in result.stderr
    assert "".join(chunks) == f"a{EMOJI}b"


def test_sync_replaces_incomplete_trailing_utf8():
    def events():
        yield _stdout_event(b"a" + EMOJI_BYTES[:2])
        yield _end_event()

    handle = CommandHandle(pid=1, handle_kill=lambda: True, events=events())
    result = handle.wait()

    assert result.stdout == "a�"


async def test_async_decodes_multibyte_chars_split_across_chunks():
    async def events():
        yield _stdout_event(b"a" + EMOJI_BYTES[:2])
        yield _stdout_event(EMOJI_BYTES[2:] + b"b")
        yield _stderr_event(EMOJI_BYTES[:3])
        yield _stderr_event(EMOJI_BYTES[3:])
        yield _end_event()

    chunks = []
    handle = AsyncCommandHandle(
        pid=1,
        handle_kill=_kill,
        events=events(),
        on_stdout=chunks.append,
    )
    result = await handle.wait()

    assert result.stdout == f"a{EMOJI}b"
    assert result.stderr == EMOJI
    assert "�" not in result.stdout
    assert "�" not in result.stderr
    assert "".join(chunks) == f"a{EMOJI}b"


async def test_async_replaces_incomplete_trailing_utf8():
    async def events():
        yield _stdout_event(b"a" + EMOJI_BYTES[:2])
        yield _end_event()

    handle = AsyncCommandHandle(pid=1, handle_kill=_kill, events=events())
    result = await handle.wait()

    assert result.stdout == "a�"


def test_sync_flushes_incomplete_trailing_utf8_without_end_event():
    def events():
        yield _stdout_event(b"a" + EMOJI_BYTES[:2])

    chunks = []
    handle = CommandHandle(pid=1, handle_kill=lambda: True, events=events())
    for stdout, _, _ in handle:
        if stdout is not None:
            chunks.append(stdout)

    assert "".join(chunks) == "a�"


async def test_async_flushes_incomplete_trailing_utf8_without_end_event():
    async def events():
        yield _stdout_event(b"a" + EMOJI_BYTES[:2])

    chunks = []
    handle = AsyncCommandHandle(
        pid=1,
        handle_kill=_kill,
        events=events(),
        on_stdout=chunks.append,
    )
    await handle._wait

    assert "".join(chunks) == "a�"


def test_sync_flushes_incomplete_trailing_utf8_on_stream_error():
    def events():
        yield _stdout_event(b"a" + EMOJI_BYTES[:2])
        raise RuntimeError("stream died")

    chunks = []
    handle = CommandHandle(pid=1, handle_kill=lambda: True, events=events())

    # The stream raises before an end event, but the buffered bytes must still
    # be flushed as a replacement character before the error is surfaced.
    with pytest.raises(RuntimeError):
        for stdout, _, _ in handle:
            if stdout is not None:
                chunks.append(stdout)

    assert "".join(chunks) == "a�"


async def test_async_flushes_incomplete_trailing_utf8_on_stream_error():
    async def events():
        yield _stdout_event(b"a" + EMOJI_BYTES[:2])
        raise RuntimeError("stream died")

    chunks = []
    handle = AsyncCommandHandle(
        pid=1,
        handle_kill=_kill,
        events=events(),
        on_stdout=chunks.append,
    )
    await handle._wait

    # The stream raised before an end event, but the buffered bytes must still
    # be flushed to the stdout callback as a replacement character.
    assert "".join(chunks) == "a�"
    assert isinstance(handle._iteration_exception, RuntimeError)


def test_sync_does_not_retain_output():
    def events():
        yield _stdout_event(b"out")
        yield _stderr_event(b"err")
        yield _end_event()

    stdout = []
    stderr = []
    handle = CommandHandle(
        pid=1, handle_kill=lambda: True, events=events(), retain_output=False
    )
    result = handle.wait(on_stdout=stdout.append, on_stderr=stderr.append)

    assert result.exit_code == 0
    assert result.stdout is None
    assert result.stderr is None
    assert stdout == ["out"]
    assert stderr == ["err"]


def test_sync_exit_exception_without_retained_output():
    def events():
        yield _stderr_event(b"err")
        yield _end_event(1)

    handle = CommandHandle(
        pid=1, handle_kill=lambda: True, events=events(), retain_output=False
    )
    with pytest.raises(CommandExitException) as exc_info:
        handle.wait()

    assert exc_info.value.exit_code == 1
    assert exc_info.value.stdout is None
    assert exc_info.value.stderr is None
    assert str(exc_info.value) == "Command exited with code 1"


async def test_async_does_not_retain_output():
    async def events():
        yield _stdout_event(b"out")
        yield _stderr_event(b"err")
        yield _end_event()

    stdout = []
    handle = AsyncCommandHandle(
        pid=1,
        handle_kill=_kill,
        events=events(),
        on_stdout=stdout.append,
        retain_output=False,
    )
    result = await handle.wait()

    assert result.exit_code == 0
    assert result.stdout is None
    assert result.stderr is None
    assert handle.stdout is None
    assert handle.stderr is None
    assert stdout == ["out"]


async def test_async_exit_exception_without_retained_output():
    async def events():
        yield _stderr_event(b"err")
        yield _end_event(1)

    handle = AsyncCommandHandle(
        pid=1, handle_kill=_kill, events=events(), retain_output=False
    )
    with pytest.raises(CommandExitException) as exc_info:
        await handle.wait()

    assert exc_info.value.stdout is None
    assert exc_info.value.stderr is None


def test_sync_logs_disconnect_with_request_id(caplog):
    def events():
        yield _stdout_event(b"hello")
        yield _end_event()

    logger = logging.getLogger("test.command_handle.sync.disconnect")
    handle = CommandHandle(
        pid=42,
        handle_kill=lambda: True,
        events=events(),
        logger=logger,
        request_id="req-sync-disconnect",
    )

    assert REQUEST_ID_HEADER == "X-E2B-Request-Id"
    assert handle.request_id == "req-sync-disconnect"

    with caplog.at_level(logging.INFO, logger=logger.name):
        handle.disconnect()

    assert len(caplog.records) == 1
    assert caplog.records[0].levelno == logging.INFO
    assert "req-sync-disconnect" in caplog.text
    assert "pid=42" in caplog.text
    assert "disconnect" in caplog.text


def test_sync_logs_caller_exit_with_request_id(caplog):
    def events():
        yield _stdout_event(b"hello")
        yield _end_event()

    logger = logging.getLogger("test.command_handle.sync.caller_exit")
    handle = CommandHandle(
        pid=43,
        handle_kill=lambda: True,
        events=events(),
        logger=logger,
        request_id="req-sync-caller-exit",
    )

    with caplog.at_level(logging.INFO, logger=logger.name):
        it = iter(handle)
        next(it)
        it.close()

    assert len(caplog.records) == 1
    assert caplog.records[0].levelno == logging.INFO
    assert "req-sync-caller-exit" in caplog.text
    assert "pid=43" in caplog.text
    assert "caller_exit" in caplog.text


def test_sync_caller_exit_preserves_terminal_logging(caplog):
    def events():
        yield _stdout_event(b"hello")
        raise ConnectError(Code.DEADLINE_EXCEEDED, "timed out")

    logger = logging.getLogger("test.command_handle.sync.caller_exit_then_timeout")
    handle = CommandHandle(
        pid=47,
        handle_kill=lambda: True,
        events=events(),
        logger=logger,
        request_id="req-sync-caller-then-timeout",
    )

    with caplog.at_level(logging.INFO, logger=logger.name):
        it = iter(handle)
        next(it)
        it.close()

        with pytest.raises(TimeoutException):
            handle.wait()

    messages = [r.getMessage() for r in caplog.records]
    assert any(
        "cause=caller_exit" in m
        and "pid=47" in m
        and "req-sync-caller-then-timeout" in m
        for m in messages
    )
    assert any(
        "cause=timeout" in m and "pid=47" in m and "req-sync-caller-then-timeout" in m
        for m in messages
    )


def test_sync_logs_timeout_and_rpc_error_with_request_id(caplog):
    def timeout_events():
        if False:
            yield _end_event()
        raise ConnectError(Code.DEADLINE_EXCEEDED, "timed out")

    logger = logging.getLogger("test.command_handle.sync.errors")
    handle = CommandHandle(
        pid=44,
        handle_kill=lambda: True,
        events=timeout_events(),
        logger=logger,
        request_id="req-sync-timeout",
    )

    with (
        caplog.at_level(logging.INFO, logger=logger.name),
        pytest.raises(TimeoutException),
    ):
        handle.wait()

    assert any(
        r.levelno == logging.WARNING
        and "req-sync-timeout" in r.getMessage()
        and "timeout" in r.getMessage()
        for r in caplog.records
    )

    caplog.clear()

    def error_events():
        if False:
            yield _end_event()
        raise RuntimeError("boom")

    handle_err = CommandHandle(
        pid=45,
        handle_kill=lambda: True,
        events=error_events(),
        logger=logger,
        request_id="req-sync-rpc-err",
    )

    with (
        caplog.at_level(logging.INFO, logger=logger.name),
        pytest.raises(RuntimeError),
    ):
        handle_err.wait()

    assert any(
        r.levelno == logging.ERROR
        and "req-sync-rpc-err" in r.getMessage()
        and "rpc_error" in r.getMessage()
        for r in caplog.records
    )


def test_sync_logs_stream_ended_without_result(caplog):
    def events():
        yield _stdout_event(b"partial")

    logger = logging.getLogger("test.command_handle.sync.eof")
    handle = CommandHandle(
        pid=46,
        handle_kill=lambda: True,
        events=events(),
        logger=logger,
        request_id="req-sync-eof",
    )

    with (
        caplog.at_level(logging.INFO, logger=logger.name),
        pytest.raises(Exception, match="Command ended without an end event"),
    ):
        handle.wait()

    assert any(
        r.levelno == logging.WARNING
        and "req-sync-eof" in r.getMessage()
        and "stream_ended_without_result" in r.getMessage()
        for r in caplog.records
    )


async def test_async_logs_disconnect_with_request_id(caplog):
    async def events():
        await asyncio.sleep(10)
        yield _end_event()

    logger = logging.getLogger("test.command_handle.async.disconnect")
    handle = AsyncCommandHandle(
        pid=52,
        handle_kill=_kill,
        events=events(),
        logger=logger,
        request_id="req-async-disconnect",
    )

    assert handle.request_id == "req-async-disconnect"

    with caplog.at_level(logging.INFO, logger=logger.name):
        await handle.disconnect()

    assert len(caplog.records) == 1
    assert caplog.records[0].levelno == logging.INFO
    assert "req-async-disconnect" in caplog.text
    assert "pid=52" in caplog.text
    assert "disconnect" in caplog.text


async def test_async_logs_sibling_cancel_with_request_id(caplog):
    async def events():
        await asyncio.sleep(10)
        yield _end_event()

    logger = logging.getLogger("test.command_handle.async.cancel")
    handle = AsyncCommandHandle(
        pid=53,
        handle_kill=_kill,
        events=events(),
        logger=logger,
        request_id="req-async-cancel",
    )

    with caplog.at_level(logging.INFO, logger=logger.name):
        wait_task = asyncio.create_task(handle.wait())
        await asyncio.sleep(0)
        wait_task.cancel()
        try:
            with pytest.raises(asyncio.CancelledError):
                await wait_task
        finally:
            await handle.disconnect()

    assert any(
        r.levelno == logging.WARNING
        and "req-async-cancel" in r.getMessage()
        and "pid=53" in r.getMessage()
        and "cancelled" in r.getMessage()
        for r in caplog.records
    )


async def test_async_logs_timeout_rpc_error_and_eof(caplog):
    async def timeout_events():
        if False:
            yield _end_event()
        raise ConnectError(Code.DEADLINE_EXCEEDED, "timed out")

    logger = logging.getLogger("test.command_handle.async.errors")
    handle = AsyncCommandHandle(
        pid=54,
        handle_kill=_kill,
        events=timeout_events(),
        logger=logger,
        request_id="req-async-timeout",
    )

    with (
        caplog.at_level(logging.INFO, logger=logger.name),
        pytest.raises(TimeoutException),
    ):
        await handle.wait()

    assert any(
        r.levelno == logging.WARNING
        and "req-async-timeout" in r.getMessage()
        and "timeout" in r.getMessage()
        for r in caplog.records
    )

    caplog.clear()

    async def eof_events():
        yield _stdout_event(b"partial")

    handle_eof = AsyncCommandHandle(
        pid=55,
        handle_kill=_kill,
        events=eof_events(),
        logger=logger,
        request_id="req-async-eof",
    )

    with (
        caplog.at_level(logging.INFO, logger=logger.name),
        pytest.raises(Exception, match="Command ended without an end event"),
    ):
        await handle_eof.wait()

    assert any(
        r.levelno == logging.WARNING
        and "req-async-eof" in r.getMessage()
        and "stream_ended_without_result" in r.getMessage()
        for r in caplog.records
    )


def _start_response_event(pid: int) -> process_pb.StartResponse:
    return process_pb.StartResponse(
        event=process_pb.ProcessEvent(
            event=Oneof("start", process_pb.ProcessEvent.StartEvent(pid=pid))
        )
    )


def _connect_response_event(pid: int) -> process_pb.ConnectResponse:
    return process_pb.ConnectResponse(
        event=process_pb.ProcessEvent(
            event=Oneof("start", process_pb.ProcessEvent.StartEvent(pid=pid))
        )
    )


def test_sync_commands_and_pty_send_request_id_header():
    seen_headers: list[str] = []

    class _FakeSyncRpc:
        def start(self, _req, headers=None, timeout_ms=None):
            assert headers is not None
            seen_headers.append(headers[REQUEST_ID_HEADER])
            yield _start_response_event(201)
            yield _end_event(0)

        def connect(self, _req, headers=None, timeout_ms=None):
            assert headers is not None
            seen_headers.append(headers[REQUEST_ID_HEADER])
            yield _connect_response_event(202)
            yield process_pb.ConnectResponse(
                event=process_pb.ProcessEvent(
                    event=Oneof(
                        "end",
                        process_pb.ProcessEvent.EndEvent(
                            exit_code=0, exited=True, status="exited"
                        ),
                    )
                )
            )

    config = ConnectionConfig(api_key="e2b_" + "0" * 40)
    fake_api = cast(Any, object())
    cmds = SyncCommands("https://example.com", config, Version("1.0.0"), fake_api)
    cmds._rpc = cast(Any, _FakeSyncRpc())

    h1 = cmds.run("echo hi", background=True)
    h1.wait()
    h2 = cmds.connect(202)
    h2.wait()

    pty = SyncPty("https://example.com", config, Version("1.0.0"), fake_api)
    pty._rpc = cast(Any, _FakeSyncRpc())
    h3 = pty.create(PtySize(rows=24, cols=80))
    h3.wait()
    h4 = pty.connect(202)
    h4.wait()

    assert len(seen_headers) == 4
    assert len(set(seen_headers)) == 4
    assert [h1.request_id, h2.request_id, h3.request_id, h4.request_id] == seen_headers


async def test_async_commands_and_pty_send_request_id_header():
    seen_headers: list[str] = []

    class _FakeAsyncRpc:
        async def start(self, _req, headers=None, timeout_ms=None):
            assert headers is not None
            seen_headers.append(headers[REQUEST_ID_HEADER])
            yield _start_response_event(301)
            yield _end_event(0)

        async def connect(self, _req, headers=None, timeout_ms=None):
            assert headers is not None
            seen_headers.append(headers[REQUEST_ID_HEADER])
            yield _connect_response_event(302)
            yield process_pb.ConnectResponse(
                event=process_pb.ProcessEvent(
                    event=Oneof(
                        "end",
                        process_pb.ProcessEvent.EndEvent(
                            exit_code=0, exited=True, status="exited"
                        ),
                    )
                )
            )

    config = ConnectionConfig(api_key="e2b_" + "0" * 40)
    fake_api = cast(Any, object())
    cmds = AsyncCommands("https://example.com", config, Version("1.0.0"), fake_api)
    cmds._rpc = cast(Any, _FakeAsyncRpc())

    h1 = await cmds.run("echo hi", background=True)
    await h1.wait()
    h2 = await cmds.connect(302)
    await h2.wait()

    pty = AsyncPty("https://example.com", config, Version("1.0.0"), fake_api)
    pty._rpc = cast(Any, _FakeAsyncRpc())
    h3 = await pty.create(PtySize(rows=24, cols=80), on_data=lambda _: None)
    await h3.wait()
    h4 = await pty.connect(302, on_data=lambda _: None)
    await h4.wait()

    assert len(seen_headers) == 4
    assert len(set(seen_headers)) == 4
    assert [h1.request_id, h2.request_id, h3.request_id, h4.request_id] == seen_headers
