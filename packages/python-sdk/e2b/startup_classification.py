"""Sandbox startup failure classification helpers.

This module classifies failures raised while creating a sandbox so callers can
decide whether to retry with backoff, fix the template, or fix credentials.

The retry policy deliberately follows the SDK's own transport policy: retry
*connections*, not requests. A request whose bytes may already have reached the
server is only retried when the API explicitly sets ``Should-Retry: true`` or
when the status is one of 429/502/503/504. Arbitrary 5xx responses, an unknown
sandbox state, and string-matched error messages are never replayed.

Failure categories:
    - NETWORK: Transport-level failure before a response — retry with backoff.
    - RATE_LIMIT: API rate limit (429).
    - CAPACITY: Service busy (503).
    - TEMPLATE: Bad or missing template — never retry.
    - AUTH: Auth failure — never retry.
    - CONFIG: Invalid arguments — never retry.
    - UNKNOWN: Unclassified — never retry without an explicit signal.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum
from typing import TYPE_CHECKING, Optional

try:
    from typing import Unpack
except ImportError:  # Python < 3.11
    from typing_extensions import Unpack

from e2b.connection_config import ApiParams
from e2b.exceptions import (
    AuthenticationException,
    InvalidArgumentException,
    RateLimitException,
    SandboxException,
    SandboxNotFoundException,
    SandboxNotRunningException,
    SandboxUnreachableException,
    ServiceBusyException,
    TemplateException,
    TemplateNotFoundException,
    TimeoutException,
)

if TYPE_CHECKING:
    from e2b import AsyncSandbox, Sandbox

try:
    import httpx

    # Only failures that happen while *establishing* a connection are safe to
    # replay: the create POST cannot have reached the control plane yet.
    # Recognise by exception *type*, not by substring of str(exc): a
    # ReadTimeout("timed out") contains neither "timeout" nor "connection".
    _CONNECT_ERRORS: tuple[type[BaseException], ...] = (
        httpx.ConnectTimeout,
        httpx.ConnectError,
        httpx.PoolTimeout,
    )
    # A read/write timeout means the POST may already have created a sandbox.
    # Classify it as NETWORK (so it is no longer UNKNOWN) but never replay it:
    # without an idempotency key a retry would leak a duplicate sandbox.
    _RESPONSE_TIMEOUT_ERRORS: tuple[type[BaseException], ...] = (
        httpx.ReadTimeout,
        httpx.WriteTimeout,
        httpx.ReadError,
        httpx.WriteError,
    )
    _OTHER_TRANSPORT_ERRORS: tuple[type[BaseException], ...] = (
        httpx.RemoteProtocolError,
        httpx.ProtocolError,
        httpx.TransportError,
    )
except ImportError:  # pragma: no cover - httpx is a hard dependency of the SDK
    _CONNECT_ERRORS = ()
    _RESPONSE_TIMEOUT_ERRORS = ()
    _OTHER_TRANSPORT_ERRORS = ()

DEFAULT_STARTUP_MAX_RETRIES = 3
"""Default number of *retries* after the initial attempt."""

# Statuses the API considers safe to replay without an explicit Should-Retry.
_RETRYABLE_STATUS_CODES = frozenset({429, 502, 503, 504})


class StartupFailureCategory(str, Enum):
    """High-level bucket for sandbox startup failures."""

    NETWORK = "network"
    RATE_LIMIT = "rate_limit"
    CAPACITY = "capacity"
    TEMPLATE = "template"
    AUTH = "auth"
    CONFIG = "config"
    UNKNOWN = "unknown"


@dataclass(frozen=True)
class StartupFailureResult:
    """Classification of a startup failure and its retry recommendation.

    :param category: High-level failure bucket.
    :param should_retry: Whether replaying the create request is safe.
    :param backoff_seconds: Suggested delay before the next attempt.
    """

    category: StartupFailureCategory
    should_retry: bool
    backoff_seconds: float


def _result(
    category: StartupFailureCategory, should_retry: bool, backoff_seconds: float
) -> StartupFailureResult:
    return StartupFailureResult(category, should_retry, backoff_seconds)


# Exceptions that carry an unambiguous, non-retryable meaning.
_CLASSIFIER: dict[type, StartupFailureResult] = {
    RateLimitException: _result(StartupFailureCategory.RATE_LIMIT, True, 5.0),
    ServiceBusyException: _result(StartupFailureCategory.CAPACITY, True, 10.0),
    TemplateNotFoundException: _result(StartupFailureCategory.TEMPLATE, False, 0.0),
    TemplateException: _result(StartupFailureCategory.TEMPLATE, False, 0.0),
    AuthenticationException: _result(StartupFailureCategory.AUTH, False, 0.0),
    InvalidArgumentException: _result(StartupFailureCategory.CONFIG, False, 0.0),
    # These describe a sandbox that already exists (or no longer exists) —
    # replaying the create request cannot fix them.
    SandboxNotFoundException: _result(StartupFailureCategory.CONFIG, False, 0.0),
    SandboxNotRunningException: _result(StartupFailureCategory.CONFIG, False, 0.0),
    SandboxUnreachableException: _result(StartupFailureCategory.CONFIG, False, 0.0),
    TimeoutException: _result(StartupFailureCategory.UNKNOWN, False, 0.0),
}


def _headers(exc: Exception):
    """Return whatever response headers the exception retained, if any."""
    headers = getattr(exc, "headers", None)
    if headers is None:
        headers = getattr(getattr(exc, "response", None), "headers", None)
    return headers


def _should_retry_header(exc: Exception) -> Optional[bool]:
    """Tri-state ``Should-Retry`` signal: True, False, or absent (None).

    The SDK transport treats a present header as authoritative, so ``false``
    must veto a status we would otherwise replay (e.g. 503).
    """
    headers = _headers(exc)
    if not headers:
        return None
    try:
        raw = headers.get("Should-Retry")
    except (AttributeError, TypeError):
        return None
    if raw is None:
        return None
    return str(raw).lower() == "true"


def _retry_after_seconds(exc: Exception) -> Optional[float]:
    """Read a numeric ``Retry-After`` so 429 backoff respects the server."""
    headers = _headers(exc)
    if not headers:
        return None
    try:
        raw = headers.get("Retry-After")
        return max(0.0, float(raw)) if raw is not None else None
    except (AttributeError, TypeError, ValueError):
        return None


def classify_startup_failure(exc: Exception) -> StartupFailureResult:
    """Classify an exception raised by :meth:`Sandbox.create`.

    :param exc: Exception raised while creating the sandbox.
    :return: A :class:`StartupFailureResult` with the category, whether the
        create request is safe to replay, and a suggested backoff in seconds.
    :raises TypeError: If ``exc`` is not an exception instance.
    """
    if not isinstance(exc, BaseException):
        raise TypeError("exc must be an exception instance")

    signal = _should_retry_header(exc)

    for exc_type, result in _CLASSIFIER.items():
        if isinstance(exc, exc_type):
            if result.category is StartupFailureCategory.RATE_LIMIT:
                retry_after = _retry_after_seconds(exc)
                if retry_after is not None:
                    result = _result(
                        result.category, result.should_retry,
                        max(result.backoff_seconds, retry_after),
                    )
            # An explicit "false" vetoes any replay, including 503/429.
            if signal is False:
                return _result(result.category, False, 0.0)
            return result

    # A response-level error may be replayable only with an explicit signal or
    # one of the four documented idempotent statuses.
    if isinstance(exc, SandboxException) and getattr(exc, "status_code", None) is not None:
        code = exc.status_code
        retry_after = _retry_after_seconds(exc)
        if code == 429:
            return _result(
                StartupFailureCategory.RATE_LIMIT, signal is not False,
                max(5.0, retry_after or 0.0),
            )
        if code == 503:
            return _result(StartupFailureCategory.CAPACITY, signal is not False, 10.0)
        # _create_sandbox() emits generic SandboxException for these statuses;
        # recover the documented template/auth distinction before the 4xx
        # fallback so callers can pick the right recovery action.
        if code == 404:
            return _result(StartupFailureCategory.TEMPLATE, False, 0.0)
        if code in (401, 403):
            return _result(StartupFailureCategory.AUTH, False, 0.0)
        if signal is False:
            category = (StartupFailureCategory.CONFIG if 400 <= code < 500
                        else StartupFailureCategory.UNKNOWN)
            return _result(category, False, 0.0)
        if code in _RETRYABLE_STATUS_CODES or signal is True:
            return _result(StartupFailureCategory.NETWORK, True, 2.0)
        if 400 <= code < 500:
            return _result(StartupFailureCategory.CONFIG, False, 0.0)
        # Arbitrary 5xx (e.g. 500) is not replayable: the write may have landed.
        return _result(StartupFailureCategory.UNKNOWN, False, 0.0)

    # Connection-establishment failures happen before the POST lands, so
    # replaying is safe. Response-phase timeouts are classified but not replayed.
    if _CONNECT_ERRORS and isinstance(exc, _CONNECT_ERRORS):
        return _result(StartupFailureCategory.NETWORK, True, 2.0)
    if _RESPONSE_TIMEOUT_ERRORS and isinstance(exc, _RESPONSE_TIMEOUT_ERRORS):
        return _result(StartupFailureCategory.NETWORK, False, 0.0)
    if _OTHER_TRANSPORT_ERRORS and isinstance(exc, _OTHER_TRANSPORT_ERRORS):
        return _result(StartupFailureCategory.NETWORK, False, 0.0)

    return _result(StartupFailureCategory.UNKNOWN, False, 0.0)


def start_sandbox_with_classification(
    template: str,
    *,
    max_retries: int = DEFAULT_STARTUP_MAX_RETRIES,
    **opts: Unpack[ApiParams],
) -> Sandbox:
    """Create a sandbox with failure classification and bounded retry backoff.

    The first attempt always runs; ``max_retries`` counts only subsequent
    attempts, matching :func:`e2b.connection_config.ConnectionConfig` semantics
    where zero disables retries rather than disabling creation.

    :param template: Sandbox template name or ID.
    :param max_retries: Retries after the initial attempt. Defaults to
        ``DEFAULT_STARTUP_MAX_RETRIES``; zero performs exactly one attempt.
    :param opts: Connection and create options from :class:`ApiParams`, e.g.
        ``api_key``, ``region`` or ``timeout``.
    :return: A running :class:`~e2b.Sandbox` created via ``Sandbox.create()``.
    :raises Exception: The original exception when it is non-retryable or when
        the retry budget is exhausted.
    """
    import time

    from e2b import Sandbox

    if max_retries < 0:
        raise ValueError("max_retries must be non-negative")

    for attempt in range(max_retries + 1):
        try:
            return Sandbox.create(template=template, **opts)
        except Exception as exc:
            result = classify_startup_failure(exc)
            print(
                f"[Startup] Attempt {attempt + 1}/{max_retries + 1} failed: "
                f"category={result.category.value}, "
                f"should_retry={result.should_retry}, error={exc}"
            )
            if not result.should_retry or attempt >= max_retries:
                raise
            time.sleep(result.backoff_seconds * (2**attempt))

    # Unreachable: the loop either returns or raises.
    raise AssertionError("unreachable")


async def async_start_sandbox_with_classification(
    template: str,
    *,
    max_retries: int = DEFAULT_STARTUP_MAX_RETRIES,
    **opts: Unpack[ApiParams],
) -> AsyncSandbox:
    """Async counterpart of :func:`start_sandbox_with_classification`.

    Uses ``AsyncSandbox.create()`` and ``asyncio.sleep`` so a retry backoff
    never blocks the event loop. Classification and retry rules are shared
    with the synchronous helper.

    :param template: Sandbox template name or ID.
    :param max_retries: Retries after the initial attempt. Zero performs
        exactly one attempt.
    :param opts: Connection and create options from :class:`ApiParams`.
    :return: A running :class:`~e2b.AsyncSandbox`.
    :raises Exception: The original exception when it is non-retryable or when
        the retry budget is exhausted.
    """
    import asyncio

    from e2b import AsyncSandbox

    if max_retries < 0:
        raise ValueError("max_retries must be non-negative")

    for attempt in range(max_retries + 1):
        try:
            return await AsyncSandbox.create(template=template, **opts)
        except Exception as exc:
            result = classify_startup_failure(exc)
            if not result.should_retry or attempt >= max_retries:
                raise
            await asyncio.sleep(result.backoff_seconds * (2**attempt))

    raise AssertionError("unreachable")


__all__ = [
    "DEFAULT_STARTUP_MAX_RETRIES",
    "StartupFailureCategory",
    "StartupFailureResult",
    "async_start_sandbox_with_classification",
    "classify_startup_failure",
    "start_sandbox_with_classification",
]
