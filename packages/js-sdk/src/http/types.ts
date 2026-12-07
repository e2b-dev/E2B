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
  | {
      /** Parsed body of the 2xx response. */
      data: T
      /** Never set on success. */
      error?: never
      /** Raw `fetch` response. */
      response: Response
    }
  | {
      /** Never set on failure. */
      data?: never
      /** Parsed body of the non-2xx response, `undefined` when it is empty. */
      error: E | undefined
      /** Raw `fetch` response. */
      response: Response
    }

type OptionsArg<O, As extends ParseAs> = [
  RequiredKeys<RequestOpts<O>>,
] extends [never]
  ? [opts?: RequestOpts<O, As>]
  : [opts: RequestOpts<O, As>]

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

/**
 * Typed HTTP client for an OpenAPI schema: one method per HTTP verb, each
 * taking a path template from `Paths` and returning an {@link ApiResponse}.
 */
export interface HttpClient<Paths> {
  /** Send a `GET` request to a path of the schema. */
  GET: MethodFn<Paths, 'get'>
  /** Send a `PUT` request to a path of the schema. */
  PUT: MethodFn<Paths, 'put'>
  /** Send a `POST` request to a path of the schema. */
  POST: MethodFn<Paths, 'post'>
  /** Send a `DELETE` request to a path of the schema. */
  DELETE: MethodFn<Paths, 'delete'>
  /** Send a `PATCH` request to a path of the schema. */
  PATCH: MethodFn<Paths, 'patch'>
  /**
   * Register middleware.
   *
   * @param middleware middleware to run on every request and response, in registration order.
   */
  use(...middleware: Middleware[]): void
  /**
   * Unregister middleware.
   *
   * @param middleware middleware previously passed to {@link HttpClient.use}.
   */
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
  parseAs?: ParseAs
  fetch?: (request: Request) => Promise<Response>
  duplex?: 'half'
  querySerializer?: QuerySerializerOptions
}
