import { afterEach, expect, test, vi } from 'vitest'

import { runtime } from '../../src/utils'

afterEach(() => {
  vi.restoreAllMocks()
  vi.resetModules()
  delete process.env.E2B_ENVD_RPC_CONNECTIONS
  delete process.env.E2B_ENVD_UPLOAD_CONNECTIONS
})

test('uses undici with HTTP/2 enabled in Node', async () => {
  const agents: Array<{ allowH2?: boolean; connections?: number }> = []
  const requests: Array<{ init?: RequestInit & { dispatcher?: unknown } }> = []

  class Agent {
    constructor(options: { allowH2?: boolean; connections?: number }) {
      agents.push(options)
    }
  }

  const undiciFetch = vi.fn((input, init) => {
    requests.push({ init })
    return Promise.resolve(new Response('ok'))
  })

  const { createEnvdFetchForRuntime } = await import('../../src/envd/http2')

  const fetcher = createEnvdFetchForRuntime('node', {
    connectionLimit: 1,
    loadUndici: () => Promise.resolve({ Agent, fetch: undiciFetch }),
  })
  const res = await fetcher('https://example.com/status')

  expect(await res.text()).toBe('ok')
  expect(agents).toEqual([{ allowH2: true, connections: 1 }])
  expect(requests[0].init?.dispatcher).toBeInstanceOf(Agent)
})

test('uses a ProxyAgent dispatcher when a proxy is configured', async () => {
  const proxyAgents: Array<{
    uri?: string
    allowH2?: boolean
    connections?: number
  }> = []
  const agents: Array<unknown> = []
  const requests: Array<{ init?: RequestInit & { dispatcher?: unknown } }> = []

  class Agent {
    constructor() {
      agents.push(this)
    }
  }

  class ProxyAgent {
    constructor(options: {
      uri?: string
      allowH2?: boolean
      connections?: number
      proxyTunnel?: boolean
    }) {
      proxyAgents.push(options)
    }
  }

  const undiciFetch = vi.fn((input, init) => {
    requests.push({ init })
    return Promise.resolve(new Response('ok'))
  })

  const { createEnvdFetchForRuntime } = await import('../../src/envd/http2')

  const fetcher = createEnvdFetchForRuntime('node', {
    connectionLimit: 1,
    proxy: 'http://127.0.0.1:8080',
    loadUndici: () =>
      Promise.resolve({ Agent, ProxyAgent, fetch: undiciFetch }),
  })
  await fetcher('https://example.com/status')

  expect(agents).toHaveLength(0)
  expect(proxyAgents).toEqual([
    {
      uri: 'http://127.0.0.1:8080',
      allowH2: true,
      connections: 1,
      proxyTunnel: true,
    },
  ])
  expect(requests[0].init?.dispatcher).toBeInstanceOf(ProxyAgent)
})

test('pins the dispatcher to HTTP/1.1 when httpVersion is http1', async () => {
  const agents: Array<{ allowH2?: boolean; connections?: number }> = []
  const proxyAgents: Array<{ uri?: string; allowH2?: boolean }> = []

  class Agent {
    constructor(options: { allowH2?: boolean; connections?: number }) {
      agents.push(options)
    }
  }

  class ProxyAgent {
    constructor(options: { uri?: string; allowH2?: boolean }) {
      proxyAgents.push(options)
    }
  }

  const undiciFetch = vi.fn(() => Promise.resolve(new Response('ok')))

  const { createEnvdFetchForRuntime } = await import('../../src/envd/http2')

  const direct = createEnvdFetchForRuntime('node', {
    connectionLimit: 1,
    httpVersion: '1.1',
    loadUndici: () =>
      Promise.resolve({ Agent, ProxyAgent, fetch: undiciFetch }),
  })
  await direct('https://example.com/status')

  const proxied = createEnvdFetchForRuntime('node', {
    connectionLimit: 1,
    httpVersion: '1.1',
    proxy: 'http://127.0.0.1:8080',
    loadUndici: () =>
      Promise.resolve({ Agent, ProxyAgent, fetch: undiciFetch }),
  })
  await proxied('https://example.com/status')

  expect(agents).toEqual([{ allowH2: false, connections: 1 }])
  expect(proxyAgents).toEqual([
    {
      uri: 'http://127.0.0.1:8080',
      allowH2: false,
      connections: 1,
      proxyTunnel: true,
    },
  ])
})

test('caches envd fetchers per proxy and HTTP version', async () => {
  const { createEnvdFetch, createEnvdRpcFetch } =
    await import('../../src/envd/http2')

  const noProxy = createEnvdFetch()
  const noProxyH1 = createEnvdFetch({ httpVersion: '1.1' })

  expect(createEnvdFetch()).toBe(noProxy)
  expect(createEnvdFetch({ httpVersion: '2' })).toBe(noProxy)
  expect(createEnvdFetch({ httpVersion: '1.1' })).toBe(noProxyH1)
  expect(noProxyH1).not.toBe(noProxy)

  const rpcNoProxy = createEnvdRpcFetch()
  const rpcNoProxyH1 = createEnvdRpcFetch({ httpVersion: '1.1' })

  expect(createEnvdRpcFetch()).toBe(rpcNoProxy)
  expect(createEnvdRpcFetch({ httpVersion: '1.1' })).toBe(rpcNoProxyH1)
  expect(rpcNoProxyH1).not.toBe(rpcNoProxy)

  if (runtime === 'node' || runtime === 'bun') {
    const proxyA = createEnvdFetch({ proxy: 'http://127.0.0.1:8080' })
    expect(createEnvdFetch({ proxy: 'http://127.0.0.1:8080' })).toBe(proxyA)
    expect(proxyA).not.toBe(noProxy)

    const rpcProxyA = createEnvdRpcFetch({ proxy: 'http://127.0.0.1:8080' })
    expect(createEnvdRpcFetch({ proxy: 'http://127.0.0.1:8080' })).toBe(
      rpcProxyA
    )
    expect(rpcProxyA).not.toBe(rpcNoProxy)
  } else {
    expect(() => createEnvdFetch({ proxy: 'http://127.0.0.1:8080' })).toThrow(
      expect.objectContaining({ name: 'InvalidArgumentError' })
    )
    expect(() =>
      createEnvdRpcFetch({ proxy: 'http://127.0.0.1:8080' })
    ).toThrow(expect.objectContaining({ name: 'InvalidArgumentError' }))
  }
})

test.skipIf(runtime !== 'node')(
  'caches envd fetchers per environment proxy setting when no explicit proxy is given',
  async () => {
    const prevHttps = process.env.HTTPS_PROXY
    const prevLowerHttps = process.env.https_proxy
    const prevHttp = process.env.HTTP_PROXY
    const prevLowerHttp = process.env.http_proxy
    delete process.env.HTTPS_PROXY
    delete process.env.https_proxy
    delete process.env.HTTP_PROXY
    delete process.env.http_proxy

    try {
      const { createEnvdFetch } = await import('../../src/envd/http2')

      const direct = createEnvdFetch()
      expect(createEnvdFetch()).toBe(direct)

      process.env.HTTPS_PROXY = 'http://127.0.0.1:8080'
      const envProxyA = createEnvdFetch()
      expect(envProxyA).not.toBe(direct)
      expect(createEnvdFetch()).toBe(envProxyA)
    } finally {
      if (prevHttps === undefined) delete process.env.HTTPS_PROXY
      else process.env.HTTPS_PROXY = prevHttps
      if (prevLowerHttps === undefined) delete process.env.https_proxy
      else process.env.https_proxy = prevLowerHttps
      if (prevHttp === undefined) delete process.env.HTTP_PROXY
      else process.env.HTTP_PROXY = prevHttp
      if (prevLowerHttp === undefined) delete process.env.http_proxy
      else process.env.http_proxy = prevLowerHttp
    }
  }
)

test('passes Request objects to undici as URL plus init', async () => {
  const requests: Array<{ input: RequestInfo | URL; init?: RequestInit }> = []

  class Agent {}

  const undiciFetch = vi.fn((input, init) => {
    requests.push({ input, init })
    return Promise.resolve(new Response('ok'))
  })

  const { createEnvdFetchForRuntime } = await import('../../src/envd/http2')

  const fetcher = createEnvdFetchForRuntime('node', {
    connectionLimit: 1,
    loadUndici: () => Promise.resolve({ Agent, fetch: undiciFetch }),
  })
  const body = JSON.stringify({ ok: true })
  await fetcher(
    new Request('https://example.com/rpc', {
      body,
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
  )

  expect(requests[0].input).toBe('https://example.com/rpc')
  expect(requests[0].init?.method).toBe('POST')
  expect(requests[0].init?.headers).toBeInstanceOf(Headers)
  expect(requests[0].init?.body).toBeInstanceOf(ReadableStream)
})

test('can create a bounded dispatcher for RPC streams', async () => {
  const agents: Array<{ allowH2?: boolean; connections?: number }> = []

  class Agent {
    constructor(options: { allowH2?: boolean; connections?: number }) {
      agents.push(options)
    }
  }

  const undiciFetch = vi.fn(() => Promise.resolve(new Response('ok')))

  const { createEnvdFetchForRuntime } = await import('../../src/envd/http2')

  const fetcher = createEnvdFetchForRuntime('node', {
    connectionLimit: 100,
    loadUndici: () => Promise.resolve({ Agent, fetch: undiciFetch }),
  })
  await fetcher('https://example.com/rpc')

  expect(agents).toEqual([{ allowH2: true, connections: 100 }])
})

test('reads RPC stream dispatcher connection limit from env', async () => {
  process.env.E2B_ENVD_RPC_CONNECTIONS = '200'

  const { getEnvdRpcConnectionLimit } = await import('../../src/envd/http2')

  expect(getEnvdRpcConnectionLimit()).toBe(200)
})

test('getEnvdRpcConnectionLimit throws on malformed env value', async () => {
  process.env.E2B_ENVD_RPC_CONNECTIONS = 'bogus'

  const { getEnvdRpcConnectionLimit } = await import('../../src/envd/http2')

  expect(() => getEnvdRpcConnectionLimit()).toThrow(/E2B_ENVD_RPC_CONNECTIONS/)
})

test('defers loading undici until the first Node request', async () => {
  const Agent = vi.fn()
  const undiciFetch = vi.fn(() => Promise.resolve(new Response('ok')))
  const loadUndici = vi.fn(() => Promise.resolve({ Agent, fetch: undiciFetch }))

  const { createEnvdFetchForRuntime } = await import('../../src/envd/http2')

  const fetcher = createEnvdFetchForRuntime('node', {
    connectionLimit: 1,
    loadUndici,
  })

  expect(loadUndici).not.toHaveBeenCalled()
  expect(Agent).not.toHaveBeenCalled()
  expect(undiciFetch).not.toHaveBeenCalled()

  await fetcher('https://example.com/status')

  expect(loadUndici).toHaveBeenCalledOnce()
  expect(Agent).toHaveBeenCalledOnce()
  expect(undiciFetch).toHaveBeenCalledOnce()
})

test('falls back to global fetch when undici cannot be loaded', async () => {
  const fallbackFetch = vi.fn(() =>
    Promise.resolve(new Response('fallback ok'))
  ) as unknown as typeof fetch
  vi.stubGlobal('fetch', fallbackFetch)

  const { createEnvdFetchForRuntime } = await import('../../src/envd/http2')

  const fetcher = createEnvdFetchForRuntime('node', {
    loadUndici: () => Promise.resolve(undefined),
  })
  const res = await fetcher('https://example.com/status')

  expect(await res.text()).toBe('fallback ok')
  expect(fallbackFetch).toHaveBeenCalledWith(
    'https://example.com/status',
    undefined
  )
})

test('uses global fetch outside Node', async () => {
  const fallbackFetch = vi.fn()

  const { createEnvdFetchForRuntime } = await import('../../src/envd/http2')

  const browserFetch = createEnvdFetchForRuntime('browser')
  const edgeFetch = createEnvdFetchForRuntime('vercel-edge')

  // The global fetch is late-bound: a fetch swapped in after the fetcher was
  // created (msw, instrumentation) must still be picked up.
  vi.stubGlobal('fetch', fallbackFetch)
  try {
    await browserFetch('https://example.com/status')
    await edgeFetch('https://example.com/status')
  } finally {
    vi.unstubAllGlobals()
  }

  expect(fallbackFetch).toHaveBeenCalledTimes(2)
  expect(fallbackFetch).toHaveBeenCalledWith(
    'https://example.com/status',
    undefined
  )
})

test('getEnvdUploadConnectionLimit defaults to 50 and honours E2B_ENVD_UPLOAD_CONNECTIONS', async () => {
  const { getEnvdUploadConnectionLimit } = await import('../../src/envd/http2')
  expect(getEnvdUploadConnectionLimit()).toBe(50)

  process.env.E2B_ENVD_UPLOAD_CONNECTIONS = '8'
  expect(getEnvdUploadConnectionLimit()).toBe(8)

  process.env.E2B_ENVD_UPLOAD_CONNECTIONS = 'bogus'
  expect(() => getEnvdUploadConnectionLimit()).toThrow(
    /E2B_ENVD_UPLOAD_CONNECTIONS/
  )
})
