import type { paths } from './schema.gen'
import { ConnectionConfig } from '../connectionConfig'
import { createHttpClient } from '../http/client'
import type { HttpClient } from '../http/types'
import {
  SandboxError,
  InvalidArgumentError,
  NotFoundError,
  NotEnoughSpaceError,
  formatSandboxUnavailableError,
  SandboxNotRunningError,
  AuthenticationError,
  RateLimitError,
} from '../errors'
import { StartResponse, ConnectResponse } from './process/process_pb'
import { WatchDirResponse } from './filesystem/filesystem_pb'
import {
  isConnectionTerminatedMessage,
  resolveTransportFailure,
  SandboxHealthCheck,
} from './rpc'
import { isNetworkError } from '../retry'
import { createApiLogger } from '../logs'

type ApiError = { message?: string } | string

const DEFAULT_ERROR_MAP: Record<number, (message: string) => Error> = {
  400: (message) => new InvalidArgumentError(message),
  401: (message) => new AuthenticationError(message),
  404: (message) => new NotFoundError(message),
  429: (message) =>
    new RateLimitError(`${message}: The requests are being rate limited.`),
  502: formatSandboxUnavailableError,
  507: (message) => new NotEnoughSpaceError(message),
}

const HEALTH_CHECK_TIMEOUT_MS = 5_000

/**
 * Probes the sandbox's envd health endpoint.
 *
 * @param envdApi - The envd API client of the sandbox.
 * @returns `true` if the sandbox is running, `false` if it is not, `undefined` if it answered but its state could not be determined.
 * @throws The `fetch` failure when the sandbox could not be reached (no answer within the probe timeout), or the `SandboxUnreachableError` a request would get when the proxy reports the sandbox running but envd's port not open.
 */
export async function checkSandboxHealth(
  envdApi: EnvdApiClient
): Promise<boolean | undefined> {
  try {
    await envdApi.api.GET('/health', {
      timeoutMs: HEALTH_CHECK_TIMEOUT_MS,
      errors: {
        502: (result) =>
          formatSandboxUnavailableError(getEnvdApiErrorMessage(result)),
      },
      toError: () => new UnknownHealthError(),
    })
    return true
  } catch (err) {
    if (err instanceof SandboxNotRunningError) {
      return false
    }
    if (err instanceof UnknownHealthError) {
      return undefined
    }
    throw err
  }
}

/** The health endpoint answered with a status that tells nothing about the sandbox state. */
class UnknownHealthError extends Error {}

/**
 * Checks whether a `fetch` rejection is a transport-level failure of the request to
 * the sandbox: the connection could not be established or was dropped mid-request
 * (the latter surfaces with runtime-specific wording, e.g. undici's `terminated`).
 */
function isFetchTransportFailure(err: unknown): err is Error {
  return (
    err instanceof Error &&
    (isConnectionTerminatedMessage(err.message) || isNetworkError(err))
  )
}

/**
 * Handles transport-level fetch failures from envd API calls. When the connection to
 * the sandbox could not be established or was dropped mid-request, probes the sandbox
 * health to tell apart the sandbox being killed from the sandbox being unreachable or
 * a transient network failure (e.g. a load balancer dropping the connection).
 *
 * @param err - The caught error, expected to be a fetch transport failure.
 * @param checkHealth - Probe resolving to whether the sandbox is running (`undefined` when unknown) and rejecting when it cannot be reached.
 * @returns A `SandboxNotRunningError` when the sandbox is confirmed gone, a `SandboxUnreachableError` when the probe got no answer either, or the original error otherwise.
 */
export async function handleEnvdApiFetchError(
  err: unknown,
  checkHealth?: SandboxHealthCheck
): Promise<Error> {
  if (checkHealth && isFetchTransportFailure(err)) {
    const resolved = await resolveTransportFailure(err, checkHealth)
    if (resolved) {
      return resolved
    }
  }

  return err as Error
}

/**
 * Extracts the error message of a non-2xx envd API response: the `message` of its
 * JSON body, else its text body, else its status text.
 */
function getEnvdApiErrorMessage(res: {
  error: unknown
  response: Response
}): string {
  const error = res.error as ApiError | undefined
  const message = typeof error === 'string' ? error : error?.message
  return message || res.response.statusText
}

/**
 * Maps a non-2xx envd API response to the matching error type. {@link EnvdApiClient}
 * throws it for every failed request.
 *
 * @param res - The API response object containing an optional error and the raw `Response`.
 * @param errorMap - Optional map of HTTP status codes to error factory functions that override the defaults.
 * @returns The corresponding `Error` instance if an error is present, or `undefined` if the response is successful.
 */
export function envdApiError(
  result: { error: unknown; response: Response },
  errorMap?: Record<number, (message: string) => Error>
): Error {
  const message = getEnvdApiErrorMessage(result)
  const status = result.response.status

  return (
    errorMap?.[status]?.(message) ??
    DEFAULT_ERROR_MAP[status]?.(message) ??
    new SandboxError(`${status}: ${message}`)
  )
}

export async function handleProcessStartEvent(
  events: AsyncIterable<StartResponse | ConnectResponse>
) {
  const startEvent: StartResponse | ConnectResponse = (
    await events[Symbol.asyncIterator]().next()
  ).value
  if (startEvent.event?.event.case !== 'start') {
    throw new Error('Expected start event')
  }

  return startEvent.event.event.value.pid
}

export async function handleWatchDirStartEvent(
  events: AsyncIterable<WatchDirResponse>
) {
  const startEvent: WatchDirResponse = (
    await events[Symbol.asyncIterator]().next()
  ).value
  if (startEvent.event?.case !== 'start') {
    throw new Error('Expected start event')
  }

  return startEvent.event.value
}

class EnvdApiClient {
  readonly api: HttpClient<paths, true>
  readonly version: string

  constructor(
    config: Pick<ConnectionConfig, 'apiUrl' | 'logger'> &
      Partial<Pick<ConnectionConfig, 'requestTimeoutMs'>> & {
        /**
         * Sandbox-scoped envd access token, sent as the `X-Access-Token` header.
         */
        envdAccessToken?: string
        fetch?: (request: Request) => ReturnType<typeof fetch>
        headers?: Record<string, string>
      },
    metadata: {
      version: string
    }
  ) {
    this.api = createHttpClient<paths>({
      baseUrl: config.apiUrl,
      fetch: config?.fetch,
      timeoutMs: config.requestTimeoutMs,
      headers: {
        ...config?.headers,
        ...(config.envdAccessToken && {
          'X-Access-Token': config.envdAccessToken,
        }),
      },
      toError: (result) => envdApiError(result),
    })
    this.version = metadata.version

    if (config.logger) {
      this.api.use(createApiLogger(config.logger))
    }
  }
}

export { EnvdApiClient }
