import inspect
from typing import cast

import pytest

from e2b.exceptions import InvalidArgumentException
from e2b.sandbox.commands.command_handle import CommandResult
from e2b.sandbox_async.commands.command import Commands as AsyncCommands
from e2b.sandbox_async.git import Git as AsyncGit
from e2b.sandbox_sync.commands.command import Commands as SyncCommands
from e2b.sandbox_sync.git import Git as SyncGit


STALE_URL = "https://old:stale@example.com/r.git"


class RecordingCommands:
    def __init__(self, stdout: str = ""):
        self.commands = []
        self.stdout = stdout

    def run(self, cmd, **kwargs):
        self.commands.append(cmd)
        return CommandResult(stderr="", stdout=self.stdout, exit_code=0, error=None)


class AsyncRecordingCommands(RecordingCommands):
    async def run(self, cmd, **kwargs):
        self.commands.append(cmd)
        return CommandResult(stderr="", stdout=self.stdout, exit_code=0, error=None)


def make_git(runner_type: str, stdout: str = ""):
    recorder = (
        RecordingCommands(stdout)
        if runner_type == "sync"
        else AsyncRecordingCommands(stdout)
    )
    git = (
        SyncGit(cast(SyncCommands, recorder))
        if runner_type == "sync"
        else AsyncGit(cast(AsyncCommands, recorder))
    )
    return git, recorder


@pytest.fixture(params=["sync", "async"])
def git_runner(request):
    return make_git(request.param)


@pytest.fixture(params=["sync", "async"])
def git_runner_with_stale_remote(request):
    return make_git(request.param, f"{STALE_URL}\n")


async def run_git(git, operation: str, **kwargs):
    result = getattr(git, operation)(**kwargs)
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
        await run_git(git, "clone", url=url, username="u", password="p", path="/repo")

    assert recorder.commands == []


async def test_clone_preserves_preencoded_password(git_runner):
    git, recorder = git_runner

    await run_git(
        git,
        "clone",
        url="https://example.com/r.git",
        username="u",
        password="p%40ss",
        path="/repo",
    )

    assert "https://u:p%40ss@example.com/r.git" in recorder.commands[0]
    assert "p%2540ss" not in recorder.commands[0]


async def test_clone_encodes_raw_reserved_characters(git_runner):
    git, recorder = git_runner

    await run_git(
        git,
        "clone",
        url="https://example.com/r.git",
        username="u",
        password="p@ss",
        path="/repo",
    )

    assert "https://u:p%40ss@example.com/r.git" in recorder.commands[0]


async def test_clone_keeps_ipv6_brackets_in_sanitized_origin(git_runner):
    git, recorder = git_runner

    await run_git(
        git,
        "clone",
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

    await run_git(
        git,
        "clone",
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


async def test_clone_replaces_existing_credentials(git_runner):
    git, recorder = git_runner

    await run_git(git, "clone", url=STALE_URL, username="u", password="p", path="/repo")

    clone_command = recorder.commands[0]
    assert "https://u:p@example.com/r.git" in clone_command
    assert "old:stale@" not in clone_command
    assert clone_command.count("@") == 1
    assert (
        "'git' '-C' '/repo' 'remote' 'set-url' 'origin' 'https://example.com/r.git'"
        == recorder.commands[1]
    )


async def test_push_replaces_existing_credentials(git_runner_with_stale_remote):
    git, recorder = git_runner_with_stale_remote

    await run_git(
        git,
        "push",
        path="/repo",
        remote="origin",
        branch="main",
        username="u",
        password="p",
    )

    assert (
        "'git' '-C' '/repo' 'remote' 'set-url' 'origin' 'https://u:p@example.com/r.git'"
        == recorder.commands[1]
    )
    assert "'push' '--set-upstream' 'origin' 'main'" in recorder.commands[2]


async def test_pull_replaces_existing_credentials(git_runner_with_stale_remote):
    git, recorder = git_runner_with_stale_remote

    await run_git(
        git,
        "pull",
        path="/repo",
        remote="origin",
        branch="main",
        username="u",
        password="p",
    )

    assert (
        "'git' '-C' '/repo' 'remote' 'set-url' 'origin' 'https://u:p@example.com/r.git'"
        == recorder.commands[1]
    )
    assert "'pull' 'origin' 'main'" in recorder.commands[2]
