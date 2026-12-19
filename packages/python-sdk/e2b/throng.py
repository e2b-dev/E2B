"""Run a repository planner inside an existing E2B sandbox."""

import json
from contextlib import suppress

from e2b import AsyncSandbox, CommandExitException, Sandbox, SandboxException


def _plan(stdout: str) -> str:
    try:
        result = json.loads(stdout.rstrip().rsplit("\n", 1)[-1])
    except ValueError:
        result = None
    if (
        isinstance(result, dict)
        and result.get("type") == "result"
        and result.get("exit_code") == 0
    ):
        outcome = result.get("outcome")
        if isinstance(outcome, dict) and not outcome.get("stopped"):
            text = outcome.get("text")
            if isinstance(text, str) and text.strip():
                return text
    raise SandboxException("Throng did not return a complete plan")


def _command(install: bool) -> str:
    prefix = "mise --no-config x aqua:Mattbusel/throng@0.5.20 -- " if install else ""
    return prefix + "throng --mode plan --repo . --json -p -"


def run_throng_plan(
    sandbox: Sandbox,
    task: str,
    *,
    cwd: str,
    install: bool = False,
    timeout: float = 180,
) -> str:
    """Request a plan from Throng in a running sandbox with a trusted checkout.

    Install Throng on PATH in the template, or set install=True to download
    Throng 0.5.20 with mise on first use. The sandbox needs a configured model.
    Repository settings can change the provider and load MCP servers. The model
    may receive code and incur charges. Plan mode is not a security boundary.

    Pass the task over stdin. Return only the final answer, never the JSONL
    progress stream. Timeout is in seconds.
    """
    handle = sandbox.commands.run(
        _command(install), cwd=cwd, background=True, stdin=True, timeout=timeout
    )
    try:
        handle.send_stdin(task)
        handle.close_stdin()
    except BaseException:
        with suppress(Exception):
            handle.kill()
        raise
    try:
        return _plan(handle.wait().stdout)
    except CommandExitException as error:
        raise SandboxException(f"Throng exited with code {error.exit_code}") from None


async def run_throng_plan_async(
    sandbox: AsyncSandbox,
    task: str,
    *,
    cwd: str,
    install: bool = False,
    timeout: float = 180,
) -> str:
    """Async version of run_throng_plan, with the same trust and install options."""
    handle = await sandbox.commands.run(
        _command(install), cwd=cwd, background=True, stdin=True, timeout=timeout
    )
    try:
        await handle.send_stdin(task)
        await handle.close_stdin()
    except BaseException:
        with suppress(Exception):
            await handle.kill()
        raise
    try:
        return _plan((await handle.wait()).stdout)
    except CommandExitException as error:
        raise SandboxException(f"Throng exited with code {error.exit_code}") from None
