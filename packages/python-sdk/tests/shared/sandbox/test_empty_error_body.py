import httpx
import pytest

import e2b.sandbox_async.sandbox_api as async_sandbox_api
import e2b.sandbox_sync.sandbox_api as sync_sandbox_api
from e2b import AsyncSandbox, Sandbox
from e2b.api import ApiClient, AsyncApiClient
from e2b.exceptions import SandboxNotFoundException


@pytest.fixture
def empty_error_api(monkeypatch):
    """Answer every REST call with an error status and no body, as a proxy might."""

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/pause"):
            return httpx.Response(409)
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    monkeypatch.setattr(
        sync_sandbox_api,
        "get_api_client",
        lambda config, **kwargs: ApiClient(config, transport=transport, **kwargs),
    )
    monkeypatch.setattr(
        async_sandbox_api,
        "get_api_client",
        lambda config, **kwargs: AsyncApiClient(config, transport=transport, **kwargs),
    )


def test_kill_returns_false_for_a_404_without_a_body(empty_error_api, test_api_key):
    assert Sandbox.kill("missing", api_key=test_api_key) is False


def test_get_info_raises_not_found_for_a_404_without_a_body(
    empty_error_api, test_api_key
):
    with pytest.raises(SandboxNotFoundException):
        Sandbox.get_info("missing", api_key=test_api_key)


def test_pause_returns_false_for_a_409_without_a_body(empty_error_api, test_api_key):
    assert Sandbox.pause("paused", api_key=test_api_key) is False


@pytest.mark.asyncio
async def test_async_kill_returns_false_for_a_404_without_a_body(
    empty_error_api, test_api_key
):
    assert await AsyncSandbox.kill("missing", api_key=test_api_key) is False


@pytest.mark.asyncio
async def test_async_get_info_raises_not_found_for_a_404_without_a_body(
    empty_error_api, test_api_key
):
    with pytest.raises(SandboxNotFoundException):
        await AsyncSandbox.get_info("missing", api_key=test_api_key)


@pytest.mark.asyncio
async def test_async_pause_returns_false_for_a_409_without_a_body(
    empty_error_api, test_api_key
):
    assert await AsyncSandbox.pause("paused", api_key=test_api_key) is False
