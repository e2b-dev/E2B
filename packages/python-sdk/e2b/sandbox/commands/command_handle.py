from dataclasses import dataclass
import logging
from typing import Generic, List, Optional, Tuple

from connectrpc.code import Code
from connectrpc.errors import ConnectError
from typing_extensions import TypeVar

from e2b.exceptions import SandboxException, TimeoutException

Stdout = str
"""
Command stdout output.
"""
Stderr = str
"""
Command stderr output.
"""
PtyOutput = bytes
"""
Pty output.
"""

OutputT = TypeVar("OutputT", bound=Optional[str], default=str)
"""
Type of the accumulated command output: `None` when the command was started with `retain_output=False`, `str` otherwise.
"""


def join_output(chunks: Optional[List[str]]) -> Optional[str]:
    """
    Join accumulated output chunks, or return `None` when output is not retained.
    """
    return None if chunks is None else "".join(chunks)


@dataclass
class PtySize:
    """
    Pseudo-terminal size.
    """

    rows: int
    """
    Number of rows.
    """
    cols: int
    """
    Number of columns.
    """


@dataclass
class CommandResult(Generic[OutputT]):
    """
    Command execution result.
    """

    stderr: OutputT
    """
    Command stderr output.

    `None` if the command was started with `retain_output=False`.
    """
    stdout: OutputT
    """
    Command stdout output.

    `None` if the command was started with `retain_output=False`.
    """
    exit_code: int
    """
    Command exit code.

    `0` if the command finished successfully.
    """
    error: Optional[str]
    """
    Error message from command execution if it failed.
    """


@dataclass
class CommandExitException(SandboxException, CommandResult[OutputT]):
    """
    Exception raised when a command exits with a non-zero exit code.
    """

    def __str__(self):
        if self.stderr is None:
            return f"Command exited with code {self.exit_code}"
        return f"Command exited with code {self.exit_code} and error:\n{self.stderr}"


def classify_stream_error(err: BaseException) -> Tuple[str, int, str]:
    """Classify a command stream exception into (cause, log_level, detail)."""
    if isinstance(err, (TimeoutException, TimeoutError)) or (
        isinstance(err, ConnectError) and err.code is Code.DEADLINE_EXCEEDED
    ):
        return ("timeout", logging.WARNING, str(err))

    if isinstance(err, ConnectError) and err.code is Code.CANCELED:
        return ("canceled", logging.WARNING, str(err))

    return ("rpc_error", logging.ERROR, str(err))


def log_stream_cancel(
    logger: Optional[logging.Logger],
    cause: str,
    pid: int,
    request_id: Optional[str] = None,
    level: int = logging.INFO,
    detail: Optional[str] = None,
) -> None:
    """Log a command stream cancellation or premature termination event."""
    if logger is None:
        return
    parts = [f"Command stream closed: cause={cause} pid={pid}"]
    if request_id:
        parts.append(f"request_id={request_id}")
    if detail:
        parts.append(f"detail={detail}")
    logger.log(level, " ".join(parts))
