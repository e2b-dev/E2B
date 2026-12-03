"""Stand in for single generated API operations in tests, keyed by the
operation's name (e.g. ``post_v2_sandboxes``). The mock gets the keyword
arguments the SDK passes and returns the :class:`e2b.api.http.Response`
(or a stand-in with ``status_code``/``parsed``) the call should produce."""

import inspect
from typing import Any

from e2b.api import http


def _name(operation: Any) -> str:
    name = getattr(operation, "__name__", None)
    if name is None and hasattr(operation, "_extract_mock_name"):
        # Operations of a mocked API client.
        name = operation._extract_mock_name().rsplit(".", 1)[-1]
    return name or ""


def patch_operation(monkeypatch, name: str, mock: Any) -> Any:
    call, acall = http._call, http._acall

    def fake_call(operation, kwargs):
        if _name(operation) == name:
            return mock(**kwargs)
        return call(operation, kwargs)

    async def fake_acall(operation, kwargs):
        if _name(operation) == name:
            result = mock(**kwargs)
            return await result if inspect.isawaitable(result) else result
        return await acall(operation, kwargs)

    monkeypatch.setattr(http, "_call", fake_call)
    monkeypatch.setattr(http, "_acall", fake_acall)
    return mock
