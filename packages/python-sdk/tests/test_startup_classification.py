"""Tests for sandbox startup failure classification and bounded retries."""

import asyncio

import httpx
import pytest

from e2b import (
    AsyncSandbox,
    Sandbox,
    StartupFailureCategory,
    StartupFailureResult,
    async_start_sandbox_with_classification,
    classify_startup_failure,
    start_sandbox_with_classification,
)
from e2b.exceptions import (
    AuthenticationException,
    InvalidArgumentException,
    RateLimitException,
    SandboxException,
    TemplateNotFoundException,
)


class _StatusError(SandboxException):
    def __init__(self, status_code, headers=None):
        super().__init__(f"status {status_code}")
        self.status_code = status_code
        self.headers = headers or {}


def test_result_is_a_frozen_dataclass():
    result = classify_startup_failure(AuthenticationException("bad key"))
    assert isinstance(result, StartupFailureResult)
    assert result.category is StartupFailureCategory.AUTH
    assert result.should_retry is False
    with pytest.raises(Exception):
        result.category = StartupFailureCategory.NETWORK


def test_config_and_template_failures_are_not_retried():
    assert classify_startup_failure(
        InvalidArgumentException("bad timeout")
    ).category is StartupFailureCategory.CONFIG
    assert classify_startup_failure(
        TemplateNotFoundException("missing")
    ).category is StartupFailureCategory.TEMPLATE


def test_httpx_connect_timeout_is_classified_by_type_not_message():
    # str(exc) == "timed out" contains neither "timeout" nor "connection".
    result = classify_startup_failure(httpx.ConnectTimeout("timed out"))
    assert result.category is StartupFailureCategory.NETWORK
    assert result.should_retry is True


def test_read_timeout_is_never_replayed():
    # The create POST may already have landed; replaying would leak a sandbox.
    result = classify_startup_failure(httpx.ReadTimeout("timed out"))
    assert result.category is StartupFailureCategory.NETWORK
    assert result.should_retry is False


def test_should_retry_false_vetoes_503():
    result = classify_startup_failure(_StatusError(503, {"Should-Retry": "false"}))
    assert result.should_retry is False


def test_retry_after_controls_429_backoff():
    result = classify_startup_failure(_StatusError(429, {"Retry-After": "30"}))
    assert result.category is StartupFailureCategory.RATE_LIMIT
    assert result.should_retry is True
    assert result.backoff_seconds == 30.0


@pytest.mark.parametrize(
    "code, category, retryable",
    [
        (429, StartupFailureCategory.RATE_LIMIT, True),
        (503, StartupFailureCategory.CAPACITY, True),
        (502, StartupFailureCategory.NETWORK, True),
        (504, StartupFailureCategory.NETWORK, True),
        (404, StartupFailureCategory.TEMPLATE, False),
        (403, StartupFailureCategory.AUTH, False),
        (401, StartupFailureCategory.AUTH, False),
        (400, StartupFailureCategory.CONFIG, False),
        (500, StartupFailureCategory.UNKNOWN, False),
    ],
)
def test_status_code_categories(code, category, retryable):
    result = classify_startup_failure(_StatusError(code))
    assert result.category is category
    assert result.should_retry is retryable


def test_should_retry_header_allows_replay():
    result = classify_startup_failure(_StatusError(500, {"Should-Retry": "true"}))
    assert result.should_retry is True


def test_wrapper_uses_create_factory(monkeypatch):
    calls = []

    def fake_create(template, **opts):
        calls.append((template, opts))
        return "sandbox"

    monkeypatch.setattr(Sandbox, "create", staticmethod(fake_create))
    assert start_sandbox_with_classification("base", max_retries=0) == "sandbox"
    assert calls == [("base", {})]


def test_zero_retries_still_makes_initial_attempt(monkeypatch):
    def always_fail(template, **opts):
        raise httpx.ConnectTimeout("timed out")

    monkeypatch.setattr(Sandbox, "create", staticmethod(always_fail))
    monkeypatch.setattr("time.sleep", lambda _: None)
    with pytest.raises(httpx.ConnectTimeout):
        start_sandbox_with_classification("base", max_retries=0)


def test_permanent_failure_fails_fast(monkeypatch):
    attempts = []

    def always_fail(template, **opts):
        attempts.append(template)
        raise AuthenticationException("bad key")

    monkeypatch.setattr(Sandbox, "create", staticmethod(always_fail))
    with pytest.raises(AuthenticationException):
        start_sandbox_with_classification("base", max_retries=5)
    assert len(attempts) == 1


def test_backoff_and_exhaustion(monkeypatch):
    attempts = []
    delays = []

    def always_fail(template, **opts):
        attempts.append(template)
        raise httpx.ConnectTimeout("timed out")

    monkeypatch.setattr(Sandbox, "create", staticmethod(always_fail))
    monkeypatch.setattr("time.sleep", delays.append)
    with pytest.raises(httpx.ConnectTimeout):
        start_sandbox_with_classification("base", max_retries=3)
    assert len(attempts) == 4  # initial attempt + 3 retries
    assert delays == [2.0, 4.0, 8.0]


def test_success_after_one_retry(monkeypatch):
    attempts = []

    def flaky(template, **opts):
        attempts.append(template)
        if len(attempts) == 1:
            raise RateLimitException("slow down")
        return "sandbox"

    monkeypatch.setattr(Sandbox, "create", staticmethod(flaky))
    monkeypatch.setattr("time.sleep", lambda _: None)
    assert start_sandbox_with_classification("base", max_retries=3) == "sandbox"
    assert len(attempts) == 2


def test_async_helper_mirrors_sync_behavior(monkeypatch):
    attempts = []
    delays = []

    async def async_fail(template, **opts):
        attempts.append(template)
        raise httpx.ConnectTimeout("timed out")

    async def no_sleep(_):
        delays.append("slept")

    monkeypatch.setattr(AsyncSandbox, "create", staticmethod(async_fail))
    monkeypatch.setattr(asyncio, "sleep", no_sleep)
    with pytest.raises(httpx.ConnectTimeout):
        asyncio.run(async_start_sandbox_with_classification("base", max_retries=2))
    assert len(attempts) == 3
    assert len(delays) == 2
