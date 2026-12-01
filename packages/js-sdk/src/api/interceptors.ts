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

const METHODS = [
  'connect',
  'delete',
  'get',
  'head',
  'options',
  'patch',
  'post',
  'put',
  'request',
  'trace',
] as const

/**
 * Adapts the options the generated SDK functions pass to the client:
 * - drops `client`, which the client spreads into the `RequestInit`; Deno
 *   rejects a `client` there that is not a `Deno.HttpClient`.
 * - drops empty array query params, which the client would send as `key=`.
 */
export function normalizeOptions<
  T extends Record<(typeof METHODS)[number], (options: any) => unknown>,
>(client: T): T {
  for (const method of METHODS) {
    const fn = client[method]
    client[method] = ((options: {
      client?: unknown
      query?: Record<string, unknown>
    }) => {
      const rest = { ...options }
      delete rest.client
      if (rest.query) {
        rest.query = Object.fromEntries(
          Object.entries(rest.query).filter(
            ([, value]) => !(Array.isArray(value) && value.length === 0)
          )
        )
      }
      return fn(rest)
    }) as T[typeof method]
  }
  return client
}

/**
 * Reads an empty JSON body as no data, which the client would return as `{}`.
 */
export function emptyBodyAsUndefined(data: unknown) {
  return data &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    Object.keys(data).length === 0
    ? undefined
    : data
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
