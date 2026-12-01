import type { components, paths } from './schema.gen'
import { type Client, createClient, createConfig } from './gen/client'
import {
  apiErrorMessage,
  emptyBodyAsUndefined,
  normalizeOptions,
  throwTransportErrors,
  useApiLogger,
} from './interceptors'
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
import { withRetry } from '../retry'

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
  result: { error?: unknown; response?: Response },
  errorClass: new (
    message: string,
    stackTrace?: string
  ) => Error = SandboxError,
  stackTrace?: string
): Error | undefined {
  const { response } = result
  // No response means the request could not be built.
  if (!response) {
    return result.error as Error
  }
  if (response.ok) {
    return
  }

  const status = response.status
  const message = apiErrorMessage(result.error)
  const error = result.error as { error_code?: unknown } | undefined
  if (error?.error_code === GuestUnresponsiveError.code) {
    return new GuestUnresponsiveError(
      `${message}. Resume the sandbox with \`onResume: 'reboot'\`.`
    )
  }

  if (status === 401 || status === 429 || status === 503) {
    return apiErrorFromCode(status, message, errorClass, stackTrace)
  }

  return apiErrorFromCode(
    status,
    message || response.statusText,
    errorClass,
    stackTrace
  )
}

/**
 * Client for interacting with the E2B API.
 */
class ApiClient {
  readonly api: Client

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

    this.api = normalizeOptions(
      createClient(
        createConfig({
          // Parse as JSON regardless of content type (as openapi-fetch did); envd
          // answers file uploads with a text content type.
          parseAs: 'json',
          responseTransformer: async (data) => emptyBodyAsUndefined(data),
          baseUrl: config.apiUrl,
          fetch: withRetry(
            createApiFetch(config),
            config.retries,
            config.requestTimeoutMs
          ),
          // In HTTP 1.1, all connections are considered persistent unless declared otherwise
          // keepalive: true,
          headers: {
            ...defaultHeaders,
            ...(config.apiKey && { 'X-API-KEY': config.apiKey }),
            ...config.headers,
          },
          querySerializer: {
            array: {
              style: 'form',
              explode: false,
            },
          },
        })
      )
    )
    throwTransportErrors(this.api)

    if (config.logger) {
      useApiLogger(this.api, config.logger)
    }
  }
}

export type { components, paths }
export { ApiClient }
