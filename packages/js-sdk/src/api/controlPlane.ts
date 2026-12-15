import { ConnectionConfig } from '../connectionConfig'
import type { Logger } from '../logs'
import { withRetry } from '../retry'
import { apiHeaders } from './index'
import { createApiFetch } from './http2'
import { ControlPlaneClient, ControlPlaneError } from './fern'
import type * as core from './fern/core'

export type { ControlPlane } from './fern'

/**
 * Fern clients time every request out after `timeoutInSeconds` (default 60)
 * with their own timer. Requests are bounded by the signal from
 * {@link ConnectionConfig.getSignal} instead, so the generated timer is pushed
 * out of the way: this is the largest value `setTimeout` takes before it
 * overflows and fires immediately.
 */
const NO_GENERATED_TIMEOUT_SECONDS = 2_147_483

/**
 * The Fern-generated control-plane client (`src/api/fern`, see
 * `fern/generators.yml`) on the SDK's own transport: the shared
 * proxy/HTTP-version aware fetch, the SDK's retry policy, its auth and
 * metadata headers and its logger. The generated client's own retries are
 * turned off so a request is never retried by both layers.
 */
export function createControlPlane(config: ConnectionConfig) {
  const fetch = withRetry(
    createApiFetch(config),
    config.retries,
    config.requestTimeoutMs
  )

  return new ControlPlaneClient({
    baseUrl: config.apiUrl,
    headers: apiHeaders(config),
    fetch: withoutGeneratedHeaders(
      config.logger ? withLogging(fetch, config.logger) : fetch
    ),
    maxRetries: 0,
    timeoutInSeconds: NO_GENERATED_TIMEOUT_SECONDS,
  })
}

/** The response fields the SDK's error handling reads. */
export interface ControlPlaneResponse {
  ok: boolean
  status: number
  statusText: string
  headers: core.RawResponse['headers']
}

/**
 * Outcome of a control-plane call, shaped like the results of the SDK's
 * generic HTTP client so the existing status checks and
 * {@link handleApiError} apply unchanged: `error` is the parsed body of a
 * non-2xx response (`undefined` when it was empty).
 */
export type ControlPlaneResult<T> =
  | { data: T; error?: never; response: ControlPlaneResponse }
  | { data?: never; error: any; response: ControlPlaneResponse }

function toResponse(raw: core.RawResponse): ControlPlaneResponse {
  return {
    ok: raw.status >= 200 && raw.status < 300,
    status: raw.status,
    statusText: raw.statusText,
    headers: raw.headers,
  }
}

/**
 * Await a generated client call. HTTP error responses become results; any
 * failure without a response (network errors, aborts, the request timeout)
 * is rethrown as the error `fetch` raised, as the generated client would
 * otherwise wrap it in its own error class.
 */
export async function callControlPlane<T>(
  call: core.HttpResponsePromise<T>
): Promise<ControlPlaneResult<T>> {
  try {
    const { data, rawResponse } = await call.withRawResponse()
    return { data, response: toResponse(rawResponse) }
  } catch (err) {
    if (err instanceof ControlPlaneError) {
      if (err.statusCode !== undefined && err.rawResponse) {
        return {
          error: err.body === '' ? undefined : err.body,
          response: toResponse(err.rawResponse),
        }
      }
      if (err.cause !== undefined) {
        throw err.cause
      }
    }
    throw err
  }
}

/**
 * Drop the `X-Fern-*` telemetry headers every Fern client adds on its own:
 * the SDK reports its runtime through its own metadata headers. The generated
 * resource clients re-apply these defaults over the configured headers, so
 * they are removed at the fetch layer rather than overridden in the options.
 */
function withoutGeneratedHeaders(fetchImpl: typeof fetch): typeof fetch {
  return (input, init) => {
    if (init?.headers === undefined) {
      return fetchImpl(input, init)
    }
    const headers = new Headers(init.headers)
    // Collected first: deleting while iterating `Headers` skips entries.
    for (const name of Array.from(headers.keys())) {
      if (name.startsWith('x-fern-')) {
        headers.delete(name)
      }
    }
    return fetchImpl(input, { ...init, headers })
  }
}

function withLogging(fetchImpl: typeof fetch, logger: Logger): typeof fetch {
  return async (input, init) => {
    const method =
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    const url = input instanceof Request ? input.url : String(input)
    logger.info?.(`Request ${method} ${url}`)
    const response = await fetchImpl(input, init)
    if (response.status >= 400) {
      logger.error?.('Response:', response.status, response.statusText)
    } else {
      logger.info?.('Response:', response.status, response.statusText)
    }
    return response
  }
}
