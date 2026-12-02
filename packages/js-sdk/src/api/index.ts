import type { components, paths } from './schema.gen'
import { defaultHeaders } from './metadata'
import { createApiFetch } from './http2'
import { ConnectionConfig } from '../connectionConfig'
import {
  AuthenticationError,
  RateLimitError,
  ServiceBusyError,
  SandboxError,
  GuestUnresponsiveError,
} from '../errors'
import { createHttpClient } from '../http/client'
import type { HttpClient } from '../http/types'
import { HttpError } from '../http/utils'
import { createApiLogger } from '../logs'

/**
 * Map an API error code and message to the matching error class — the same
 * mapping {@link apiError} applies to HTTP errors, usable for error
 * objects embedded in response bodies (e.g. per-fork results).
 */
export function apiErrorFromCode(
  code: number,
  content: unknown,
  errorClass: new (
    message: string,
    stackTrace?: string
  ) => Error = SandboxError,
  stackTrace?: string
): Error {
  if (code === 401) {
    const message = 'Unauthorized, please check your credentials.'
    return new AuthenticationError(
      content ? `${message} - ${content}` : message
    )
  }

  if (code === 429) {
    const message = 'Rate limit exceeded, please try again later'
    return new RateLimitError(content ? `${message} - ${content}` : message)
  }

  if (code === 503) {
    const message = 'Service temporarily unavailable, please retry'
    return new ServiceBusyError(content ? `${message} - ${content}` : message)
  }

  const err = new errorClass(`${code}: ${content}`, stackTrace)
  if (err instanceof SandboxError) {
    err.statusCode = code
  }

  return err
}

export type ErrorClass = new (message: string, stackTrace?: string) => Error

type StatusHandlers<T> = { [status: number]: (err: HttpError) => T }

/**
 * Map an {@link HttpError} from the API to the matching SDK error.
 */
export function apiError(
  err: HttpError,
  errorClass: ErrorClass = SandboxError,
  stackTrace?: string
): Error {
  const body = err.body as components['schemas']['Error'] | string | undefined
  const content = typeof body === 'object' ? body?.message : body

  if (
    typeof body === 'object' &&
    body?.error_code === GuestUnresponsiveError.code
  ) {
    return new GuestUnresponsiveError(
      `${body.message}. Resume the sandbox with \`onResume: 'reboot'\`.`
    )
  }

  if (err.status === 401 || err.status === 429 || err.status === 503) {
    return apiErrorFromCode(err.status, content, errorClass, stackTrace)
  }

  return apiErrorFromCode(
    err.status,
    content || err.response.statusText,
    errorClass,
    stackTrace
  )
}

/**
 * `catch` handler for API requests: rethrows an {@link HttpError} as the
 * SDK error for its status (`errors`), else as {@link apiError}.
 *
 * @example
 * await client.api.GET(path, opts).catch(rethrowApiError(VolumeError, {
 *   404: () => new VolumeNotFoundError(`Volume ${volumeId} not found`),
 * }))
 */
export function rethrowApiError(
  errorClass?: ErrorClass,
  errors?: StatusHandlers<Error>,
  stackTrace?: string
): (err: unknown) => never {
  return (err) => {
    if (!(err instanceof HttpError)) {
      throw err
    }
    throw errors?.[err.status]?.(err) ?? apiError(err, errorClass, stackTrace)
  }
}

/**
 * `catch` handler for API requests where some statuses are a result rather
 * than an error, e.g. `{ 404: () => false }`. Other errors are rethrown as
 * with {@link rethrowApiError}.
 */
export function onApiError<T>(
  handlers: StatusHandlers<T>,
  errorClass?: ErrorClass,
  errors?: StatusHandlers<Error>
): (err: unknown) => T {
  return (err) => {
    const handler = err instanceof HttpError ? handlers[err.status] : undefined
    return handler
      ? handler(err as HttpError)
      : rethrowApiError(errorClass, errors)(err)
  }
}

/**
 * Client for interacting with the E2B API.
 */
class ApiClient {
  /**
   * Typed E2B API client. Rejects with an `HttpError` for every non-2xx
   * response, including responses with an empty body; use
   * {@link rethrowApiError} to map it to an SDK error.
   */
  readonly api: HttpClient<paths>

  constructor(
    config: ConnectionConfig,
    opts: {
      requireApiKey?: boolean
    } = {}
  ) {
    // An `Authorization` header (e.g. an OAuth access token passed through
    // `apiHeaders`) authenticates the request in place of an API key.
    const hasAuthorization = Object.keys(config.headers ?? {}).some(
      (name) => name.toLowerCase() === 'authorization'
    )
    if ((opts.requireApiKey ?? true) && !config.apiKey && !hasAuthorization) {
      throw new AuthenticationError(
        'API key is required, please visit the API Keys tab at https://e2b.dev/dashboard?tab=keys to get your API key. ' +
          'You can either set the environment variable `E2B_API_KEY` ' +
          "or you can pass it directly to the sandbox like Sandbox.create({ apiKey: 'e2b_...' })"
      )
    }

    this.api = createHttpClient<paths>({
      baseUrl: config.apiUrl,
      timeoutMs: config.requestTimeoutMs,
      fetch: createApiFetch(config),
      retries: config.retries,
      // In HTTP 1.1, all connections are considered persistent unless declared otherwise
      // keepalive: true,
      headers: {
        ...defaultHeaders,
        ...(config.apiKey && { 'X-API-KEY': config.apiKey }),
        ...config.headers,
      },
      // The control-plane spec uses comma-separated arrays (`explode: false`)
      // except where a request overrides it.
      querySerializer: { array: { explode: false } },
    })

    if (config.logger) {
      this.api.use(createApiLogger(config.logger))
    }
  }
}

export type { components, paths }
export { ApiClient }
