"""pyqwest transports that serve requests from an httpx-style handler, so tests
can assert on ``httpx.Request`` objects and answer with ``httpx.Response``."""

import inspect
from typing import Any, Callable

import httpx
import pyqwest


def _request(method: str, url: str, headers: Any, content: bytes) -> httpx.Request:
    return httpx.Request(method, url, headers=list(headers.items()), content=content)


def _headers(response: httpx.Response) -> pyqwest.Headers:
    return pyqwest.Headers(response.headers.multi_items())


class SyncHandlerTransport(pyqwest.SyncTransport):
    def __init__(self, handler: Callable[[httpx.Request], Any]):
        self.handler = handler

    def execute_sync(self, request: pyqwest.SyncRequest) -> pyqwest.SyncResponse:
        content = request.content
        if not isinstance(content, bytes):
            content = b"".join(content)
        response = self.handler(
            _request(request.method, request.url, request.headers, content)
        )
        return pyqwest.SyncResponse(
            status=response.status_code,
            headers=_headers(response),
            content=response.read(),
        )


class AsyncHandlerTransport(pyqwest.Transport):
    """Takes sync or async handlers, like ``httpx.MockTransport``."""

    def __init__(self, handler: Callable[[httpx.Request], Any]):
        self.handler = handler

    async def execute(self, request: pyqwest.Request) -> pyqwest.Response:
        content = request.content
        if not isinstance(content, bytes):
            content = b"".join([chunk async for chunk in content])
        response = self.handler(
            _request(request.method, request.url, request.headers, content)
        )
        if inspect.isawaitable(response):
            response = await response
        body = await response.aread()

        async def chunks():
            yield body

        return pyqwest.Response(
            status=response.status_code, headers=_headers(response), content=chunks()
        )


def recording(handler, requests: list):
    """Wrap ``handler`` to append each request to ``requests``."""

    def record(request: httpx.Request):
        requests.append(request)
        return handler(request)

    return record
