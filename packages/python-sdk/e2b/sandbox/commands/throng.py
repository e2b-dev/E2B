"""Run a repository planner inside an existing E2B sandbox."""

import json

from e2b.exceptions import SandboxException

DEFAULT_THRONG_TIMEOUT = 180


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
