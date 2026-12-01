import { assert, describe, test } from 'vitest'

import { createHttpClient } from '../../src/http/client'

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
    logger: {
      info: (...args) => logs.push(['info', ...args]),
      error: (...args) => logs.push(['error', ...args]),
    },
    querySerializer: { array: { explode: false } },
  })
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
