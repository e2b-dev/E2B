import { ApiClient, apiErrorFromCode, components, handleApiError } from '../api'
import {
  ClientFactory,
  ConnectionConfig,
  ConnectionOpts,
} from '../connectionConfig'
import { compareVersions } from '../version'
import { ALL_TRAFFIC } from './network'
import { iamTokenPlaceholders, validateIamTokenName } from './iam'
import {
  InvalidArgumentError,
  NotFoundError,
  SandboxError,
  SandboxNotFoundError,
  TemplateError,
} from '../errors'
import { Paginator } from '../paginator'
import { resolveIdempotencyKey } from '../retry'
import { timeoutToSeconds } from '../utils'
import { deleteTemplate } from '../template/buildApi'
import type { Volume } from '../volume'
import type { McpServer as BaseMcpServer } from './mcp'

/**
 * Extended MCP server configuration that includes base servers
 * and allows dynamic GitHub-based MCP servers with custom run and install commands.
 */
export type McpServer = BaseMcpServer | GitHubMcpServer

export type GitHubMcpServer = {
  [key: `github/${string}`]: {
    /**
     * Command to run the MCP server. Must start a stdio-compatible server.
     */
    runCmd: string
    /**
     * Command to install dependencies for the MCP server. Working directory is the root of the github repository.
     */
    installCmd?: string
    /**
     * Environment variables to set in the MCP process.
     */
    envs?: Record<string, string>
  }
}

/**
 * Transform applied to egress requests matching a {@link SandboxNetworkRule}.
 */
export type SandboxNetworkTransform = {
  /**
   * Headers to inject into the outbound request. Values override any headers
   * already present on the request.
   */
  headers?: Record<string, string>
}

/**
 * Context passed to a {@link SandboxNetworkRule} `transform` callback. Its
 * values are literal placeholder strings that the egress proxy resolves per
 * request, so the secret itself never leaves the platform.
 */
export type SandboxNetworkTransformContext = {
  /** Workload identity placeholders. */
  iam: {
    /**
     * Placeholder for each workload token registered in
     * {@link SandboxOpts.iam}, keyed by token name. `tokens.aws` is the string
     * `'${e2b.identity.tokens.aws}'`, which the egress proxy replaces with a
     * freshly minted token when it forwards the request.
     *
     * Reading a name that is not registered throws
     * {@link InvalidArgumentError} — the proxy never turns an unregistered name
     * into a token, so a typo would surface as a confusing auth failure at the
     * destination. The four names the runtime reads off any object it
     * serializes, awaits or coerces (`toJSON`, `then`, `toString`, `valueOf`)
     * throw on use rather than on the read.
     */
    tokens: Record<string, string>
  }
}

/**
 * Callback form of {@link SandboxNetworkRule.transform}. Invoked once while the
 * request is being built, with a context of placeholder strings.
 */
export type SandboxNetworkTransformResolver = (
  ctx: SandboxNetworkTransformContext
) => SandboxNetworkTransform

/**
 * Per-domain rule applied to egress requests.
 */
export type SandboxNetworkRule = {
  /**
   * Transform applied to requests matching this rule.
   *
   * Accepts either a static object or a callback that receives a
   * {@link SandboxNetworkTransformContext} of placeholder strings — use the
   * callback to inject a workload identity token the proxy mints per request.
   *
   * @example
   * ```ts
   * {
   *   transform: ({ iam }) => ({
   *     headers: { Authorization: `Bearer ${iam.tokens.aws}` },
   *   }),
   * }
   * ```
   */
  transform?: SandboxNetworkTransform | SandboxNetworkTransformResolver
}

/**
 * Map of host (or CIDR / IP) to ordered list of rules applied to outbound
 * requests for that host. Accepts either a plain object or a `Map`.
 * Registering a host here does not allow egress on its own — the host must
 * also appear in {@link SandboxNetworkOpts.allowOut}.
 */
export type SandboxNetworkRules =
  Record<string, SandboxNetworkRule[]> | Map<string, SandboxNetworkRule[]>

/**
 * Per-domain rule as returned by the sandbox info endpoint. Mirrors
 * {@link SandboxNetworkRule} but with `transform` always materialized to the
 * static {@link SandboxNetworkTransform} shape — no callback variant.
 */
export type SandboxNetworkRuleInfo = {
  /** Transform applied to requests matching the rule. */
  transform?: SandboxNetworkTransform
}

/**
 * Context passed to {@link SandboxNetworkOpts.allowOut} and
 * {@link SandboxNetworkOpts.denyOut} when they are defined as functions.
 */
export type SandboxNetworkSelectorContext = {
  /** All traffic sentinel — equivalent to `'0.0.0.0/0'`. */
  allTraffic: string
  /** Rules registered in {@link SandboxNetworkOpts.rules}. */
  rules: Map<string, SandboxNetworkRule[]>
}

/**
 * Egress rule list, either a static array of CIDR blocks / IP addresses /
 * hostnames, or a callback that receives `{ allTraffic, rules }` and returns
 * the same.
 */
export type SandboxNetworkSelector =
  string[] | ((ctx: SandboxNetworkSelectorContext) => string[])

/**
 * SOCKS5 proxy the sandbox's outbound TCP is tunneled through — "bring your
 * own proxy".
 *
 * Tunneling happens on the host, after
 * {@link SandboxNetworkOpts.allowOut}/{@link SandboxNetworkOpts.denyOut}
 * filtering, so nothing runs inside the sandbox and code running there can
 * neither see the proxy nor route around it. UDP-based traffic — DNS and
 * QUIC/HTTP3 — is not tunneled and leaves the sandbox the usual way.
 *
 * Egress fails closed: when the proxy is unreachable or does not speak SOCKS5,
 * outbound connections fail rather than falling back to a direct connection.
 *
 * @example
 * ```ts
 * const sandbox = await Sandbox.create({
 *   network: {
 *     egressProxy: {
 *       address: 'proxy.example.com:1080',
 *       username: 'proxy-user',
 *       password: 'proxy-password',
 *       tls: true,
 *     },
 *   },
 * })
 * ```
 */
export type SandboxEgressProxyOpts = {
  /**
   * SOCKS5 proxy address in `host:port` form, e.g.
   * `'proxy.example.com:1080'`. The host can be a hostname or an IP literal;
   * a hostname is re-resolved at dial time and the resolved address is pinned
   * for that connection, so a DNS change cannot redirect a connection that is
   * already being established.
   *
   * The proxy has to be reachable from E2B's infrastructure: an address that
   * does not resolve, or that resolves into a private or otherwise internal
   * range, is rejected before the sandbox exists.
   */
  address: string

  /**
   * SOCKS5 username
   * ([RFC 1929](https://datatracker.ietf.org/doc/html/rfc1929)), up to 255
   * bytes. Omit it for a proxy that takes no credentials.
   */
  username?: string

  /**
   * SOCKS5 password, up to 255 bytes. Only valid together with
   * {@link SandboxEgressProxyOpts.username}.
   */
  password?: string

  /**
   * Connect to the proxy over TLS. The SOCKS5 handshake, credentials, and
   * tunneled traffic run inside the TLS session; TLS protects only the hop to
   * the proxy. The certificate is always verified, TLS 1.2 or newer is
   * required, and failures never fall back to plaintext.
   *
   * Set to `true` to use the system trust store and the host part of `address`
   * for SNI. Passing an object also enables TLS, with optional custom
   * `serverName` and `caCert`.
   */
  tls?: boolean | SandboxEgressProxyTLSOpts
}

/**
 * TLS settings for the connection to a BYOP SOCKS5 proxy.
 */
export type SandboxEgressProxyTLSOpts = {
  /**
   * Name to verify the proxy certificate against and send as SNI, up to 253
   * characters. Defaults to the host part of `address`; set this only when the
   * certificate does not match the address.
   */
  serverName?: string

  /**
   * One or more PEM CA certificates, up to 8192 bytes. This replaces the
   * system trust store rather than adding to it.
   */
  caCert?: string
}

/**
 * Egress proxy as returned by the sandbox info endpoint. Mirrors
 * {@link SandboxEgressProxyOpts} without `password` or `caCert` — the API
 * never returns them.
 */
export type SandboxEgressProxyInfo = {
  /** See {@link SandboxEgressProxyOpts.address}. */
  address: string
  /** See {@link SandboxEgressProxyOpts.username}. */
  username?: string
  /** Set when TLS to the proxy is on. */
  tls?: SandboxEgressProxyTLSInfo
}

/**
 * TLS status for the egress proxy connection. The CA certificate is never
 * returned by the API.
 */
export type SandboxEgressProxyTLSInfo = {
  /** See {@link SandboxEgressProxyTLSOpts.serverName}. */
  serverName?: string
}

/**
 * Network configuration of a sandbox: which outbound traffic it may send,
 * per-host request rules, and how its ports are exposed.
 */
export type SandboxNetworkOpts = {
  /**
   * Allow outbound traffic from the sandbox to the specified addresses.
   * If `allowOut` is not specified, all outbound traffic is allowed.
   *
   * Accepts either a static array of CIDR blocks, IP addresses, or hostnames,
   * or a callback that receives `{ allTraffic, rules }` and returns the same.
   * `allTraffic` is `'0.0.0.0/0'`; `rules` is a `Map` view of
   * {@link SandboxNetworkOpts.rules}.
   *
   * Examples:
   * - Static list: `["1.1.1.1", "8.8.8.0/24"]`
   * - Allow only rule-registered hosts:
   *   `({ rules }) => [...rules.keys()]`
   */
  allowOut?: SandboxNetworkSelector

  /**
   * Deny outbound traffic from the sandbox to the specified addresses.
   *
   * Accepts the same shapes as {@link allowOut}.
   *
   * Examples:
   * - Static list: `["1.1.1.1", "8.8.8.0/24"]`
   * - Block all egress: `({ allTraffic }) => [allTraffic]`
   */
  denyOut?: SandboxNetworkSelector

  /**
   * Per-domain transform rules applied to matching egress HTTP/HTTPS
   * requests. Keys are domains (e.g. `"api.example.com"`); values are
   * ordered lists of rules.
   *
   * Registering a host here does not allow egress on its own — the host must
   * also appear in {@link allowOut}. Hosts registered here are exposed to the
   * `allowOut`/`denyOut` callbacks via `rules`.
   *
   * A rule's `transform` can also be a callback receiving a
   * {@link SandboxNetworkTransformContext}, which is how a workload identity
   * token from {@link SandboxOpts.iam} gets injected without the SDK ever
   * seeing its value.
   *
   * @example
   * ```ts
   * await Sandbox.create({
   *   network: {
   *     allowOut: ({ rules }) => [...rules.keys()],
   *     rules: {
   *       'api.openai.com': [
   *         { transform: { headers: { Authorization: `Bearer ${token}` } } },
   *       ],
   *       'api.internal.example.com': [
   *         {
   *           transform: ({ iam }) => ({
   *             headers: { Authorization: `Bearer ${iam.tokens.aws}` },
   *           }),
   *         },
   *       ],
   *     },
   *   },
   * })
   * ```
   */
  rules?: SandboxNetworkRules

  /**
   * Tunnel the sandbox's outbound TCP through a SOCKS5 proxy you operate.
   *
   * Filtering runs first, so a connection {@link denyOut} blocks never reaches
   * the proxy, and per-host {@link rules} transforms still apply before the
   * connection is dialed. Omit it to send the sandbox's traffic out directly.
   *
   * Available on E2B Cloud and in BYOC deployments; a sandbox that names a
   * proxy on a deployment built from the open source `e2b-dev/runtime`
   * repository is rejected as unsupported.
   *
   * @example
   * ```ts
   * // Deny everything except api.example.com, and tunnel what is left
   * await Sandbox.create({
   *   network: {
   *     allowOut: ['api.example.com'],
   *     denyOut: ({ allTraffic }) => [allTraffic],
   *     egressProxy: { address: 'proxy.example.com:1080' },
   *   },
   * })
   * ```
   */
  egressProxy?: SandboxEgressProxyOpts

  /**
   * DNS servers the sandbox can reach when {@link allowOut} contains a
   * domain. Each entry must be an IPv4 address (up to 10 entries), and all traffic to it is
   * allowed.
   *
   * Leave it out to allow the default nameserver `8.8.8.8`. Pass a list to
   * allow those servers instead, or `[]` to allow none. Allowed domains still
   * work without a reachable server, since they are matched by name, not by
   * IP; add the names you need to `/etc/hosts`.
   *
   * This only opens the firewall. It does not change the sandbox's
   * `/etc/resolv.conf`, which still points at `8.8.8.8`, so write your own
   * servers there too. With no domain in {@link allowOut} it has no effect.
   *
   * @default ['8.8.8.8']
   *
   * @example
   * ```ts
   * await Sandbox.create({
   *   network: {
   *     allowOut: ['api.example.com'],
   *     denyOut: ({ allTraffic }) => [allTraffic],
   *     dnsServers: ['1.1.1.1'],
   *   },
   * })
   * ```
   */
  dnsServers?: string[]

  /**
   * Controls whether sandbox URLs are publicly accessible or require authentication.
   * When omitted, the server applies its default.
   */
  allowPublicTraffic?: boolean

  /**
   * Whether services listening only on loopback (`127.0.0.1`, `localhost`, `::1`)
   * inside the sandbox are reachable through sandbox URLs. Services listening on
   * all interfaces are reachable either way.
   *
   * When omitted, the project's default applies, which is `true` unless the
   * project changed it. `false` needs a template built with envd 0.12.0 or newer:
   * for an older template the create is refused until the template is rebuilt.
   * The sandbox keeps the value through pause and resume.
   *
   * @example
   * ```ts
   * await Sandbox.create({ network: { exposeLocalhostPorts: false } })
   * ```
   */
  exposeLocalhostPorts?: boolean

  /** Specify host mask which will be used for all sandbox requests in the header.
   * You can use the ${PORT} variable that will be replaced with the actual port number of the service.
   *
   * @default ${PORT}-sandboxid.e2b.app
   */
  maskRequestHost?: string

  /**
   * Ports whose public URLs should connect to the sandbox using HTTPS.
   *
   * Use this when the service listening on the port serves HTTPS (TLS)
   * itself. This is not TLS passthrough — traffic is still terminated at the
   * E2B proxy and re-encrypted on the hop to the sandbox. The backend
   * certificate is not verified, so self-signed certificates work.
   *
   * @example
   * ```ts
   * await Sandbox.create({ network: { httpsPorts: [3000] } })
   * ```
   */
  httpsPorts?: number[]
}

/**
 * Network configuration as returned by the sandbox info endpoint. Mirrors
 * {@link SandboxNetworkOpts} but with `allowOut`/`denyOut` always materialized
 * to plain string arrays.
 */
export type SandboxNetworkInfo = {
  /** See {@link SandboxNetworkOpts.allowOut}. */
  allowOut?: string[]
  /** See {@link SandboxNetworkOpts.denyOut}. */
  denyOut?: string[]
  /** See {@link SandboxNetworkOpts.rules}. */
  rules?: Record<string, SandboxNetworkRuleInfo[]>
  /**
   * Proxy the sandbox's egress is currently tunneled through, absent when it
   * goes out directly. See {@link SandboxEgressProxyInfo} for why the password
   * is missing.
   */
  egressProxy?: SandboxEgressProxyInfo
  /**
   * DNS servers the sandbox can reach when `allowOut` contains a domain. See
   * {@link SandboxNetworkOpts.dnsServers}. Missing means the default,
   * `8.8.8.8`.
   */
  dnsServers?: string[]
  /** See {@link SandboxNetworkOpts.allowPublicTraffic}. */
  allowPublicTraffic?: boolean
  /** See {@link SandboxNetworkOpts.exposeLocalhostPorts}. */
  exposeLocalhostPorts?: boolean
  /** See {@link SandboxNetworkOpts.maskRequestHost}. */
  maskRequestHost?: string
  /** See {@link SandboxNetworkOpts.httpsPorts}. */
  httpsPorts?: number[]
}

/**
 * Subset of {@link SandboxNetworkOpts} accepted by {@link SandboxApi.updateNetwork}.
 * The update endpoint replaces all egress rules atomically — fields that are
 * omitted are cleared on the server.
 */
export type SandboxNetworkUpdate = {
  /** See {@link SandboxNetworkOpts.allowOut}. */
  allowOut?: SandboxNetworkSelector
  /** See {@link SandboxNetworkOpts.denyOut}. */
  denyOut?: SandboxNetworkSelector
  /**
   * See {@link SandboxNetworkOpts.rules}. A `transform` callback works here
   * too, but the update payload carries no `iam` config, so token names cannot
   * be checked against the sandbox's registered tokens — every name resolves to
   * its placeholder and a typo only surfaces at the destination.
   */
  rules?: SandboxNetworkRules
  /**
   * See {@link SandboxNetworkOpts.egressProxy}. Sets or replaces the proxy on a
   * sandbox that is already running, with no restart.
   *
   * The update replaces the whole configuration instead of merging into it, so
   * an update that leaves this out stops tunneling and sends the sandbox's
   * traffic out directly — even when the update was only meant to change the
   * allow and deny lists. Repeat it in every update that should keep
   * tunneling.
   *
   * The same replace semantics apply to `tls`: an update that repeats
   * `address` but omits `tls` keeps tunneling without TLS.
   */
  egressProxy?: SandboxEgressProxyOpts
  /**
   * See {@link SandboxNetworkOpts.dnsServers}. Leaving it out resets it to
   * the default, `8.8.8.8`, like the other fields, so repeat a custom list in
   * every update that should keep it.
   */
  dnsServers?: string[]
  /**
   * Allow sandbox to access the internet. When set to `false`, it behaves the
   * same as specifying `denyOut: ['0.0.0.0/0']` in the network config.
   */
  allowInternetAccess?: boolean
}

/**
 * Workload token type. `'JWT-SVID'` is the only type the API accepts in this
 * version; the set is defined server-side and may grow, so any string is
 * allowed.
 */
export type SandboxIamTokenType = 'JWT-SVID' | (string & {})

/**
 * Workload token definition for sandbox workload identity.
 */
export interface SandboxIamToken {
  /**
   * Audience of the workload token, stored exactly as provided.
   */
  audience: string

  /**
   * Workload token type.
   */
  tokenType: SandboxIamTokenType
}

/**
 * Sandbox workload identity configuration. A non-empty `tokens` map enables
 * workload identity for the sandbox.
 */
export interface SandboxIamOpts {
  /**
   * Named workload-token definitions, keyed by a caller-chosen token name.
   * Values can be created with `Secret.iamToken()`.
   *
   * A name is interpolated into the `'${e2b.identity.tokens.<name>}'`
   * placeholder a network transform resolves, so it cannot be empty or contain
   * `{`, `}` or control characters.
   */
  tokens?: Record<string, SandboxIamToken>
}

/**
 * What a pause or snapshot persists.
 *
 * - `'full'`: the filesystem and the memory (running processes, in-memory
 *   state and open connections); resuming restores the sandbox exactly where
 *   it left off.
 * - `'filesystem'`: only the filesystem. Smaller and faster to take; resuming
 *   (or creating a sandbox from the snapshot) cold-boots it from disk, without
 *   the running processes, in-memory state and open connections.
 */
export type SnapshotMode = 'full' | 'filesystem'

const SNAPSHOT_MODES: readonly SnapshotMode[] = ['full', 'filesystem']

/**
 * Resolve `mode` (or the deprecated `keepMemory`) into the API's `memory`
 * flag. Unset, it stays `undefined` so the API default (currently a full
 * snapshot) applies. `field` names the option in error messages.
 */
function snapshotMemory(
  field: string,
  mode: SnapshotMode | undefined,
  keepMemory?: boolean
): boolean | undefined {
  // `!= null` also skips an explicit `null` from untyped callers.
  if (mode != null && keepMemory != null) {
    throw new InvalidArgumentError(
      `Pass either ${field} or the deprecated keepMemory, not both.`
    )
  }
  if (mode == null) {
    return keepMemory ?? undefined
  }
  // Re-check at runtime for callers that bypass the type.
  if (!SNAPSHOT_MODES.includes(mode)) {
    throw new InvalidArgumentError(
      `${field} must be one of: ${SNAPSHOT_MODES.join(', ')} (got ${JSON.stringify(mode)}).`
    )
  }
  return mode === 'full'
}

/**
 * What happens when the sandbox timeout is reached. Either the bare action
 * (`'pause'` / `'kill'`), or an object form that also controls the pause
 * snapshot kind via `mode`.
 *
 * The object form is a discriminated union on `action`: `mode` is only
 * accepted alongside `action: 'pause'`. Passing `mode` with `action: 'kill'`
 * is a compile-time type error.
 */
export type SandboxOnTimeout =
  | 'pause'
  | 'kill'
  | {
      /** Auto-pause the sandbox when the timeout is reached. */
      action: 'pause'

      /**
       * What the timeout auto-pause persists.
       *
       * With `'filesystem'`, the auto-pause drops the in-memory state and
       * persists only the filesystem; resuming such a sandbox cold-boots
       * (reboots) it from disk, losing running processes and open connections.
       *
       * `'filesystem'` cannot be combined with `autoResume`: auto-resume wakes a
       * paused sandbox on inbound traffic by restoring its memory snapshot in
       * place, so the request that woke it hits an already-running process. A
       * filesystem-only snapshot has no memory to restore — resuming cold-boots
       * it — so it can't be woken transparently by traffic and must be resumed
       * explicitly via `connect()`.
       *
       * Left unset, the mode is omitted from the create request and the API's
       * own default (currently `'full'`) applies.
       */
      mode?: SnapshotMode

      /**
       * @deprecated Use `mode` instead: `keepMemory: false` is
       * `mode: 'filesystem'`, `keepMemory: true` is `mode: 'full'`.
       */
      keepMemory?: boolean
    }
  | {
      /** Kill the sandbox when the timeout is reached. */
      action: 'kill'
    }

/**
 * What happens to the sandbox when its timeout is reached, and how long a
 * paused sandbox is kept.
 */
export type SandboxLifecycle = {
  /**
   * Action to take when sandbox timeout is reached. Accepts either `'pause'` /
   * `'kill'`, or `{ action, mode }` to also control the pause snapshot kind.
   * Omitted from the create request when unset, and the API then kills the
   * sandbox.
   *
   * @default 'kill'
   * @throws {@link InvalidArgumentError} if the action is outside the two literals.
   */
  onTimeout?: SandboxOnTimeout

  /**
   * Auto-resume enabled flag.
   *
   * Leave unset to let the API pick the behavior. Set `false` to opt out
   * explicitly and keep auto-resume off even if the API's default changes.
   * Can be `true` only when `onTimeout` is `pause`. Not supported with
   * `mode: 'filesystem'` (a filesystem-only snapshot must be resumed
   * explicitly via `connect()`).
   */
  autoResume?: boolean

  /**
   * How long the sandbox may stay paused and unused before it is deleted, in
   * **milliseconds**. Must be a whole number of seconds, from 1 hour
   * (`3_600_000`) to 100 years (`3_153_600_000_000`).
   *
   * The clock restarts every time a run of the sandbox ends, by pause or by
   * kill. Leave unset to keep the sandbox until it is deleted explicitly.
   * Change it later with {@link SandboxApi.setPausedRetention}.
   *
   * @throws {@link InvalidArgumentError} if the value is not a whole number of
   * seconds. The API refuses a value outside the range.
   *
   * @example
   * ```ts
   * await Sandbox.create({
   *   lifecycle: { onTimeout: 'pause', pausedRetentionMs: 7 * 24 * 3600_000 },
   * })
   * ```
   */
  pausedRetentionMs?: number
}

/**
 * Lifecycle configuration as returned by the sandbox info endpoint.
 */
export type SandboxInfoLifecycle = {
  /**
   * Action to take when sandbox timeout is reached.
   */
  onTimeout: 'pause' | 'kill'

  /**
   * Whether the sandbox can auto-resume.
   */
  autoResume: boolean

  /**
   * How long the sandbox may stay paused and unused before it is deleted, in
   * milliseconds. Unset when the sandbox has no paused retention.
   */
  pausedRetentionMs?: number
}

/**
 * Convert a paused retention in milliseconds to the whole seconds the API
 * takes. The allowed range is the API's to enforce; only a value that does not
 * convert to whole seconds is refused here.
 */
function pausedRetentionToSeconds(field: string, retentionMs: number): number {
  if (
    typeof retentionMs !== 'number' ||
    !Number.isInteger(retentionMs) ||
    retentionMs % 1000 !== 0
  ) {
    throw new InvalidArgumentError(
      `${field} must be a whole number of seconds, in milliseconds (got ${formatRetention(retentionMs)}).`
    )
  }
  return retentionMs / 1000
}

function formatRetention(value: unknown): string {
  return typeof value === 'number' ? String(value) : JSON.stringify(value)
}

/**
 * Options for request to the Sandbox API.
 */
export interface SandboxApiOpts extends Partial<
  Pick<
    ConnectionOpts,
    | 'apiKey'
    | 'validateApiKey'
    | 'headers'
    | 'apiHeaders'
    | 'debug'
    | 'domain'
    | 'requestTimeoutMs'
    | 'retries'
    | 'signal'
  >
> {}

/**
 * Options for pausing a sandbox.
 */
export interface SandboxPauseOpts extends SandboxApiOpts {
  /**
   * What the pause persists.
   *
   * With `'filesystem'`, the in-memory state is dropped and only the
   * filesystem is persisted; resuming such a sandbox cold-boots (reboots) it
   * from disk, losing running processes and open connections.
   *
   * @default 'full'
   */
  mode?: SnapshotMode

  /**
   * @deprecated Use `mode` instead: `keepMemory: false` is
   * `mode: 'filesystem'`, `keepMemory: true` is `mode: 'full'`.
   */
  keepMemory?: boolean

  /**
   * Refuse the pause when the sandbox's guest agent (envd) does not respond.
   *
   * With `strict: true` such a pause is refused with a {@link ServiceBusyError}
   * and the sandbox keeps running. Otherwise the memory snapshot is taken
   * anyway and marked (`envdUnresponsiveAtPause` in sandbox info); such a
   * sandbox then resumes only with `onResume: 'reboot'`, which cold-boots it
   * from disk. A `mode: 'filesystem'` pause always requires a responding guest
   * agent.
   *
   * @default false
   */
  strict?: boolean
}

/**
 * Options for forking a sandbox.
 */
export interface SandboxForkOpts extends ConnectionOpts {
  /**
   * Number of forked sandboxes to create. Must be an integer between 1 and 20.
   * When omitted, the field is left off the request and the API default applies.
   *
   * All forks boot from the same snapshot — the snapshot is captured once
   * regardless of count. Each fork succeeds or fails independently; the
   * outcome of each is reported in its entry of the returned array.
   */
  count?: number

  /**
   * Timeout for the forked sandboxes in **milliseconds**.
   * Maximum time a sandbox can be kept alive is 24 hours (86_400_000 milliseconds) for Pro users and 1 hour (3_600_000 milliseconds) for Hobby users.
   */
  timeoutMs?: number
}

/**
 * Result of one requested fork as returned by the API — either the raw
 * connection info of the created sandbox, or the error that prevented it
 * from starting. Per-fork error codes map to the same error classes as other
 * API errors (e.g. 429 to `RateLimitError`).
 */
const MAX_FORK_COUNT = 20

function validateForkCount(count: number | undefined) {
  if (count === undefined) {
    return
  }
  if (!Number.isInteger(count) || count < 1 || count > MAX_FORK_COUNT) {
    throw new InvalidArgumentError(
      `count must be an integer between 1 and ${MAX_FORK_COUNT}`
    )
  }
}

type SandboxCreateResponse = {
  sandboxId: string
  sandboxDomain?: string
  envdVersion: string
  envdAccessToken?: string
  trafficAccessToken?: string
}

type SandboxForkResponse = SandboxCreateResponse | Error

function toSandboxCreateResponse(
  sandbox: components['schemas']['Sandbox']
): SandboxCreateResponse {
  return {
    sandboxId: sandbox.sandboxID,
    sandboxDomain: sandbox.domain || undefined,
    envdVersion: sandbox.envdVersion,
    envdAccessToken: sandbox.envdAccessToken,
    trafficAccessToken: sandbox.trafficAccessToken || undefined,
  }
}

/**
 * Options for creating a new Sandbox.
 */
export interface SandboxOpts extends ConnectionOpts {
  /**
   * Idempotency key sent as the `Idempotency-Key` header when creating a
   * sandbox. Retries reuse the key. Keys must contain 1–255 lowercase ASCII
   * letters, digits or hyphens (e.g. a lowercase UUID); other keys throw
   * `InvalidArgumentError`.
   */
  idempotencyKey?: string

  /**
   * Sandbox template name or ID.
   *
   * @default 'base' (or 'mcp-gateway' when `mcp` option is set)
   */
  template?: string

  /**
   * Custom metadata for the sandbox.
   *
   * @default {}
   */
  metadata?: Record<string, string>

  /**
   * Custom environment variables for the sandbox.
   *
   * Used when executing commands and code in the sandbox.
   * Can be overridden with the `envs` argument when executing commands or code.
   *
   * @default {}
   */
  envs?: Record<string, string>

  /**
   * Timeout for the sandbox in **milliseconds**.
   * Maximum time a sandbox can be kept alive is 24 hours (86_400_000 milliseconds) for Pro users and 1 hour (3_600_000 milliseconds) for Hobby users.
   */
  timeoutMs?: number

  /**
   * CPUs to start with, from 1 to the template's `maxCpuCount`.
   * Fixed-size templates accept only their own `cpuCount`.
   *
   * @default the template's `cpuCount`
   */
  cpuCount?: number

  /**
   * Memory in MiB to start with, from the template's `memoryMB` up to its
   * `maxMemoryMB`, in steps of 128 MiB. Templates without a `maxMemoryMB`
   * accept only their own `memoryMB`.
   *
   * @default the template's `memoryMB`
   */
  memoryMB?: number

  /**
   * @deprecated Every sandbox secures envd access; this option is accepted for backward compatibility and ignored.
   */
  secure?: boolean

  /**
   * Allow sandbox to access the internet. If set to `False`, it works the same as setting network `denyOut` to `[0.0.0.0/0]`.
   */
  allowInternetAccess?: boolean

  /**
   * MCP server to enable in the sandbox
   * @default undefined
   */
  mcp?: McpServer

  /**
   * Sandbox network configuration
   */
  network?: SandboxNetworkOpts

  /**
   * Sandbox workload identity configuration. Providing a non-empty
   * `tokens` map enables workload identity for the sandbox.
   *
   * Registered tokens are exposed to {@link SandboxNetworkOpts.rules}
   * `transform` callbacks as `iam.tokens.<name>` placeholders, which the egress
   * proxy resolves per request.
   *
   * @example
   * ```ts
   * const sandbox = await Sandbox.create({
   *   iam: {
   *     tokens: {
   *       aws: Secret.iamToken({
   *         audience: 'sts.amazonaws.com',
   *         tokenType: 'JWT-SVID',
   *       }),
   *     },
   *   },
   * })
   * ```
   */
  iam?: SandboxIamOpts

  /**
   * Volume mounts for the sandbox.
   *
   * The keys are mount paths inside the sandbox and the values are either
   * a `Volume` instance or a string representing the volume name.
   *
   * @default undefined
   */
  volumeMounts?: Record<string, Volume | string>

  /**
   * Sandbox URL. Used for local development
   *
   * @deprecated `sandboxUrl` and the `E2B_SANDBOX_URL` environment variable
   * will be removed in the next major version.
   */
  sandboxUrl?: string

  /**
   * Sandbox lifecycle configuration.
   */
  lifecycle?: SandboxLifecycle
}

/**
 * How a paused sandbox comes back.
 *
 * `'restore'` restores the memory snapshot, so processes and open connections
 * survive the pause. `'reboot'` ignores any memory in the snapshot and
 * cold-boots from disk state alone — the rescue path for a snapshot whose
 * memory image wedges the guest.
 */
export type SandboxOnResume = 'restore' | 'reboot'

/**
 * How to bring a paused sandbox back, with the sizes to resume it at.
 *
 * Everything here applies only when the connect resumes a paused sandbox, by
 * a restore or a reboot. A sandbox that is already running keeps its sizes and
 * these values are ignored. For a paused sandbox, a size its template or the
 * team cannot take is refused by the API; a size it can take is ignored when
 * another request is already resuming the sandbox. Read the sizes the sandbox
 * runs with from `getInfo()`.
 *
 * The sizes need a control plane that knows them: E2B Cloud, or a self-hosted
 * or BYOC deployment built from `e2b-dev/runtime` at or after the commit that
 * added `memoryMB` and `cpuCount` to connect (2026-11-25). An older control
 * plane drops them and resumes at the paused sizes with no error.
 */
export type SandboxOnResumeOptions = {
  /**
   * `'restore'` restores the memory snapshot; `'reboot'` cold-boots from disk
   * state, so writes not flushed before the pause may be lost.
   *
   * @default 'restore'
   */
  action?: SandboxOnResume
  /**
   * Memory in MiB to resume with. At least the size the sandbox was paused
   * with and at most the template's `maxMemoryMB`, in steps of 128 MiB above
   * its `memoryMB`.
   *
   * @default the size the sandbox was paused with
   */
  memoryMB?: number
  /**
   * CPUs to resume with, from 1 to the template's `maxCpuCount`. Fixed-size
   * templates accept only their own `cpuCount`.
   *
   * @default the count the sandbox was paused with
   */
  cpuCount?: number
}

/**
 * Options for connecting to a Sandbox.
 */
export type SandboxConnectOpts = ConnectionOpts & {
  /**
   * Timeout for the sandbox in **milliseconds**.
   * For running sandboxes, the timeout will update only if the new timeout is longer than the existing one.
   * Maximum time a sandbox can be kept alive is 24 hours (86_400_000 milliseconds) for Pro users and 1 hour (3_600_000 milliseconds) for Hobby users.
   */
  timeoutMs?: number

  /**
   * How to bring a paused sandbox back: `'restore'` (the default) restores the
   * memory snapshot; `'reboot'` cold-boots from disk state, so writes not
   * flushed before the pause may be lost. Rejected where filesystem-only resume
   * is not enabled; a no-op for a snapshot without memory or a sandbox that is
   * already running. Pass a {@link SandboxOnResumeOptions} object to also
   * choose the memory and CPUs it resumes with.
   *
   * Needs a control plane that knows this option: E2B Cloud, or a self-hosted
   * or BYOC deployment built from `e2b-dev/runtime` at or after the commit that
   * added the `memory` field to connect/resume (2026-08-20). An older control
   * plane drops the field and restores memory while answering as if the
   * request had succeeded.
   *
   * @default 'restore'
   * @throws {@link InvalidArgumentError} if the action is outside the two
   * literals, a size is not a positive integer, or the object has an unknown
   * key.
   */
  onResume?: SandboxOnResume | SandboxOnResumeOptions
}

/**
 * State of the sandbox.
 */
export type SandboxState = 'running' | 'paused'

/**
 * Sort order for listing sandboxes by start time.
 */
export type SandboxListOrder = 'asc' | 'desc'

/**
 * Options for listing sandboxes with `Sandbox.list()`.
 */
export interface SandboxListOpts extends Omit<SandboxApiOpts, 'signal'> {
  /**
   * Filter the list of sandboxes, e.g. by metadata `metadata:{"key": "value"}`, if there are multiple filters they are combined with AND.
   *
   */
  query?: {
    metadata?: Record<string, string>
    /**
     * Filter the list of sandboxes by state.
     * @default ['running', 'paused']
     */
    state?: Array<SandboxState>
    /**
     * Filter the list of sandboxes to those started at or after this time.
     */
    startedAfter?: Date
    /**
     * Filter the list of sandboxes by a template ID or name.
     */
    template?: string
  }

  /**
   * Sort order of the list of sandboxes by start time, applied across the
   * whole result set before pagination (not within a page).
   */
  order?: SandboxListOrder

  /**
   * Maximum number of sandboxes to return per page.
   *
   * @default 100
   */
  limit?: number

  /**
   * Token to the next page.
   */
  nextToken?: string
}

/**
 * Options for getting sandbox metrics.
 */
export interface SandboxMetricsOpts extends SandboxApiOpts {
  /**
   * Start time for the metrics, defaults to the start of the sandbox
   */
  start?: Date
  /**
   * End time for the metrics, defaults to the current time
   */
  end?: Date
}

/**
 * Options for listing snapshots.
 */
export interface SnapshotListOpts extends Omit<SandboxApiOpts, 'signal'> {
  /**
   * Filter snapshots by source sandbox ID.
   */
  sandboxId?: string

  /**
   * Filter snapshots by name or ID, optionally tag-qualified
   * (e.g. "my-snapshot", "my-project/my-snapshot" or "my-snapshot:v1").
   */
  name?: string

  /**
   * Maximum number of snapshots to return per page.
   *
   * @default 100
   */
  limit?: number

  /**
   * Token to the next page.
   */
  nextToken?: string
}

/**
 * Information about a snapshot.
 */
export interface SnapshotInfo {
  /**
   * Snapshot identifier — template ID with tag, or namespaced name with tag (e.g. my-snapshot:latest).
   * Can be used with Sandbox.create() to create a new sandbox from this snapshot.
   */
  snapshotId: string

  /**
   * Full names of the snapshot template including project slug and tag (e.g. project-slug/my-snapshot:v2).
   */
  names: string[]
}

/**
 * Options for creating a snapshot.
 */
export interface CreateSnapshotOpts extends SandboxApiOpts {
  /**
   * Optional name for the snapshot template.
   * If a snapshot template with this name already exists, a new build will be assigned
   * to the existing template instead of creating a new one.
   */
  name?: string
  /**
   * What the snapshot persists.
   *
   * With `'filesystem'`, only the filesystem is persisted: the snapshot is
   * smaller and faster to take, and sandboxes created from it cold-boot (start
   * fresh from disk) instead of restoring memory, so they begin without the
   * running processes, in-memory state and open connections of the source
   * sandbox. The source sandbox keeps running either way.
   *
   * @default 'full'
   */
  mode?: SnapshotMode
}

/**
 * Information about a sandbox.
 */
export interface SandboxInfo {
  /**
   * Sandbox ID.
   */
  sandboxId: string

  /**
   * Template ID.
   */
  templateId: string

  /**
   * Template name.
   */
  name?: string

  /**
   * Saved sandbox metadata.
   */
  metadata: Record<string, string>

  /**
   * Sandbox start time.
   */
  startedAt: Date

  /**
   * Sandbox expiration date.
   */
  endAt: Date

  /**
   * Sandbox state.
   *
   * @string can be `running` or `paused`
   */
  state: SandboxState

  /**
   * Number of CPUs online in the sandbox.
   */
  cpuCount: number

  /**
   * Memory the sandbox runs with, in MiB.
   */
  memoryMB: number

  /**
   * Envd version.
   */
  envdVersion: string

  /**
   * Whether internet access was explicitly enabled or disabled for the sandbox.
   */
  allowInternetAccess?: boolean | undefined

  /**
   * Sandbox network configuration.
   */
  network?: SandboxNetworkInfo

  /**
   * Sandbox lifecycle configuration.
   */
  lifecycle?: SandboxInfoLifecycle

  /**
   * Volume mounts for the sandbox.
   */
  volumeMounts?: Array<{ name: string; path: string }>

  /**
   * Sandbox domain.
   */
  sandboxDomain?: string

  /**
   * `true` when the snapshot this paused sandbox resumes from was taken while
   * its guest agent (envd) was not responding. Such a sandbox resumes only
   * with `onResume: 'reboot'`; a plain resume throws
   * {@link GuestUnresponsiveError}. Unset otherwise.
   */
  envdUnresponsiveAtPause?: boolean

  /**
   * When this paused sandbox will be deleted. Set only while the sandbox is
   * paused and has a paused retention (see
   * {@link SandboxLifecycle.pausedRetentionMs}); unset while it runs.
   */
  pausedExpiresAt?: Date
}

/**
 * Sandbox resource usage metrics.
 */
export interface SandboxMetrics {
  /**
   * Timestamp of the metrics.
   */
  timestamp: Date

  /**
   * CPU usage in percentage.
   */
  cpuUsedPct: number

  /**
   * Number of CPUs online in the sandbox.
   */
  cpuCount: number

  /**
   * Memory usage in bytes.
   */
  memUsed: number

  /**
   * Total memory available in bytes.
   */
  memTotal: number

  /**
   * Cached memory (page cache) in bytes.
   */
  memCache: number

  /**
   * Used disk space in bytes.
   */
  diskUsed: number

  /**
   * Total disk space available in bytes.
   */
  diskTotal: number
}

function resolveNetworkSelector(
  selector: SandboxNetworkSelector | undefined,
  rules: Map<string, SandboxNetworkRule[]>
): string[] | undefined {
  if (selector === undefined) {
    return undefined
  }

  if (typeof selector === 'function') {
    return selector({ allTraffic: ALL_TRAFFIC, rules })
  }

  return selector
}

/**
 * Build the context handed to `transform` callbacks. See
 * {@link iamTokenPlaceholders} for what `validate` controls.
 */
function buildTransformContext(
  tokenNames: string[],
  { validate }: { validate: boolean }
): SandboxNetworkTransformContext {
  return { iam: { tokens: iamTokenPlaceholders(tokenNames, { validate }) } }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** Name the shape a `transform` callback returned, for the error message. */
function describeValue(value: unknown): string {
  if (value === null) {
    return 'null'
  }

  if (typeof value !== 'object') {
    return typeof value
  }

  return Array.isArray(value) ? 'array' : (value.constructor?.name ?? 'object')
}

function resolveRulesForBody(
  rules: Map<string, SandboxNetworkRule[]>,
  ctx: SandboxNetworkTransformContext
): Record<string, { transform?: SandboxNetworkTransform }[]> {
  const out: Record<string, { transform?: SandboxNetworkTransform }[]> = {}
  for (const [host, hostRules] of rules) {
    out[host] = hostRules.map((rule) => {
      // `== null` also covers an explicit `transform: null`, which Python's
      // `rule.get('transform') is None` treats as no transform too.
      if (rule.transform == null) {
        return {}
      }

      if (typeof rule.transform !== 'function') {
        return { transform: rule.transform }
      }

      const transform: unknown = rule.transform(ctx)
      // A callback that returns something other than a transform resolves to no
      // headers at all, which would silently create the rule without the headers
      // it is for.
      if (typeof (transform as PromiseLike<unknown>)?.then === 'function') {
        // Swallow a later rejection so the caller gets this error instead of an
        // unhandled rejection.
        void Promise.resolve(transform).catch(() => {})
        throw new InvalidArgumentError(
          `Network transform callback for '${host}' must be synchronous, it returned a promise. Resolve the value before creating the sandbox.`
        )
      }

      // Mirrors Python's `isinstance(transform, Mapping)`: an array, `Map`,
      // `Date` or class instance serializes to something the API cannot read.
      if (!isPlainObject(transform)) {
        throw new InvalidArgumentError(
          `Network transform callback for '${host}' must return a transform object, got ${describeValue(transform)}.`
        )
      }

      return { transform: transform as SandboxNetworkTransform }
    })
  }
  return out
}

/**
 * Rebuild the proxy config from the known fields so stray properties on the
 * caller's object never reach the wire and a later mutation of it cannot alter
 * the in-flight request. Address reachability is the server's — it is the only
 * side that can tell whether the address resolves, and to where. The required
 * `address` is checked here so an untyped caller that omits it is told which
 * option is wrong instead of getting an API error about a body it never wrote.
 */
function buildEgressProxyBody(
  egressProxy: SandboxEgressProxyOpts
): components['schemas']['SandboxEgressProxyConfig'] {
  // Re-check at runtime for callers that bypass the type; Python's
  // `_build_egress_proxy` checks the same way.
  if (!isPlainObject(egressProxy) || typeof egressProxy.address !== 'string') {
    throw new InvalidArgumentError(
      `network egressProxy must be an object with a string 'address' (e.g. 'proxy.example.com:1080').`
    )
  }

  const tls = egressProxy.tls
  if (tls != null && typeof tls !== 'boolean' && !isPlainObject(tls)) {
    throw new InvalidArgumentError(
      'network egressProxy tls must be a boolean or an object.'
    )
  }
  if (
    isPlainObject(tls) &&
    Object.prototype.hasOwnProperty.call(tls, 'enabled')
  ) {
    throw new InvalidArgumentError(
      "network egressProxy tls takes no 'enabled'; pass tls: true or tls: false instead."
    )
  }

  const tlsBody =
    tls === true
      ? { enabled: true }
      : tls != null && typeof tls === 'object'
        ? {
            enabled: true,
            ...(tls.serverName != null ? { serverName: tls.serverName } : {}),
            ...(tls.caCert != null ? { caCert: tls.caCert } : {}),
          }
        : undefined

  // `!= null` also skips a `null` credential, which is what reading one out of
  // an unset environment variable yields and what "this proxy takes no
  // credentials" means; the API only accepts a string.
  return {
    address: egressProxy.address,
    ...(egressProxy.username != null ? { username: egressProxy.username } : {}),
    ...(egressProxy.password != null ? { password: egressProxy.password } : {}),
    ...(tlsBody !== undefined ? { tls: tlsBody } : {}),
  }
}

type NetworkEgressBody = {
  allowOut?: string[]
  denyOut?: string[]
  egressProxy?: components['schemas']['SandboxEgressProxyConfig']
  dnsServers?: string[]
  rules?: Record<string, { transform?: SandboxNetworkTransform }[]>
}

function buildNetworkEgress(
  network: {
    allowOut?: SandboxNetworkSelector
    denyOut?: SandboxNetworkSelector
    egressProxy?: SandboxEgressProxyOpts
    dnsServers?: string[]
    rules?: SandboxNetworkRules
  },
  transformContext: SandboxNetworkTransformContext
): NetworkEgressBody {
  const rules =
    network.rules instanceof Map
      ? network.rules
      : new Map(Object.entries(network.rules ?? {}))
  const allowOut = resolveNetworkSelector(network.allowOut, rules)
  const denyOut = resolveNetworkSelector(network.denyOut, rules)

  return {
    ...(allowOut !== undefined ? { allowOut } : {}),
    ...(denyOut !== undefined ? { denyOut } : {}),
    // `!= null` also covers an explicit `egressProxy: null`, which untyped
    // callers spell "no proxy" as; Python checks `is not None` the same way
    // (not truthiness — an empty object must still reach the builder).
    ...(network.egressProxy != null
      ? { egressProxy: buildEgressProxyBody(network.egressProxy) }
      : {}),
    // `!= null` so an empty list is sent (it means "no DNS server") and an
    // explicit null means "not set", like Python.
    ...(network.dnsServers != null
      ? { dnsServers: [...network.dnsServers] }
      : {}),
    ...(network.rules !== undefined
      ? { rules: resolveRulesForBody(rules, transformContext) }
      : {}),
  }
}

/**
 * Map the wire proxy config into the SDK-owned shape: `password` is dropped
 * because the API never returns it, and the wire's `null` for "no proxy" is
 * normalized so the union never reaches a consumer.
 */
function fromApiEgressProxy(
  egressProxy: components['schemas']['SandboxEgressProxyConfig'] | undefined
): SandboxEgressProxyInfo | undefined {
  if (!egressProxy) {
    return undefined
  }

  return {
    address: egressProxy.address,
    ...(egressProxy.username !== undefined
      ? { username: egressProxy.username }
      : {}),
    ...(egressProxy.tls?.enabled === true
      ? {
          tls:
            egressProxy.tls.serverName !== undefined
              ? { serverName: egressProxy.tls.serverName }
              : {},
        }
      : {}),
  }
}

function buildNetworkBody(
  network: SandboxNetworkOpts | undefined,
  iam: components['schemas']['SandboxIam'] | undefined
): components['schemas']['SandboxNetworkConfig'] | undefined {
  if (!network) {
    return undefined
  }

  return {
    ...buildNetworkEgress(
      network,
      buildTransformContext(Object.keys(iam?.tokens ?? {}), { validate: true })
    ),
    ...(network.allowPublicTraffic !== undefined
      ? { allowPublicTraffic: network.allowPublicTraffic }
      : {}),
    ...(network.exposeLocalhostPorts !== undefined
      ? { exposeLocalhostPorts: network.exposeLocalhostPorts }
      : {}),
    ...(network.maskRequestHost !== undefined
      ? { maskRequestHost: network.maskRequestHost }
      : {}),
    ...(network.httpsPorts !== undefined
      ? { httpsPorts: network.httpsPorts }
      : {}),
  }
}

function buildIamBody(
  iam: SandboxIamOpts | undefined
): components['schemas']['SandboxIam'] | undefined {
  // Rebuild the body from the known fields so stray properties on the
  // caller's objects never reach the wire and later mutations of the
  // caller's map cannot alter the in-flight request.
  const tokens: components['schemas']['SandboxIamTokens'] = {}
  for (const [name, token] of Object.entries(iam?.tokens ?? {})) {
    // Untyped callers can leave holes in the map (conditionally included
    // tokens); those don't count toward a non-empty config.
    if (!token) {
      continue
    }

    if (
      typeof token.audience !== 'string' ||
      typeof token.tokenType !== 'string'
    ) {
      throw new InvalidArgumentError(
        `iam token '${name}' must have string 'audience' and 'tokenType' properties.`
      )
    }

    // A network transform placeholder is the only way to consume a workload
    // token, so a name that cannot appear in one is rejected where it is
    // registered rather than at the reference that would have used it.
    validateIamTokenName(name)

    tokens[name] = { audience: token.audience, tokenType: token.tokenType }
  }

  // Only a non-empty tokens map enables workload identity, so an empty
  // iam config is omitted from the payload entirely.
  if (Object.keys(tokens).length === 0) {
    return undefined
  }

  return { tokens }
}

function buildNetworkUpdateBody(
  network: SandboxNetworkUpdate
): components['schemas']['SandboxNetworkUpdateConfig'] {
  return {
    ...buildNetworkEgress(
      network,
      buildTransformContext([], { validate: false })
    ),
    ...(network.allowInternetAccess !== undefined
      ? { allow_internet_access: network.allowInternetAccess }
      : {}),
  }
}
export class SandboxApi extends ClientFactory {
  protected constructor() {
    super()
  }

  /**
   * Kill the sandbox specified by sandbox ID.
   *
   * @param sandboxId sandbox ID.
   * @param opts connection options.
   *
   * @returns `true` if the sandbox was found and killed, `false` otherwise.
   */
  static async kill(
    sandboxId: string,
    opts?: SandboxApiOpts
  ): Promise<boolean> {
    const apiOpts = this.resolveOpts(opts)
    const config = new ConnectionConfig(apiOpts)

    if (config.debug) {
      // Skip killing the sandbox in debug mode
      return true
    }

    const client = new ApiClient(config)

    const res = await client.api.DELETE('/sandboxes/{sandboxID}', {
      params: {
        path: {
          sandboxID: sandboxId,
        },
      },
      signal: config.getSignal(apiOpts?.requestTimeoutMs, apiOpts?.signal),
    })

    if (res.response.status === 404) {
      return false
    }

    const err = handleApiError(res)
    if (err) {
      throw err
    }

    return true
  }

  /**
   * Get sandbox information like sandbox ID, template, metadata, started at/end at date.
   *
   * @param sandboxId sandbox ID.
   * @param opts connection options.
   *
   * @returns sandbox information.
   */
  static async getInfo(
    sandboxId: string,
    opts?: SandboxApiOpts
  ): Promise<SandboxInfo> {
    const apiOpts = this.resolveOpts(opts)
    const config = new ConnectionConfig(apiOpts)
    const client = new ApiClient(config)

    const res = await client.api.GET('/sandboxes/{sandboxID}', {
      params: {
        path: {
          sandboxID: sandboxId,
        },
      },
      signal: config.getSignal(apiOpts?.requestTimeoutMs, apiOpts?.signal),
    })

    if (res.response.status === 404) {
      throw new SandboxNotFoundError(`Sandbox ${sandboxId} not found`)
    }

    const err = handleApiError(res)
    if (err) {
      throw err
    }

    if (!res.data) {
      throw new Error('Sandbox not found')
    }

    return {
      sandboxId: res.data.sandboxID,
      templateId: res.data.templateID,
      ...(res.data.alias && { name: res.data.alias }),
      metadata: res.data.metadata ?? {},
      allowInternetAccess: res.data.allowInternetAccess ?? undefined,
      envdVersion: res.data.envdVersion,
      startedAt: new Date(res.data.startedAt),
      endAt: new Date(res.data.endAt),
      state: res.data.state,
      cpuCount: res.data.cpuCount,
      memoryMB: res.data.memoryMB,
      network: res.data.network
        ? {
            allowOut: res.data.network.allowOut,
            denyOut: res.data.network.denyOut,
            rules: res.data.network.rules ?? undefined,
            egressProxy: fromApiEgressProxy(res.data.network.egressProxy),
            // Only set when the API returns it, so a missing list stays missing.
            ...(res.data.network.dnsServers !== undefined
              ? { dnsServers: res.data.network.dnsServers }
              : {}),
            allowPublicTraffic:
              res.data.network.allowPublicTraffic ?? undefined,
            exposeLocalhostPorts:
              res.data.network.exposeLocalhostPorts ?? undefined,
            maskRequestHost: res.data.network.maskRequestHost,
            httpsPorts: res.data.network.httpsPorts,
          }
        : undefined,
      lifecycle: res.data.lifecycle
        ? {
            onTimeout: res.data.lifecycle.onTimeout,
            autoResume: res.data.lifecycle.autoResume,
            ...(res.data.pausedRetentionSeconds != null
              ? { pausedRetentionMs: res.data.pausedRetentionSeconds * 1000 }
              : {}),
          }
        : undefined,
      sandboxDomain: res.data.domain || undefined,
      volumeMounts: res.data.volumeMounts ?? [],
      envdUnresponsiveAtPause: res.data.envdUnresponsiveAtPause || undefined,
      pausedExpiresAt: res.data.expiresAt
        ? new Date(res.data.expiresAt)
        : undefined,
    }
  }

  /**
   * @deprecated Use {@link Sandbox.getInfo} instead.
   *
   * @param sandboxId sandbox ID.
   * @param opts connection options.
   *
   * @returns sandbox information.
   */
  static async getFullInfo(
    sandboxId: string,
    opts?: SandboxApiOpts
  ): Promise<SandboxInfo> {
    return await this.getInfo(sandboxId, opts)
  }

  /**
   * Get the metrics of the sandbox.
   *
   * @param sandboxId sandbox ID.
   * @param opts sandbox metrics options.
   *
   * @returns  List of sandbox metrics containing CPU, memory and disk usage information.
   */
  static async getMetrics(
    sandboxId: string,
    opts?: SandboxMetricsOpts
  ): Promise<SandboxMetrics[]> {
    const apiOpts = this.resolveOpts(opts)
    const config = new ConnectionConfig(apiOpts)

    if (config.debug) {
      // Skip getting the metrics in debug mode
      return []
    }

    const client = new ApiClient(config)

    // JS timestamp is in milliseconds, convert to unix (seconds)
    const start = apiOpts?.start
      ? Math.round(apiOpts.start.getTime() / 1000)
      : undefined
    const end = apiOpts?.end
      ? Math.round(apiOpts.end.getTime() / 1000)
      : undefined
    const res = await client.api.GET('/sandboxes/{sandboxID}/metrics', {
      params: {
        path: {
          sandboxID: sandboxId,
        },
        query: {
          start,
          end,
        },
      },
      signal: config.getSignal(apiOpts?.requestTimeoutMs, apiOpts?.signal),
    })

    if (res.response.status === 404) {
      throw new SandboxNotFoundError(`Sandbox ${sandboxId} not found`)
    }

    const err = handleApiError(res)
    if (err) {
      throw err
    }

    return (
      res.data?.map((metric: components['schemas']['SandboxMetric']) => ({
        timestamp: new Date(metric.timestamp),
        cpuUsedPct: metric.cpuUsedPct,
        cpuCount: metric.cpuCount,
        memUsed: metric.memUsed,
        memTotal: metric.memTotal,
        memCache: metric.memCache,
        diskUsed: metric.diskUsed,
        diskTotal: metric.diskTotal,
      })) ?? []
    )
  }

  /**
   * Set the timeout of the specified sandbox.
   * After the timeout expires the sandbox will be automatically killed.
   *
   * This method can extend or reduce the sandbox timeout set when creating the sandbox or from the last call to {@link Sandbox.setTimeout}.
   *
   * Maximum time a sandbox can be kept alive is 24 hours (86_400_000 milliseconds) for Pro users and 1 hour (3_600_000 milliseconds) for Hobby users.
   *
   * @param sandboxId sandbox ID.
   * @param timeoutMs timeout in **milliseconds**.
   * @param opts connection options.
   */
  static async setTimeout(
    sandboxId: string,
    timeoutMs: number,
    opts?: SandboxApiOpts
  ): Promise<void> {
    const apiOpts = this.resolveOpts(opts)
    const config = new ConnectionConfig(apiOpts)
    const client = new ApiClient(config)

    const res = await client.api.POST('/sandboxes/{sandboxID}/timeout', {
      params: {
        path: {
          sandboxID: sandboxId,
        },
      },
      body: {
        timeout: timeoutToSeconds(timeoutMs),
      },
      signal: config.getSignal(apiOpts?.requestTimeoutMs, apiOpts?.signal),
    })

    if (res.response.status === 404) {
      throw new SandboxNotFoundError(`Sandbox ${sandboxId} not found`)
    }

    const err = handleApiError(res)
    if (err) {
      throw err
    }
  }

  /**
   * Set how long the specified sandbox may stay paused and unused before it is
   * deleted, replacing the retention set on create or by an earlier call.
   *
   * For a paused sandbox the clock restarts: it is deleted `retentionMs` after
   * this call, or never when the retention is removed. A running sandbox keeps
   * the new retention for when its current run ends.
   *
   * @param sandboxId sandbox ID.
   * @param retentionMs paused retention in **milliseconds**, a whole number of
   * seconds from 1 hour (`3_600_000`) to 100 years (`3_153_600_000_000`), or
   * `null` to remove it.
   * @param opts connection options.
   *
   * @throws {@link InvalidArgumentError} if `retentionMs` is not a whole number
   * of seconds.
   * @throws {@link SandboxError} with `statusCode` 400 if `retentionMs` is
   * outside the range.
   * @throws {@link SandboxNotFoundError} if the sandbox does not exist.
   * @throws {@link SandboxError} with `statusCode` 409 while the sandbox is
   * changing state (pausing or resuming); retry once it settles.
   */
  static async setPausedRetention(
    sandboxId: string,
    retentionMs: number | null,
    opts?: SandboxApiOpts
  ): Promise<void> {
    if (retentionMs === undefined) {
      // The API requires the field; a missing value is a mistake, not a removal.
      throw new InvalidArgumentError(
        'retentionMs is required; pass null to remove the paused retention.'
      )
    }
    const pausedRetentionSeconds =
      retentionMs === null
        ? null
        : pausedRetentionToSeconds('retentionMs', retentionMs)

    const apiOpts = this.resolveOpts(opts)
    const config = new ConnectionConfig(apiOpts)

    if (config.debug) {
      // Skip setting the paused retention in debug mode
      return
    }

    const client = new ApiClient(config)

    const res = await client.api.PUT(
      '/sandboxes/{sandboxID}/paused-retention',
      {
        params: {
          path: {
            sandboxID: sandboxId,
          },
        },
        body: { pausedRetentionSeconds },
        signal: config.getSignal(apiOpts?.requestTimeoutMs, apiOpts?.signal),
      }
    )

    // Checked on the status: the API client leaves `error` unset for a
    // non-2xx response with an empty body.
    if (res.response.status === 404) {
      throw new SandboxNotFoundError(`Sandbox ${sandboxId} not found`)
    }

    const err = handleApiError(res)
    if (err) {
      throw err
    }
  }

  /**
   * Update the network configuration of a running sandbox.
   *
   * Replaces the current egress configuration atomically — fields that are
   * omitted are cleared on the server.
   *
   * @param sandboxId sandbox ID.
   * @param network new network configuration.
   * @param opts connection options.
   */
  static async updateNetwork(
    sandboxId: string,
    network: SandboxNetworkUpdate,
    opts?: SandboxApiOpts
  ): Promise<void> {
    const apiOpts = this.resolveOpts(opts)
    const config = new ConnectionConfig(apiOpts)
    const client = new ApiClient(config)

    const res = await client.api.PUT('/sandboxes/{sandboxID}/network', {
      params: {
        path: {
          sandboxID: sandboxId,
        },
      },
      body: buildNetworkUpdateBody(network),
      signal: config.getSignal(apiOpts?.requestTimeoutMs, apiOpts?.signal),
    })

    if (res.response.status === 404) {
      throw new SandboxNotFoundError(`Sandbox ${sandboxId} not found`)
    }

    const err = handleApiError(res)
    if (err) {
      throw err
    }
  }

  /**
   * Pause the sandbox specified by sandbox ID.
   *
   * @param sandboxId sandbox ID.
   * @param opts pause options, including `mode` and connection options.
   *
   * @returns `true` if the sandbox got paused, `false` if the sandbox was already paused.
   */
  static async pause(
    sandboxId: string,
    opts?: SandboxPauseOpts
  ): Promise<boolean> {
    const apiOpts = this.resolveOpts(opts)
    const memory = snapshotMemory('mode', apiOpts?.mode, apiOpts?.keepMemory)
    const config = new ConnectionConfig(apiOpts)
    const client = new ApiClient(config)

    const res = await client.api.POST('/sandboxes/{sandboxID}/pause', {
      params: {
        path: {
          sandboxID: sandboxId,
        },
      },
      body: {
        memory,
        requireHealthyGuest: apiOpts?.strict ? true : undefined,
      },
      signal: config.getSignal(apiOpts?.requestTimeoutMs, apiOpts?.signal),
    })

    if (res.response.status === 404) {
      throw new SandboxNotFoundError(`Sandbox ${sandboxId} not found`)
    }

    if (res.response.status === 409) {
      // Sandbox is already paused
      return false
    }

    const err = handleApiError(res)
    if (err) {
      throw err
    }

    return true
  }

  /**
   * Pause the sandbox specified by sandbox ID.
   *
   * @param sandboxId sandbox ID.
   * @param opts pause options and connection options.
   *
   * @returns `true` if the sandbox got paused, `false` if it was already paused.
   *
   * @deprecated Use {@link SandboxApi.pause} instead.
   */
  static async betaPause(
    sandboxId: string,
    opts?: SandboxPauseOpts
  ): Promise<boolean> {
    return this.pause(sandboxId, opts)
  }

  /**
   * Create a snapshot from a sandbox.
   *
   * The sandbox will be paused while the snapshot is being created.
   * The snapshot can be used to create new sandboxes with the same state.
   * The snapshot is a persistent image that survives sandbox deletion.
   *
   * @param sandboxId sandbox ID to create snapshot from.
   * @param opts snapshot creation options including optional name, `mode`
   * (`'filesystem'` takes a filesystem-only snapshot), and connection options.
   *
   * @throws {@link SandboxError} with `statusCode` 400 when `mode: 'filesystem'`
   * is requested but the feature is not enabled for the team
   * (`snapshot_filesystem_only_disabled`), and with `statusCode` 409 when the
   * sandbox's node runs an orchestrator that predates the option
   * (`snapshot_filesystem_only_unsupported_node`). A full memory snapshot
   * still works in both cases; for 409, pause and resume the sandbox and retry.
   *
   * @returns snapshot information including the snapshot name that can be used with Sandbox.create().
   */
  static async createSnapshot(
    sandboxId: string,
    opts?: CreateSnapshotOpts
  ): Promise<SnapshotInfo> {
    const apiOpts = this.resolveOpts(opts)
    const config = new ConnectionConfig(apiOpts)
    const client = new ApiClient(config)

    const res = await client.api.POST('/sandboxes/{sandboxID}/snapshots', {
      params: {
        path: {
          sandboxID: sandboxId,
        },
      },
      body: {
        ...(apiOpts?.name ? { name: apiOpts.name } : {}),
        memory: snapshotMemory('mode', apiOpts?.mode),
      },
      signal: config.getSignal(apiOpts?.requestTimeoutMs, apiOpts?.signal),
    })

    if (res.response.status === 404) {
      throw new SandboxNotFoundError(`Sandbox ${sandboxId} not found`)
    }

    const err = handleApiError(res)
    if (err) {
      throw err
    }

    return {
      snapshotId: res.data!.snapshotID,
      names: res.data!.names ?? [],
    }
  }

  /**
   * List all snapshots.
   *
   * @param opts list options including filters and pagination.
   *
   * @returns paginator for listing snapshots.
   */
  static listSnapshots(opts?: SnapshotListOpts): SnapshotPaginator {
    return new SnapshotPaginator(this.resolveOpts(opts))
  }

  /**
   * Delete a snapshot.
   *
   * @param snapshotId snapshot ID.
   * @param opts connection options.
   *
   * @returns `true` if the snapshot was deleted, `false` if it was not found.
   */
  static async deleteSnapshot(
    snapshotId: string,
    opts?: SandboxApiOpts
  ): Promise<boolean> {
    const apiOpts = this.resolveOpts(opts)
    const config = new ConnectionConfig(apiOpts)
    const client = new ApiClient(config)

    return deleteTemplate(
      client,
      { templateID: snapshotId },
      config.getSignal(apiOpts?.requestTimeoutMs, apiOpts?.signal)
    )
  }

  protected static async createSandbox(
    template: string,
    timeoutMs?: number,
    opts?: SandboxOpts
  ) {
    const idempotencyKey = resolveIdempotencyKey(opts?.idempotencyKey)

    // onTimeout accepts a bare action (`'pause'` / `'kill'`) or the object form
    // `{ action, mode }`. The discriminated union type forbids `mode` (and the
    // deprecated `keepMemory`) on `action: 'kill'`; re-check at runtime for
    // untyped callers.
    const requestedOnTimeout = opts?.lifecycle?.onTimeout
    // A missing (or explicitly nullish, for untyped callers) onTimeout is not a
    // choice of `kill` — it leaves the timeout action to the API. Locally it
    // still resolves to kill semantics for the validation below.
    const onTimeoutConfigured = requestedOnTimeout != null
    const onTimeout = requestedOnTimeout ?? 'kill'
    const action = typeof onTimeout === 'string' ? onTimeout : onTimeout.action
    const allowedActions = ['pause', 'kill']
    if (onTimeoutConfigured && !allowedActions.includes(action)) {
      // Name the field the caller wrote: the object form's bad value is on
      // `.action`, not on `onTimeout` itself.
      const field =
        typeof onTimeout === 'string' ? 'onTimeout' : 'onTimeout.action'
      throw new InvalidArgumentError(
        `${field} must be one of: ${allowedActions.join(', ')} (got ${JSON.stringify(action)}).`
      )
    }
    // The action never reaches the API — it is resolved here into the boolean
    // autoPause — so an unrecognized value cannot be rejected server-side, and
    // resolving it to kill would delete the sandbox a caller asked to preserve.
    const pauseOpts =
      typeof onTimeout === 'string'
        ? {}
        : (onTimeout as { mode?: SnapshotMode; keepMemory?: boolean })
    const hasMode = 'mode' in pauseOpts || 'keepMemory' in pauseOpts
    // A missing autoResume (or an explicit null from an untyped caller) is left
    // out of the request entirely, so the API keeps ownership of the default
    // instead of receiving the SDK's local one as an explicit opt-out.
    const autoResume = opts?.lifecycle?.autoResume ?? undefined

    if (hasMode && action !== 'pause') {
      throw new InvalidArgumentError(
        "onTimeout.mode is only allowed when action is 'pause'."
      )
    }
    const memory = snapshotMemory(
      'onTimeout.mode',
      pauseOpts.mode,
      pauseOpts.keepMemory
    )

    if (autoResume && action !== 'pause') {
      throw new InvalidArgumentError(
        "autoResume can only be true when onTimeout action is 'pause'."
      )
    }

    if (memory === false && autoResume) {
      throw new InvalidArgumentError(
        "autoResume: true is not a valid value with mode: 'filesystem' - a filesystem-only snapshot cannot be auto-resumed by traffic and must be resumed explicitly using Sandbox.connect()."
      )
    }

    // A missing retention (or an explicit null from an untyped caller) is left
    // out of the request: the sandbox then has none, which is what the API
    // does with an omitted field.
    const requestedRetentionMs = opts?.lifecycle?.pausedRetentionMs ?? undefined
    const pausedRetentionSeconds =
      requestedRetentionMs === undefined
        ? undefined
        : pausedRetentionToSeconds(
            'lifecycle.pausedRetentionMs',
            requestedRetentionMs
          )

    // Built before the network config: `transform` callbacks are resolved
    // against the workload tokens this request registers.
    const iam = buildIamBody(opts?.iam)

    const body: components['schemas']['NewSandboxV2'] = {
      templateID: template,
      metadata: opts?.metadata,
      mcp: opts?.mcp as Record<string, unknown> | undefined,
      envVars: opts?.envs,
      timeout:
        timeoutMs === undefined ? undefined : timeoutToSeconds(timeoutMs),
      cpuCount: opts?.cpuCount,
      memoryMB: opts?.memoryMB,
      allow_internet_access: opts?.allowInternetAccess,
      network: buildNetworkBody(opts?.network, iam),
      iam,
      autoPause: onTimeoutConfigured ? action === 'pause' : undefined,
      autoPauseMemory: action === 'pause' ? memory : undefined,
      autoResume:
        autoResume === undefined ? undefined : { enabled: autoResume },
      pausedRetentionSeconds,
    }

    if (opts?.volumeMounts) {
      body.volumeMounts = Object.entries(opts.volumeMounts).map(
        ([mountPath, vol]) => ({
          name: typeof vol === 'string' ? vol : vol.name,
          path: mountPath,
        })
      )
    }

    const apiOpts = this.resolveOpts(opts)
    const config = new ConnectionConfig(apiOpts)
    const client = new ApiClient(config)
    const res = await client.api.POST('/v2/sandboxes', {
      body,
      params:
        idempotencyKey !== undefined
          ? { header: { 'Idempotency-Key': idempotencyKey } }
          : undefined,
      signal: config.getSignal(apiOpts?.requestTimeoutMs, apiOpts?.signal),
    })

    const err = handleApiError(res)
    if (err) {
      throw err
    }

    if (compareVersions(res.data!.envdVersion, '0.1.0') < 0) {
      await this.kill(res.data!.sandboxID, apiOpts)
      throw new TemplateError(
        'You need to update the template to use the new SDK.'
      )
    }

    return toSandboxCreateResponse(res.data!)
  }

  protected static async forkSandbox(
    sandboxId: string,
    timeoutMs?: number,
    count?: number,
    opts?: SandboxApiOpts
  ): Promise<SandboxForkResponse[]> {
    validateForkCount(count)

    const apiOpts = this.resolveOpts(opts)
    const config = new ConnectionConfig(apiOpts)
    const client = new ApiClient(config)

    const res = await client.api.POST('/sandboxes/{sandboxID}/fork', {
      params: {
        path: {
          sandboxID: sandboxId,
        },
      },
      body: {
        timeout:
          timeoutMs === undefined ? undefined : timeoutToSeconds(timeoutMs),
        count,
      },
      signal: config.getSignal(apiOpts?.requestTimeoutMs, apiOpts?.signal),
    })

    // check the status, not the parsed error body — the API client leaves
    // `error` unset for non-2xx responses with an empty body
    if (res.response.status === 404) {
      throw new SandboxNotFoundError(
        res.error?.message ?? `Sandbox ${sandboxId} not found`
      )
    }

    const err = handleApiError(res)
    if (err) {
      throw err
    }

    return (res.data ?? []).map(
      (result: components['schemas']['SandboxForkResult']) => {
        if (result.error || !result.sandbox) {
          if (!result.error) {
            return new SandboxError('Failed to start forked sandbox')
          }
          // 404 is call-site-specific in the SDK, so apiErrorFromCode leaves
          // it to the caller. A per-fork 404 refers to a resource needed to
          // start that fork (e.g. the snapshot) — not the source sandbox,
          // which would have failed the whole request — so stay generic.
          if (result.error.code === 404) {
            return new NotFoundError(
              `${result.error.code}: ${result.error.message}`
            )
          }
          return apiErrorFromCode(result.error.code, result.error.message)
        }

        return toSandboxCreateResponse(result.sandbox)
      }
    )
  }

  protected static async connectSandbox(
    sandboxId: string,
    opts?: SandboxConnectOpts
  ) {
    const apiOpts = this.resolveOpts(opts)
    const timeoutMs = apiOpts?.timeoutMs

    // A nullish value is not a choice of restore, matching every other nullish
    // option. Any other value outside the union never reaches the API — it is
    // resolved here into the boolean memory field — so it cannot be rejected
    // server-side, and resolving it to restore would silently skip the reboot.
    const onResume = resolveOnResume(apiOpts?.onResume)

    const config = new ConnectionConfig(apiOpts)
    const client = new ApiClient(config)

    const res = await client.api.POST('/v2/sandboxes/{sandboxID}/connect', {
      params: {
        path: {
          sandboxID: sandboxId,
        },
      },
      body: {
        timeout:
          timeoutMs === undefined ? undefined : timeoutToSeconds(timeoutMs),
        memory: onResume.action === 'reboot' ? false : undefined,
        memoryMB: onResume.memoryMB,
        cpuCount: onResume.cpuCount,
      },
      signal: config.getSignal(apiOpts?.requestTimeoutMs, apiOpts?.signal),
    })

    if (res.response.status === 404) {
      throw new SandboxNotFoundError(`Paused sandbox ${sandboxId} not found`)
    }

    const err = handleApiError(res)
    if (err) {
      throw err
    }

    return toSandboxCreateResponse(res.data!)
  }
}

/**
 * Paginator for listing sandboxes.
 *
 * @example
 * ```ts
 * const paginator = Sandbox.list()
 * while (paginator.hasNext) {
 *   const sandboxes = await paginator.nextItems()
 *   console.log(sandboxes)
 * }
 * ```
 */
export class SandboxPaginator extends Paginator<SandboxInfo, SandboxApiOpts> {
  private query: SandboxListOpts['query']
  private order: SandboxListOrder | undefined

  /**
   * Create a paginator over the sandboxes matching the filters. Prefer `Sandbox.list()`.
   *
   * @param opts list filters, page size, starting token and connection options.
   */
  constructor(opts?: SandboxListOpts) {
    super(opts, opts?.limit, opts?.nextToken)

    this.query = opts?.query
    this.order = opts?.order
  }

  /**
   * Get the next page of sandboxes.
   *
   * @param opts per-call connection options, merged on top of the ones the paginator was constructed with.
   *
   * @returns next page of sandboxes.
   *
   * @throws Error if there are no more items to fetch. Call this method only if `hasNext` is `true`.
   */
  async nextItems(opts?: SandboxApiOpts): Promise<SandboxInfo[]> {
    if (!this.hasNext) {
      throw new Error('No more items to fetch')
    }

    let metadata = undefined
    if (this.query?.metadata) {
      const encodedPairs: Record<string, string> = Object.fromEntries(
        Object.entries(this.query.metadata).map(([key, value]) => [
          encodeURIComponent(key),
          encodeURIComponent(value),
        ])
      )

      metadata = new URLSearchParams(encodedPairs).toString()
    }

    const apiOpts = ConnectionConfig.mergeOpts(this.opts, opts)
    const config = new ConnectionConfig(apiOpts)
    const client = new ApiClient(config)

    const res = await client.api.GET('/v2/sandboxes', {
      params: {
        query: {
          metadata,
          state: this.query?.state,
          startedAfter: this.query?.startedAfter?.toISOString(),
          template: this.query?.template || undefined,
          order: this.order,
          limit: this.limit,
          nextToken: this.nextToken,
        },
      },
      signal: config.getSignal(apiOpts?.requestTimeoutMs, apiOpts?.signal),
    })

    const err = handleApiError(res)
    if (err) {
      throw err
    }

    this.updatePagination(res.response)

    return (res.data ?? []).map(
      (sandbox: components['schemas']['ListedSandbox']) => ({
        sandboxId: sandbox.sandboxID,
        templateId: sandbox.templateID,
        ...(sandbox.alias && { name: sandbox.alias }),
        metadata: sandbox.metadata ?? {},
        startedAt: new Date(sandbox.startedAt),
        endAt: new Date(sandbox.endAt),
        state: sandbox.state,
        cpuCount: sandbox.cpuCount,
        memoryMB: sandbox.memoryMB,
        envdVersion: sandbox.envdVersion,
        volumeMounts: sandbox.volumeMounts ?? [],
        envdUnresponsiveAtPause: sandbox.envdUnresponsiveAtPause || undefined,
        pausedExpiresAt: sandbox.expiresAt
          ? new Date(sandbox.expiresAt)
          : undefined,
      })
    )
  }
}

/**
 * Paginator for listing snapshots.
 *
 * @example
 * ```ts
 * const paginator = Sandbox.listSnapshots()
 * while (paginator.hasNext) {
 *   const snapshots = await paginator.nextItems()
 *   console.log(snapshots)
 * }
 * ```
 */
export class SnapshotPaginator extends Paginator<SnapshotInfo, SandboxApiOpts> {
  private readonly sandboxId?: string
  private readonly name?: string

  /**
   * Create a paginator over the snapshots matching the filters. Prefer `Sandbox.listSnapshots()`.
   *
   * @param opts list filters, page size, starting token and connection options.
   */
  constructor(opts?: SnapshotListOpts) {
    super(opts, opts?.limit, opts?.nextToken)

    this.sandboxId = opts?.sandboxId
    this.name = opts?.name
  }

  /**
   * Get the next page of snapshots.
   *
   * @param opts per-call connection options, merged on top of the ones the paginator was constructed with.
   *
   * @returns next page of snapshots.
   *
   * @throws Error if there are no more items to fetch. Call this method only if `hasNext` is `true`.
   */
  async nextItems(opts?: SandboxApiOpts): Promise<SnapshotInfo[]> {
    if (!this.hasNext) {
      throw new Error('No more items to fetch')
    }

    const apiOpts = ConnectionConfig.mergeOpts(this.opts, opts)
    const config = new ConnectionConfig(apiOpts)
    const client = new ApiClient(config)

    const res = await client.api.GET('/snapshots', {
      params: {
        query: {
          sandboxID: this.sandboxId,
          name: this.name,
          limit: this.limit,
          nextToken: this.nextToken,
        },
      },
      signal: config.getSignal(apiOpts?.requestTimeoutMs, apiOpts?.signal),
    })

    const err = handleApiError(res)
    if (err) {
      throw err
    }

    this.updatePagination(res.response)

    return (res.data ?? []).map(
      (snapshot: components['schemas']['SnapshotInfo']) => ({
        snapshotId: snapshot.snapshotID,
        names: snapshot.names ?? [],
      })
    )
  }
}

const allowedOnResumeActions: readonly SandboxOnResume[] = ['restore', 'reboot']
const allowedOnResumeKeys: readonly string[] = [
  'action',
  'memoryMB',
  'cpuCount',
]

// A nullish value is not a choice of restore, matching every other nullish
// option. Anything else invalid never reaches the API, which cannot reject an
// action it only sees as the memory flag, so it is refused here.
function resolveOnResume(
  onResume: SandboxOnResume | SandboxOnResumeOptions | null | undefined
): SandboxOnResumeOptions {
  if (onResume === undefined || onResume === null) {
    return {}
  }
  const options: SandboxOnResumeOptions =
    typeof onResume === 'string' ? { action: onResume } : onResume
  if (typeof options !== 'object' || Array.isArray(options)) {
    throw new InvalidArgumentError(
      `onResume must be one of: ${allowedOnResumeActions.join(', ')}, or an object (got ${JSON.stringify(onResume)}).`
    )
  }
  // A misspelled size would otherwise resume at the paused size in silence.
  const unknownKeys = Object.keys(options).filter(
    (key) => !allowedOnResumeKeys.includes(key)
  )
  if (unknownKeys.length > 0) {
    throw new InvalidArgumentError(
      `onResume has unknown keys: ${unknownKeys.sort().join(', ')}.`
    )
  }
  const action = options.action ?? undefined
  if (action !== undefined && !allowedOnResumeActions.includes(action)) {
    throw new InvalidArgumentError(
      `onResume${typeof onResume === 'string' ? '' : '.action'} must be one of: ${allowedOnResumeActions.join(', ')} (got ${JSON.stringify(action)}).`
    )
  }
  for (const key of ['memoryMB', 'cpuCount'] as const) {
    const value = options[key] ?? undefined
    if (value !== undefined && !(Number.isInteger(value) && value > 0)) {
      throw new InvalidArgumentError(
        `onResume.${key} must be a positive integer (got ${JSON.stringify(value)}).`
      )
    }
  }

  return {
    action,
    memoryMB: options.memoryMB ?? undefined,
    cpuCount: options.cpuCount ?? undefined,
  }
}
