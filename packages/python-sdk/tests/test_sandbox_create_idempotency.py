from typing import List, Optional, cast

import pytest

from control_plane_mock import ControlPlaneMock, mock_control_plane
from e2b.client import E2B
from e2b.exceptions import InvalidArgumentException
from e2b.sandbox_async import sandbox_api as async_sandbox_api
from e2b.sandbox_async.main import AsyncSandbox
from e2b.sandbox_sync import sandbox_api as sync_sandbox_api
from e2b.sandbox_sync.main import Sandbox


def _mock_create(monkeypatch) -> ControlPlaneMock:
    # The internal `_create_sandbox` calls below pass no API key of their own.
    monkeypatch.setenv("E2B_API_KEY", "test-api-key")
    return mock_control_plane(monkeypatch)


def _idempotency_keys(mock: ControlPlaneMock) -> List[Optional[str]]:
    """The Idempotency-Key header of each create request, `None` when absent."""
    return [r.headers.get("Idempotency-Key") for r in mock.requests]


@pytest.mark.parametrize("key", ["a" * 255, "123e4567-e89b-12d3-a456-426614174000"])
def test_sync_create_accepts_valid_idempotency_keys(monkeypatch, key):
    mock = _mock_create(monkeypatch)

    Sandbox.create("base", api_key="test-api-key", debug=False, idempotency_key=key)

    assert _idempotency_keys(mock) == [key]


@pytest.mark.parametrize(
    ("key", "message"),
    [
        ("", "Invalid idempotency_key: expected 1-255 characters, got 0."),
        (
            "a" * 256,
            "Invalid idempotency_key: expected 1-255 characters, got 256.",
        ),
        (
            "ABC",
            "Invalid idempotency_key: only lowercase letters, digits and hyphens are allowed.",
        ),
        (
            "abc_1",
            "Invalid idempotency_key: only lowercase letters, digits and hyphens are allowed.",
        ),
        (
            " abc ",
            "Invalid idempotency_key: only lowercase letters, digits and hyphens are allowed.",
        ),
        (
            "界",
            "Invalid idempotency_key: only lowercase letters, digits and hyphens are allowed.",
        ),
        (
            cast(str, 123),
            "Invalid idempotency_key: expected a string, got int.",
        ),
    ],
    ids=[
        "empty",
        "too-long",
        "uppercase",
        "underscore",
        "whitespace",
        "unicode",
        "non-string",
    ],
)
def test_sync_create_rejects_invalid_idempotency_keys_before_request(
    monkeypatch, key, message
):
    mock = _mock_create(monkeypatch)

    with pytest.raises(InvalidArgumentException) as error:
        Sandbox.create("base", api_key="test-api-key", debug=False, idempotency_key=key)

    assert str(error.value) == message
    assert mock.requests == []


def test_sync_create_sends_configured_idempotency_key(monkeypatch):
    mock = _mock_create(monkeypatch)

    sync_sandbox_api.SandboxApi._create_sandbox(
        "base", None, None, None, None, None, idempotency_key="abc123"
    )

    assert _idempotency_keys(mock) == ["abc123"]


def test_sync_client_create_sends_per_call_idempotency_key(monkeypatch):
    mock = _mock_create(monkeypatch)

    E2B(api_key="test-api-key").Sandbox.create("base", idempotency_key="abc123")

    assert _idempotency_keys(mock) == ["abc123"]


@pytest.mark.parametrize("key", ["a" * 255, "123e4567-e89b-12d3-a456-426614174000"])
@pytest.mark.asyncio
async def test_async_create_accepts_valid_idempotency_keys(monkeypatch, key):
    mock = _mock_create(monkeypatch)

    await AsyncSandbox.create(
        "base", api_key="test-api-key", debug=False, idempotency_key=key
    )

    assert _idempotency_keys(mock) == [key]


@pytest.mark.parametrize(
    ("key", "message"),
    [
        ("", "Invalid idempotency_key: expected 1-255 characters, got 0."),
        (
            "a" * 256,
            "Invalid idempotency_key: expected 1-255 characters, got 256.",
        ),
        (
            "ABC",
            "Invalid idempotency_key: only lowercase letters, digits and hyphens are allowed.",
        ),
        (
            "abc_1",
            "Invalid idempotency_key: only lowercase letters, digits and hyphens are allowed.",
        ),
        (
            " abc ",
            "Invalid idempotency_key: only lowercase letters, digits and hyphens are allowed.",
        ),
        (
            "界",
            "Invalid idempotency_key: only lowercase letters, digits and hyphens are allowed.",
        ),
        (
            cast(str, 123),
            "Invalid idempotency_key: expected a string, got int.",
        ),
    ],
    ids=[
        "empty",
        "too-long",
        "uppercase",
        "underscore",
        "whitespace",
        "unicode",
        "non-string",
    ],
)
@pytest.mark.asyncio
async def test_async_create_rejects_invalid_idempotency_keys_before_request(
    monkeypatch, key, message
):
    mock = _mock_create(monkeypatch)

    with pytest.raises(InvalidArgumentException) as error:
        await AsyncSandbox.create(
            "base", api_key="test-api-key", debug=False, idempotency_key=key
        )

    assert str(error.value) == message
    assert mock.requests == []


@pytest.mark.asyncio
async def test_async_create_sends_configured_idempotency_key(monkeypatch):
    mock = _mock_create(monkeypatch)

    await async_sandbox_api.SandboxApi._create_sandbox(
        "base", None, None, None, None, None, idempotency_key="abc123"
    )

    assert _idempotency_keys(mock) == ["abc123"]


@pytest.mark.asyncio
async def test_async_client_create_sends_per_call_idempotency_key(monkeypatch):
    mock = _mock_create(monkeypatch)

    await E2B(api_key="test-api-key").AsyncSandbox.create(
        "base", idempotency_key="abc123"
    )

    assert _idempotency_keys(mock) == ["abc123"]


def test_sync_create_does_not_send_idempotency_key_when_unset(monkeypatch):
    mock = _mock_create(monkeypatch)

    sync_sandbox_api.SandboxApi._create_sandbox("base", None, None, None, None, None)

    assert _idempotency_keys(mock) == [None]


@pytest.mark.asyncio
async def test_async_create_does_not_send_idempotency_key_when_unset(monkeypatch):
    mock = _mock_create(monkeypatch)

    await async_sandbox_api.SandboxApi._create_sandbox(
        "base", None, None, None, None, None
    )

    assert _idempotency_keys(mock) == [None]
