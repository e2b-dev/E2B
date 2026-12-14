export { ApiClient } from './api'
export type { components, paths } from './api'
export type { ApiResponse, HttpClient } from './http/types'

export { ConnectionConfig } from './connectionConfig'
export type {
  ConnectionConfigOpts,
  ConnectionOpts,
  HttpVersion,
  Username,
} from './connectionConfig'
export {
  AuthenticationError,
  FileNotFoundError,
  GitAuthError,
  GitUpstreamError,
  InvalidArgumentError,
  NotEnoughSpaceError,
  NotFoundError,
  SandboxError,
  SandboxNotFoundError,
  SandboxNotRunningError,
  SandboxUnreachableError,
  TemplateError,
  TemplateNotFoundError,
  TimeoutError,
  RateLimitError,
  ServiceBusyError,
  GuestUnresponsiveError,
  BuildError,
  FileUploadError,
  VolumeError,
  VolumeNotFoundError,
  VolumePathNotFoundError,
  SecretError,
  SecretNotFoundError,
} from './errors'
export type { Logger } from './logs'
export type { UploadData } from './utils'

export { getSignature } from './sandbox/signature'

export { FileType } from './sandbox/filesystem'
export { SandboxPath } from './sandbox/filesystem/path'
export type {
  SandboxPathMkdirOpts,
  SandboxPathUnlinkOpts,
} from './sandbox/filesystem/path'
export type {
  WriteInfo,
  EntryInfo,
  Filesystem,
  FilesystemWriteOpts,
  FilesystemReadOpts,
} from './sandbox/filesystem'
export { FilesystemEventType } from './sandbox/filesystem/watchHandle'
export type {
  FilesystemEvent,
  WatchHandle,
} from './sandbox/filesystem/watchHandle'

export { CommandExitError } from './sandbox/commands/commandHandle'
export { CommandInputHandle } from './sandbox/commands/inputHandle'
export type { CommandStreamInputOpts } from './sandbox/commands/inputHandle'
export type {
  CommandOutput,
  CommandResult,
  Stdout,
  Stderr,
  PtyOutput,
  CommandHandle,
} from './sandbox/commands/commandHandle'
export type {
  SandboxInfo,
  SandboxMetrics,
  SandboxOpts,
  SandboxApiOpts,
  SandboxConnectOpts,
  SandboxOnResume,
  SandboxOnResumeOptions,
  SandboxForkOpts,
  SandboxMetricsOpts,
  SandboxPauseOpts,
  SandboxState,
  SandboxListOpts,
  SandboxListOrder,
  SandboxPaginator,
  SandboxIamOpts,
  SandboxIamToken,
  SandboxIamTokenType,
  SandboxEgressProxyOpts,
  SandboxEgressProxyTLSOpts,
  SandboxEgressProxyInfo,
  SandboxEgressProxyTLSInfo,
  SandboxNetworkOpts,
  SandboxNetworkInfo,
  SandboxNetworkSelector,
  SandboxNetworkSelectorContext,
  SandboxNetworkRule,
  SandboxNetworkRuleInfo,
  SandboxNetworkRules,
  SandboxNetworkTransform,
  SandboxNetworkTransformContext,
  SandboxNetworkTransformResolver,
  SandboxNetworkUpdate,
  SandboxOnTimeout,
  SandboxLifecycle,
  SandboxInfoLifecycle,
  SnapshotInfo,
  SnapshotListOpts,
  SnapshotPaginator,
  CreateSnapshotOpts,
  SnapshotMode,
} from './sandbox/sandboxApi'

export type { McpServer } from './sandbox/mcp'

export { Secret, SecretPaginator } from './secret'
export type {
  SecretInfo,
  SecretCreateOpts,
  SecretUpdateOpts,
  SecretGetInfoOpts,
  SecretExistsOpts,
  SecretDestroyOpts,
  SecretListOpts,
} from './secret'

export { ALL_TRAFFIC } from './sandbox/network'

export type {
  ProcessInfo,
  CommandRequestOpts,
  CommandConnectOpts,
  CommandStartOpts,
  Commands,
  Pty,
} from './sandbox/commands'

export { Git } from './sandbox/git'
export type {
  GitRequestOpts,
  GitCloneOpts,
  GitInitOpts,
  GitRemoteAddOpts,
  GitCommitOpts,
  GitAddOpts,
  GitResetMode,
  GitResetOpts,
  GitRestoreOpts,
  GitDeleteBranchOpts,
  GitPushOpts,
  GitPullOpts,
  GitDangerouslyAuthenticateOpts,
  GitConfigOpts,
  GitConfigScope,
  GitBranches,
  GitFileStatus,
  GitStatus,
  GitStatusLabel,
} from './sandbox/git'

export { Volume, VolumeFileType } from './volume'
export type {
  VolumeInfo,
  VolumeAndToken,
  VolumeEntryStat,
  VolumeMetadataOpts,
  VolumeReadOpts,
  VolumeWriteOpts,
  VolumeApiOpts,
  VolumeConnectionConfig,
  // Deprecated aliases, kept for backwards compatibility.
  VolumeMetadataOptions,
  VolumeWriteOptions,
} from './volume'

export { Sandbox }
import { Sandbox } from './sandbox'

export { E2B, type E2BClientOpts } from './client'

export default Sandbox

export * from './template'
export { DockerfileSyntaxError } from './template/dockerfileParser'

export {
  ReadyCmd,
  waitForPort,
  waitForURL,
  waitForProcess,
  waitForFile,
  waitForTimeout,
} from './template/readycmd'

export {
  LogEntry,
  LogEntryStart,
  LogEntryEnd,
  type LogEntryLevel,
  defaultBuildLogger,
} from './template/logger'
