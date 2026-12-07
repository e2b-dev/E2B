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
import type { ApiResponse, HttpClient } from '../http/types'
import { withRetry } from '../retry'
import { createApiLogger } from '../logs'

/**
 * Map an API error code and message to the matching error class — the same
 * mapping {@link handleApiError} applies to HTTP responses, usable for error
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

export function handleApiError(
  response:
    | ApiResponse<unknown, any>
    | { error?: any; response: Pick<Response, 'ok' | 'status' | 'statusText'> },
  errorClass: new (
    message: string,
    stackTrace?: string
  ) => Error = SandboxError,
  stackTrace?: string
): Error | undefined {
  // `error` is undefined for non-2xx responses without a body, so check the
  // status instead
  if (response.response.ok) {
    return
  }

  const status = response.response.status
  if (response.error?.error_code === GuestUnresponsiveError.code) {
    return new GuestUnresponsiveError(
      `${response.error.message}. Resume the sandbox with \`onResume: 'reboot'\`.`
    )
  }

  if (status === 401 || status === 429 || status === 503) {
    return apiErrorFromCode(
      status,
      response.error?.message ?? response.error,
      errorClass,
      stackTrace
    )
  }

  return apiErrorFromCode(
    status,
    response.error?.message || response.error || response.response.statusText,
    errorClass,
    stackTrace
  )
}

/**
 * The headers every control-plane request carries: the SDK metadata, the API
 * key and the caller's own headers. An `Authorization` header (e.g. an OAuth
 * access token passed through `apiHeaders`) authenticates the request in
 * place of an API key; without either, this throws unless `requireApiKey` is
 * `false`.
 */
export function apiHeaders(
  config: ConnectionConfig,
  opts: { requireApiKey?: boolean } = {}
): Record<string, string> {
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

  return {
    ...defaultHeaders,
    ...(config.apiKey && { 'X-API-KEY': config.apiKey }),
    ...config.headers,
  }
}

/**
 * Client for interacting with the E2B API.
 */
class ApiClient {
  readonly api: HttpClient<paths>

  constructor(
    config: ConnectionConfig,
    opts: {
      requireApiKey?: boolean
    } = {}
  ) {
    this.api = createHttpClient<paths>({
      baseUrl: config.apiUrl,
      fetch: withRetry(
        createApiFetch(config),
        config.retries,
        config.requestTimeoutMs
      ),
      // In HTTP 1.1, all connections are considered persistent unless declared otherwise
      // keepalive: true,
      headers: apiHeaders(config, opts),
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
