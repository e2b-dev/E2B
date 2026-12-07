"""A mocked E2B control-plane API for unit tests of the sandbox calls.

Serves every sandbox and snapshot REST call from an ``httpx.MockTransport``
and records the requests, so tests assert on the bytes that would go on the
wire rather than on the client library that produced them.
"""

import json
import re
from typing import Any, Callable, Dict, List, Optional, Tuple, Union

import httpx

import e2b.sandbox_async.paginator as async_paginator
import e2b.sandbox_async.sandbox_api as async_sandbox_api
import e2b.sandbox_sync.paginator as sync_paginator
import e2b.sandbox_sync.sandbox_api as sync_sandbox_api
from e2b.api import ApiClient, AsyncApiClient

SANDBOX_ID = "sbx-test"

CREATED_SANDBOX: Dict[str, Any] = {
    "clientID": "client-id",
    "envdVersion": "0.2.4",
    "sandboxID": SANDBOX_ID,
    "templateID": "template-id",
}

Reply = Union[httpx.Response, Tuple[int, Any]]
Handler = Callable[[httpx.Request], Optional[Reply]]

# (method, path pattern) -> default reply, first match wins.
_DEFAULT_REPLIES: List[Tuple[str, str, Tuple[int, Any]]] = [
    ("POST", r"/v2/sandboxes", (201, CREATED_SANDBOX)),
    ("POST", r"/v2/sandboxes/[^/]+/connect", (201, CREATED_SANDBOX)),
    ("POST", r"/sandboxes/[^/]+/fork", (201, [])),
    ("POST", r"/sandboxes/[^/]+/snapshots", (201, {"snapshotID": "snap", "names": []})),
    ("GET", r"/v2/sandboxes", (200, [])),
    ("GET", r"/snapshots", (200, [])),
    ("GET", r"/sandboxes/[^/]+/metrics", (200, [])),
]


class ControlPlaneMock:
    def __init__(self, handler: Optional[Handler] = None):
        self.requests: List[httpx.Request] = []
        self._handler = handler

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        reply = self._handler(request) if self._handler else None
        if reply is None:
            reply = next(
                (
                    default
                    for method, pattern, default in _DEFAULT_REPLIES
                    if request.method == method
                    and re.fullmatch(pattern, request.url.path)
                ),
                (204, None),
            )
        if isinstance(reply, httpx.Response):
            return reply
        status, body = reply
        if body is None:
            return httpx.Response(status)
        return httpx.Response(status, json=body)

    def bodies(self, path: Optional[str] = None) -> List[Any]:
        """JSON bodies of the recorded requests, optionally only for ``path``."""
        return [
            json.loads(r.content) if r.content else None
            for r in self.requests
            if path is None or re.fullmatch(path, r.url.path)
        ]

    def body(self, path: Optional[str] = None) -> Any:
        """The JSON body of the only recorded request (for ``path``)."""
        bodies = self.bodies(path)
        assert len(bodies) == 1, f"expected one request, got {len(bodies)}"
        return bodies[0]


def mock_control_plane(
    monkeypatch, handler: Optional[Handler] = None
) -> ControlPlaneMock:
    """Route the sandbox and snapshot calls of ``Sandbox`` and
    ``AsyncSandbox`` to a :class:`ControlPlaneMock`. ``handler`` may answer a
    request with an ``httpx.Response`` or a ``(status, json)`` tuple, or return
    ``None`` to fall back to a plausible default reply."""
    mock = ControlPlaneMock(handler)
    transport = httpx.MockTransport(mock)

    def sync_client(config, **kwargs):
        return ApiClient(config, transport=transport, **kwargs)

    def async_client(config, **kwargs):
        return AsyncApiClient(config, transport=transport, **kwargs)

    for module in (sync_sandbox_api, sync_paginator):
        monkeypatch.setattr(module, "get_api_client", sync_client)
    for module in (async_sandbox_api, async_paginator):
        monkeypatch.setattr(module, "get_api_client", async_client)
    return mock
