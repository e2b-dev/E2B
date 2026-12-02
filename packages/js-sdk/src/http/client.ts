/**
 * Minimal typed HTTP client for the OpenAPI specs, typed by the `paths`
 * that `openapi-typescript` generates.
 *
 * Supports only what the SDK's specs use: path params (simple style), query
 * params with primitive values and `form` style arrays, JSON bodies, and raw
 * bodies (`Blob`, `FormData`, streams, ...) for non-JSON request content types.
 */

import type {
  AnyRequestOpts,
  ApiResponse,
  HttpClient,
  HttpClientOpts,
  Middleware,
  MiddlewareParams,
  ToError,
} from './types'
import {
  buildUrl,
  hasEmptyBody,
  isJsonBody,
  readData,
  readError,
  setHeaders,
} from './utils'
import { buildRequestSignal } from '../connectionConfig'
import { isAsyncIterable, isReadableStreamLike } from '../is'
import { fetchWithRetry, type RetryOpts } from '../retry'

export function createHttpClient<Paths>(
  opts: HttpClientOpts & { toError: ToError }
): HttpClient<Paths, true>
export function createHttpClient<Paths>(opts: HttpClientOpts): HttpClient<Paths>
export function createHttpClient<Paths>(
  opts: HttpClientOpts
): HttpClient<Paths, boolean> {
  const baseFetch =
    opts.fetch ?? ((request: Request) => globalThis.fetch(request))
  let middlewares: Middleware[] = []

  async function send(
    request: Request,
    fetch: (request: Request) => Promise<Response>,
    params: Omit<MiddlewareParams, 'request'>,
    retry: RetryOpts
  ): Promise<Response> {
    const chain = middlewares
    for (const m of chain) {
      const result = await m.onRequest?.({ ...params, request })
      if (result instanceof Response) {
        return result
      }
      if (result instanceof Request) {
        request = result
      }
    }

    let response: Response | undefined
    try {
      response = await fetchWithRetry(fetch, request, retry)
    } catch (err) {
      let error: unknown = err
      for (let i = chain.length - 1; i >= 0; i--) {
        const result = await chain[i].onError?.({ ...params, request, error })
        if (result instanceof Response) {
          response = result
          break
        }
        if (result instanceof Error) {
          error = result
        }
      }
      if (!response) {
        throw error
      }
    }

    for (let i = chain.length - 1; i >= 0; i--) {
      const result: Response | undefined | void = await chain[i].onResponse?.({
        ...params,
        request,
        response,
      })
      if (result instanceof Response) {
        response = result
      }
    }
    return response
  }

  async function request(
    method: string,
    path: string,
    init: AnyRequestOpts = {}
  ): Promise<ApiResponse<unknown, unknown>> {
    const headers = new Headers()
    let body: BodyInit | undefined
    if (init.body !== undefined) {
      if (isJsonBody(init.body)) {
        headers.set('Content-Type', 'application/json')
        body = JSON.stringify(init.body)
      } else {
        body = init.body as BodyInit
      }
    }
    setHeaders(headers, opts.headers)
    setHeaders(headers, init.headers)
    setHeaders(headers, init.params?.header)

    const explode =
      init.querySerializer?.array?.explode ??
      opts.querySerializer?.array?.explode ??
      true
    const timeoutMs = init.timeoutMs ?? opts.timeoutMs
    const req = new Request(
      buildUrl(opts.baseUrl, path, init.params, explode),
      {
        method,
        headers,
        body,
        signal: buildRequestSignal(timeoutMs, init.signal),
        ...(init.duplex && { duplex: init.duplex }),
      } as RequestInit
    )

    // Streaming bodies are consumed by the first attempt.
    const streamed = isReadableStreamLike(body) || isAsyncIterable(body)
    const response = await send(
      req,
      init.fetch ?? baseFetch,
      { schemaPath: path, params: init.params ?? {} },
      {
        retries: streamed ? 0 : (init.retries ?? opts.retries ?? 0),
        timeoutMs,
      }
    )

    if (hasEmptyBody(response, method)) {
      return response.ok
        ? { data: undefined, response }
        : fail({ error: undefined, response })
    }

    if (response.ok) {
      return {
        data: await readData(response, init.parseAs ?? 'json'),
        response,
      }
    }

    return fail({ error: await readError(response), response })

    function fail(result: { error: unknown; response: Response }) {
      const toError =
        init.errors?.[result.response.status] ?? init.toError ?? opts.toError
      if (toError) {
        throw toError(result)
      }
      return result
    }
  }

  const method =
    (name: string) =>
    (path: string, init?: AnyRequestOpts): Promise<any> =>
      request(name, path, init)

  return {
    GET: method('GET'),
    PUT: method('PUT'),
    POST: method('POST'),
    DELETE: method('DELETE'),
    PATCH: method('PATCH'),
    use(...middleware: Middleware[]) {
      middlewares = [...middlewares, ...middleware]
    },
    eject(...middleware: Middleware[]) {
      middlewares = middlewares.filter((m) => !middleware.includes(m))
    },
  } as HttpClient<Paths, boolean>
}
