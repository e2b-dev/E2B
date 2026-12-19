from unittest.mock import AsyncMock, Mock

import pytest

from e2b.throng import run_throng_plan


def test_plan_from_approved_checkout():
    sandbox = Mock()
    handle = sandbox.commands.run.return_value
    handle.wait.return_value.stdout = '{"type":"tool","text":"log"}\n{"type":"result","exit_code":0,"outcome":{"text":"Inspect the migration."}}\n'
    task = "--yes\nReview $(whoami)"
    assert run_throng_plan(sandbox, task, cwd="/repo") == "Inspect the migration."
    sandbox.commands.run.assert_called_once_with(
        "throng --mode plan --repo . --json -p -",
        cwd="/repo",
        background=True,
        stdin=True,
        timeout=180,
    )
    handle.send_stdin.assert_called_once_with(task)
    handle.close_stdin.assert_called_once()


async def test_async_plan_install_and_reject_stopped():
    from e2b import SandboxException
    from e2b.throng import run_throng_plan_async

    sandbox = AsyncMock()
    handle = sandbox.commands.run.return_value
    handle.wait.return_value.stdout = '{"type":"result","exit_code":0,"outcome":{"text":"private","stopped":"budget"}}'
    with pytest.raises(SandboxException, match="complete plan"):
        await run_throng_plan_async(sandbox, "Review", cwd="/repo", install=True)
    sandbox.commands.run.assert_awaited_once_with(
        "mise --no-config x aqua:Mattbusel/throng@0.5.20 -- throng --mode plan --repo . --json -p -",
        cwd="/repo",
        background=True,
        stdin=True,
        timeout=180,
    )
    handle.send_stdin.assert_awaited_once_with("Review")
    handle.close_stdin.assert_awaited_once()


def test_command_failure_does_not_leak_stderr():
    from e2b import CommandExitException, SandboxException

    sandbox = Mock()
    sandbox.commands.run.return_value.wait.side_effect = CommandExitException(
        stderr="private", stdout="task", exit_code=1, error="private"
    )
    with pytest.raises(SandboxException, match="^Throng exited with code 1$"):
        run_throng_plan(sandbox, "review", cwd="/repo")
