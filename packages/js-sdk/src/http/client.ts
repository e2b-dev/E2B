/**
 * Minimal typed HTTP client for the OpenAPI specs, typed by the `paths`
 * that `openapi-typescript` generates.
 *
 * Supports only what the SDK's specs use: path params (simple style), query
 * params with primitive values and `form` style arrays, JSON bodies, and raw
 * bodies (`Blob`, `FormData`, streams, ...) for non-JSON request content types.
 */

import type {
  AnyRequestOptions,
  ApiResponse,
  HttpClient,
  HttpClientOpts,
  Middleware,
  MiddlewareParams,
  ParseAs,
} from './types'

function buildUrl(
  baseUrl: string,
  path: string,
  params: AnyRequestOptions['params'],
  explode: boolean
): string {
  const pathname = path.replace(/\{([^{}]+)\}/g, (match, name: string) => {
    const value = params?.path?.[name]
    return value === undefined || value === null
      ? match
      : encodeURIComponent(String(value))
  })

  const query: string[] = []
  for (const [name, value] of Object.entries(params?.query ?? {})) {
    if (
      value === undefined ||
      value === null ||
      (Array.isArray(value) && value.length === 0)
    ) {
      continue
    }
    const key = encodeURIComponent(name)
    if (!Array.isArray(value)) {
      query.push(`${key}=${encodeURIComponent(String(value))}`)
    } else if (explode) {
      for (const v of value) {
        query.push(`${key}=${encodeURIComponent(String(v))}`)
      }
    } else {
      query.push(
        `${key}=${value.map((v) => encodeURIComponent(String(v))).join(',')}`
      )
    }
  }

  let end = baseUrl.length
  while (end > 0 && baseUrl[end - 1] === '/') {
    end--
  }
  const url = baseUrl.slice(0, end) + pathname
  return query.length ? `${url}?${query.join('&')}` : url
}

function isJsonBody(body: unknown): boolean {
  if (Array.isArray(body)) {
    return true
  }
  if (typeof body !== 'object' || body === null) {
    return typeof body === 'number' || typeof body === 'boolean'
  }
  // Plain-object streams (async iterables, foreign `ReadableStream`s) are
  // upload bodies, not JSON.
  if (
    Symbol.asyncIterator in body ||
    typeof (body as { getReader?: unknown }).getReader === 'function'
  ) {
    return false
  }
  const proto = Object.getPrototypeOf(body)
  return proto === Object.prototype || proto === null
}

function setHeaders(
  headers: Headers,
  values: Record<string, unknown> | undefined
) {
  for (const [name, value] of Object.entries(values ?? {})) {
    if (value !== undefined && value !== null) {
      headers.set(name, String(value))
    }
  }
}

function hasEmptyBody(response: Response, method: string): boolean {
  return (
    response.status === 204 ||
    method === 'HEAD' ||
    (response.headers.get('Content-Length') === '0' &&
      !response.headers.get('Transfer-Encoding')?.includes('chunked'))
  )
}

async function readData(response: Response, parseAs: ParseAs) {
  switch (parseAs) {
    case 'stream':
      return response.body
    case 'json': {
      const text = await response.text()
      return text ? JSON.parse(text) : undefined
    }
    default:
      return response[parseAs]()
  }
}

async function readError(response: Response) {
  const text = await response.text()
  if (!text) {
    return undefined
  }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

export function createHttpClient<Paths>(
  opts: HttpClientOpts
): HttpClient<Paths> {
  const baseFetch =
    opts.fetch ?? ((request: Request) => globalThis.fetch(request))
  let middlewares: Middleware[] = []

  async function send(
    request: Request,
    fetch: (request: Request) => Promise<Response>,
    params: Omit<MiddlewareParams, 'request'>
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
      response = await fetch(request)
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
    init: AnyRequestOptions = {}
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
    const req = new Request(
      buildUrl(opts.baseUrl, path, init.params, explode),
      {
        method,
        headers,
        body,
        signal: init.signal,
        ...(init.duplex && { duplex: init.duplex }),
      } as RequestInit
    )

    const response = await send(req, init.fetch ?? baseFetch, {
      schemaPath: path,
      params: init.params ?? {},
    })

    if (hasEmptyBody(response, method)) {
      return response.ok
        ? { data: undefined, response }
        : { error: undefined, response }
    }

    if (response.ok) {
      return {
        data: await readData(response, init.parseAs ?? 'json'),
        response,
      }
    }

    return { error: await readError(response), response }
  }

  const method =
    (name: string) =>
    (path: string, init?: AnyRequestOptions): Promise<any> =>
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
  } as HttpClient<Paths>
}
