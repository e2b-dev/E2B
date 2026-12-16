import httpx

from e2b.connection_config import ConnectionConfig
from e2b_code_interpreter.code_interpreter_sync import Sandbox
from e2b_code_interpreter.code_interpreter_async import AsyncSandbox


class _CapturingClient:
    def __init__(self, captured):
        self._captured = captured

    def _response(self, method, url, headers, payload=None):
        self._captured.append(headers)
        return httpx.Response(
            200,
            request=httpx.Request(method, url),
            json=payload if payload is not None else {},
        )

    def post(self, url, headers=None, json=None, timeout=None):
        payload = (
            {"id": "ctx_1", "language": "python", "cwd": "/home/user"}
            if url.endswith("/contexts")
            else {}
        )
        return self._response("POST", url, headers, payload)

    def delete(self, url, headers=None, timeout=None):
        return self._response("DELETE", url, headers)

    def get(self, url, headers=None, timeout=None):
        return self._response(
            "GET",
            url,
            headers,
            [{"id": "ctx_1", "language": "python", "cwd": "/home/user"}],
        )


class _AsyncCapturingClient(_CapturingClient):
    async def post(self, url, headers=None, json=None, timeout=None):
        payload = (
            {"id": "ctx_1", "language": "python", "cwd": "/home/user"}
            if url.endswith("/contexts")
            else {}
        )
        return self._response("POST", url, headers, payload)

    async def delete(self, url, headers=None, timeout=None):
        return self._response("DELETE", url, headers)

    async def get(self, url, headers=None, timeout=None):
        return self._response(
            "GET",
            url,
            headers,
            [{"id": "ctx_1", "language": "python", "cwd": "/home/user"}],
        )


def _sandbox(cls, client):
    class _Fake(cls):
        @property
        def connection_config(self):
            return ConnectionConfig(api_key="x", domain="e2b.app")

        @property
        def sandbox_id(self):
            return "sbx_1"

        @property
        def _envd_access_token(self):
            return "envd-token"

        @property
        def traffic_access_token(self):
            return "traffic-token"

        @property
        def _jupyter_url(self):
            return "https://sandbox.e2b.app"

        @property
        def _client(self):
            return client

    return _Fake.__new__(_Fake)


def _assert_headers(captured):
    assert len(captured) == 4
    for headers in captured:
        assert headers["X-Access-Token"] == "envd-token"
        assert headers["E2B-Traffic-Access-Token"] == "traffic-token"
        assert headers["E2b-Sandbox-Id"] == "sbx_1"
        assert headers["E2b-Sandbox-Port"] == "49999"


def test_sync_context_requests_include_auth_headers():
    captured = []
    sandbox = _sandbox(Sandbox, _CapturingClient(captured))

    sandbox.create_code_context()
    sandbox.list_code_contexts()
    sandbox.remove_code_context("ctx_1")
    sandbox.restart_code_context("ctx_1")

    _assert_headers(captured)


async def test_async_context_requests_include_auth_headers():
    captured = []
    sandbox = _sandbox(AsyncSandbox, _AsyncCapturingClient(captured))

    await sandbox.create_code_context()
    await sandbox.list_code_contexts()
    await sandbox.remove_code_context("ctx_1")
    await sandbox.restart_code_context("ctx_1")

    _assert_headers(captured)
