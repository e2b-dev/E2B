"""
Cancelling an async streaming call while waiting for its opening event
(``start``/``connect``/``watch``) must cancel the underlying HTTP/2 stream
(``RST_STREAM`` CANCEL) so envd tears the stream down server-side instead of
leaving it attached to the shared connection.

These tests drive the public async entry points (``Commands.run``,
``Commands.connect``, ``Pty.create``, ``Pty.connect``, ``Filesystem.watch_dir``)
against the real plaintext HTTP/2 frame-recording server using the generated
``connectrpc`` stubs and ``build_interceptors`` (including
``LoggingInterceptor``).
"""

import asyncio
import logging
from typing import Any

import httpx
import pytest
from envd_frame_server import frame_recording_server, make_config
from pyqwest import Client, HTTPTransport, HTTPVersion

import e2b.sandbox_async.commands.command as command_async
import e2b.sandbox_async.commands.pty as pty_async
import e2b.sandbox_async.filesystem.filesystem as filesystem_async
from e2b.envd.client_shared import ENVD_JSON_CODEC, ENVD_RPC_COMPRESSION
from e2b.envd.filesystem.filesystem_connect import FilesystemClient
from e2b.envd.interceptors import build_interceptors
from e2b.envd.process.process_connect import ProcessClient
from e2b.envd.versions import Version
from e2b.sandbox.commands.command_handle import PtySize
from e2b.sandbox_async.commands.command import Commands
from e2b.sandbox_async.commands.pty import Pty
from e2b.sandbox_async.filesystem.filesystem import Filesystem


def _make_stub(client_cls: type[Any], port: int, logger: logging.Logger) -> Any:
    base_url = f"http://127.0.0.1:{port}"
    return client_cls(
        base_url,
        codec=ENVD_JSON_CODEC,
        **ENVD_RPC_COMPRESSION,
        interceptors=build_interceptors(make_config(logger), base_url),
        http_client=Client(HTTPTransport(http_version=HTTPVersion.HTTP2)),
    )


class _RequestStartedHandler(logging.Handler):
    def __init__(self, loop: asyncio.AbstractEventLoop, started: asyncio.Event):
        super().__init__(level=logging.DEBUG)
        self._loop = loop
        self._started = started

    def emit(self, record: logging.LogRecord) -> None:
        self._loop.call_soon_threadsafe(self._started.set)


def _start_target(
    entry_point: str,
    port: int,
    logger: logging.Logger,
    request_timeout: float,
    monkeypatch: pytest.MonkeyPatch,
):
    cfg = make_config(logger)
    ver = Version("0.5.0")
    base_url = f"http://127.0.0.1:{port}"

    if entry_point in ("commands.run", "commands.connect"):
        monkeypatch.setattr(
            command_async,
            "create_rpc_client",
            lambda *_args, **_kwargs: _make_stub(ProcessClient, port, logger),
        )
        cmds = Commands(base_url, cfg, ver, httpx.AsyncClient())
        if entry_point == "commands.run":
            return cmds.run("sleep 60", request_timeout=request_timeout)
        return cmds.connect(1, request_timeout=request_timeout)

    if entry_point in ("pty.create", "pty.connect"):
        monkeypatch.setattr(
            pty_async,
            "create_rpc_client",
            lambda *_args, **_kwargs: _make_stub(ProcessClient, port, logger),
        )
        pty = Pty(base_url, cfg, ver, httpx.AsyncClient())
        if entry_point == "pty.create":
            return pty.create(
                PtySize(24, 80), lambda _: None, request_timeout=request_timeout
            )
        return pty.connect(1, lambda _: None, request_timeout=request_timeout)

    if entry_point == "files.watch_dir":
        monkeypatch.setattr(
            filesystem_async,
            "create_rpc_client",
            lambda *_args, **_kwargs: _make_stub(FilesystemClient, port, logger),
        )
        fs = Filesystem(base_url, ver, cfg, httpx.AsyncClient())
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
async def test_cancel_while_opening_stream_resets_rpc_stream(
    entry_point: str,
    request_timeout: float,
    monkeypatch: pytest.MonkeyPatch,
):
    loop = asyncio.get_running_loop()
    started = asyncio.Event()
    logger = logging.getLogger(f"test.cancel.{entry_point}.{request_timeout}")
    logger.setLevel(logging.DEBUG)
    logger.propagate = False
    handler = _RequestStartedHandler(loop, started)
    logger.addHandler(handler)
    try:
        with frame_recording_server(server_ends_stream=False, respond=False) as server:
            task = asyncio.create_task(
                _start_target(
                    entry_point, server.port, logger, request_timeout, monkeypatch
                )
            )
            await asyncio.wait_for(started.wait(), timeout=3)
            # Let hyper flush stream 1 HEADERS before cancelling so the server
            # actually sees the open stream before RST_STREAM arrives.
            await asyncio.sleep(0.05)
            task.cancel()

            with pytest.raises(asyncio.CancelledError):
                await task

            server.assert_reset_sent()
    finally:
        logger.removeHandler(handler)
