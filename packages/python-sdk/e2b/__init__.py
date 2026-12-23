"""
Secure sandboxed cloud environments made for AI agents and AI apps.

Check docs [here](https://e2b.dev/docs).

E2B Sandbox is a secure cloud sandbox environment made for AI agents and AI
apps.
Sandboxes allow AI agents and apps to have long running cloud secure environments.
In these environments, large language models can use the same tools as humans do.

E2B Python SDK supports both sync and async API:

```py
from e2b import Sandbox

# Create sandbox
sandbox = Sandbox.create()
```

```py
from e2b import AsyncSandbox

# Create sandbox
sandbox = await AsyncSandbox.create()
```
"""

from .api import (
    ApiClient,
    client,
)
from .connection_config import (
    ApiParams,
    ConnectionConfig,
    HttpVersion,
    ProxyTypes,
    Username,
)
from .volume.connection_config import VolumeApiParams, VolumeConnectionConfig
from .exceptions import (
    AuthenticationException,
    FileNotFoundException,
    GitAuthException,
    GitUpstreamException,
    BuildException,
    FileUploadException,
    GuestUnresponsiveException,
    InvalidArgumentException,
    NotEnoughSpaceException,
    NotFoundException,
    RateLimitException,
    ServiceBusyException,
    SandboxException,
    SandboxNotFoundException,
    SandboxNotRunningException,
    SandboxUnreachableException,
    TemplateException,
    TemplateNotFoundException,
    TimeoutException,
    VolumeException,
    VolumeNotFoundException,
    VolumePathNotFoundException,
    SecretException,
    SecretNotFoundException,
)
from .sandbox.commands.command_handle import (
    CommandExitException,
    CommandResult,
    PtyOutput,
    PtySize,
    Stderr,
    Stdout,
)
from .sandbox.commands.main import ProcessInfo
from .sandbox.filesystem.filesystem import (
    AsyncWriteData,
    EntryInfo,
    FileType,
    WriteData,
    WriteInfo,
)
from .sandbox.filesystem.watch_handle import (
    FilesystemEvent,
    FilesystemEventType,
)
from .sandbox._git import GitBranches, GitFileStatus, GitResetMode, GitStatus
from .sandbox_sync.git import Git
from .sandbox.network import ALL_TRAFFIC
from .sandbox.signature import get_signature
from .sandbox.sandbox_api import (
    GitHubMcpServer,
    GitHubMcpServerConfig,
    McpServer,
    SandboxEgressProxyInfo,
    SandboxEgressProxyOpts,
    SandboxEgressProxyTLSInfo,
    SandboxEgressProxyTLSOpts,
    SandboxIamOpts,
    SandboxIamToken,
    SandboxIamTokenType,
    SandboxInfo,
    SandboxInfoLifecycle,
    SandboxMetrics,
    SandboxLifecycle,
    SandboxOnTimeout,
    SandboxNetworkInfo,
    SandboxNetworkOpts,
    SandboxNetworkRule,
    SandboxNetworkRuleInfo,
    SandboxNetworkRules,
    SandboxNetworkSelector,
    SandboxNetworkSelectorContext,
    SandboxNetworkTransform,
    SandboxNetworkTransformContext,
    SandboxNetworkTransformResolver,
    SandboxNetworkUpdate,
    SandboxOnResume,
    SandboxOnResumeOptions,
    SandboxListOrder,
    SandboxQuery,
    SandboxState,
    SnapshotInfo,
    SnapshotMode,
)
from .sandbox_async.commands.command_handle import AsyncCommandHandle
from .sandbox_async.commands.command_input_handle import AsyncCommandInputHandle
from .sandbox_async.filesystem.watch_handle import AsyncWatchHandle
from .sandbox_async.main import AsyncSandbox
from .sandbox_async.paginator import AsyncSandboxPaginator, AsyncSnapshotPaginator
from .sandbox_async.utils import OutputHandler
from .secret import (
    AsyncSecret,
    AsyncSecretPaginator,
    Secret,
    SecretInfo,
    SecretPaginator,
)
from .sandbox_sync.commands.command_handle import CommandHandle
from .sandbox_sync.filesystem.watch_handle import WatchHandle
from .sandbox_sync.main import Sandbox
from .sandbox_sync.paginator import SandboxPaginator, SnapshotPaginator
from .template.logger import (
    LogEntry,
    LogEntryEnd,
    LogEntryLevel,
    LogEntryStart,
    default_build_logger,
)
from .template.dockerfile_parser import DockerfileSyntaxError
from .template.main import TemplateBase, TemplateClass
from .template.readycmd import (
    ReadyCmd,
    wait_for_file,
    wait_for_port,
    wait_for_process,
    wait_for_timeout,
    wait_for_url,
)
from .template.types import (
    BuildInfo,
    BuildStatusReason,
    CopyItem,
    TemplateBuildInfo,
    TemplateBuildStatus,
    TemplateBuildStatusResponse,
    TemplateBuildWithTags,
    TemplateDetail,
    TemplateInfo,
    TemplateTag,
    TemplateTagInfo,
)
from .template_async.main import AsyncTemplate
from .template_async.paginator import (
    AsyncTemplateBuildPaginator,
    AsyncTemplatePaginator,
)
from .template_sync.main import Template
from .template_sync.paginator import TemplateBuildPaginator, TemplatePaginator

from .volume.volume_sync import Volume
from .volume.volume_async import AsyncVolume
from .client import E2B, E2BClientParams
from .volume.types import (
    VolumeInfo,
    VolumeAndToken,
    VolumeEntryStat,
    VolumeFileType,
)

from .startup_classification import (
    DEFAULT_STARTUP_MAX_RETRIES,
    StartupFailureCategory,
    StartupFailureResult,
    async_start_sandbox_with_classification,
    classify_startup_failure,
    start_sandbox_with_classification,
)

__all__ = [
    # Client
    "E2B",
    "E2BClientParams",
    # API
    "ApiClient",
    "client",
    # Connection config
    "ConnectionConfig",
    "VolumeConnectionConfig",
    "HttpVersion",
    "ProxyTypes",
    "ApiParams",
    "VolumeApiParams",
    "Username",
    # Exceptions
    "SandboxException",
    "ServiceBusyException",
    "TimeoutException",
    "NotFoundException",
    "FileNotFoundException",
    "SandboxNotFoundException",
    "SandboxNotRunningException",
    "SandboxUnreachableException",
    "AuthenticationException",
    "GitAuthException",
    "GitUpstreamException",
    "InvalidArgumentException",
    "NotEnoughSpaceException",
    "TemplateException",
    "TemplateNotFoundException",
    "DockerfileSyntaxError",
    "BuildException",
    "FileUploadException",
    "GuestUnresponsiveException",
    "RateLimitException",
    "VolumeException",
    "VolumeNotFoundException",
    "VolumePathNotFoundException",
    # Sandbox API
    "SandboxInfo",
    "SandboxInfoLifecycle",
    "SandboxMetrics",
    "ProcessInfo",
    "SandboxListOrder",
    "SandboxQuery",
    "SandboxState",
    "SandboxMetrics",
    "GitStatus",
    "GitBranches",
    "GitFileStatus",
    "GitResetMode",
    # Command handle
    "CommandResult",
    "Stderr",
    "Stdout",
    "CommandExitException",
    "PtyOutput",
    "PtySize",
    # Filesystem
    "FilesystemEvent",
    "FilesystemEventType",
    "EntryInfo",
    "WriteInfo",
    "WriteData",
    "AsyncWriteData",
    "FileType",
    # Network
    "SandboxEgressProxyOpts",
    "SandboxEgressProxyInfo",
    "SandboxEgressProxyTLSOpts",
    "SandboxEgressProxyTLSInfo",
    "SandboxNetworkOpts",
    "SandboxNetworkInfo",
    "SandboxNetworkSelector",
    "SandboxNetworkSelectorContext",
    "SandboxNetworkRule",
    "SandboxNetworkRuleInfo",
    "SandboxNetworkRules",
    "SandboxNetworkTransform",
    "SandboxNetworkTransformContext",
    "SandboxNetworkTransformResolver",
    "SandboxNetworkUpdate",
    "SandboxLifecycle",
    "SandboxOnTimeout",
    "SandboxOnResume",
    "SandboxOnResumeOptions",
    "ALL_TRAFFIC",
    # IAM
    "SandboxIamOpts",
    "SandboxIamToken",
    "SandboxIamTokenType",
    "Secret",
    "AsyncSecret",
    "SecretInfo",
    "SecretPaginator",
    "AsyncSecretPaginator",
    "SecretException",
    "SecretNotFoundException",
    # Snapshot
    "SnapshotInfo",
    "SnapshotMode",
    "SnapshotPaginator",
    "AsyncSnapshotPaginator",
    # Signature
    "get_signature",
    # Sync sandbox
    "Sandbox",
    "SandboxPaginator",
    "WatchHandle",
    "CommandHandle",
    # Async sandbox
    "OutputHandler",
    "AsyncSandboxPaginator",
    "AsyncSandbox",
    "AsyncWatchHandle",
    "AsyncCommandHandle",
    "AsyncCommandInputHandle",
    # Template
    "Template",
    "AsyncTemplate",
    "TemplateBase",
    "TemplateClass",
    "CopyItem",
    "BuildInfo",
    "BuildStatusReason",
    "TemplateBuildInfo",
    "TemplateBuildStatus",
    "TemplateBuildStatusResponse",
    "TemplateBuildWithTags",
    "TemplateDetail",
    "TemplateInfo",
    "TemplatePaginator",
    "AsyncTemplatePaginator",
    "TemplateBuildPaginator",
    "AsyncTemplateBuildPaginator",
    "TemplateTag",
    "TemplateTagInfo",
    "ReadyCmd",
    "wait_for_file",
    "wait_for_url",
    "wait_for_port",
    "wait_for_process",
    "wait_for_timeout",
    "LogEntry",
    "LogEntryStart",
    "LogEntryEnd",
    "LogEntryLevel",
    "default_build_logger",
    # MCP
    "McpServer",
    "GitHubMcpServer",
    "GitHubMcpServerConfig",
    # Git
    "Git",
    # Volume
    "Volume",
    "AsyncVolume",
    "VolumeInfo",
    "VolumeAndToken",
    "VolumeEntryStat",
    "VolumeFileType",
    # Startup failure classification
    "DEFAULT_STARTUP_MAX_RETRIES",
    "StartupFailureCategory",
    "StartupFailureResult",
    "async_start_sandbox_with_classification",
    "classify_startup_failure",
    "start_sandbox_with_classification",
]
