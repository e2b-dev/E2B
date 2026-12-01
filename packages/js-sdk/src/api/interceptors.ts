import { Logger } from '../logs'

/**
 * The interceptor surface shared by the generated Hey API clients.
 */
export interface InterceptableClient {
  interceptors: {
    request: { use(fn: (request: Request) => Request): unknown }
    response: { use(fn: (response: Response) => Response): unknown }
    error: {
      use(
        fn: (error: unknown, response: Response | undefined) => unknown
      ): unknown
    }
  }
}

/**
 * Rejects on failures that produced no response (connection errors, aborts),
 * so callers keep telling them apart from API errors; the Hey API client
 * would otherwise return them as `{ error }`.
 */
export function throwTransportErrors(client: InterceptableClient) {
  client.interceptors.error.use((error, response) => {
    if (!response) {
      throw error
    }
    return error
  })
}

export function useApiLogger(client: InterceptableClient, logger: Logger) {
  client.interceptors.request.use((request) => {
    logger.info?.(`Request ${request.method} ${request.url}`)
    return request
  })
  client.interceptors.response.use((response) => {
    if (response.status >= 400) {
      logger.error?.('Response:', response.status, response.statusText)
    } else {
      logger.info?.('Response:', response.status, response.statusText)
    }
    return response
  })
}

/**
 * The message of a parsed API error body: the body itself when it is text,
 * its `message` when it is JSON, else `undefined` (the client reports an
 * empty body as `{}`).
 */
export function apiErrorMessage(error: unknown): string | undefined {
  if (typeof error === 'string') {
    return error || undefined
  }
  if (error && typeof error === 'object' && 'message' in error) {
    const { message } = error as { message: unknown }
    return typeof message === 'string' ? message || undefined : undefined
  }
  return undefined
}
