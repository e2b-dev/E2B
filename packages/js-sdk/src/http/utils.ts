import type { AnyRequestOpts, ParseAs } from './types'

export function buildUrl(
  baseUrl: string,
  path: string,
  params: AnyRequestOpts['params'],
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

export function isJsonBody(body: unknown): boolean {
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

export function setHeaders(
  headers: Headers,
  values: Record<string, unknown> | undefined
) {
  for (const [name, value] of Object.entries(values ?? {})) {
    if (value !== undefined && value !== null) {
      headers.set(name, String(value))
    }
  }
}

export function hasEmptyBody(response: Response, method: string): boolean {
  return (
    response.status === 204 ||
    method === 'HEAD' ||
    (response.headers.get('Content-Length') === '0' &&
      !response.headers.get('Transfer-Encoding')?.includes('chunked'))
  )
}

export async function readData(response: Response, parseAs: ParseAs) {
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

/**
 * Rejection of a request with a non-2xx response. `body` is the parsed (JSON,
 * else text) response body, `undefined` when it is empty.
 */
export class HttpError extends Error {
  readonly status: number

  constructor(
    readonly response: Response,
    readonly body: unknown
  ) {
    const message =
      typeof body === 'string'
        ? body
        : (body as { message?: unknown } | undefined)?.message
    super(
      `${response.status}: ${typeof message === 'string' && message ? message : response.statusText}`
    )
    this.name = 'HttpError'
    this.status = response.status
  }
}

export async function readError(response: Response) {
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
