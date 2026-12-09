"""The sandbox control-plane calls go through the Fern-generated client
(e2b/api/fern). These pin the behaviour the SDK keeps on top of it: its own
headers, no retries from the generated client, the SDK's exception types and
transport failures surfacing as the transport raised them."""

import httpx
import pytest

from control_plane_mock import SANDBOX_ID, mock_control_plane
from e2b import (
    AsyncSandbox,
    Sandbox,
    SandboxException,
    SandboxNotFoundException,
)
from e2b.exceptions import ServiceBusyException


def test_requests_carry_only_the_sdk_headers(monkeypatch, test_api_key):
    mock = mock_control_plane(monkeypatch)

    Sandbox.kill(SANDBOX_ID, api_key=test_api_key)

    headers = mock.requests[0].headers
    assert headers["x-api-key"] == test_api_key
    assert headers["lang"] == "python"
    assert [name for name in headers if name.startswith("x-fern")] == []


async def test_async_requests_carry_only_the_sdk_headers(monkeypatch, test_api_key):
    mock = mock_control_plane(monkeypatch)

    await AsyncSandbox.kill(SANDBOX_ID, api_key=test_api_key)

    headers = mock.requests[0].headers
    assert headers["x-api-key"] == test_api_key
    assert [name for name in headers if name.startswith("x-fern")] == []


@pytest.mark.parametrize(
    "status, exception",
    [(500, SandboxException), (503, ServiceBusyException)],
)
def test_error_responses_are_not_retried(monkeypatch, test_api_key, status, exception):
    mock = mock_control_plane(
        monkeypatch, lambda _: (status, {"code": status, "message": "upstream"})
    )

    with pytest.raises(exception, match="upstream"):
        Sandbox.get_info(SANDBOX_ID, api_key=test_api_key)

    assert len(mock.requests) == 1


async def test_async_error_responses_are_not_retried(monkeypatch, test_api_key):
    mock = mock_control_plane(
        monkeypatch, lambda _: (500, {"code": 500, "message": "upstream"})
    )

    with pytest.raises(SandboxException, match="upstream") as exc:
        await AsyncSandbox.get_info(SANDBOX_ID, api_key=test_api_key)

    assert exc.value.status_code == 500
    assert len(mock.requests) == 1


def test_not_found_without_a_body_maps_to_sandbox_not_found(monkeypatch, test_api_key):
    # Proxies can answer with a status and no body, so the not-found check
    # must not depend on parsing one.
    mock_control_plane(monkeypatch, lambda _: httpx.Response(404))

    with pytest.raises(SandboxNotFoundException):
        Sandbox.get_info(SANDBOX_ID, api_key=test_api_key)


def test_non_json_error_body_reaches_the_message(monkeypatch, test_api_key):
    mock_control_plane(
        monkeypatch,
        lambda _: httpx.Response(
            502, text="upstream exploded", headers={"Content-Type": "text/plain"}
        ),
    )

    with pytest.raises(SandboxException, match="upstream exploded") as exc:
        Sandbox.set_timeout(SANDBOX_ID, 60, api_key=test_api_key)

    assert exc.value.status_code == 502


def test_transport_failure_propagates_unwrapped(monkeypatch, test_api_key):
    def fail(request: httpx.Request):
        raise httpx.ConnectError("refused", request=request)

    mock = mock_control_plane(monkeypatch, fail)

    with pytest.raises(httpx.ConnectError):
        Sandbox.kill(SANDBOX_ID, api_key=test_api_key)

    assert len(mock.requests) == 1


async def test_async_transport_failure_propagates_unwrapped(monkeypatch, test_api_key):
    def fail(request: httpx.Request):
        raise httpx.ConnectError("refused", request=request)

    mock_control_plane(monkeypatch, fail)

    with pytest.raises(httpx.ConnectError):
        await AsyncSandbox.kill(SANDBOX_ID, api_key=test_api_key)


def test_list_follows_the_next_token_header(monkeypatch, test_api_key):
    listed = {
        "clientID": "client-id",
        "cpuCount": 2,
        "diskSizeMB": 512,
        "endAt": "2026-01-01T01:00:00Z",
        "envdVersion": "0.2.4",
        "expiresAt": None,
        "memoryMB": 512,
        "pausedRetentionSeconds": None,
        "sandboxID": SANDBOX_ID,
        "startedAt": "2026-01-01T00:00:00Z",
        "state": "running",
        "templateID": "template-id",
    }

    def reply(request: httpx.Request):
        if request.url.params.get("nextToken") == "page-2":
            return httpx.Response(200, json=[])
        return httpx.Response(200, json=[listed], headers={"x-next-token": "page-2"})

    mock = mock_control_plane(monkeypatch, reply)
    paginator = Sandbox.list(api_key=test_api_key, limit=1)

    first = paginator.next_items()
    assert [s.sandbox_id for s in first] == [SANDBOX_ID]
    assert first[0].state == "running"
    assert paginator.has_next

    assert paginator.next_items() == []
    assert not paginator.has_next
    assert [r.url.params.get("limit") for r in mock.requests] == ["1", "1"]
