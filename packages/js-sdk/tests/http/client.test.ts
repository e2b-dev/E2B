import { assert, describe, expect, test, vi } from 'vitest'

import { createHttpClient } from '../../src/http/client'
import type { Middleware } from '../../src/http/types'
import { createApiLogger } from '../../src/logs'
import { runtime } from '../../src/utils'

type Paths = {
  '/items/{id}': {
    get: {
      parameters: {
        query?: { tags?: string[]; limit?: number; q?: string }
        path: { id: string }
      }
      responses: {
        200: { content: { 'application/json': { id: string } } }
        404: { content: { 'application/json': { message: string } } }
      }
    }
    delete: {
      parameters: { path: { id: string } }
      responses: { 204: { content?: never } }
    }
  }
  '/items': {
    post: {
      parameters: { header?: { 'X-Trace'?: string } }
      requestBody: { content: { 'application/json': { name: string } } }
      responses: { 201: { content: { 'application/json': { id: string } } } }
    }
    put: {
      parameters: {}
      requestBody: { content: { 'application/octet-stream': string } }
      responses: { 200: { content: { 'text/plain': string } } }
    }
  }
}

function setup(respond: (request: Request) => Response = () => json({})) {
  const requests: Request[] = []
  const logs: unknown[][] = []
  const client = createHttpClient<Paths>({
    baseUrl: 'https://api.test/',
    headers: { 'X-Api-Key': 'key', 'X-Unset': undefined },
    fetch: async (request) => {
      requests.push(request)
      return respond(request)
    },
    querySerializer: { array: { explode: false } },
  })
  client.use(
    createApiLogger({
      info: (...args) => logs.push(['info', ...args]),
      error: (...args) => logs.push(['error', ...args]),
    })
  )
  return { client, requests, logs }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('createHttpClient', () => {
  test('serializes path and query params', async () => {
    const { client, requests } = setup()
    await client.GET('/items/{id}', {
      params: {
        path: { id: 'team/a b' },
        query: { tags: ['x y', 'z'], limit: 10, q: undefined },
      },
    })
    await client.GET('/items/{id}', {
      params: { path: { id: '1' }, query: { tags: [] } },
    })

    assert.equal(
      requests[0].url,
      'https://api.test/items/team%2Fa%20b?tags=x%20y,z&limit=10'
    )
    assert.equal(requests[1].url, 'https://api.test/items/1')
    assert.equal(requests[0].method, 'GET')
  })

  test('repeats array query keys when explode is set per request or by default', async () => {
    const { client, requests } = setup()
    await client.GET('/items/{id}', {
      params: { path: { id: '1' }, query: { tags: ['a', 'b'] } },
      querySerializer: { array: { explode: true } },
    })
    assert.equal(requests[0].url, 'https://api.test/items/1?tags=a&tags=b')

    const defaults = createHttpClient<Paths>({
      baseUrl: 'https://api.test',
      fetch: async (request) => {
        requests.push(request)
        return json({ id: '1' })
      },
    })
    await defaults.GET('/items/{id}', {
      params: { path: { id: '1' }, query: { tags: ['a', 'b'] } },
    })
    assert.equal(requests[1].url, 'https://api.test/items/1?tags=a&tags=b')
  })

  test('merges client, request and param headers', async () => {
    const { client, requests } = setup()
    await client.POST('/items', {
      params: { header: { 'X-Trace': 'trace' } },
      body: { name: 'a' },
      headers: { 'X-Api-Key': 'override' },
    })

    const headers = requests[0].headers
    assert.equal(headers.get('X-Api-Key'), 'override')
    assert.equal(headers.get('X-Trace'), 'trace')
    assert.isFalse(headers.has('X-Unset'))
    assert.equal(headers.get('Content-Type'), 'application/json')
    assert.equal(await requests[0].text(), '{"name":"a"}')
  })

  test('sends non-JSON bodies as is', async () => {
    const { client, requests } = setup(() => new Response('ok'))
    const res = await client.PUT('/items', {
      body: new Blob(['raw']),
      headers: { 'Content-Type': 'application/octet-stream' },
      parseAs: 'text',
    })

    assert.equal(res.data, 'ok')
    assert.equal(
      requests[0].headers.get('Content-Type'),
      'application/octet-stream'
    )
    assert.equal(await requests[0].text(), 'raw')
  })

  test.skipIf(runtime !== 'node')(
    'sends plain-object async iterables as streamed bodies',
    async () => {
      const { client, requests } = setup()
      const body = {
        async *[Symbol.asyncIterator]() {
          yield new TextEncoder().encode('streamed')
        },
      }
      await client.PUT('/items', {
        body: body as unknown as string,
        duplex: 'half',
      })

      assert.isNull(requests[0].headers.get('Content-Type'))
      assert.equal(await requests[0].text(), 'streamed')
    }
  )

  test('lets fetch set the multipart Content-Type for FormData', async () => {
    const { client, requests } = setup()
    const form = new FormData()
    form.append('file', new Blob(['raw']), 'a.txt')
    await client.PUT('/items', { body: form as unknown as string })

    assert.match(
      requests[0].headers.get('Content-Type') ?? '',
      /^multipart\/form-data; boundary=/
    )
  })

  test('parses JSON success and error bodies', async () => {
    const ok = setup(() => json({ id: '1' }))
    const okRes = await ok.client.GET('/items/{id}', {
      params: { path: { id: '1' } },
    })
    assert.deepEqual(okRes.data, { id: '1' })
    assert.isUndefined(okRes.error)

    const notFound = setup(() => json({ message: 'missing' }, 404))
    const errRes = await notFound.client.GET('/items/{id}', {
      params: { path: { id: '1' } },
    })
    assert.isUndefined(errRes.data)
    assert.deepEqual(errRes.error, { message: 'missing' })
    assert.isTrue(errRes.response.bodyUsed)
  })

  test('returns text errors as strings', async () => {
    const { client } = setup(() => new Response('bad gateway', { status: 502 }))
    const res = await client.GET('/items/{id}', {
      params: { path: { id: '1' } },
    })
    assert.equal(res.error, 'bad gateway')
  })

  test('leaves data and error undefined for empty bodies', async () => {
    const noContent = setup(() => new Response(null, { status: 204 }))
    const res = await noContent.client.DELETE('/items/{id}', {
      params: { path: { id: '1' } },
    })
    assert.isUndefined(res.data)
    assert.isTrue(res.response.ok)

    for (const body of [null, '']) {
      const empty = setup(() => new Response(body, { status: 500 }))
      const errRes = await empty.client.GET('/items/{id}', {
        params: { path: { id: '1' } },
      })
      assert.isUndefined(errRes.error)
      assert.equal(errRes.response.status, 500)
    }
  })

  test('returns the body stream unread for parseAs stream', async () => {
    const { client } = setup(() => new Response('chunk'))
    const res = await client.GET('/items/{id}', {
      params: { path: { id: '1' } },
      parseAs: 'stream',
    })
    assert.isFalse(res.response.bodyUsed)
    assert.equal(await new Response(res.data).text(), 'chunk')
  })

  test('uses a per-request fetch and signal', async () => {
    const { client, requests } = setup()
    const controller = new AbortController()
    let used: Request | undefined
    await client.GET('/items/{id}', {
      params: { path: { id: '1' } },
      signal: controller.signal,
      fetch: async (request) => {
        used = request
        return json({ id: '1' })
      },
    })

    assert.lengthOf(requests, 0)
    controller.abort()
    assert.isTrue(used?.signal.aborted)
  })

  test('aborts a request after the client or per-request timeout', async () => {
    // Holds the requests so they (and their signals) aren't garbage
    // collected while hanging, as a real in-flight fetch would.
    const inFlight: Request[] = []
    const hang = (request: Request) =>
      new Promise<Response>((_, reject) => {
        inFlight.push(request)
        const abort = () => reject(request.signal.reason)
        if (request.signal.aborted) abort()
        request.signal.addEventListener('abort', abort)
      })
    const params = { path: { id: '1' } }

    const client = createHttpClient<Paths>({
      baseUrl: 'https://api.test',
      fetch: hang,
      timeoutMs: 10,
    })
    await expect(client.GET('/items/{id}', { params })).rejects.toMatchObject({
      name: 'TimeoutError',
    })

    const slow = createHttpClient<Paths>({
      baseUrl: 'https://api.test',
      fetch: hang,
      timeoutMs: 60_000,
    })
    await expect(
      slow.GET('/items/{id}', { params, timeoutMs: 10 })
    ).rejects.toMatchObject({ name: 'TimeoutError' })

    const controller = new AbortController()
    const pending = slow.GET('/items/{id}', {
      params,
      signal: controller.signal,
    })
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })

  test('timeoutMs 0 disables the client timeout', async () => {
    const client = createHttpClient<Paths>({
      baseUrl: 'https://api.test',
      fetch: async (request) => {
        await new Promise((resolve) => setTimeout(resolve, 50))
        assert.isFalse(request.signal.aborted)
        return json({ id: '1' })
      },
      timeoutMs: 10,
    })

    const res = await client.GET('/items/{id}', {
      params: { path: { id: '1' } },
      timeoutMs: 0,
    })
    assert.deepEqual(res.data, { id: '1' })
  })

  test('retries a marked response and replays the body', async () => {
    const bodies: string[] = []
    const onRequest = vi.fn()
    const client = createHttpClient<Paths>({
      baseUrl: 'https://api.test',
      retries: 2,
      fetch: async (request) => {
        bodies.push(await request.text())
        return bodies.length < 3
          ? new Response(null, {
              status: 503,
              headers: { 'Should-Retry': 'true', 'Retry-After': '0' },
            })
          : json({ id: '1' }, 201)
      },
    })
    client.use({ onRequest })

    const res = await client.POST('/items', { body: { name: 'a' } })

    assert.equal(res.response.status, 201)
    assert.deepEqual(bodies, Array(3).fill('{"name":"a"}'))
    expect(onRequest).toHaveBeenCalledOnce()
  })

  test('per-request retries override the client and default to 0', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(null, {
          status: 503,
          headers: { 'Should-Retry': 'true', 'Retry-After': '0' },
        })
    )
    const params = { path: { id: '1' } }

    await createHttpClient<Paths>({ baseUrl: 'https://api.test', fetch }).GET(
      '/items/{id}',
      { params }
    )
    expect(fetch).toHaveBeenCalledTimes(1)

    fetch.mockClear()
    const client = createHttpClient<Paths>({
      baseUrl: 'https://api.test',
      fetch,
      retries: 3,
    })
    await client.GET('/items/{id}', { params, retries: 1 })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  test('sends a streaming body once', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(null, {
          status: 503,
          headers: { 'Should-Retry': 'true', 'Retry-After': '0' },
        })
    )
    const client = createHttpClient<Paths>({
      baseUrl: 'https://api.test',
      fetch,
      retries: 3,
    })

    const res = await client.PUT('/items', {
      body: new ReadableStream() as unknown as string,
      duplex: 'half',
    })

    assert.equal(res.response.status, 503)
    expect(fetch).toHaveBeenCalledOnce()
  })

  test('toError throws on non-2xx responses, including empty bodies', async () => {
    class ApiError extends Error {}
    const responses = [
      json({ message: 'missing' }, 404),
      new Response(null, { status: 500 }),
    ]
    const client = createHttpClient<Paths>({
      baseUrl: 'https://api.test',
      fetch: async () => responses.shift()!,
      toError: ({ error, response }) =>
        new ApiError(`${response.status}: ${JSON.stringify(error)}`),
    })

    await expect(
      client.GET('/items/{id}', { params: { path: { id: '1' } } })
    ).rejects.toThrow(new ApiError('404: {"message":"missing"}'))
    await expect(
      client.GET('/items/{id}', { params: { path: { id: '1' } } })
    ).rejects.toThrow(new ApiError('500: undefined'))
  })

  test('toError resolves successful responses to data', async () => {
    const client = createHttpClient<Paths>({
      baseUrl: 'https://api.test',
      fetch: async () => json({ id: '1' }),
      toError: () => new Error('unexpected'),
    })

    const { data } = await client.GET('/items/{id}', {
      params: { path: { id: '1' } },
    })

    expect(data.id).toBe('1')
  })

  test('per-request errors take precedence over toError', async () => {
    class NotFound extends Error {}
    const client = createHttpClient<Paths>({
      baseUrl: 'https://api.test',
      fetch: async () => json({ message: 'missing' }, 404),
      toError: () => new Error('generic'),
    })

    await expect(
      client.GET('/items/{id}', {
        params: { path: { id: '1' } },
        errors: { 404: () => new NotFound('item 1 not found') },
      })
    ).rejects.toThrow(NotFound)
  })

  test('without toError non-2xx responses resolve to error', async () => {
    const { client } = setup(() => new Response(null, { status: 500 }))

    const res = await client.GET('/items/{id}', {
      params: { path: { id: '1' } },
    })

    expect(res.error).toBeUndefined()
    expect(res.response.status).toBe(500)
  })

  test('logs requests and responses', async () => {
    const { client, logs } = setup(
      () => new Response(null, { status: 404, statusText: 'Not Found' })
    )
    await client.GET('/items/{id}', { params: { path: { id: '1' } } })

    assert.deepEqual(logs, [
      ['info', 'Request GET https://api.test/items/1'],
      ['error', 'Response:', 404, 'Not Found'],
    ])
  })

  test('runs middleware onRequest in order and onResponse in reverse', async () => {
    const { client, requests } = setup()
    const calls: string[] = []
    const first: Middleware = {
      onRequest({ request, schemaPath, params }) {
        calls.push(`first:request:${schemaPath}:${params.path?.id}`)
        const headers = new Headers(request.headers)
        headers.set('X-Trace', 'abc')
        return new Request(request, { headers })
      },
      onResponse({ response }) {
        calls.push(`first:response:${response.status}`)
      },
    }
    const second: Middleware = {
      onRequest({ request }) {
        calls.push(`second:request:${request.headers.get('X-Trace')}`)
      },
      onResponse() {
        calls.push('second:response')
        return json({ id: 'replaced' }, 201)
      },
    }
    client.use(first, second)

    const res = await client.GET('/items/{id}', {
      params: { path: { id: '1' } },
    })

    assert.equal(requests[0].headers.get('X-Trace'), 'abc')
    assert.deepEqual(res.data, { id: 'replaced' })
    assert.deepEqual(calls, [
      'first:request:/items/{id}:1',
      'second:request:abc',
      'second:response',
      'first:response:201',
    ])

    client.eject(first, second)
    await client.GET('/items/{id}', { params: { path: { id: '1' } } })
    assert.isNull(requests[1].headers.get('X-Trace'))
    assert.lengthOf(calls, 4)
  })

  test('middleware can short-circuit a request with a Response', async () => {
    const { client, requests } = setup()
    let responded = false
    client.use({
      onRequest: () => json({ id: 'cached' }),
      onResponse: () => {
        responded = true
      },
    })

    const res = await client.GET('/items/{id}', {
      params: { path: { id: '1' } },
    })

    assert.deepEqual(res.data, { id: 'cached' })
    assert.lengthOf(requests, 0)
    assert.isFalse(responded)
  })

  test('middleware onError can recover or replace fetch failures', async () => {
    const client = createHttpClient<Paths>({
      baseUrl: 'https://api.test',
      fetch: async () => {
        throw new TypeError('fetch failed')
      },
    })
    const replace: Middleware = { onError: () => new Error('replaced') }
    client.use(replace)
    await expect(
      client.GET('/items/{id}', { params: { path: { id: '1' } } })
    ).rejects.toThrow('replaced')

    client.eject(replace)
    client.use({
      onError: ({ error }) =>
        json({ message: String((error as Error).message) }, 503),
    })
    const res = await client.GET('/items/{id}', {
      params: { path: { id: '1' } },
    })
    assert.equal(res.response.status, 503)
    assert.deepEqual(res.error, { message: 'fetch failed' })
  })

  test('propagates fetch failures', async () => {
    const client = createHttpClient<Paths>({
      baseUrl: 'https://api.test',
      fetch: async () => {
        throw new TypeError('fetch failed')
      },
    })
    let err: unknown
    try {
      await client.GET('/items/{id}', { params: { path: { id: '1' } } })
    } catch (e) {
      err = e
    }
    assert.instanceOf(err, TypeError)
  })
})
