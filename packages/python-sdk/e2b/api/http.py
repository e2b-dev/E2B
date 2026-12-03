"""The HTTP layer under the REST and volume content API calls: the httpx2
clients datamodel-codegen generates (``e2b.api.client``, ``e2b.volume.client``)
over the SDK's shared pyqwest transports, and :func:`call`/:func:`acall`, which
run their operations and return a :class:`Response`."""

import asyncio
import logging
import random
import re
import time
from collections.abc import Awaitable, Callable, Generator, Iterator, Mapping
from dataclasses import dataclass
from http import HTTPStatus
from typing import Any, Generic, Optional, Protocol, TypeVar, Union

import httpx
import httpx2
import msgspec
import msgspec.inspect as mi
import pyqwest
from msgspec import UNSET, UnsetType

from e2b.api._vendor.pyqwest_httpx2 import AsyncPyqwestTransport, PyqwestTransport
from e2b.api.client import errors as api_errors
from e2b.api.client._runtime.model_codecs import msgspec_structs as api_msgspec_codecs
from e2b.api.models import Error as ApiError
from e2b.retry import MAX_RETRY_WAIT_WITHOUT_TIMEOUT_SECONDS, retry_delay
from e2b.volume.client import errors as volume_errors
from e2b.volume.client._runtime.model_codecs import (
    msgspec_structs as volume_msgspec_codecs,
)
from e2b.volume.models import Error as VolumeError


def _unwrap(t: mi.Type) -> mi.Type:
    while isinstance(t, mi.Metadata):
        t = t.type
    return t


def _nullable(t: mi.Type) -> bool:
    t = _unwrap(t)
    return isinstance(t, mi.NoneType) or (
        isinstance(t, mi.UnionType)
        and any(isinstance(_unwrap(m), mi.NoneType) for m in t.types)
    )


_SUBMICROSECOND = re.compile(r"(\.\d{6})\d+")


def _drop_invalid_nulls(data: Any, t: mi.Type) -> Any:
    """Leave out the ``null`` values the API sends for optional fields that
    the spec does not mark nullable, so they decode as ``UNSET``, and truncate
    nanosecond timestamps to microseconds (msgspec would round them up, past
    the time the API compares against, e.g. for ``started_after``)."""
    t = _unwrap(t)
    if isinstance(data, str):
        members = t.types if isinstance(t, mi.UnionType) else (t,)
        if any(isinstance(_unwrap(m), mi.DateTimeType) for m in members):
            return _SUBMICROSECOND.sub(r"\1", data, count=1)
        return data
    if isinstance(t, mi.UnionType):
        members = [_unwrap(m) for m in t.types]
        if isinstance(data, dict):
            structs = [m for m in members if isinstance(m, mi.StructType)]
            if len(structs) > 1:
                structs = [
                    m
                    for m in structs
                    if m.tag_field is not None and data.get(m.tag_field) == m.tag
                ]
            candidates = structs or [m for m in members if isinstance(m, mi.DictType)]
        elif isinstance(data, list):
            candidates = [m for m in members if isinstance(m, mi.ListType)]
        else:
            return data
        return (
            _drop_invalid_nulls(data, candidates[0]) if len(candidates) == 1 else data
        )
    if isinstance(t, mi.StructType) and isinstance(data, dict):
        for f in t.fields:
            if f.encode_name not in data:
                continue
            value = data[f.encode_name]
            if value is None:
                if not f.required and not _nullable(f.type):
                    del data[f.encode_name]
            else:
                data[f.encode_name] = _drop_invalid_nulls(value, f.type)
        return data
    if isinstance(t, mi.ListType) and isinstance(data, list):
        return [_drop_invalid_nulls(item, t.item_type) for item in data]
    if isinstance(t, mi.DictType) and isinstance(data, dict):
        return {k: _drop_invalid_nulls(v, t.value_type) for k, v in data.items()}
    return data


_TYPE_INFO: dict[int, tuple[Any, mi.Type]] = {}


def _lenient_decode(self: Any, content: bytes) -> Any:
    """JSON response decoding of the generated clients, tolerant of the API's
    deviations from the spec (see :func:`_drop_invalid_nulls`)."""
    if (cached := _TYPE_INFO.get(id(self.type))) is None:
        _TYPE_INFO[id(self.type)] = cached = (self.type, mi.type_info(self.type))
    data = _drop_invalid_nulls(msgspec.json.decode(content), cached[1])
    return msgspec.convert(data, self.type)


for _codecs in (api_msgspec_codecs, volume_msgspec_codecs):
    _codecs.MsgspecCodec.decode = _lenient_decode  # type: ignore[method-assign]

T = TypeVar("T")
T_co = TypeVar("T_co", covariant=True)

Unset = UnsetType
"""The type of :data:`UNSET`, the marker for a field or parameter left out of
the request (as opposed to one sent as ``null``)."""

__all__ = [
    "UNSET",
    "Unset",
    "HttpClient",
    "Response",
    "acall",
    "call",
    "volume_acall",
    "volume_call",
]


@dataclass
class Response(Generic[T]):
    status_code: HTTPStatus
    content: bytes
    """The raw body of an error response; empty for a successful one, whose
    body is decoded into :attr:`parsed`."""
    headers: Mapping[str, str]
    parsed: Optional[T]
    """The decoded body: the operation's result, or the error body of an
    error response (``None`` when it does not decode)."""


class HttpClient:
    """Holds the settings for, and lazily creates, the clients the API calls go
    through: the generated client (sync :attr:`api`, async :attr:`async_api`)
    and an httpx client for the calls not on it yet (streamed downloads).
    One instance serves sync and async calls alike."""

    def __init__(
        self,
        *,
        base_url: str,
        token: str,
        client_class: Optional[Callable[..., Any]] = None,
        async_client_class: Optional[Callable[..., Any]] = None,
        auth_header_name: str = "Authorization",
        prefix: str = "Bearer",
        headers: Optional[Mapping[str, str]] = None,
        timeout: Optional[httpx.Timeout] = None,
        follow_redirects: bool = False,
        httpx_args: Optional[dict[str, Any]] = None,
        pyqwest_transport: Optional[pyqwest.SyncTransport] = None,
        async_pyqwest_transport: Optional[pyqwest.Transport] = None,
        retries: int = 0,
        logger: Optional[logging.Logger] = None,
    ):
        self._base_url = base_url
        self.token = token
        self._client_class = client_class
        self._async_client_class = async_client_class
        self.auth_header_name = auth_header_name
        self.prefix = prefix
        self._headers = dict(headers or {})
        self._timeout = timeout
        self._follow_redirects = follow_redirects
        self._httpx_args = dict(httpx_args or {})
        self._client: Optional[httpx.Client] = None
        self._async_client: Optional[httpx.AsyncClient] = None
        self._api: Any = None
        self._async_api: Any = None
        self._pyqwest_transport = pyqwest_transport
        self._async_pyqwest_transport = async_pyqwest_transport
        self.retries = retries
        self.logger = logger

    @property
    def base_url(self) -> str:
        return self._base_url

    @property
    def request_timeout(self) -> Optional[float]:
        """The whole-request deadline of the API calls, in seconds."""
        return self._timeout.read if self._timeout is not None else None

    def request_headers(self) -> dict[str, str]:
        return {**self._headers, self.auth_header_name: self._auth_value()}

    def _auth_value(self) -> str:
        return f"{self.prefix} {self.token}" if self.prefix else self.token

    def get_pyqwest_transport(self) -> pyqwest.SyncTransport:
        """The pyqwest transport the sync API calls go through."""
        if self._pyqwest_transport is None:
            raise RuntimeError("This client has no sync pyqwest transport")
        return self._pyqwest_transport

    def get_async_pyqwest_transport(self) -> pyqwest.Transport:
        """The pyqwest transport the async API calls go through."""
        if self._async_pyqwest_transport is None:
            raise RuntimeError("This client has no async pyqwest transport")
        return self._async_pyqwest_transport

    def _generated_kwargs(self) -> dict[str, Any]:
        return {
            "base_url": self._base_url,
            # Retries happen in the transport, under the SDK's own policy.
            "max_retries": 0,
            "auth": _HeaderAuth(self.auth_header_name, self._auth_value()),
        }

    def _httpx2_kwargs(self) -> dict[str, Any]:
        return {
            "headers": self._headers,
            "timeout": httpx2.Timeout(self.request_timeout),
            "follow_redirects": self._follow_redirects,
        }

    @property
    def api(self) -> Any:
        """The generated sync client."""
        if self._api is None:
            if self._client_class is None:
                raise RuntimeError("This client has no generated API client")
            transport = _RetryTransport(
                PyqwestTransport(self.get_pyqwest_transport()), self.retries
            )
            self._api = self._client_class(
                http_client=httpx2.Client(
                    transport=transport,
                    event_hooks=_logging_event_hooks(self.logger),
                    **self._httpx2_kwargs(),
                ),
                **self._generated_kwargs(),
            )
        return self._api

    @property
    def async_api(self) -> Any:
        """The generated async client."""
        if self._async_api is None:
            if self._async_client_class is None:
                raise RuntimeError("This client has no generated API client")
            transport = _AsyncRetryTransport(
                AsyncPyqwestTransport(self.get_async_pyqwest_transport()),
                self.retries,
            )
            self._async_api = self._async_client_class(
                http_client=httpx2.AsyncClient(
                    transport=transport,
                    event_hooks=_async_logging_event_hooks(self.logger),
                    **self._httpx2_kwargs(),
                ),
                **self._generated_kwargs(),
            )
        return self._async_api

    def _client_kwargs(self) -> dict[str, Any]:
        return {
            "base_url": self._base_url,
            "headers": self.request_headers(),
            "timeout": self._timeout,
            "follow_redirects": self._follow_redirects,
            **self._httpx_args,
        }

    def with_timeout(self, timeout: httpx.Timeout):
        """A copy of this client with another default timeout."""
        clone = self.__class__.__new__(self.__class__)
        clone.__dict__.update(self.__dict__)
        clone._timeout = timeout
        clone._client = None
        clone._async_client = None
        clone._api = None
        clone._async_api = None
        return clone

    def set_httpx_client(self, client: httpx.Client):
        self._client = client
        return self

    def get_httpx_client(self) -> httpx.Client:
        if self._client is None:
            self._client = httpx.Client(**self._client_kwargs())
        return self._client

    def set_async_httpx_client(self, async_client: httpx.AsyncClient):
        self._async_client = async_client
        return self

    def get_async_httpx_client(self) -> httpx.AsyncClient:
        if self._async_client is None:
            self._async_client = httpx.AsyncClient(**self._client_kwargs())
        return self._async_client


class _HeaderAuth(httpx2.Auth):
    """Sends the API key or token in a fixed header. The generated clients
    require an auth; the SDK's (``X-API-KEY``, ``Authorization`` or the volume
    token) does not depend on the operation."""

    def __init__(self, name: str, value: str):
        self._name = name
        self._value = value

    def auth_flow(
        self, request: httpx2.Request
    ) -> Generator[httpx2.Request, httpx2.Response, None]:
        request.headers[self._name] = self._value
        yield request


def _logging_event_hooks(log: Optional[logging.Logger]) -> dict:
    if log is None:
        return {}

    def on_request(request: httpx2.Request) -> None:
        log.info(f"Request {request.method} {request.url}")

    def on_response(response: httpx2.Response) -> None:
        _log_response(log, response.status_code)

    return {"request": [on_request], "response": [on_response]}


def _async_logging_event_hooks(log: Optional[logging.Logger]) -> dict:
    if log is None:
        return {}

    async def on_request(request: httpx2.Request) -> None:
        log.info(f"Request {request.method} {request.url}")

    async def on_response(response: httpx2.Response) -> None:
        _log_response(log, response.status_code)

    return {"request": [on_request], "response": [on_response]}


def _log_response(log: logging.Logger, status: int) -> None:
    if status >= 400:
        log.error(f"Response {status}")
    else:
        log.info(f"Response {status}")


class _Attempts:
    """The 429/502/503/504 retry policy of :class:`e2b.retry.RetryableTransport`
    for a request: buffered bodies only, all attempts within its timeout."""

    def __init__(self, request: httpx2.Request, retries: int):
        self.request = request
        self.retries = retries if isinstance(request.stream, httpx2.ByteStream) else 0
        timeout = request.extensions.get("timeout")
        values = [v for v in (timeout or {}).values() if v is not None]
        self.deadline = time.monotonic() + (
            min(values) if values else MAX_RETRY_WAIT_WITHOUT_TIMEOUT_SECONDS
        )

    def request_for(self, attempt: int) -> httpx2.Request:
        if attempt == 0:
            return self.request
        remaining = self.deadline - time.monotonic()
        if remaining <= 0:
            raise httpx2.TimeoutException(
                "Request timed out while waiting to retry. "
                "Increase `request_timeout` or lower `retries`.",
                request=self.request,
            )
        extensions = dict(self.request.extensions)
        timeout = extensions.get("timeout")
        if isinstance(timeout, dict):
            extensions["timeout"] = {
                k: remaining if v is None else min(v, remaining)
                for k, v in timeout.items()
            }
        return httpx2.Request(
            self.request.method,
            self.request.url,
            headers=self.request.headers,
            content=self.request.content,
            extensions=extensions,
        )

    def delay(self, attempt: int, response: httpx2.Response) -> Optional[float]:
        if attempt >= self.retries:
            return None
        delay = retry_delay(
            response.status_code, response.headers, attempt, random.random
        )
        if delay is None or time.monotonic() + delay >= self.deadline:
            return None
        return delay


class _RetryTransport(httpx2.BaseTransport):
    def __init__(self, transport: httpx2.BaseTransport, retries: int):
        self.transport = transport
        self.retries = retries

    def handle_request(self, request: httpx2.Request) -> httpx2.Response:
        attempts = _Attempts(request, self.retries)
        if attempts.retries:
            request.read()
        attempt = 0
        while True:
            response = self.transport.handle_request(attempts.request_for(attempt))
            delay = attempts.delay(attempt, response)
            if delay is None:
                break
            response.close()
            time.sleep(delay)
            attempt += 1
        return response


class _AsyncRetryTransport(httpx2.AsyncBaseTransport):
    def __init__(self, transport: httpx2.AsyncBaseTransport, retries: int):
        self.transport = transport
        self.retries = retries

    async def handle_async_request(self, request: httpx2.Request) -> httpx2.Response:
        attempts = _Attempts(request, self.retries)
        if attempts.retries:
            await request.aread()
        attempt = 0
        while True:
            response = await self.transport.handle_async_request(
                attempts.request_for(attempt)
            )
            delay = attempts.delay(attempt, response)
            if delay is None:
                break
            await response.aclose()
            await asyncio.sleep(delay)
            attempt += 1
        return response


class _Info(Protocol):
    @property
    def status_code(self) -> int: ...

    @property
    def headers(self) -> Any: ...


class _Result(Protocol[T_co]):
    @property
    def data(self) -> T_co: ...

    @property
    def info(self) -> _Info: ...


_STATUS_ERRORS = (api_errors.APIStatusError, volume_errors.APIStatusError)
_CONNECTION_ERRORS = (api_errors.APIConnectionError, volume_errors.APIConnectionError)
_TIMEOUT_ERRORS = (api_errors.APITimeoutError, volume_errors.APITimeoutError)


def _response(result: _Result[T]) -> Response[T]:
    return Response(
        status_code=HTTPStatus(result.info.status_code),
        content=b"",
        headers=_Headers(result.info.headers),
        parsed=result.data,
    )


def _error_response(e: Any) -> Response[Any]:
    body = e.body
    return Response(
        status_code=HTTPStatus(e.status_code),
        content=e.body_bytes or b"",
        headers=_Headers(e.headers),
        parsed=None if isinstance(body, (bytes, bytearray, str)) else body,
    )


def _transport_error(e: Any) -> Exception:
    """The httpx exception matching a failed call, which the SDK and its
    callers catch (``httpx.TimeoutException`` and the like)."""
    cause = e.cause
    cls = getattr(httpx, type(cause).__name__, None) if cause is not None else None
    if not (isinstance(cls, type) and issubclass(cls, httpx.TransportError)):
        cls = (
            httpx.ReadTimeout
            if isinstance(e, _TIMEOUT_ERRORS)
            else httpx.TransportError
        )
    return cls(str(cause or e))


class _Headers(Mapping[str, str]):
    """The response headers, looked up case-insensitively."""

    def __init__(self, headers: Any):
        self._headers = headers

    def __getitem__(self, key: str) -> str:
        value = self._headers.get(key)
        if value is None:
            raise KeyError(key)
        return value

    def __iter__(self) -> Iterator[str]:
        return (name for name, _ in self._headers.items())

    def __len__(self) -> int:
        return len(self._headers.items())


def _set(kwargs: dict[str, Any]) -> dict[str, Any]:
    # The generated clients omit their own sentinel; the SDK passes msgspec's.
    return {k: v for k, v in kwargs.items() if v is not UNSET}


def _call(
    operation: Callable[..., _Result[T]], kwargs: dict[str, Any]
) -> Response[Any]:
    try:
        return _response(operation(**_set(kwargs)))
    except _STATUS_ERRORS as e:
        return _error_response(e)
    except _CONNECTION_ERRORS as e:
        raise _transport_error(e) from e


async def _acall(
    operation: Callable[..., Awaitable[_Result[T]]], kwargs: dict[str, Any]
) -> Response[Any]:
    try:
        return _response(await operation(**_set(kwargs)))
    except _STATUS_ERRORS as e:
        return _error_response(e)
    except _CONNECTION_ERRORS as e:
        raise _transport_error(e) from e


def call(
    operation: Callable[..., _Result[T]], /, **kwargs: Any
) -> Response[Union[T, ApiError]]:
    """Run a generated REST API operation (from
    ``client.api.<resource>.with_response``) and return its response, the
    error body decoded for error statuses. Arguments set to ``UNSET`` are left
    out."""
    return _call(operation, kwargs)


async def acall(
    operation: Callable[..., Awaitable[_Result[T]]], /, **kwargs: Any
) -> Response[Union[T, ApiError]]:
    """Async counterpart of :func:`call`."""
    return await _acall(operation, kwargs)


def volume_call(
    operation: Callable[..., _Result[T]], /, **kwargs: Any
) -> Response[Union[T, VolumeError]]:
    """:func:`call` for a volume content API operation."""
    return _call(operation, kwargs)


async def volume_acall(
    operation: Callable[..., Awaitable[_Result[T]]], /, **kwargs: Any
) -> Response[Union[T, VolumeError]]:
    """Async counterpart of :func:`volume_call`."""
    return await _acall(operation, kwargs)


def to_builtins(value: Any) -> Any:
    """A model (or any value holding them) as plain JSON-compatible data with
    the wire names, leaving out ``UNSET`` fields."""
    return msgspec.to_builtins(value)


def convert(value: Any, type: type[T]) -> T:
    """Plain JSON-compatible data (wire names) as the given model type."""
    return msgspec.convert(value, type)
