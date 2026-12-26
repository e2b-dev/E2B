import httpx
import pytest
from contextlib import contextmanager, asynccontextmanager

from e2b.connection_config import ConnectionConfig
from e2b_code_interpreter import AsyncSandbox, Sandbox


@pytest.mark.parametrize("timeout,expected", [(0, None), (2.5, 2.5), (None, 60)])
@pytest.mark.parametrize("async_client", [False, True])
async def test_context_request_timeout(monkeypatch, timeout, expected, async_client):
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


@pytest.mark.parametrize("timeout,expected", [(0, None), (2.5, 2.5), (None, 60)])
@pytest.mark.parametrize("async_client", [False, True])
async def test_run_code_request_timeout(monkeypatch, timeout, expected, async_client):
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
