import httpx
import pytest
from contextlib import contextmanager, asynccontextmanager

from e2b.connection_config import ConnectionConfig
from e2b_code_interpreter import AsyncSandbox, Sandbox


@pytest.mark.parametrize("async_client", [False, True])
async def test_create_code_context_zero_request_timeout_disables_timeout(
    monkeypatch, async_client
):
    await check_create_code_context_timeout(monkeypatch, async_client, 0, None)


@pytest.mark.parametrize("async_client", [False, True])
async def test_create_code_context_request_timeout_overrides_config_default(
    monkeypatch, async_client
):
    await check_create_code_context_timeout(monkeypatch, async_client, 2.5, 2.5)


@pytest.mark.parametrize("async_client", [False, True])
async def test_create_code_context_uses_config_request_timeout_by_default(
    monkeypatch, async_client
):
    await check_create_code_context_timeout(monkeypatch, async_client, None, 60)


async def check_create_code_context_timeout(
    monkeypatch, async_client, timeout, expected
):
    observed = []

    def respond(_client, *args, **kwargs):
        observed.append(kwargs["timeout"])
        return httpx.Response(
            200, json={"id": "ctx", "language": "python", "cwd": "/home/user"}
        )

    async def async_respond(*args, **kwargs):
        return respond(*args, **kwargs)

    monkeypatch.setattr(httpx.Client, "post", respond)
    monkeypatch.setattr(httpx.AsyncClient, "post", async_respond)
    cls = AsyncSandbox if async_client else Sandbox
    sandbox = cls(
        sandbox_id="test",
        sandbox_domain="example.com",
        envd_version="0.2.0",
        envd_access_token=None,
        connection_config=ConnectionConfig(request_timeout=60),
    )
    if async_client:
        context = await sandbox.create_code_context(request_timeout=timeout)
    else:
        context = sandbox.create_code_context(request_timeout=timeout)
    assert context.id == "ctx"
    assert observed == [expected]


@pytest.mark.parametrize("async_client", [False, True])
async def test_run_code_zero_request_timeout_disables_connect_timeout(
    monkeypatch, async_client
):
    await check_run_code_timeout(monkeypatch, async_client, 0, None)


@pytest.mark.parametrize("async_client", [False, True])
async def test_run_code_request_timeout_overrides_config_default(
    monkeypatch, async_client
):
    await check_run_code_timeout(monkeypatch, async_client, 2.5, 2.5)


@pytest.mark.parametrize("async_client", [False, True])
async def test_run_code_uses_config_request_timeout_by_default(
    monkeypatch, async_client
):
    await check_run_code_timeout(monkeypatch, async_client, None, 60)


async def check_run_code_timeout(monkeypatch, async_client, timeout, expected):
    observed = []

    @contextmanager
    def stream(_client, *args, **kwargs):
        observed.append(kwargs["timeout"].connect)
        yield httpx.Response(
            200, text='{"type":"number_of_executions","execution_count":1}\n'
        )

    @asynccontextmanager
    async def async_stream(*args, **kwargs):
        with stream(*args, **kwargs) as response:
            yield response

    monkeypatch.setattr(httpx.Client, "stream", stream)
    monkeypatch.setattr(httpx.AsyncClient, "stream", async_stream)
    cls = AsyncSandbox if async_client else Sandbox
    sandbox = cls(
        sandbox_id="test",
        sandbox_domain="example.com",
        envd_version="0.2.0",
        envd_access_token=None,
        connection_config=ConnectionConfig(request_timeout=60),
    )
    if async_client:
        result = await sandbox.run_code("1", request_timeout=timeout)
    else:
        result = sandbox.run_code("1", request_timeout=timeout)
    assert result.execution_count == 1
    assert observed == [expected]
