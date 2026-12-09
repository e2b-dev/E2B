import logging
import os

from typing import Dict, Optional, Unpack

from typing_extensions import TypedDict

from e2b.api.metadata import package_version
from e2b.connection_config import HttpVersion, ProxyTypes, resolve_http_version

REQUEST_TIMEOUT: float = 60.0  # 60 seconds

# Timeout for volume file transfers, which stream large bodies and so must not
# inherit the short REQUEST_TIMEOUT. (Sandbox filesystem streaming instead
# bounds each chunk by the request timeout and leaves the total to the server.)
FILE_TIMEOUT: float = 3600.0  # 1 hour

# Idle bound for every read on the volume content transports: the transfer is
# aborted when no bytes at all arrive for this long. It resets on each chunk,
# so it never limits total transfer time — only a fully stalled connection.
# Matches the JS SDK's default stream idle timeout (REQUEST_TIMEOUT_MS).
#
# Kept equal to `e2b.connection_config.READ_TIMEOUT` on purpose: the read bound
# is part of the transport cache key, so the volume streaming pool shares the
# sandbox-filesystem streaming pool only while the two constants agree. Change
# one and they silently split into two reqwest pools.
READ_TIMEOUT: float = 60.0  # 60 seconds


class VolumeApiParams(TypedDict, total=False, closed=True):
    """
    Parameters for requests made to the volume content API.
    """

    domain: Optional[str]
    """Domain to use for the volume API, defaults to `E2B_DOMAIN` or `e2b.app`."""

    debug: Optional[bool]
    """Whether to use debug mode, defaults to `E2B_DEBUG` environment variable."""

    request_timeout: Optional[float]
    """Timeout for the request in **seconds**, defaults to 60 seconds."""

    headers: Optional[Dict[str, str]]
    """Additional headers to send with the request."""

    token: Optional[str]
    """Volume auth token used for `Authorization: Bearer <token>`."""

    api_url: Optional[str]
    """URL to use for the volume API, defaults to `E2B_VOLUME_API_URL` or `https://api.<domain>`."""

    proxy: Optional[ProxyTypes]
    """Proxy to use for the request."""

    http_version: Optional[HttpVersion]
    """HTTP version for requests to the volume content API, defaults to
    `E2B_HTTP_VERSION` environment variable or `"2"` (see
    `e2b.connection_config.ApiParams.http_version`)."""

    logger: Optional[logging.Logger]
    """Logger used for request and response logging. Accepts a standard library `logging.Logger`."""


class VolumeConnectionConfig:
    """
    Configuration for the volume content API.

    Uses bearer token authentication and defaults to the volume content host.

    :param domain: Domain of the volume content API. Defaults to the `E2B_DOMAIN` environment variable or `e2b.app`
    :param debug: Run in debug mode and connect to a local volume API. Defaults to the `E2B_DEBUG` environment variable or `False`
    :param token: Volume access token
    :param api_url: URL of the volume content API. Defaults to the `E2B_VOLUME_API_URL` environment variable or `https://api.<domain>`
    :param request_timeout: Timeout for requests in **seconds**, `0` to disable it. Defaults to 60 seconds
    :param headers: Additional headers sent with every request
    :param proxy: Proxy requests are sent through
    :param logger: Logger the SDK writes request logs to
    :param http_version: HTTP version for requests, `"1.1"` or `"2"`. Defaults to the `E2B_HTTP_VERSION` environment variable or `"2"`
    """

    @staticmethod
    def _domain():
        return os.getenv("E2B_DOMAIN") or "e2b.app"

    @staticmethod
    def _debug():
        return os.getenv("E2B_DEBUG", "false").lower() == "true"

    @staticmethod
    def _volume_api_url():
        return os.getenv("E2B_VOLUME_API_URL")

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

    def __init__(
        self,
        domain: Optional[str] = None,
        debug: Optional[bool] = None,
        token: Optional[str] = None,
        api_url: Optional[str] = None,
        request_timeout: Optional[float] = None,
        headers: Optional[Dict[str, str]] = None,
        proxy: Optional[ProxyTypes] = None,
        logger: Optional[logging.Logger] = None,
        *,
        http_version: Optional[HttpVersion] = None,
    ):
        self.logger = logger
        self.domain = domain or self._domain()
        self.debug = debug if debug is not None else self._debug()

        self.api_url = (
            api_url
            or self._volume_api_url()
            or ("http://localhost:8080" if self.debug else f"https://api.{self.domain}")
        )
        self.access_token = token
        """Volume access token, same as `token`."""
        self.token = self.access_token
        self.proxy = proxy
        self.http_version: HttpVersion = resolve_http_version(http_version)

        self.headers = dict(headers) if headers else {}
        self.headers["User-Agent"] = f"e2b-python-sdk/{package_version}"

        self.request_timeout = self._get_request_timeout(
            REQUEST_TIMEOUT, request_timeout
        )

    def get_request_timeout(self, request_timeout: Optional[float] = None):
        """
        Resolve the timeout for a request.

        :param request_timeout: Timeout for the request in **seconds**, `0` to disable it. Defaults to the config's `request_timeout`

        :return: Timeout in **seconds**, or `None` when it is disabled
        """
        return self._get_request_timeout(self.request_timeout, request_timeout)

    def get_api_params(
        self,
        **opts: Unpack[VolumeApiParams],
    ) -> dict:
        """
        Get request parameters for the volume content API.

        :param opts: Per-call connection options, overriding the ones of this config

        :return: Keyword arguments for :class:`VolumeConnectionConfig` with the per-call options applied
        """
        domain = opts.get("domain")
        debug = opts.get("debug")
        headers = opts.get("headers")
        request_timeout = opts.get("request_timeout")
        token = opts.get("token")
        api_url = opts.get("api_url")
        proxy = opts.get("proxy")
        http_version = opts.get("http_version")
        logger = opts.get("logger")

        req_headers = self.headers.copy()
        if headers is not None:
            req_headers.update(headers)

        return dict(
            VolumeApiParams(
                domain=domain if domain is not None else self.domain,
                debug=debug if debug is not None else self.debug,
                token=token if token is not None else self.token,
                api_url=api_url if api_url is not None else self.api_url,
                request_timeout=self.get_request_timeout(request_timeout),
                headers=req_headers,
                proxy=proxy if proxy is not None else self.proxy,
                http_version=(
                    http_version if http_version is not None else self.http_version
                ),
                logger=logger if logger is not None else self.logger,
            )
        )
