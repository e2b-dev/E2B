import type { components, paths } from './schema.gen'
import { defaultHeaders, getEnvVar } from '../api/metadata'
import { createApiFetch } from '../api/http2'
import {
  buildRequestSignal,
  HttpVersion,
  REQUEST_TIMEOUT_MS,
  resolveHttpVersion,
} from '../connectionConfig'
import { createApiLogger, type Logger } from '../logs'
import { createHttpClient } from '../http/client'
import type { HttpClient } from '../http/types'
import type { Volume } from './index'

const FILE_TIMEOUT_MS = 3_600_000 // 1 hour

/**
 * Connection options for requests to the volume content API.
 */
export interface VolumeApiOpts {
  /**
   * E2B API key to use for authentication.
   *
   * @default E2B_API_KEY // environment variable
   */
  token?: string
  /**
   * Domain to use for the volume API.
   *
   * @default E2B_DOMAIN // environment variable or `e2b.app`
   */
  domain?: string
  /**
   * If true the SDK starts in the debug mode and connects to the local volume API server.
   * @internal
   * @default E2B_DEBUG // environment variable or `false`
   */
  debug?: boolean
  /**
   * API Url to use for the API.
   * @internal
   * @default E2B_VOLUME_API_URL // environment variable or `https://api.${domain}`
   */
  apiUrl?: string
  /**
   * Timeout for requests to the API in **milliseconds**.
   *
   * @default 60_000 // 60 seconds
   */
  requestTimeoutMs?: number
  /**
   * Logger to use for logging messages. It can accept any object that implements `Logger` interface—for example, {@link console}.
   */
  logger?: Logger

  /**
   * Additional headers to send with the request.
   */
  headers?: Record<string, string>

  /**
   * Proxy URL to use for requests.
   *
   * Supported in Node.js (requires `undici`) and Bun. Throws an
   * `InvalidArgumentError` in unsupported runtimes (browser, Deno, Cloudflare
   * Workers, Vercel Edge) or when `undici` cannot be loaded on Node.js.
   *
   * @example 'http://user:pass@127.0.0.1:8080'
   */
  proxy?: string

  /**
   * HTTP version for requests to the volume content API: `'1.1'` or `'2'`.
   *
   * @default E2B_HTTP_VERSION // environment variable or `'2'`
   */
  httpVersion?: HttpVersion

  /**
   * An optional `AbortSignal` that can be used to cancel the in-flight request.
   * When the signal is aborted, the underlying `fetch` is aborted and the
   * returned promise rejects with an `AbortError`.
   */
  signal?: AbortSignal
}

/**
 * Configuration for connecting to the volume content API, resolved from
 * {@link VolumeApiOpts}, the volume's own settings and the `E2B_*`
 * environment variables.
 */
export class VolumeConnectionConfig {
  /** Domain of the volume content API. */
  readonly domain: string
  /** Whether the SDK runs in debug mode and connects to a local volume API. */
  readonly debug: boolean
  /** URL of the volume content API. */
  readonly apiUrl: string
  /** Volume access token. */
  readonly token?: string
  /** Additional headers sent with every request. */
  readonly headers?: Record<string, string>
  /** Logger the SDK writes request logs to. */
  readonly logger?: Logger
  /** Default timeout for requests in **milliseconds**. */
  readonly requestTimeoutMs: number
  /** Abort signal applied to every request made with this config. */
  readonly signal?: AbortSignal
  /** Proxy URL requests are sent through. */
  readonly proxy?: string
  /** HTTP version for requests to the volume content API. */
  readonly httpVersion: HttpVersion

  /**
   * @hidden
   * @internal
   */
  constructor(volume: Volume, opts?: VolumeApiOpts) {
    this.domain = opts?.domain || volume.domain || VolumeConnectionConfig.domain
    this.debug = opts?.debug ?? volume.debug ?? VolumeConnectionConfig.debug
    this.apiUrl =
      opts?.apiUrl ||
      VolumeConnectionConfig.volumeApiUrl ||
      (this.debug ? 'http://localhost:8080' : `https://api.${this.domain}`)
    this.token = opts?.token || volume.token
    this.headers = opts?.headers
    this.logger = opts?.logger
    this.requestTimeoutMs = opts?.requestTimeoutMs ?? REQUEST_TIMEOUT_MS
    this.signal = opts?.signal
    this.proxy = opts?.proxy || volume.proxy
    this.httpVersion = resolveHttpVersion(
      opts?.httpVersion ?? volume.httpVersion
    )
  }

  private static get domain() {
    return getEnvVar('E2B_DOMAIN') || 'e2b.app'
  }

  private static get debug() {
    return (getEnvVar('E2B_DEBUG') || 'false').toLowerCase() === 'true'
  }

  private static get volumeApiUrl() {
    return getEnvVar('E2B_VOLUME_API_URL')
  }

  /**
   * Build the abort signal for a request: it aborts when the timeout elapses or when the signal aborts.
   *
   * @param requestTimeoutMs timeout in **milliseconds**, `0` to disable it. Defaults to {@link VolumeConnectionConfig.requestTimeoutMs}.
   * @param signal caller's abort signal. Defaults to {@link VolumeConnectionConfig.signal}.
   *
   * @returns signal that aborts on the timeout or on the signal, or `undefined` when there is neither.
   */
  getSignal(requestTimeoutMs?: number, signal?: AbortSignal) {
    return buildRequestSignal(
      requestTimeoutMs ?? this.requestTimeoutMs,
      signal ?? this.signal
    )
  }
}

/**
 * Client for interacting with the E2B Volume API.
 */
class VolumeApiClient {
  readonly api: HttpClient<paths>

  constructor(config: VolumeConnectionConfig) {
    this.api = createHttpClient<paths>({
      baseUrl: config.apiUrl,
      fetch: createApiFetch(config),
      headers: {
        ...defaultHeaders,
        ...(config.token && { Authorization: `Bearer ${config.token}` }),
        ...config.headers,
      },
    })

    if (config.logger) {
      this.api.use(createApiLogger(config.logger))
    }
  }
}

export type { components as VolumeApiComponents }
export { VolumeApiClient, FILE_TIMEOUT_MS }
