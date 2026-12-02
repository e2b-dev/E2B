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
import { createApiLogger } from '../logs'

/**
 * Map an API error code and message to the matching error class — the same
 * mapping {@link apiError} applies to HTTP responses, usable for error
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

/**
 * Map a non-2xx API response and its parsed body to the matching error.
 * {@link ApiClient} throws it for every failed request.
 */
export function apiError(
  result: { error: unknown; response: Response },
  errorClass: ErrorClass = SandboxError,
  stackTrace?: string
): Error {
  const { response } = result
  const error = result.error as
    components['schemas']['Error'] | string | undefined
  const body = typeof error === 'object' ? error : undefined

  if (body?.error_code === GuestUnresponsiveError.code) {
    return new GuestUnresponsiveError(
      `${body.message}. Resume the sandbox with \`onResume: 'reboot'\`.`
    )
  }

  const status = response.status
  if (status === 401 || status === 429 || status === 503) {
    return apiErrorFromCode(
      status,
      body?.message ?? error,
      errorClass,
      stackTrace
    )
  }

  return apiErrorFromCode(
    status,
    body?.message || error || response.statusText,
    errorClass,
    stackTrace
  )
}

/**
 * Client for interacting with the E2B API.
 */
class ApiClient {
  readonly api: HttpClient<paths, true>

  constructor(
    config: ConnectionConfig,
    opts: {
      requireApiKey?: boolean
      /** Error class for failed requests without a more specific error. */
      errorClass?: ErrorClass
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
      toError: (result) => apiError(result, opts.errorClass),
    })

    if (config.logger) {
      this.api.use(createApiLogger(config.logger))
    }
  }
}

export type { components, paths }
export { ApiClient }
