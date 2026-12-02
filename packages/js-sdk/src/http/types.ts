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

export type ParseAs = 'json' | 'text' | 'blob' | 'arrayBuffer' | 'stream'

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

type RequestOpts<O, As extends ParseAs = ParseAs> = ParamsOption<O> &
  BodyOption<O> & {
    headers?: Record<string, string | undefined>
    signal?: AbortSignal
    /**
     * Request timeout in **milliseconds**, overriding the client's
     * `timeoutMs`. `0` disables it.
     */
    timeoutMs?: number
    /**
     * Errors to throw for specific response statuses, taking precedence over
     * the client's `toError`.
     */
    errors?: { [status: number]: ToError }
    /** Error to throw for non-2xx responses, overriding the client's. */
    toError?: ToError
    /**
     * Retries for this request, overriding the client's `retries`. Ignored
     * for streaming bodies, which can't be replayed.
     */
    retries?: number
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

/** Successful result of a client created with `toError`. */
export type ApiData<T> = { data: T; response: Response }

/** Maps a non-2xx response and its parsed body to the error to throw. */
export type ToError = (result: { error: unknown; response: Response }) => Error

type OptionsArg<O, As extends ParseAs> = [
  RequiredKeys<RequestOpts<O>>,
] extends [never]
  ? [opts?: RequestOpts<O, As>]
  : [opts: RequestOpts<O, As>]

type MethodFn<Paths, M extends Method, Throws extends boolean> = <
  P extends PathsWith<Paths, M>,
  As extends ParseAs = 'json',
>(
  path: P,
  ...opts: OptionsArg<OperationOf<Paths, P, M>, As>
) => Promise<
  Throws extends true
    ? ApiData<Parsed<SuccessData<OperationOf<Paths, P, M>>, As>>
    : ApiResponse<
        Parsed<SuccessData<OperationOf<Paths, P, M>>, As>,
        ErrorData<OperationOf<Paths, P, M>>
      >
>

/**
 * Typed client for an OpenAPI `paths` interface. With `Throws`, methods throw
 * on non-2xx responses and resolve to {@link ApiData}.
 */
export interface HttpClient<Paths, Throws extends boolean = false> {
  GET: MethodFn<Paths, 'get', Throws>
  PUT: MethodFn<Paths, 'put', Throws>
  POST: MethodFn<Paths, 'post', Throws>
  DELETE: MethodFn<Paths, 'delete', Throws>
  PATCH: MethodFn<Paths, 'patch', Throws>
  /** Register middleware. */
  use(...middleware: Middleware[]): void
  /** Unregister middleware. */
  eject(...middleware: Middleware[]): void
}

export interface MiddlewareParams {
  request: Request
  /** The OpenAPI path template, e.g. `/sandboxes/{sandboxID}`. */
  schemaPath: string
  params: NonNullable<AnyRequestOpts['params']>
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

export interface HttpClientOpts {
  baseUrl: string
  /** @default globalThis.fetch */
  fetch?: (request: Request) => Promise<Response>
  headers?: Record<string, string | undefined>
  querySerializer?: QuerySerializerOptions
  /**
   * Request timeout in **milliseconds**, combined with the request's
   * `signal`. `0` or `undefined` disables it.
   */
  timeoutMs?: number
  /**
   * Retries for responses marked `Should-Retry: true` (or 429/502/503/504
   * without the header) and connection failures. Requests with streaming
   * bodies are sent once. @default 0
   */
  retries?: number
  /**
   * Error to throw for non-2xx responses. When set, requests resolve to
   * {@link ApiData} instead of {@link ApiResponse}.
   */
  toError?: ToError
}

export type AnyRequestOpts = {
  params?: {
    path?: Record<string, unknown>
    query?: Record<string, unknown>
    header?: Record<string, unknown>
  }
  body?: unknown
  headers?: Record<string, string | undefined>
  signal?: AbortSignal
  timeoutMs?: number
  retries?: number
  errors?: { [status: number]: ToError }
  toError?: ToError
  parseAs?: ParseAs
  fetch?: (request: Request) => Promise<Response>
  duplex?: 'half'
  querySerializer?: QuerySerializerOptions
}
