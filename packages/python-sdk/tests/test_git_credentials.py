import inspect
from typing import cast

import pytest

from e2b.exceptions import InvalidArgumentException
from e2b.sandbox.commands.command_handle import CommandResult
from e2b.sandbox_async.commands.command import Commands as AsyncCommands
from e2b.sandbox_async.git import Git as AsyncGit
from e2b.sandbox_sync.commands.command import Commands as SyncCommands
from e2b.sandbox_sync.git import Git as SyncGit


class RecordingCommands:
    def __init__(self):
        self.commands = []

    def run(self, cmd, **kwargs):
        self.commands.append(cmd)
        return CommandResult(stderr="", stdout="", exit_code=0, error=None)


class AsyncRecordingCommands(RecordingCommands):
    async def run(self, cmd, **kwargs):
        self.commands.append(cmd)
        return CommandResult(stderr="", stdout="", exit_code=0, error=None)


@pytest.fixture(params=["sync", "async"])
def git_runner(request):
    recorder = (
        RecordingCommands() if request.param == "sync" else AsyncRecordingCommands()
    )
    git = (
        SyncGit(cast(SyncCommands, recorder))
        if request.param == "sync"
        else AsyncGit(cast(AsyncCommands, recorder))
    )
    return git, recorder


async def run_clone(git, **kwargs):
    result = git.clone(**kwargs)
    if inspect.isawaitable(result):
        return await result
    return result


@pytest.mark.parametrize(
    "url",
    ["https://host:abc/x", "https://host:99999/x"],
)
async def test_clone_rejects_invalid_port_without_running_git(git_runner, url):
    git, recorder = git_runner

    with pytest.raises(InvalidArgumentException, match="Invalid Git URL"):
        await run_clone(git, url=url, username="u", password="p", path="/repo")

    assert recorder.commands == []


async def test_clone_preserves_preencoded_password(git_runner):
    git, recorder = git_runner

    await run_clone(
        git,
        url="https://example.com/r.git",
        username="u",
        password="p%40ss",
        path="/repo",
    )

    assert "https://u:p%40ss@example.com/r.git" in recorder.commands[0]
    assert "p%2540ss" not in recorder.commands[0]


async def test_clone_encodes_raw_reserved_characters(git_runner):
    git, recorder = git_runner

    await run_clone(
        git,
        url="https://example.com/r.git",
        username="u",
        password="p@ss",
        path="/repo",
    )

    assert "https://u:p%40ss@example.com/r.git" in recorder.commands[0]


async def test_clone_keeps_ipv6_brackets_in_sanitized_origin(git_runner):
    git, recorder = git_runner

    await run_clone(
        git,
        url="https://old:stale@[::1]:8443/r.git",
        username="u",
        password="p",
        path="/repo",
    )

    assert "https://u:p@[::1]:8443/r.git" in recorder.commands[0]
    assert (
        "'git' '-C' '/repo' 'remote' 'set-url' 'origin' 'https://[::1]:8443/r.git'"
        == recorder.commands[1]
    )


async def test_clone_preserves_explicit_port_zero(git_runner):
    git, recorder = git_runner

    await run_clone(
        git,
        url="https://host:0/r.git",
        username="u",
        password="p",
        path="/repo",
    )

    assert "https://u:p@host:0/r.git" in recorder.commands[0]
    assert (
        "'git' '-C' '/repo' 'remote' 'set-url' 'origin' 'https://host:0/r.git'"
        == recorder.commands[1]
    )
