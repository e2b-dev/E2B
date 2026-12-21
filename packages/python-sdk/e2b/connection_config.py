import logging
import os

from typing import (
    cast,
    Literal,
    Mapping,
    Optional,
    Dict,
    Tuple,
    TypedDict,
    Union,
    Unpack,
)

import httpx
from e2b.exceptions import InvalidArgumentException
from e2b.retry import resolve_max_retries
from e2b.api.metadata import package_version
from e2b.sandbox_domains import is_supported_sandbox_domain

ProxyTypes = Union[str, httpx.URL, httpx.Proxy]
"""The forms the ``proxy`` option accepts: a URL string, an ``httpx.URL``, or
an ``httpx.Proxy``.

Identical to ``httpx._types.ProxyTypes``, spelled out here so the SDK doesn't
import httpx's private module at runtime — and so the union can grow a pyqwest
proxy type as the transports move off httpx. :func:`e2b.api.proxy_to_config`
narrows it to what the pyqwest REST transports take.
"""

REQUEST_TIMEOUT: float = 60.0  # 60 seconds
STREAM_INPUT_TIMEOUT: float = 60.0  # 60 seconds
DEFAULT_RETRIES = 3

# Idle bound for every read on the streaming envd file-transfer transport:
# the transfer is aborted when no bytes at all arrive for this long. It
# resets on each chunk, so it never limits total transfer time — only a
# fully stalled stream. Matches the previous default stream idle timeout
# (the request timeout).
#
# Kept equal to `e2b.volume.connection_config.READ_TIMEOUT` on purpose: the
# read bound is part of the transport cache key, so the volume streaming pool
# and the sandbox-filesystem streaming pool are the same reqwest pool only
# while the two constants agree. Change one and they silently split in two.
READ_TIMEOUT: float = 60.0  # 60 seconds

KEEPALIVE_PING_INTERVAL_SEC = 50  # 50 seconds
KEEPALIVE_PING_HEADER = "Keepalive-Ping-Interval"

HttpVersion = Literal["1.1", "2"]
DEFAULT_HTTP_VERSION: HttpVersion = "2"
HTTP_VERSIONS: Tuple[HttpVersion, ...] = ("1.1", "2")


def resolve_http_version(http_version: Optional[str] = None) -> HttpVersion:
    """The HTTP version to use: the explicit value, else ``E2B_HTTP_VERSION``,
    else ``DEFAULT_HTTP_VERSION``. Rejects anything but ``"1.1"`` or ``"2"``."""
    source = "http_version"
    if http_version is None:
        source = "E2B_HTTP_VERSION"
        http_version = os.getenv("E2B_HTTP_VERSION") or DEFAULT_HTTP_VERSION
    if http_version not in HTTP_VERSIONS:
        raise InvalidArgumentException(
            f"{source} must be '1.1' or '2', got {http_version!r}"
        )
    return http_version


class ApiParams(TypedDict, total=False):
    """
    Parameters for a request.

    In the case of a sandbox, it applies to all **requests made to the returned sandbox**.
    """

    request_timeout: Optional[float]
    """Timeout for the request in **seconds**, defaults to 60 seconds."""

    retries: Optional[int]
    """Number of control-plane retries for responses marked ``Should-Retry: true``,
    or 429/502/503/504 responses without that header. ``Should-Retry: false`` is
    never retried. Waits for valid ``Retry-After`` delta-seconds, otherwise
    exponential backoff with jitter from 0.1 to 10 seconds. Connection failures
    are retried separately; see ``E2B_CONNECTION_RETRIES``. Network errors after
    the request is sent (e.g. a dropped connection) are not retried.
    A retry is skipped when its wait would exhaust the request timeout.
    Retry waits use a 60-second total limit when request timeouts are disabled.
    Set to ``0`` to disable retries. Defaults to 3 retries.

    :raises InvalidArgumentException: if the value is negative or not an integer."""

    headers: Optional[Dict[str, str]]
    """Additional headers to send with the request. Deprecated, use api_headers instead."""

    api_headers: Optional[Dict[str, str]]
    """Additional headers to send with E2B API requests."""

    integration: Optional[str]
    """``<name>/<version>`` identifier of the integration making these requests,
    appended to the ``User-Agent`` header. Unlike
    :meth:`ConnectionConfig.set_integration`, it applies only to requests made
    with these params and to sandboxes created or connected with them.
    An explicit ``User-Agent`` header takes precedence and is sent unchanged;
    otherwise this value wins over :meth:`ConnectionConfig.set_integration`.
    For packages that wrap the E2B SDK (framework integrations, plugins), not
    for application code."""

    api_key: Optional[str]
    """E2B API Key to use for authentication, defaults to `E2B_API_KEY` environment variable."""

    validate_api_key: Optional[bool]
    """Deprecated: the API key format is no longer validated on the client side;
    this option has no effect."""

    domain: Optional[str]
    """E2B domain to use for authentication, defaults to `E2B_DOMAIN` environment variable."""

    api_url: Optional[str]
    """URL to use for the API, defaults to `E2B_API_URL` environment variable or `https://api.<domain>`. For internal use only.

    :deprecated: `api_url` and the `E2B_API_URL` environment variable will be removed in the next major version."""

    debug: Optional[bool]
    """Whether to use debug mode, defaults to `E2B_DEBUG` environment variable."""

    proxy: Optional[ProxyTypes]
    """Proxy to use for the request. In case of a sandbox it applies to all **requests made to the returned sandbox**."""

    sandbox_url: Optional[str]
    """URL to connect to sandbox, defaults to `E2B_SANDBOX_URL` environment variable.

    :deprecated: `sandbox_url` and the `E2B_SANDBOX_URL` environment variable will be removed in the next major version."""

    http_version: Optional[HttpVersion]
    """HTTP version for requests to the E2B API and to sandboxes (commands,
    filesystem, PTY), defaults to `E2B_HTTP_VERSION` environment variable or
    `"2"`. `"1.1"` pins them to HTTP/1.1, which
    uses one connection per concurrent request instead of multiplexing streams
    over shared connections — for example when an intermediary on the path
    retires or mishandles long-lived HTTP/2 connections. In the Python SDK,
    streamed file downloads (`files.read(format="stream")`) always use
    HTTP/1.1, overriding this option, so a stream the caller reads slowly or
    leaves open cannot hold up other requests on a shared HTTP/2 connection."""


class ApiParamsWithLogger(ApiParams, total=False):
    """:class:`ApiParams` plus the construction-time ``logger``.

    Internal type returned by :meth:`ConnectionConfig.get_api_params` so that the
    logger a sandbox was created/connected with keeps propagating to the
    throwaway ``ConnectionConfig`` that instance control-plane methods rebuild.
    Unlike :class:`ApiParams`, ``logger`` is not a public per-request option.
    """

    logger: Optional[logging.Logger]


def merge_api_params(
    bound_params: Optional[ApiParams], params: Mapping[str, object]
) -> ApiParams:
    """
    Merge the API params bound to a class (e.g. by an :class:`e2b.E2B` client)
    with the per-call params. Per-call params win, then the bound params, then
    the environment variables resolved by :class:`ConnectionConfig`.

    Per-call params explicitly set to ``None`` are dropped so they fall back to
    the bound params instead of clearing them.

    :meta private:
    """
    if not bound_params:
        return cast(ApiParams, params)

    merged: Dict[str, object] = dict(bound_params)
    merged.update({k: v for k, v in params.items() if v is not None})
    return cast(ApiParams, merged)


class ClientFactory:
    """
    Base class for the resource classes (`Sandbox`, `Volume`, `Template`,
    `Secret`) whose classmethods build a :class:`ConnectionConfig` from per-call
    params. An :class:`e2b.E2B` client exposes subclasses of these with its own
    params bound, and every classmethod resolves them through
    :meth:`_resolve_api_params`.

    :meta private:
    """

    _bound_api_params: ApiParams = {}
    """API params bound to this class by an :class:`e2b.E2B` client.

    Empty on the base classes, so the env-configured default path is unchanged.

    :meta private:
    """

    @classmethod
    def _resolve_api_params(cls, **opts: Unpack[ApiParams]) -> ApiParams:
        """
        Merge the API params bound to this class with the per-call params.

        :meta private:
        """
        return merge_api_params(cls._bound_api_params, opts)


class ConnectionConfig:
    """
    Configuration for the connection to the API.
    """

    envd_port = 49983

    _integration: Optional[str] = None

    @classmethod
    def set_integration(cls, integration: Optional[str]) -> None:
        """
        Identify traffic from an integration wrapping the E2B SDK by appending
        ``integration`` (e.g. ``"e2b-code-interpreter/0.1.0"``) to the
        ``User-Agent`` header of every request.

        Call once at startup, before any ``ConnectionConfig`` is constructed —
        configs read the value at construction time. Pass ``None`` to clear.

        For packages that wrap the E2B SDK (framework integrations, plugins,
        templates). It is left out of the SDK reference because applications
        calling the SDK directly don't need it. It applies to the whole process;
        a package that shares the process with application code should pass the
        ``integration`` param instead.

        :param integration: ``<name>/<version>`` identifier appended to the ``User-Agent`` header, or ``None`` to clear it.

        :meta private:
        """
        ConnectionConfig._integration = integration

    @staticmethod
    def _domain():
        return os.getenv("E2B_DOMAIN") or "e2b.app"

    @staticmethod
    def _debug():
        return os.getenv("E2B_DEBUG", "false").lower() == "true"

    @staticmethod
    def _api_key():
        return os.getenv("E2B_API_KEY")

    @staticmethod
    def _api_url():
        return os.getenv("E2B_API_URL")

    @staticmethod
    def _env_sandbox_url():
        return os.getenv("E2B_SANDBOX_URL")

    def _build_user_agent(self, integration: Optional[str] = None) -> str:
        user_agent_parts = [f"e2b-python-sdk/{package_version}"]
        # A per-call or per-config integration wins over the process-wide one.
        tag = integration or self.integration or ConnectionConfig._integration

        if tag:
            user_agent_parts.append(tag)

        return " ".join(user_agent_parts)

    def _apply_user_agent(
        self,
        headers: Dict[str, str],
        user_agent_override: Optional[str],
        integration: Optional[str] = None,
    ) -> bool:
        """
        Set the ``User-Agent`` on ``headers``: an explicitly provided value
        always wins; otherwise the SDK-built one, tagged with the current
        integration.

        Returns whether the SDK-built value was applied, so callers can keep
        it in sync with the current integration on later rebuilds.
        """
        if user_agent_override is not None:
            headers["User-Agent"] = user_agent_override
            return False

        headers["User-Agent"] = self._build_user_agent(integration)
        return True

    def __init__(
        self,
        domain: Optional[str] = None,
        debug: Optional[bool] = None,
        api_key: Optional[str] = None,
        validate_api_key: Optional[bool] = None,
        api_url: Optional[str] = None,
        sandbox_url: Optional[str] = None,
        request_timeout: Optional[float] = None,
        headers: Optional[Dict[str, str]] = None,
        api_headers: Optional[Dict[str, str]] = None,
        extra_sandbox_headers: Optional[Dict[str, str]] = None,
        proxy: Optional[ProxyTypes] = None,
        logger: Optional[logging.Logger] = None,
        *,
        retries: Optional[int] = None,
        http_version: Optional[HttpVersion] = None,
        integration: Optional[str] = None,
    ):
        self.logger = logger
        self.integration = integration
        self.domain = domain or ConnectionConfig._domain()
        self.debug = debug if debug is not None else ConnectionConfig._debug()
        self.api_key = api_key or ConnectionConfig._api_key()
        self.validate_api_key = validate_api_key
        self.headers = {**(headers or {}), **(api_headers or {})}
        self._user_agent_is_sdk_built = self._apply_user_agent(
            self.headers,
            self.headers.get("User-Agent"),
        )
        self.__extra_sandbox_headers = extra_sandbox_headers or {}

        self.proxy = proxy
        self.retries = resolve_max_retries(
            retries if retries is not None else DEFAULT_RETRIES
        )

        self.request_timeout = ConnectionConfig._get_request_timeout(
            REQUEST_TIMEOUT,
            request_timeout,
        )

        self.api_url = (
            api_url
            or ConnectionConfig._api_url()
            or ("http://localhost:3000" if self.debug else f"https://api.{self.domain}")
        )

        self._sandbox_url: Optional[str] = (
            sandbox_url or ConnectionConfig._env_sandbox_url()
        )
        self.http_version: HttpVersion = resolve_http_version(http_version)

    @staticmethod
    def _get_request_timeout(
        default_timeout: Optional[float],
        request_timeout: Optional[float],
    ):
        if request_timeout == 0:
            return None
        elif request_timeout is not None:
            return request_timeout
        else:
            return default_timeout

    def get_request_timeout(self, request_timeout: Optional[float] = None):
        return self._get_request_timeout(self.request_timeout, request_timeout)

    def get_sandbox_url(
        self, sandbox_id: str, sandbox_domain: str, port: Optional[int] = None
    ) -> str:
        port = self.envd_port if port is None else port

        if self._sandbox_url:
            return self._sandbox_url

        if self.debug:
            return f"http://{self.get_host(sandbox_id, sandbox_domain, port)}"

        sandbox_domain = sandbox_domain or self.domain
        if is_supported_sandbox_domain(sandbox_domain):
            return f"https://sandbox.{sandbox_domain}"

        return f"https://{self.get_host(sandbox_id, sandbox_domain, port)}"

    def get_sandbox_direct_url(
        self, sandbox_id: str, sandbox_domain: str, port: Optional[int] = None
    ) -> str:
        port = self.envd_port if port is None else port

        if self._sandbox_url:
            return self._sandbox_url

        if self.debug:
            return f"http://{self.get_host(sandbox_id, sandbox_domain, port)}"

        return f"https://{self.get_host(sandbox_id, sandbox_domain, port)}"

    def get_host(self, sandbox_id: str, sandbox_domain: str, port: int) -> str:
        """
        Get the host address to connect to the sandbox.
        You can then use this address to connect to the sandbox port from outside the sandbox via HTTP or WebSocket.

        :param port: Port to connect to
        :param sandbox_domain: Domain to connect to
        :param sandbox_id: Sandbox to connect to

        :return: Host address to connect to
        """
        if self.debug:
            return f"localhost:{port}"

        return f"{port}-{sandbox_id}.{sandbox_domain}"

    def get_api_params(
        self,
        **opts: Unpack[ApiParams],
    ) -> dict:
        """
        Get the parameters for the API call.

        This is used to avoid passing the following attributes to the API call:
        - api_url

        It also returns a copy, so the original object is not modified.

        :return: Dictionary of parameters for the API call
        """
        headers = opts.get("headers")
        api_headers = opts.get("api_headers")
        request_timeout = opts.get("request_timeout")
        api_key = opts.get("api_key")
        validate_api_key = opts.get("validate_api_key")
        api_url = opts.get("api_url")
        domain = opts.get("domain")
        debug = opts.get("debug")
        proxy = opts.get("proxy")
        sandbox_url = opts.get("sandbox_url")
        http_version = opts.get("http_version")
        retries = opts.get("retries")
        integration = opts.get("integration")

        req_headers = self.headers.copy()
        if headers is not None:
            req_headers.update(headers)
        if api_headers is not None:
            req_headers.update(api_headers)
        if self._user_agent_is_sdk_built:
            # Same precedence as the merge above: api_headers wins over headers.
            per_call_user_agent = {**(headers or {}), **(api_headers or {})}.get(
                "User-Agent"
            )
            self._apply_user_agent(req_headers, per_call_user_agent, integration)

        # `logger` is a construction-time option rather than a per-request
        # ApiParams field, but it must propagate to the throwaway
        # ConnectionConfig that instance control-plane methods (kill, pause,
        # set_timeout, get_info, connect, ...) rebuild from these params, so
        # those requests keep logging with the logger the sandbox was created
        # or connected with.
        return dict(
            ApiParamsWithLogger(
                api_key=api_key if api_key is not None else self.api_key,
                validate_api_key=(
                    validate_api_key
                    if validate_api_key is not None
                    else self.validate_api_key
                ),
                api_url=api_url if api_url is not None else self.api_url,
                domain=domain if domain is not None else self.domain,
                debug=debug if debug is not None else self.debug,
                request_timeout=self.get_request_timeout(request_timeout),
                headers=req_headers,
                proxy=proxy if proxy is not None else self.proxy,
                sandbox_url=(
                    sandbox_url if sandbox_url is not None else self._sandbox_url
                ),
                http_version=(
                    http_version if http_version is not None else self.http_version
                ),
                logger=self.logger,
                retries=retries if retries is not None else self.retries,
                integration=(
                    integration if integration is not None else self.integration
                ),
            )
        )

    @property
    def sandbox_headers(self):
        """
        We need this separate as we use the same header for E2B access token to API and envd access token to sandbox.
        """
        return {
            "User-Agent": self.headers["User-Agent"],
            **self.__extra_sandbox_headers,
        }


Username = str
"""
User used for the operation in the sandbox.
"""

default_username: Username = "user"
"""
Default user used for the operation in the sandbox.
"""
