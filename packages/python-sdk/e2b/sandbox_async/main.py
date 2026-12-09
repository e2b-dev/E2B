import asyncio
import datetime
import logging
import shlex
import uuid
from typing import Dict, List, Optional, Self, Unpack, Union, overload

import httpx
from packaging.version import Version
from e2b.api.client.types import Unset
from e2b.api.client_async import get_envd_api
from e2b.connection_config import ApiParams, ConnectionConfig
from e2b.envd.api import ENVD_API_HEALTH_ROUTE, ahandle_envd_api_exception
from e2b.envd.versions import ENVD_DEBUG_FALLBACK
from e2b.exceptions import (
    SandboxException,
    TemplateException,
    format_request_timeout_error,
)
from e2b.sandbox.commands.command_handle import CommandExitException
from e2b.sandbox.main import SandboxOpts
from e2b.sandbox.sandbox_api import (
    McpServer,
    SandboxIamOpts,
    SandboxLifecycle,
    SandboxMetrics,
    SandboxNetworkOpts,
    SandboxNetworkUpdate,
    SandboxOnResume,
    SandboxOnResumeOptions,
    SnapshotInfo,
    SnapshotMode,
    serialize_mcp_config,
)
from e2b.sandbox.utils import class_method_variant
from e2b.sandbox_async.commands.command import Commands
from e2b.sandbox_async.commands.pty import Pty
from e2b.sandbox_async.filesystem.filesystem import Filesystem
from e2b.sandbox_async.git import Git
from e2b.sandbox_async.sandbox_api import SandboxApi, SandboxInfo
from e2b.sandbox_async.paginator import AsyncSnapshotPaginator
from e2b.volume.volume_async import AsyncVolume
from e2b.api.client.models import SandboxVolumeMount as SandboxVolumeMountAPI

logger = logging.getLogger(__name__)

SandboxAsyncVolumeMount = Dict[str, Union[AsyncVolume, str]]


class AsyncSandbox(SandboxApi):
    """
    E2B cloud sandbox is a secure and isolated cloud environment.

    The sandbox allows you to:
    - Access Linux OS
    - Create, list, and delete files and directories
    - Run commands
    - Run isolated code
    - Access the internet

    Check docs [here](https://e2b.dev/docs).

    Use the `AsyncSandbox.create()` to create a new sandbox.

    Example:
    ```python
    from e2b import AsyncSandbox

    sandbox = await AsyncSandbox.create()
    ```
    """

    @property
    def files(self) -> Filesystem:
        """
        Module for interacting with the sandbox filesystem.
        """
        return self._filesystem

    @property
    def commands(self) -> Commands:
        """
        Module for running commands in the sandbox.
        """
        return self._commands

    @property
    def pty(self) -> Pty:
        """
        Module for interacting with the sandbox pseudo-terminal.
        """
        return self._pty

    @property
    def git(self) -> Git:
        """
        Module for running git operations in the sandbox.

        :deprecated: Run git with `sandbox.commands.run()` instead. The git module will be removed in the next major version.
        """
        return self._git

    def __init__(
        self,
        **opts: Unpack[SandboxOpts],
    ):
        """
        :deprecated: This constructor is deprecated

        Use `AsyncSandbox.create()` to create a new sandbox instead.
        """
        super().__init__(**opts)

        self._envd_api = get_envd_api(self.connection_config, self.envd_api_url)
        self._filesystem = Filesystem(
            self.envd_api_url,
            self._envd_version,
            self.connection_config,
            self._envd_api,
        )
        self._commands = Commands(
            self.envd_api_url,
            self.connection_config,
            self._envd_version,
            self._envd_api,
        )
        self._pty = Pty(
            self.envd_api_url,
            self.connection_config,
            self._envd_version,
            self._envd_api,
        )
        self._git = Git(self._commands)

    async def is_running(self, request_timeout: Optional[float] = None) -> bool:
        """
        Check if the sandbox is running.

        :param request_timeout: Timeout for the request in **seconds**

        :return: `True` if the sandbox is running, `False` otherwise

        Example
        ```python
        sandbox = await AsyncSandbox.create()
        await sandbox.is_running() # Returns True

        await sandbox.kill()
        await sandbox.is_running() # Returns False
        ```
        """
        try:
            r = await self._envd_api.get(
                ENVD_API_HEALTH_ROUTE,
                timeout=self.connection_config.get_request_timeout(request_timeout),
            )

            if r.status_code == 502:
                return False

            err = await ahandle_envd_api_exception(r)

            if err:
                raise err

        except httpx.TimeoutException:
            raise format_request_timeout_error()

        return True

    @classmethod
    async def create(
        cls,
        template: Optional[str] = None,
        timeout: Optional[int] = None,
        metadata: Optional[Dict[str, str]] = None,
        envs: Optional[Dict[str, str]] = None,
        secure: Optional[bool] = None,
        allow_internet_access: Optional[bool] = None,
        mcp: Optional[McpServer] = None,
        network: Optional[SandboxNetworkOpts] = None,
        iam: Optional[SandboxIamOpts] = None,
        lifecycle: Optional[SandboxLifecycle] = None,
        volume_mounts: Optional[SandboxAsyncVolumeMount] = None,
        logger: Optional[logging.Logger] = None,
        idempotency_key: Optional[str] = None,
        *,
        cpu_count: Optional[int] = None,
        memory_mb: Optional[int] = None,
        **opts: Unpack[ApiParams],
    ) -> Self:
        """
        Create a new sandbox.

        By default, the sandbox is created from the default `base` sandbox template.

        :param template: Sandbox template name or ID
        :param timeout: Timeout for the sandbox in **seconds**. The maximum time a sandbox can be kept alive is 24 hours (86_400 seconds) for Pro users and 1 hour (3_600 seconds) for Hobby users.
        :param metadata: Custom metadata for the sandbox
        :param envs: Custom environment variables for the sandbox
        :param secure: Deprecated — every sandbox secures envd access; accepted for backward compatibility and ignored
        :param allow_internet_access: Allow sandbox to access the internet. If set to `False`, it works the same as setting network `deny_out` to `[0.0.0.0/0]`.
        :param mcp: MCP server to enable in the sandbox
        :param network: Sandbox network configuration. ``allow_out``/``deny_out`` may also be a callable receiving a :class:`SandboxNetworkSelectorContext` (``ctx.all_traffic``, ``ctx.rules``) and returning a list of strings. Per-host transform rules are nested under ``network.rules``; a rule's ``transform`` may be a callable receiving a :class:`SandboxNetworkTransformContext` of placeholder strings (``ctx.iam.tokens[name]``).
        :param iam: Sandbox workload identity configuration. A non-empty ``tokens`` map enables workload identity for the sandbox; token definitions can be created with :meth:`Secret.iam_token`. Example: ``{"tokens": {"aws": Secret.iam_token(audience="sts.amazonaws.com", token_type="JWT-SVID")}}``. Registered tokens are exposed to ``network.rules`` ``transform`` callables as ``ctx.iam.tokens[name]`` placeholders, which the egress proxy resolves per request
        :param lifecycle: Sandbox lifecycle configuration — ``on_timeout``: ``"kill"`` or ``"pause"`` (default ``"kill"``; omitted from the request when unset, and the API then kills the sandbox), or an object ``{"action": "pause"|"kill", "mode": "full"|"filesystem"}`` where ``mode`` set to ``"filesystem"`` makes a timeout auto-pause filesystem-only (cold-boots on resume; cannot be combined with ``auto_resume``); an omitted ``mode`` leaves the snapshot kind to the API (``keep_memory`` is a deprecated alias); ``auto_resume``: leave unset to let the API pick the behavior, set ``False`` to opt out explicitly, or ``True`` (only when ``on_timeout`` action is ``"pause"``). Example: ``{"on_timeout": {"action": "pause", "mode": "filesystem"}}``
        :param volume_mounts: Dictionary mapping mount paths to AsyncVolume instances or volume names
        :param logger: Logger used for request and response logging for this sandbox. Accepts any standard library `logging.Logger`. When omitted, no request/response logging is emitted.
        :param idempotency_key: Idempotency key sent as the ``Idempotency-Key``
            header when creating a sandbox. Retries reuse it. Keys must contain
            1–255 lowercase ASCII letters, digits or hyphens (e.g. a lowercase
            UUID), otherwise ``InvalidArgumentException`` is raised.
        :param cpu_count: CPUs to start with, from 1 to the template's ``max_cpu_count``. Defaults to the template's ``cpu_count``. Fixed-size templates accept only their own ``cpu_count``.
        :param memory_mb: Memory in MiB to start with, from the template's ``memory_mb`` up to its ``max_memory_mb``, in steps of 128 MiB. Defaults to the template's ``memory_mb``. Templates without a ``max_memory_mb`` accept only their own ``memory_mb``.

        :return: A Sandbox instance for the new sandbox

        Use this method instead of using the constructor to create a new sandbox.
        """
        if not template and mcp is not None:
            template = cls.default_mcp_template
        elif not template:
            template = cls.default_template

        transformed_mounts: Optional[List[SandboxVolumeMountAPI]] = None
        if volume_mounts:
            transformed_mounts = [
                SandboxVolumeMountAPI(
                    name=vol.name if isinstance(vol, AsyncVolume) else vol,
                    path=path,
                )
                for path, vol in volume_mounts.items()
            ]

        sandbox = await cls._create(
            template=template,
            timeout=timeout,
            metadata=metadata,
            envs=envs,
            allow_internet_access=allow_internet_access,
            mcp=mcp,
            network=network,
            iam=iam,
            lifecycle=lifecycle,
            volume_mounts=transformed_mounts,
            logger=logger,
            idempotency_key=idempotency_key,
            cpu_count=cpu_count,
            memory_mb=memory_mb,
            **opts,
        )

        if mcp is not None:
            token = str(uuid.uuid4())
            sandbox._mcp_token = token

            try:
                await sandbox.commands.run(
                    f"mcp-gateway --config {shlex.quote(serialize_mcp_config(mcp))}",
                    user="root",
                    envs={"GATEWAY_ACCESS_TOKEN": token},
                )
            except BaseException as e:
                try:
                    await sandbox.kill()
                except asyncio.CancelledError:
                    raise
                except Exception:
                    pass
                if isinstance(e, CommandExitException):
                    raise SandboxException(
                        f"Failed to start MCP gateway: {e.stderr}"
                    ) from e
                raise

        return sandbox

    @overload
    async def connect(
        self,
        timeout: Optional[int] = None,
        *,
        on_resume: Union[SandboxOnResume, SandboxOnResumeOptions, None] = "restore",
        **opts: Unpack[ApiParams],
    ) -> Self:
        """
        Connect to a sandbox. If the sandbox is paused, it will be automatically resumed.
        Sandbox must be either running or be paused.

        With sandbox ID you can connect to the same sandbox from different places or environments (serverless functions, etc).

        :param timeout: Timeout for the sandbox in **seconds**
            For running sandboxes, the timeout will update only if the new timeout is longer than the existing one.
        :param on_resume: `"restore"` (the default) restores the memory snapshot; `"reboot"`
            cold-boots from disk state, so writes not flushed before the pause may be lost.
            Rejected where filesystem-only resume is not enabled; a no-op for a snapshot
            without memory or a sandbox that is already running. A value outside the two
            literals raises `InvalidArgumentException`.
            Needs a control plane that knows this option: E2B Cloud, or a self-hosted or BYOC
            deployment built from `e2b-dev/runtime` at or after the commit that added the `memory`
            field to connect/resume (2026-08-20). An older control plane drops the field and
            restores memory while answering as if the request had succeeded.
            Pass a ``SandboxOnResumeOptions`` dict (``action``, ``memory_mb``, ``cpu_count``) to also
            choose the memory and CPUs it resumes with. A sandbox that is already running keeps its
            sizes and they are ignored. For a paused sandbox, a size its template or the team cannot
            take is refused by the API; a size it can take is ignored when another request is already
            resuming the sandbox. Read them back with ``get_info()``. The sizes need a control plane
            built from `e2b-dev/runtime` at or after 2026-11-25; an older one drops them and resumes
            at the paused sizes with no error. An unknown action or key, or a size that is not a
            positive integer, raises `InvalidArgumentException`.
        :raises GuestUnresponsiveException: when the paused sandbox's snapshot was taken while its guest agent was not responding (``envd_unresponsive_at_pause``); connect with ``on_resume="reboot"``.
        :return: A running sandbox instance

        @example
        ```python
        sandbox = await AsyncSandbox.create()
        await sandbox.pause()

        # Another code block
        same_sandbox = await sandbox.connect()
        ```
        """
        ...

    @overload
    @staticmethod
    async def connect(
        sandbox_id: str,
        timeout: Optional[int] = None,
        logger: Optional[logging.Logger] = None,
        *,
        on_resume: Union[SandboxOnResume, SandboxOnResumeOptions, None] = "restore",
        **opts: Unpack[ApiParams],
    ) -> "AsyncSandbox":
        """
        Connect to a sandbox. If the sandbox is paused, it will be automatically resumed.
        Sandbox must be either running or be paused.

        With sandbox ID you can connect to the same sandbox from different places or environments (serverless functions, etc).

        :param sandbox_id: Sandbox ID
        :param timeout: Timeout for the sandbox in **seconds**
            For running sandboxes, the timeout will update only if the new timeout is longer than the existing one.
        :param logger: Logger used for request and response logging for this sandbox. Accepts any standard library `logging.Logger`. When omitted, no request/response logging is emitted.
        :param on_resume: `"restore"` (the default) restores the memory snapshot; `"reboot"`
            cold-boots from disk state, so writes not flushed before the pause may be lost.
            Rejected where filesystem-only resume is not enabled; a no-op for a snapshot
            without memory or a sandbox that is already running. A value outside the two
            literals raises `InvalidArgumentException`.
            Needs a control plane that knows this option: E2B Cloud, or a self-hosted or BYOC
            deployment built from `e2b-dev/runtime` at or after the commit that added the `memory`
            field to connect/resume (2026-08-20). An older control plane drops the field and
            restores memory while answering as if the request had succeeded.
            Pass a ``SandboxOnResumeOptions`` dict (``action``, ``memory_mb``, ``cpu_count``) to also
            choose the memory and CPUs it resumes with. A sandbox that is already running keeps its
            sizes and they are ignored. For a paused sandbox, a size its template or the team cannot
            take is refused by the API; a size it can take is ignored when another request is already
            resuming the sandbox. Read them back with ``get_info()``. The sizes need a control plane
            built from `e2b-dev/runtime` at or after 2026-11-25; an older one drops them and resumes
            at the paused sizes with no error. An unknown action or key, or a size that is not a
            positive integer, raises `InvalidArgumentException`.
        :raises GuestUnresponsiveException: when the paused sandbox's snapshot was taken while its guest agent was not responding (``envd_unresponsive_at_pause``); connect with ``on_resume="reboot"``.
        :return: A running sandbox instance

        @example
        ```python
        sandbox = await AsyncSandbox.create()
        await AsyncSandbox.pause(sandbox.sandbox_id)

        # Another code block
        same_sandbox = await AsyncSandbox.connect(sandbox.sandbox_id)
        ```
        """
        ...

    @class_method_variant("_cls_connect_sandbox")
    async def connect(
        self,
        timeout: Optional[int] = None,
        *,
        on_resume: Union[SandboxOnResume, SandboxOnResumeOptions, None] = "restore",
        **opts: Unpack[ApiParams],
    ) -> Self:
        """
        Connect to a sandbox. If the sandbox is paused, it will be automatically resumed.
        Sandbox must be either running or be paused.

        With sandbox ID you can connect to the same sandbox from different places or environments (serverless functions, etc).

        :param timeout: Timeout for the sandbox in **seconds**
            For running sandboxes, the timeout will update only if the new timeout is longer than the existing one.
        :param on_resume: `"restore"` (the default) restores the memory snapshot; `"reboot"`
            cold-boots from disk state, so writes not flushed before the pause may be lost.
            Rejected where filesystem-only resume is not enabled; a no-op for a snapshot
            without memory or a sandbox that is already running. A value outside the two
            literals raises `InvalidArgumentException`.
            Needs a control plane that knows this option: E2B Cloud, or a self-hosted or BYOC
            deployment built from `e2b-dev/runtime` at or after the commit that added the `memory`
            field to connect/resume (2026-08-20). An older control plane drops the field and
            restores memory while answering as if the request had succeeded.
            Pass a ``SandboxOnResumeOptions`` dict (``action``, ``memory_mb``, ``cpu_count``) to also
            choose the memory and CPUs it resumes with. A sandbox that is already running keeps its
            sizes and they are ignored. For a paused sandbox, a size its template or the team cannot
            take is refused by the API; a size it can take is ignored when another request is already
            resuming the sandbox. Read them back with ``get_info()``. The sizes need a control plane
            built from `e2b-dev/runtime` at or after 2026-11-25; an older one drops them and resumes
            at the paused sizes with no error. An unknown action or key, or a size that is not a
            positive integer, raises `InvalidArgumentException`.
        :raises GuestUnresponsiveException: when the paused sandbox's snapshot was taken while its guest agent was not responding (``envd_unresponsive_at_pause``); connect with ``on_resume="reboot"``.
        :return: A running sandbox instance

        @example
        ```python
        sandbox = await AsyncSandbox.create()
        await sandbox.pause()

        # Another code block
        same_sandbox = await sandbox.connect()
        ```
        """
        if self.connection_config.debug:
            # Skip connecting to the sandbox in debug mode
            return self

        await SandboxApi._cls_connect(
            sandbox_id=self.sandbox_id,
            timeout=timeout,
            on_resume=on_resume,
            **self.connection_config.get_api_params(**opts),
        )

        return self

    @overload
    async def fork(
        self,
        timeout: Optional[int] = None,
        count: Optional[int] = None,
        **opts: Unpack[ApiParams],
    ) -> List[Union[Self, Exception]]:
        """
        Fork the sandbox.

        The sandbox is checkpointed in place (briefly paused, snapshotted with
        its full memory state, and resumed — its ID and expiration stay
        untouched) and `count` new sandboxes are created from that snapshot.
        All forks boot from the same snapshot, so the snapshot is captured once
        regardless of count.

        Each fork succeeds or fails independently — the returned list contains
        one entry per requested fork, either a running `AsyncSandbox` instance
        or an exception describing why that fork failed to start. Per-fork
        error codes map to the same exception classes as other API errors
        (e.g. 429 to `RateLimitException`).

        :param timeout: Timeout for the forked sandboxes in **seconds**.
        :param count: Number of forked sandboxes to create. An integer between 1 and 20. Omitted, the API default applies.

        :return: List with one entry per requested fork — a sandbox instance or an exception

        @example
        ```python
        sandbox = await AsyncSandbox.create()

        fork1, fork2 = await sandbox.fork(count=2)
        ```
        """
        ...

    @overload
    @staticmethod
    async def fork(
        sandbox_id: str,
        timeout: Optional[int] = None,
        count: Optional[int] = None,
        logger: Optional[logging.Logger] = None,
        **opts: Unpack[ApiParams],
    ) -> List[Union["AsyncSandbox", Exception]]:
        """
        Fork a running sandbox specified by sandbox ID.

        The sandbox is checkpointed in place (briefly paused, snapshotted with
        its full memory state, and resumed — its ID and expiration stay
        untouched) and `count` new sandboxes are created from that snapshot.
        All forks boot from the same snapshot, so the snapshot is captured once
        regardless of count.

        Each fork succeeds or fails independently — the returned list contains
        one entry per requested fork, either a running `AsyncSandbox` instance
        or an exception describing why that fork failed to start. Per-fork
        error codes map to the same exception classes as other API errors
        (e.g. 429 to `RateLimitException`).

        :param sandbox_id: Sandbox ID
        :param timeout: Timeout for the forked sandboxes in **seconds**.
        :param count: Number of forked sandboxes to create. An integer between 1 and 20. Omitted, the API default applies.
        :param logger: Logger used for request and response logging for the forked sandboxes. Accepts any standard library `logging.Logger`. When omitted, no request/response logging is emitted.

        :return: List with one entry per requested fork — a sandbox instance or an exception

        @example
        ```python
        sandbox = await AsyncSandbox.create()

        fork1, fork2 = await AsyncSandbox.fork(sandbox.sandbox_id, count=2)
        ```
        """
        ...

    @class_method_variant("_cls_fork_sandbox")
    async def fork(
        self,
        timeout: Optional[int] = None,
        count: Optional[int] = None,
        **opts: Unpack[ApiParams],
    ) -> List[Union[Self, Exception]]:
        """
        Fork the sandbox.

        The sandbox is checkpointed in place (briefly paused, snapshotted with
        its full memory state, and resumed — its ID and expiration stay
        untouched) and `count` new sandboxes are created from that snapshot.
        All forks boot from the same snapshot, so the snapshot is captured once
        regardless of count.

        Each fork succeeds or fails independently — the returned list contains
        one entry per requested fork, either a running `AsyncSandbox` instance
        or an exception describing why that fork failed to start. Per-fork
        error codes map to the same exception classes as other API errors
        (e.g. 429 to `RateLimitException`).

        :param timeout: Timeout for the forked sandboxes in **seconds**.
        :param count: Number of forked sandboxes to create. An integer between 1 and 20. Omitted, the API default applies.

        :return: List with one entry per requested fork — a sandbox instance or an exception

        @example
        ```python
        sandbox = await AsyncSandbox.create()

        fork1, fork2 = await sandbox.fork(count=2)
        ```
        """
        return await type(self)._cls_fork_sandbox(
            self.sandbox_id,
            timeout=timeout,
            count=count,
            **self.connection_config.get_api_params(**opts),
        )

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc_value, traceback):
        await self.kill()

    @overload
    async def kill(
        self,
        **opts: Unpack[ApiParams],
    ) -> bool:
        """
        Kill the sandbox.

        :return: `True` if the sandbox was killed, `False` if the sandbox was not found
        """
        ...

    @overload
    @staticmethod
    async def kill(
        sandbox_id: str,
        **opts: Unpack[ApiParams],
    ) -> bool:
        """
        Kill the sandbox specified by sandbox ID.

        :param sandbox_id: Sandbox ID

        :return: `True` if the sandbox was killed, `False` if the sandbox was not found
        """
        ...

    @class_method_variant("_cls_kill")
    async def kill(
        self,
        **opts: Unpack[ApiParams],
    ) -> bool:
        """
        Kill the sandbox specified by sandbox ID.

        :return: `True` if the sandbox was killed, `False` if the sandbox was not found
        """
        if self.connection_config.debug:
            # Skip killing the sandbox in debug mode
            return True

        return await SandboxApi._cls_kill(
            sandbox_id=self.sandbox_id,
            **self.connection_config.get_api_params(**opts),
        )

    @overload
    async def set_timeout(
        self,
        timeout: int,
        **opts: Unpack[ApiParams],
    ) -> None:
        """
        Set the timeout of the sandbox.
        This method can extend or reduce the sandbox timeout set when creating the sandbox or from the last call to `.set_timeout`.

        The maximum time a sandbox can be kept alive is 24 hours (86_400 seconds) for Pro users and 1 hour (3_600 seconds) for Hobby users.

        :param timeout: Timeout for the sandbox in **seconds**
        """
        ...

    @overload
    @staticmethod
    async def set_timeout(
        sandbox_id: str,
        timeout: int,
        **opts: Unpack[ApiParams],
    ) -> None:
        """
        Set the timeout of the specified sandbox.
        This method can extend or reduce the sandbox timeout set when creating the sandbox or from the last call to `.set_timeout`.

        The maximum time a sandbox can be kept alive is 24 hours (86_400 seconds) for Pro users and 1 hour (3_600 seconds) for Hobby users.

        :param sandbox_id: Sandbox ID
        :param timeout: Timeout for the sandbox in **seconds**
        """
        ...

    @class_method_variant("_cls_set_timeout")
    async def set_timeout(
        self,
        timeout: int,
        **opts: Unpack[ApiParams],
    ) -> None:
        """
        Set the timeout of the specified sandbox.
        This method can extend or reduce the sandbox timeout set when creating the sandbox or from the last call to `.set_timeout`.

        The maximum time a sandbox can be kept alive is 24 hours (86_400 seconds) for Pro users and 1 hour (3_600 seconds) for Hobby users.

        :param timeout: Timeout for the sandbox in **seconds**
        """
        await SandboxApi._cls_set_timeout(
            sandbox_id=self.sandbox_id,
            timeout=timeout,
            **self.connection_config.get_api_params(**opts),
        )

    @overload
    async def set_paused_retention(
        self,
        paused_retention: Optional[int],
        **opts: Unpack[ApiParams],
    ) -> None:
        """
        Set how long the sandbox may stay paused and unused before it is deleted,
        replacing the retention set on create or by an earlier call.

        For a paused sandbox the clock restarts: it is deleted `paused_retention`
        seconds after this call, or never when the retention is removed. A running
        sandbox keeps the new retention for when its current run ends.

        :param paused_retention: Paused retention in **seconds**, from 1 hour
            (``3_600``) to 100 years (``3_153_600_000``), or ``None`` to remove it.
        """
        ...

    @overload
    @staticmethod
    async def set_paused_retention(
        sandbox_id: str,
        paused_retention: Optional[int],
        **opts: Unpack[ApiParams],
    ) -> None:
        """
        Set how long the sandbox specified by sandbox ID may stay paused and unused
        before it is deleted, replacing the retention set on create or by an earlier
        call.

        For a paused sandbox the clock restarts: it is deleted `paused_retention`
        seconds after this call, or never when the retention is removed. A running
        sandbox keeps the new retention for when its current run ends.

        :param sandbox_id: Sandbox ID
        :param paused_retention: Paused retention in **seconds**, from 1 hour
            (``3_600``) to 100 years (``3_153_600_000``), or ``None`` to remove it.
        :param api_key: E2B API key to use for authentication, defaults to ``E2B_API_KEY`` environment variable
        :param api_headers: Additional headers to send with E2B API requests
        :param headers: Additional headers to send with the request (deprecated, use ``api_headers``)
        :param domain: E2B domain to use, defaults to ``E2B_DOMAIN`` environment variable
        :param debug: Debug mode, defaults to ``E2B_DEBUG`` environment variable; the call does nothing in debug mode
        :param request_timeout: Timeout for the request in **seconds**, defaults to 60 seconds
        :param retries: Number of control-plane retries for retryable responses, defaults to 3
        :param proxy: Proxy to use for the request
        :param http_version: HTTP version for the request, defaults to ``E2B_HTTP_VERSION`` environment variable or ``"2"``
        :param api_url: URL to use for the API (deprecated, for internal use only)
        :param sandbox_url: URL to connect to the sandbox (deprecated)
        :param validate_api_key: Deprecated, has no effect

        :raises InvalidArgumentException: If ``paused_retention`` is not an ``int``.
        :raises SandboxNotFoundException: If the sandbox does not exist.
        :raises SandboxException: With status 400 if ``paused_retention`` is outside
            the range, and with status 409 while the sandbox is changing state
            (pausing or resuming); retry once it settles.
        """
        ...

    @class_method_variant("_cls_set_paused_retention")
    async def set_paused_retention(
        self,
        paused_retention: Optional[int],
        **opts: Unpack[ApiParams],
    ) -> None:
        """
        Set how long the sandbox may stay paused and unused before it is deleted,
        replacing the retention set on create or by an earlier call.

        For a paused sandbox the clock restarts: it is deleted `paused_retention`
        seconds after this call, or never when the retention is removed. A running
        sandbox keeps the new retention for when its current run ends.

        :param paused_retention: Paused retention in **seconds**, from 1 hour
            (``3_600``) to 100 years (``3_153_600_000``), or ``None`` to remove it.

        :raises InvalidArgumentException: If ``paused_retention`` is not an ``int``.
        :raises SandboxNotFoundException: If the sandbox does not exist.
        :raises SandboxException: With status 400 if ``paused_retention`` is outside
            the range, and with status 409 while the sandbox is changing state
            (pausing or resuming); retry once it settles.

        Example::

            await sandbox.set_paused_retention(24 * 3600)  # delete after a day paused
            await sandbox.set_paused_retention(None)  # keep it until deleted explicitly
        """
        await SandboxApi._cls_set_paused_retention(
            sandbox_id=self.sandbox_id,
            paused_retention=paused_retention,
            **self.connection_config.get_api_params(**opts),
        )

    @overload
    async def update_network(
        self,
        network: SandboxNetworkUpdate,
        **opts: Unpack[ApiParams],
    ) -> None:
        """
        Update the network configuration of the sandbox.

        Replaces the current egress configuration atomically — fields that are
        omitted are cleared on the server.

        :param network: New network configuration.
        """
        ...

    @overload
    @staticmethod
    async def update_network(
        sandbox_id: str,
        network: SandboxNetworkUpdate,
        **opts: Unpack[ApiParams],
    ) -> None:
        """
        Update the network configuration of the sandbox specified by sandbox ID.

        Replaces the current egress configuration atomically — fields that are
        omitted are cleared on the server.

        :param sandbox_id: Sandbox ID.
        :param network: New network configuration.
        """
        ...

    @class_method_variant("_cls_update_network")
    async def update_network(
        self,
        network: SandboxNetworkUpdate,
        **opts: Unpack[ApiParams],
    ) -> None:
        """
        Update the network configuration of the sandbox.

        Replaces the current egress configuration atomically — fields that are
        omitted are cleared on the server.

        :param network: New network configuration.
        """
        await SandboxApi._cls_update_network(
            sandbox_id=self.sandbox_id,
            network=network,
            **self.connection_config.get_api_params(**opts),
        )

    @overload
    async def get_info(
        self,
        **opts: Unpack[ApiParams],
    ) -> SandboxInfo:
        """
        Get sandbox information like sandbox ID, template, metadata, started at/end at date.

        :return: Sandbox info
        """
        ...

    @overload
    @staticmethod
    async def get_info(
        sandbox_id: str,
        **opts: Unpack[ApiParams],
    ) -> SandboxInfo:
        """
        Get sandbox information like sandbox ID, template, metadata, started at/end at date.
        :param sandbox_id: Sandbox ID

        :return: Sandbox info
        """
        ...

    @class_method_variant("_cls_get_info")
    async def get_info(
        self,
        **opts: Unpack[ApiParams],
    ) -> SandboxInfo:
        """
        Get sandbox information like sandbox ID, template, metadata, started at/end at date.

        :return: Sandbox info
        """

        return await SandboxApi._cls_get_info(
            sandbox_id=self.sandbox_id,
            **self.connection_config.get_api_params(**opts),
        )

    @overload
    async def get_metrics(
        self,
        start: Optional[datetime.datetime] = None,
        end: Optional[datetime.datetime] = None,
        **opts: Unpack[ApiParams],
    ) -> List[SandboxMetrics]:
        """
        Get the metrics of the current sandbox.

        :param start: Start time for the metrics, defaults to the start of the sandbox
        :param end: End time for the metrics, defaults to the current time

        :return: List of sandbox metrics containing CPU, memory and disk usage information
        """
        ...

    @overload
    @staticmethod
    async def get_metrics(
        sandbox_id: str,
        start: Optional[datetime.datetime] = None,
        end: Optional[datetime.datetime] = None,
        **opts: Unpack[ApiParams],
    ) -> List[SandboxMetrics]:
        """
        Get the metrics of the sandbox specified by sandbox ID.

        :param sandbox_id: Sandbox ID
        :param start: Start time for the metrics, defaults to the start of the sandbox
        :param end: End time for the metrics, defaults to the current time

        :return: List of sandbox metrics containing CPU, memory and disk usage information
        """
        ...

    @class_method_variant("_cls_get_metrics")
    async def get_metrics(
        self,
        start: Optional[datetime.datetime] = None,
        end: Optional[datetime.datetime] = None,
        **opts: Unpack[ApiParams],
    ) -> List[SandboxMetrics]:
        """
        Get the metrics of the current sandbox.

        :param start: Start time for the metrics, defaults to the start of the sandbox
        :param end: End time for the metrics, defaults to the current time

        :return: List of sandbox metrics containing CPU, memory and disk usage information
        """
        if self.connection_config.debug:
            # Skip getting the metrics in debug mode
            return []

        if self._envd_version < Version("0.1.5"):
            raise TemplateException(
                "You need to update the template to use the new SDK."
            )

        if self._envd_version < Version("0.2.4"):
            logger.warning(
                "Disk metrics are not supported in this version of the sandbox, please rebuild the template to get disk metrics."
            )

        return await SandboxApi._cls_get_metrics(
            sandbox_id=self.sandbox_id,
            start=start,
            end=end,
            **self.connection_config.get_api_params(**opts),
        )

    @overload
    async def pause(
        self,
        keep_memory: Optional[bool] = None,
        *,
        mode: Optional[SnapshotMode] = None,
        strict: bool = False,
        **opts: Unpack[ApiParams],
    ) -> bool:
        """
        Pause the sandbox.

        :param keep_memory: :deprecated: Use `mode` instead: `keep_memory=False` is `mode="filesystem"`, `keep_memory=True` is `mode="full"`.
        :param mode: What the pause persists. With `"filesystem"`, the in-memory state is dropped and only the filesystem is persisted; resuming such a sandbox cold-boots (reboots) it from disk, losing running processes and open connections. Defaults to `"full"` (memory and filesystem).
        :param strict: Refuse the pause when the sandbox's guest agent (envd) does not respond: it raises :class:`ServiceBusyException` and the sandbox keeps running. Otherwise the memory snapshot is taken anyway and marked (`envd_unresponsive_at_pause` in sandbox info); such a sandbox then resumes only with `on_resume="reboot"`, which cold-boots it from disk. A `mode="filesystem"` pause always requires a responding guest agent.

        :return: `True` if the sandbox got paused, `False` if the sandbox was already paused
        """
        ...

    @overload
    @staticmethod
    async def pause(
        sandbox_id: str,
        keep_memory: Optional[bool] = None,
        *,
        mode: Optional[SnapshotMode] = None,
        strict: bool = False,
        **opts: Unpack[ApiParams],
    ) -> bool:
        """
        Pause the sandbox specified by sandbox ID.

        :param sandbox_id: Sandbox ID
        :param keep_memory: :deprecated: Use `mode` instead: `keep_memory=False` is `mode="filesystem"`, `keep_memory=True` is `mode="full"`.
        :param mode: What the pause persists. With `"filesystem"`, the in-memory state is dropped and only the filesystem is persisted; resuming such a sandbox cold-boots (reboots) it from disk, losing running processes and open connections. Defaults to `"full"` (memory and filesystem).
        :param strict: Refuse the pause when the sandbox's guest agent (envd) does not respond: it raises :class:`ServiceBusyException` and the sandbox keeps running. Otherwise the memory snapshot is taken anyway and marked (`envd_unresponsive_at_pause` in sandbox info); such a sandbox then resumes only with `on_resume="reboot"`, which cold-boots it from disk. A `mode="filesystem"` pause always requires a responding guest agent.

        :return: `True` if the sandbox got paused, `False` if the sandbox was already paused
        """
        ...

    @class_method_variant("_cls_pause")
    async def pause(
        self,
        keep_memory: Optional[bool] = None,
        *,
        mode: Optional[SnapshotMode] = None,
        strict: bool = False,
        **opts: Unpack[ApiParams],
    ) -> bool:
        """
        Pause the sandbox.

        :param keep_memory: :deprecated: Use `mode` instead: `keep_memory=False` is `mode="filesystem"`, `keep_memory=True` is `mode="full"`.
        :param mode: What the pause persists. With `"filesystem"`, the in-memory state is dropped and only the filesystem is persisted; resuming such a sandbox cold-boots (reboots) it from disk, losing running processes and open connections. Defaults to `"full"` (memory and filesystem).
        :param strict: Refuse the pause when the sandbox's guest agent (envd) does not respond: it raises :class:`ServiceBusyException` and the sandbox keeps running. Otherwise the memory snapshot is taken anyway and marked (`envd_unresponsive_at_pause` in sandbox info); such a sandbox then resumes only with `on_resume="reboot"`, which cold-boots it from disk. A `mode="filesystem"` pause always requires a responding guest agent.

        :return: `True` if the sandbox got paused, `False` if the sandbox was already paused
        """

        return await SandboxApi._cls_pause(
            sandbox_id=self.sandbox_id,
            keep_memory=keep_memory,
            mode=mode,
            strict=strict,
            **self.connection_config.get_api_params(**opts),
        )

    @overload
    async def beta_pause(
        self,
        keep_memory: Optional[bool] = None,
        *,
        mode: Optional[SnapshotMode] = None,
        **opts: Unpack[ApiParams],
    ) -> bool:
        """
        Pause the sandbox.

        :deprecated: Use `pause()` instead.

        :param keep_memory: :deprecated: Use `mode` instead: `keep_memory=False` is `mode="filesystem"`, `keep_memory=True` is `mode="full"`.
        :param mode: What the pause persists. With `"filesystem"`, only the filesystem is persisted and resuming cold-boots the sandbox. Defaults to `"full"` (memory and filesystem).

        :return: `True` if the sandbox got paused, `False` if the sandbox was already paused
        """
        ...

    @overload
    @staticmethod
    async def beta_pause(
        sandbox_id: str,
        keep_memory: Optional[bool] = None,
        *,
        mode: Optional[SnapshotMode] = None,
        **opts: Unpack[ApiParams],
    ) -> bool:
        """
        Pause the sandbox specified by sandbox ID.

        :deprecated: Use `pause()` instead.

        :param sandbox_id: Sandbox ID
        :param keep_memory: :deprecated: Use `mode` instead: `keep_memory=False` is `mode="filesystem"`, `keep_memory=True` is `mode="full"`.
        :param mode: What the pause persists. With `"filesystem"`, only the filesystem is persisted and resuming cold-boots the sandbox. Defaults to `"full"` (memory and filesystem).
        :param api_key: E2B API key to use for authentication, defaults to ``E2B_API_KEY`` environment variable
        :param api_headers: Additional headers to send with E2B API requests
        :param domain: E2B domain to use, defaults to ``E2B_DOMAIN`` environment variable
        :param debug: Debug mode, defaults to ``E2B_DEBUG`` environment variable; the call does nothing in debug mode
        :param request_timeout: Timeout for the request in **seconds**, defaults to 60 seconds

        :return: `True` if the sandbox got paused, `False` if the sandbox was already paused
        """
        ...

    @class_method_variant("_cls_pause")
    async def beta_pause(
        self,
        keep_memory: Optional[bool] = None,
        *,
        mode: Optional[SnapshotMode] = None,
        **opts: Unpack[ApiParams],
    ) -> bool:
        """
        Pause the sandbox.

        :deprecated: Use `pause()` instead.

        :param keep_memory: :deprecated: Use `mode` instead: `keep_memory=False` is `mode="filesystem"`, `keep_memory=True` is `mode="full"`.
        :param mode: What the pause persists. With `"filesystem"`, only the filesystem is persisted and resuming cold-boots the sandbox. Defaults to `"full"` (memory and filesystem).

        :return: `True` if the sandbox got paused, `False` if the sandbox was already paused
        """
        return await self.pause(keep_memory=keep_memory, mode=mode, **opts)

    @overload
    async def create_snapshot(
        self,
        name: Optional[str] = None,
        *,
        mode: Optional[SnapshotMode] = None,
        **opts: Unpack[ApiParams],
    ) -> SnapshotInfo:
        """
        Create a snapshot of the sandbox's current state.

        The sandbox will be paused while the snapshot is being created.
        The snapshot can be used to create new sandboxes with the same filesystem and state.
        Snapshots are persistent and survive sandbox deletion.

        Use the returned `snapshot_id` with `AsyncSandbox.create(snapshot_id)` to create a new sandbox from the snapshot.

        :param name: Optional name for the snapshot template. If a snapshot template with this name already exists, a new build will be assigned to the existing template instead of creating a new one.
        :param mode: What the snapshot persists. With `"filesystem"`, only the filesystem is persisted: the snapshot is smaller and faster to take, and sandboxes created from it cold-boot (start fresh from disk) instead of restoring memory, so they begin without the running processes, in-memory state and open connections of the source sandbox. The source sandbox keeps running either way. Defaults to `"full"` (memory and filesystem).
        :raises SandboxException: when the API refuses a filesystem-only snapshot (``mode="filesystem"``). ``status_code`` 400 means the feature is not enabled for the team (``snapshot_filesystem_only_disabled``); 409 means the sandbox's node runs an orchestrator that predates the option (``snapshot_filesystem_only_unsupported_node``). A full memory snapshot still works in both cases; for 409, pause and resume the sandbox and retry.

        :return: Snapshot information including the snapshot ID and names
        """
        ...

    @overload
    @staticmethod
    async def create_snapshot(
        sandbox_id: str,
        name: Optional[str] = None,
        *,
        mode: Optional[SnapshotMode] = None,
        **opts: Unpack[ApiParams],
    ) -> SnapshotInfo:
        """
        Create a snapshot from the sandbox specified by sandbox ID.

        The sandbox will be paused while the snapshot is being created.

        :param sandbox_id: Sandbox ID
        :param name: Optional name for the snapshot template. If a snapshot template with this name already exists, a new build will be assigned to the existing template instead of creating a new one.
        :param mode: What the snapshot persists. With `"filesystem"`, only the filesystem is persisted: the snapshot is smaller and faster to take, and sandboxes created from it cold-boot (start fresh from disk) instead of restoring memory, so they begin without the running processes, in-memory state and open connections of the source sandbox. The source sandbox keeps running either way. Defaults to `"full"` (memory and filesystem).
        :raises SandboxException: when the API refuses a filesystem-only snapshot (``mode="filesystem"``). ``status_code`` 400 means the feature is not enabled for the team (``snapshot_filesystem_only_disabled``); 409 means the sandbox's node runs an orchestrator that predates the option (``snapshot_filesystem_only_unsupported_node``). A full memory snapshot still works in both cases; for 409, pause and resume the sandbox and retry.

        :return: Snapshot information including the snapshot ID and names
        """
        ...

    @class_method_variant("_cls_create_snapshot")
    async def create_snapshot(
        self,
        name: Optional[str] = None,
        *,
        mode: Optional[SnapshotMode] = None,
        **opts: Unpack[ApiParams],
    ) -> SnapshotInfo:
        """
        Create a snapshot of the sandbox's current state.

        The sandbox will be paused while the snapshot is being created.
        The snapshot can be used to create new sandboxes with the same filesystem and state.
        Snapshots are persistent and survive sandbox deletion.

        Use the returned `snapshot_id` with `AsyncSandbox.create(snapshot_id)` to create a new sandbox from the snapshot.

        :param name: Optional name for the snapshot template. If a snapshot template with this name already exists, a new build will be assigned to the existing template instead of creating a new one.
        :param mode: What the snapshot persists. With `"filesystem"`, only the filesystem is persisted: the snapshot is smaller and faster to take, and sandboxes created from it cold-boot (start fresh from disk) instead of restoring memory, so they begin without the running processes, in-memory state and open connections of the source sandbox. The source sandbox keeps running either way. Defaults to `"full"` (memory and filesystem).
        :raises SandboxException: when the API refuses a filesystem-only snapshot (``mode="filesystem"``). ``status_code`` 400 means the feature is not enabled for the team (``snapshot_filesystem_only_disabled``); 409 means the sandbox's node runs an orchestrator that predates the option (``snapshot_filesystem_only_unsupported_node``). A full memory snapshot still works in both cases; for 409, pause and resume the sandbox and retry.

        :return: Snapshot information including the snapshot ID and names
        """
        return await SandboxApi._cls_create_snapshot(
            sandbox_id=self.sandbox_id,
            name=name,
            mode=mode,
            **self.connection_config.get_api_params(**opts),
        )

    @overload
    def list_snapshots(
        self,
        limit: Optional[int] = None,
        next_token: Optional[str] = None,
        name: Optional[str] = None,
        **opts: Unpack[ApiParams],
    ) -> AsyncSnapshotPaginator:
        """
        List snapshots for this sandbox.

        :param limit: Maximum number of snapshots to return per page
        :param next_token: Token for pagination
        :param name: Filter snapshots by name or ID, optionally tag-qualified (e.g. "my-snapshot", "my-project/my-snapshot" or "my-snapshot:v1")

        :return: Paginator for listing snapshots
        """
        ...

    @overload
    @staticmethod
    def list_snapshots(
        sandbox_id: Optional[str] = None,
        limit: Optional[int] = None,
        next_token: Optional[str] = None,
        name: Optional[str] = None,
        **opts: Unpack[ApiParams],
    ) -> AsyncSnapshotPaginator:
        """
        List all snapshots.

        :param sandbox_id: Filter snapshots by source sandbox ID
        :param limit: Maximum number of snapshots to return per page
        :param next_token: Token for pagination
        :param name: Filter snapshots by name or ID, optionally tag-qualified (e.g. "my-snapshot", "my-project/my-snapshot" or "my-snapshot:v1")

        :return: Paginator for listing snapshots
        """
        ...

    @class_method_variant("_cls_list_snapshots")
    def list_snapshots(
        self,
        limit: Optional[int] = None,
        next_token: Optional[str] = None,
        name: Optional[str] = None,
        **opts: Unpack[ApiParams],
    ) -> AsyncSnapshotPaginator:
        """
        List snapshots for this sandbox.

        :param limit: Maximum number of snapshots to return per page
        :param next_token: Token for pagination
        :param name: Filter snapshots by name or ID, optionally tag-qualified (e.g. "my-snapshot", "my-project/my-snapshot" or "my-snapshot:v1")

        :return: Paginator for listing snapshots
        """
        return AsyncSnapshotPaginator(
            sandbox_id=self.sandbox_id,
            name=name,
            limit=limit,
            next_token=next_token,
            **self.connection_config.get_api_params(**opts),
        )

    @classmethod
    def _cls_list_snapshots(
        cls,
        sandbox_id: Optional[str] = None,
        limit: Optional[int] = None,
        next_token: Optional[str] = None,
        name: Optional[str] = None,
        **opts: Unpack[ApiParams],
    ) -> AsyncSnapshotPaginator:
        return AsyncSnapshotPaginator(
            sandbox_id=sandbox_id,
            name=name,
            limit=limit,
            next_token=next_token,
            **cls._resolve_api_params(**opts),
        )

    @classmethod
    async def delete_snapshot(
        cls,
        snapshot_id: str,
        **opts: Unpack[ApiParams],
    ) -> bool:
        """
        Delete a snapshot.

        :param snapshot_id: Snapshot ID
        :return: `True` if the snapshot was deleted, `False` if it was not found
        """
        return await cls._cls_delete_snapshot(
            snapshot_id=snapshot_id,
            **opts,
        )

    async def get_mcp_token(self) -> Optional[str]:
        """
        Get the MCP token for the sandbox.

        :return: MCP token for the sandbox, or None if MCP is not enabled.
        """
        if not self._mcp_token:
            self._mcp_token = await self.files.read(
                "/etc/mcp-gateway/.token", user="root"
            )
        return self._mcp_token

    @classmethod
    async def _cls_connect_sandbox(
        cls,
        sandbox_id: str,
        timeout: Optional[int] = None,
        logger: Optional[logging.Logger] = None,
        *,
        on_resume: Union[SandboxOnResume, SandboxOnResumeOptions, None] = "restore",
        **opts: Unpack[ApiParams],
    ) -> Self:
        params = cls._resolve_api_params(**opts)
        debug = ConnectionConfig(**params).debug
        if debug:
            sandbox_domain = None
            envd_version = ENVD_DEBUG_FALLBACK
            envd_access_token = None
            traffic_access_token = None
        else:
            sandbox = await SandboxApi._cls_connect(
                sandbox_id=sandbox_id,
                timeout=timeout,
                on_resume=on_resume,
                logger=logger,
                **params,
            )

            sandbox_id = sandbox.sandbox_id
            sandbox_domain = sandbox.sandbox_domain
            envd_version = Version(sandbox.envd_version)
            envd_access_token = sandbox.envd_access_token
            traffic_access_token = sandbox.traffic_access_token

        sandbox_headers = {
            "E2b-Sandbox-Id": sandbox_id,
            "E2b-Sandbox-Port": str(ConnectionConfig.envd_port),
        }
        if envd_access_token is not None and not isinstance(envd_access_token, Unset):
            sandbox_headers["X-Access-Token"] = envd_access_token

        connection_config = ConnectionConfig(
            extra_sandbox_headers=sandbox_headers,
            logger=logger,
            **params,
        )

        return cls(
            sandbox_id=sandbox_id,
            sandbox_domain=sandbox_domain,
            envd_version=envd_version,
            envd_access_token=envd_access_token,
            traffic_access_token=traffic_access_token,
            connection_config=connection_config,
        )

    @classmethod
    async def _cls_fork_sandbox(
        cls,
        sandbox_id: str,
        timeout: Optional[int] = None,
        count: Optional[int] = None,
        logger: Optional[logging.Logger] = None,
        **opts: Unpack[ApiParams],
    ) -> List[Union[Self, Exception]]:
        params = cls._resolve_api_params(**opts)
        responses = await SandboxApi._cls_fork(
            sandbox_id=sandbox_id,
            timeout=timeout,
            count=count,
            logger=logger,
            **params,
        )

        sandboxes: List[Union[Self, Exception]] = []
        for response in responses:
            if isinstance(response, Exception):
                sandboxes.append(response)
                continue

            sandbox_headers = {
                "E2b-Sandbox-Id": response.sandbox_id,
                "E2b-Sandbox-Port": str(ConnectionConfig.envd_port),
            }
            if response.envd_access_token is not None:
                sandbox_headers["X-Access-Token"] = response.envd_access_token

            connection_config = ConnectionConfig(
                extra_sandbox_headers=sandbox_headers,
                logger=logger,
                **params,
            )

            sandboxes.append(
                cls(
                    sandbox_id=response.sandbox_id,
                    sandbox_domain=response.sandbox_domain,
                    envd_version=Version(response.envd_version),
                    envd_access_token=response.envd_access_token,
                    traffic_access_token=response.traffic_access_token,
                    connection_config=connection_config,
                )
            )

        return sandboxes

    @classmethod
    async def _create(
        cls,
        template: Optional[str],
        timeout: Optional[int],
        metadata: Optional[Dict[str, str]],
        envs: Optional[Dict[str, str]],
        allow_internet_access: Optional[bool],
        mcp: Optional[McpServer] = None,
        network: Optional[SandboxNetworkOpts] = None,
        iam: Optional[SandboxIamOpts] = None,
        lifecycle: Optional[SandboxLifecycle] = None,
        volume_mounts: Optional[list] = None,
        logger: Optional[logging.Logger] = None,
        idempotency_key: Optional[str] = None,
        cpu_count: Optional[int] = None,
        memory_mb: Optional[int] = None,
        **opts: Unpack[ApiParams],
    ) -> Self:
        params = cls._resolve_api_params(**opts)
        extra_sandbox_headers = {}

        debug = ConnectionConfig(**params).debug
        if debug:
            sandbox_id = "debug_sandbox_id"
            sandbox_domain = None
            envd_version = ENVD_DEBUG_FALLBACK
            envd_access_token = None
            traffic_access_token = None
        else:
            response = await SandboxApi._create_sandbox(
                template=template or cls.default_template,
                timeout=timeout,
                metadata=metadata,
                env_vars=envs,
                allow_internet_access=allow_internet_access,
                mcp=mcp,
                network=network,
                iam=iam,
                lifecycle=lifecycle,
                volume_mounts=volume_mounts,
                logger=logger,
                idempotency_key=idempotency_key,
                cpu_count=cpu_count,
                memory_mb=memory_mb,
                **params,
            )

            sandbox_id = response.sandbox_id
            sandbox_domain = response.sandbox_domain
            envd_version = Version(response.envd_version)
            envd_access_token = response.envd_access_token
            traffic_access_token = response.traffic_access_token

            if envd_access_token is not None and not isinstance(
                envd_access_token, Unset
            ):
                extra_sandbox_headers["X-Access-Token"] = envd_access_token

        extra_sandbox_headers["E2b-Sandbox-Id"] = sandbox_id
        extra_sandbox_headers["E2b-Sandbox-Port"] = str(ConnectionConfig.envd_port)

        connection_config = ConnectionConfig(
            extra_sandbox_headers=extra_sandbox_headers,
            logger=logger,
            **params,
        )

        return cls(
            sandbox_id=sandbox_id,
            sandbox_domain=sandbox_domain,
            envd_version=envd_version,
            envd_access_token=envd_access_token,
            traffic_access_token=traffic_access_token,
            connection_config=connection_config,
        )
