/**
 * Minimal typed HTTP client for the OpenAPI specs, typed by the `paths`
 * that `openapi-typescript` generates.
 *
 * Supports only what the SDK's specs use: path params (simple style), query
 * params with primitive values and `form` style arrays, JSON bodies, and raw
 * bodies (`Blob`, `FormData`, streams, ...) for non-JSON request content types.
 */

type Method = 'get' | 'put' | 'post' | 'delete' | 'patch'

/**
 * Query serialization options, mirroring `openapi-fetch`'s `querySerializer`.
 * The generated types don't carry the spec's `explode` setting, so it is
 * configured per client and overridden per request where the spec differs.
 */
interface QuerySerializerOptions {
  array?: {
    /**
     * `true` repeats the key (`a=1&a=2`), `false` joins values with commas
     * (`a=1,2`).
     * @default true
     */
    explode?: boolean
  }
}

type ParseAs = 'json' | 'text' | 'blob' | 'arrayBuffer' | 'stream'

type SuccessStatus = 200 | 201 | 202 | 203 | 204 | 206 | '2XX'

type PathsWith<Paths, M extends Method> = {
  [P in keyof Paths]: Paths[P] extends Record<M, object> ? P : never
}[keyof Paths]

type OperationOf<Paths, P extends keyof Paths, M extends Method> =
  Paths[P] extends Record<M, infer O> ? O : never

type IsEmpty<T> = [Exclude<T, undefined>] extends [never] ? true : false

type RequiredKeys<T> = {
  [K in keyof T]-?: {} extends Pick<T, K> ? never : K
}[keyof T]

type Params<O> = O extends { parameters: infer Ps }
  ? {
      [
        K in keyof Ps as K extends 'cookie'
          ? never
          : IsEmpty<Ps[K]> extends true
            ? never
            : K
      ]: Ps[K]
    }
  : {}

type ParamsOption<O> = keyof Params<O> extends never
  ? { params?: never }
  : [RequiredKeys<Params<O>>] extends [never]
    ? { params?: Params<O> }
    : { params: Params<O> }

type RequestContent<O> = O extends { requestBody?: infer B }
  ? NonNullable<B> extends { content: infer C }
    ? C
    : never
  : never

/** JSON content is serialized; any other content type is sent as is. */
type RequestBody<O> =
  RequestContent<O> extends { 'application/json': infer J } ? J : BodyInit

type BodyOption<O> =
  IsEmpty<RequestContent<O>> extends true
    ? { body?: never }
    : O extends { requestBody: object }
      ? { body: RequestBody<O> }
      : { body?: RequestBody<O> }

type ResponseContent<R> = R extends { content?: infer C }
  ? [NonNullable<C>] extends [never]
    ? undefined
    : NonNullable<C> extends { 'application/json': infer J }
      ? J
      : NonNullable<C>[keyof NonNullable<C>]
  : never

type Responses<O> = O extends { responses: infer Rs } ? Rs : never

type SuccessData<O> = {
  [S in keyof Responses<O>]: S extends SuccessStatus
    ? ResponseContent<Responses<O>[S]>
    : never
}[keyof Responses<O>]

type ErrorData<O> = {
  [S in keyof Responses<O>]: S extends SuccessStatus
    ? never
    : ResponseContent<Responses<O>[S]>
}[keyof Responses<O>]

type Parsed<T, As extends ParseAs> = As extends 'text'
  ? string
  : As extends 'blob'
    ? Blob
    : As extends 'arrayBuffer'
      ? ArrayBuffer
      : As extends 'stream'
        ? ReadableStream<Uint8Array> | null
        : T

type RequestOptions<O, As extends ParseAs = ParseAs> = ParamsOption<O> &
  BodyOption<O> & {
    headers?: Record<string, string | undefined>
    signal?: AbortSignal | null
    /** How to read a successful response body. @default 'json' */
    parseAs?: As
    /** Overrides the client's `fetch` for this request. */
    fetch?: (request: Request) => Promise<Response>
    /** Required by `fetch` for streamed request bodies. */
    duplex?: 'half'
    /** Overrides the client's query serialization for this request. */
    querySerializer?: QuerySerializerOptions
  }

/**
 * Result of a request. `error` is the parsed (JSON, else text) body of a
 * non-2xx response, `undefined` when that body is empty; check
 * `response.ok` to tell success from failure.
 */
export type ApiResponse<T, E> =
  | { data: T; error?: never; response: Response }
  | { data?: never; error: E | undefined; response: Response }

type OptionsArg<O, As extends ParseAs> = [
  RequiredKeys<RequestOptions<O>>,
] extends [never]
  ? [opts?: RequestOptions<O, As>]
  : [opts: RequestOptions<O, As>]

type MethodFn<Paths, M extends Method> = <
  P extends PathsWith<Paths, M>,
  As extends ParseAs = 'json',
>(
  path: P,
  ...opts: OptionsArg<OperationOf<Paths, P, M>, As>
) => Promise<
  ApiResponse<
    Parsed<SuccessData<OperationOf<Paths, P, M>>, As>,
    ErrorData<OperationOf<Paths, P, M>>
  >
>

export interface HttpClient<Paths> {
  GET: MethodFn<Paths, 'get'>
  PUT: MethodFn<Paths, 'put'>
  POST: MethodFn<Paths, 'post'>
  DELETE: MethodFn<Paths, 'delete'>
  PATCH: MethodFn<Paths, 'patch'>
  /** Register middleware. */
  use(...middleware: Middleware[]): void
  /** Unregister middleware. */
  eject(...middleware: Middleware[]): void
}

export interface MiddlewareParams {
  request: Request
  /** The OpenAPI path template, e.g. `/sandboxes/{sandboxID}`. */
  schemaPath: string
  params: NonNullable<AnyRequestOptions['params']>
}

type MaybePromise<T> = T | Promise<T>

/**
 * Request hooks with the same semantics as `openapi-fetch` middleware.
 * `onRequest` runs in registration order and may return a new `Request`, or
 * a `Response` to skip `fetch` (and `onResponse`). `onResponse` and `onError`
 * run in reverse order; `onResponse` may replace the response, `onError` may
 * recover with a `Response` or replace the error.
 */
export interface Middleware {
  onRequest?: (
    params: MiddlewareParams
  ) => MaybePromise<Request | Response | undefined | void>
  onResponse?: (
    params: MiddlewareParams & { response: Response }
  ) => MaybePromise<Response | undefined | void>
  onError?: (
    params: MiddlewareParams & { error: unknown }
  ) => MaybePromise<Response | Error | undefined | void>
}

interface HttpClientOpts {
  baseUrl: string
  /** @default globalThis.fetch */
  fetch?: (request: Request) => Promise<Response>
  headers?: Record<string, string | undefined>
  querySerializer?: QuerySerializerOptions
}

type AnyRequestOptions = {
  params?: {
    path?: Record<string, unknown>
    query?: Record<string, unknown>
    header?: Record<string, unknown>
  }
  body?: unknown
  headers?: Record<string, string | undefined>
  signal?: AbortSignal | null
  parseAs?: ParseAs
  fetch?: (request: Request) => Promise<Response>
  duplex?: 'half'
  querySerializer?: QuerySerializerOptions
}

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
