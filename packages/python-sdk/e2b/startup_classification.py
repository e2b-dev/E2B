"""
Sandbox Startup Failure Classification Helper

This module provides utilities to classify and handle sandbox startup failures
in the E2B Python SDK. It categorizes failures into actionable buckets so
applications can decide whether to retry with backoff, switch templates, or
fail fast with a clear error message.

Failure categories:
    - NETWORK: Transient network issue — retry with backoff.
    - RATE_LIMIT: API rate limit (429) — retry with longer backoff.
    - CAPACITY: Service busy (503) — retry or switch region.
    - TEMPLATE: Bad or missing template — do not retry, fix configuration.
    - AUTH: Auth failure — do not retry, fix credentials.
    - CONFIG: Invalid arguments — do not retry, fix call.
    - UNKNOWN: Unclassified — log and optionally retry once.
"""

from __future__ import annotations

from enum import Enum
from typing import Optional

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


class StartupFailureCategory(str, Enum):
    """High-level bucket for sandbox startup failures."""

    NETWORK = "network"          # transient network, DNS, TLS
    RATE_LIMIT = "rate_limit"    # HTTP 429
    CAPACITY = "capacity"        # HTTP 503 service busy
    TEMPLATE = "template"        # bad/missing template
    AUTH = "auth"                # bad API key / permissions
    CONFIG = "config"            # invalid args (timeout, region, etc.)
    UNKNOWN = "unknown"          # couldn't classify


# Sub-classifier dict maps exception types → (category, should_retry, backoff_hint_s)
_CLASSIFIER: dict[type, tuple[StartupFailureCategory, bool, float]] = {
    RateLimitException: (StartupFailureCategory.RATE_LIMIT, True, 5.0),
    ServiceBusyException: (StartupFailureCategory.CAPACITY, True, 10.0),
    TemplateNotFoundException: (StartupFailureCategory.TEMPLATE, False, 0.0),
    TemplateException: (StartupFailureCategory.TEMPLATE, False, 0.0),
    AuthenticationException: (StartupFailureCategory.AUTH, False, 0.0),
    InvalidArgumentException: (StartupFailureCategory.CONFIG, False, 0.0),
    SandboxNotFoundException: (StartupFailureCategory.NETWORK, True, 1.0),
    SandboxNotRunningException: (StartupFailureCategory.NETWORK, True, 1.0),
    SandboxUnreachableException: (StartupFailureCategory.NETWORK, True, 1.0),
    TimeoutException: (StartupFailureCategory.NETWORK, True, 2.0),
}


def classify_startup_failure(exc: Exception) -> tuple[StartupFailureCategory, bool, float]:
    """
    Classify an exception raised during sandbox.start().

    Returns a tuple of (category, should_retry, suggested_backoff_seconds).
    """
    # Walk the MRO to catch subclasses correctly
    for exc_type, classification in _CLASSIFIER.items():
        if isinstance(exc, exc_type):
            return classification

    # Inspect generic SandboxException by status_code
    if isinstance(exc, SandboxException) and exc.status_code is not None:
        code = exc.status_code
        if code == 429:
            return (StartupFailureCategory.RATE_LIMIT, True, 5.0)
        if code == 503:
            return (StartupFailureCategory.CAPACITY, True, 10.0)
        if 500 <= code < 600:
            return (StartupFailureCategory.NETWORK, True, 2.0)
        if 400 <= code < 500:
            # Most 4xx during start are misconfiguration
            return (StartupFailureCategory.CONFIG, False, 0.0)

    # Network-level errors (requests, urllib)
    msg = str(exc).lower()
    if any(k in msg for k in ("timeout", "connection", "network", "dns", "reset", "refused")):
        return (StartupFailureCategory.NETWORK, True, 2.0)

    return (StartupFailureCategory.UNKNOWN, False, 0.0)


def start_sandbox_with_classification(
    template: str,
    api_key: Optional[str] = None,
    region: Optional[str] = None,
    max_retries: int = 3,
    **start_kwargs,
):
    """
    Wrapper around sandbox.start that uses classify_startup_failure to decide
    whether to retry and with what backoff.

    Example:
        sandbox = start_sandbox_with_classification(
            template="my-template",
            max_retries=5,
        )
    """
    from e2b import Sandbox

    import time

    attempt = 0
    last_exc: Optional[Exception] = None

    while attempt < max_retries:
        attempt += 1
        try:
            kwargs = dict(start_kwargs)
            if api_key is not None:
                kwargs["api_key"] = api_key
            sandbox = Sandbox(template=template, **kwargs) if region is None else Sandbox(template=template, region=region, **kwargs)
            return sandbox
        except Exception as exc:
            last_exc = exc
            category, should_retry, backoff = classify_startup_failure(exc)
            print(
                f"[Startup] Attempt {attempt}/{max_retries} failed. "
                f"category={category.value}, should_retry={should_retry}, "
                f"error={exc}"
            )
            if not should_retry or attempt >= max_retries:
                raise
            # Exponential backoff
            time.sleep(backoff * (2 ** (attempt - 1)))

    assert last_exc is not None
    raise last_exc


__all__ = [
    "StartupFailureCategory",
    "classify_startup_failure",
    "start_sandbox_with_classification",
]
