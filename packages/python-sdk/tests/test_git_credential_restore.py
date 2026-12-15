import asyncio
from types import SimpleNamespace

import pytest

from e2b.sandbox_async.git import Git as AsyncGit
from e2b.sandbox_sync.git import Git as SyncGit


ORIGINAL_URL = "https://github.com/acme/repo.git"


class _SyncGit(SyncGit):
    def __init__(self):
        self.calls = []

    def _run_git(self, args, repo_path, *rest, **kwargs):
        self.calls.append(list(args))
        if args[:2] == ["remote", "get-url"]:
            return SimpleNamespace(stdout=f"{ORIGINAL_URL}\n", stderr="", exit_code=0)
        return SimpleNamespace(stdout="", stderr="", exit_code=0)


class _AsyncGit(AsyncGit):
    def __init__(self):
        self.calls = []

    async def _run_git(self, args, repo_path, *rest, **kwargs):
        self.calls.append(list(args))
        if args[:2] == ["remote", "get-url"]:
            return SimpleNamespace(stdout=f"{ORIGINAL_URL}\n", stderr="", exit_code=0)
        return SimpleNamespace(stdout="", stderr="", exit_code=0)


def _assert_restored(calls):
    assert len(calls) == 3
    assert calls[1][:3] == ["remote", "set-url", "origin"]
    assert "secret-token" in calls[1][3]
    assert calls[2] == ["remote", "set-url", "origin", ORIGINAL_URL]


def test_sync_git_restores_credentials_after_keyboard_interrupt():
    git = _SyncGit()

    def operation():
        raise KeyboardInterrupt

    with pytest.raises(KeyboardInterrupt):
        git._with_remote_credentials(
            "/repo",
            "origin",
            "user",
            "secret-token",
            operation=operation,
        )

    _assert_restored(git.calls)


async def test_async_git_restores_credentials_after_cancellation():
    git = _AsyncGit()

    async def operation():
        await asyncio.sleep(10)

    task = asyncio.create_task(
        git._with_remote_credentials(
            "/repo",
            "origin",
            "user",
            "secret-token",
            operation=operation,
        )
    )
    await asyncio.sleep(0)
    task.cancel()

    with pytest.raises(asyncio.CancelledError):
        await task

    _assert_restored(git.calls)
