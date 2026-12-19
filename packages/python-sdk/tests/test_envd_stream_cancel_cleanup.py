"""
Cancelling an async streaming call while waiting for its opening event
(``start``/``connect``/``watch``) must deterministically call
``await events.aclose()`` so the underlying RPC/HTTP/2 stream is reset
immediately instead of waiting for async-generator GC finalization.

Because ``asyncio.CancelledError`` inherits from ``BaseException`` rather than
``Exception``, an ``except Exception:`` guard around ``first_event(...)`` skips
``aclose()`` completely on task cancellation. The cancellation must also be
re-raised directly without passing through RPC exception/health handling.
"""

import asyncio

import pytest
from e2b.envd.versions import Version

from e2b.connection_config import ConnectionConfig
from e2b.sandbox.commands.command_handle import PtySize
from e2b.sandbox_async.commands.command import Commands
from e2b.sandbox_async.commands.pty import Pty
from e2b.sandbox_async.filesystem.filesystem import Filesystem


class _TrackingStream:
    def __init__(self, started: asyncio.Event):
        self.started = started
        self.aclose_called = False

    def __aiter__(self):
        return self

    async def __anext__(self):
        self.started.set()
        await asyncio.sleep(60)

    async def aclose(self):
        self.aclose_called = True


class _TrackingRPC:
    def __init__(self):
        self.started = asyncio.Event()
        self.stream: _TrackingStream | None = None

    def _make_stream(self) -> _TrackingStream:
        self.stream = _TrackingStream(self.started)
        return self.stream

    def start(self, *args, **kwargs):
        return self._make_stream()

    def connect(self, *args, **kwargs):
        return self._make_stream()

    def watch_dir(self, *args, **kwargs):
        return self._make_stream()


def _make_target(entry_point: str, rpc: _TrackingRPC, request_timeout: float):
    cfg = ConnectionConfig(api_key="test")
    ver = Version("0.5.0")

    if entry_point == "commands.run":
        cmds = Commands("http://localhost", cfg, ver, None)
        cmds._rpc = rpc
        return cmds.run("sleep 60", request_timeout=request_timeout)
    if entry_point == "commands.connect":
        cmds = Commands("http://localhost", cfg, ver, None)
        cmds._rpc = rpc
        return cmds.connect(1, request_timeout=request_timeout)
    if entry_point == "pty.create":
        pty = Pty("http://localhost", cfg, ver, None)
        pty._rpc = rpc
        return pty.create(
            PtySize(24, 80), lambda _: None, request_timeout=request_timeout
        )
    if entry_point == "pty.connect":
        pty = Pty("http://localhost", cfg, ver, None)
        pty._rpc = rpc
        return pty.connect(1, lambda _: None, request_timeout=request_timeout)
    if entry_point == "files.watch_dir":
        fs = Filesystem("http://localhost", ver, cfg, None)
        fs._rpc = rpc
        return fs.watch_dir("/", lambda _: None, request_timeout=request_timeout)
    raise ValueError(f"Unknown entry point: {entry_point}")


@pytest.mark.parametrize(
    "entry_point",
    [
        "commands.run",
        "commands.connect",
        "pty.create",
        "pty.connect",
        "files.watch_dir",
    ],
)
@pytest.mark.parametrize("request_timeout", [0, 5.0])
async def test_cancel_before_first_event_closes_stream(
    entry_point: str, request_timeout: float
):
    rpc = _TrackingRPC()
    task = asyncio.create_task(_make_target(entry_point, rpc, request_timeout))
    await rpc.started.wait()
    task.cancel()

    with pytest.raises(asyncio.CancelledError):
        await task

    assert rpc.stream is not None
    assert rpc.stream.aclose_called is True
