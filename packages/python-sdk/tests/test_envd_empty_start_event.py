import httpx
import pytest
from envd_frame_server import make_config

import e2b.sandbox_async.commands.command as command_async
import e2b.sandbox_async.commands.pty as pty_async
import e2b.sandbox_async.filesystem.filesystem as fs_async
import e2b.sandbox_sync.commands.command as command_sync
import e2b.sandbox_sync.commands.pty as pty_sync
from e2b.envd.versions import Version
from e2b.exceptions import SandboxException
from e2b.sandbox_async.commands.command import Commands as AsyncCommands
from e2b.sandbox_async.commands.pty import Pty as AsyncPty
from e2b.sandbox_async.filesystem.filesystem import Filesystem as AsyncFilesystem
from e2b.sandbox_sync.commands.command import Commands as SyncCommands
from e2b.sandbox_sync.commands.pty import Pty as SyncPty


class _EmptySyncRpc:
    def start(self, *_args, **_kwargs):
        return iter(())

    def connect(self, *_args, **_kwargs):
        return iter(())


class _EmptyAsyncRpc:
    async def _empty(self):
        if False:
            yield None

    def start(self, *_args, **_kwargs):
        return self._empty()

    def connect(self, *_args, **_kwargs):
        return self._empty()

    def watch_dir(self, *_args, **_kwargs):
        return self._empty()


def test_sync_empty_start_stream_raises_sandbox_exception(monkeypatch):
    monkeypatch.setattr(
        command_sync, "create_rpc_client", lambda *_args, **_kwargs: _EmptySyncRpc()
    )
    monkeypatch.setattr(
        pty_sync, "create_rpc_client", lambda *_args, **_kwargs: _EmptySyncRpc()
    )
    config = make_config()
    with httpx.Client() as client:
        commands = SyncCommands("http://127.0.0.1:1", config, Version("0.6.0"), client)
        pty = SyncPty("http://127.0.0.1:1", config, Version("0.6.0"), client)

        with pytest.raises(SandboxException, match="expected start event, got end of stream"):
            commands.run("true")
        with pytest.raises(SandboxException, match="expected start event, got end of stream"):
            pty.connect(pid=1)


async def test_async_empty_start_stream_raises_sandbox_exception(monkeypatch):
    monkeypatch.setattr(
        command_async, "create_rpc_client", lambda *_args, **_kwargs: _EmptyAsyncRpc()
    )
    monkeypatch.setattr(
        pty_async, "create_rpc_client", lambda *_args, **_kwargs: _EmptyAsyncRpc()
    )
    monkeypatch.setattr(
        fs_async, "create_rpc_client", lambda *_args, **_kwargs: _EmptyAsyncRpc()
    )
    config = make_config()
    async with httpx.AsyncClient() as client:
        commands = AsyncCommands(
            "http://127.0.0.1:1", config, Version("0.6.0"), client
        )
        pty = AsyncPty("http://127.0.0.1:1", config, Version("0.6.0"), client)
        fs = AsyncFilesystem(
            "http://127.0.0.1:1", Version("0.6.0"), config, client
        )

        with pytest.raises(SandboxException, match="expected start event, got end of stream"):
            await commands.run("true")
        with pytest.raises(SandboxException, match="expected start event, got end of stream"):
            await pty.connect(pid=1, on_data=lambda _data: None)
        with pytest.raises(SandboxException, match="expected start event, got end of stream"):
            await fs.watch_dir("/", lambda _event: None)
