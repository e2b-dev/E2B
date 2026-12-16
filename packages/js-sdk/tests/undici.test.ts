import { expect, test, vi } from 'vitest'

import { InvalidArgumentError, Sandbox } from '../src'
import {
  buildDispatchedFetch,
  createRuntimeFetch,
  isPoisonedHTTP2SessionError,
  loadUndici,
  type UndiciModule,
} from '../src/undici'
import { runtime } from '../src/utils'
import {
  foreignReadableStream,
  foreignRequestClasses,
} from './foreignPlatformObjects'

// Use the real undici dispatcher rather than the MSW globalFetchFallback mock
// so the Node proxy tests exercise undici's proxy routing through public SDK calls.
vi.unmock('../src/undici')

const PROXY_ENV_KEYS = [
  'HTTP_PROXY',
  'http_proxy',
  'HTTPS_PROXY',
  'https_proxy',
  'NO_PROXY',
  'no_proxy',
] as const

async function withProxyEnv<T>(
  overrides: Partial<Record<(typeof PROXY_ENV_KEYS)[number], string>>,
  fn: () => Promise<T>
): Promise<T> {
  const env = globalThis.process?.env
  if (!env) {
    return fn()
  }
  const previous = new Map<string, string | undefined>()
  for (const key of PROXY_ENV_KEYS) {
    previous.set(key, env[key])
    if (overrides[key] !== undefined) {
      env[key] = overrides[key]
    } else {
      delete env[key]
    }
  }
  try {
    return await fn()
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) {
        delete env[key]
      } else {
        env[key] = value
      }
    }
  }
}

test.each(['20.20.2', '22.18.0'])(
  'does not load undici on Node %s',
  async (v) => expect(await loadUndici(v)).toBeUndefined()
)

test('a stale awaiter of a failed build does not clobber a newer successful build', async () => {
  let rejectFirstBuild: ((err: Error) => void) | undefined
  const builtFetch = vi.fn(() => Promise.resolve(new Response('ok')))
  const build = vi.fn<() => Promise<typeof fetch>>().mockImplementation(() =>
    build.mock.calls.length === 1
      ? new Promise((_, reject) => {
          rejectFirstBuild = reject
        })
      : Promise.resolve(builtFetch as unknown as typeof fetch)
  )

  const fetcher = createRuntimeFetch('node', build)

  // Interleaving: A awaits pending build P1; L (queued before P1 rejects)
  // attaches to the already-rejected P1, so its catch runs one microtask
  // after A's; C runs in between, sees the cleared cache, and installs a
  // fresh successful build that L's stale catch must not discard.
  const requestA = fetcher('https://example.com/').catch(() => 'a-failed')
  let requestL: Promise<unknown> = Promise.resolve()
  queueMicrotask(() => {
    requestL = fetcher('https://example.com/').catch(() => 'l-failed')
  })
  rejectFirstBuild?.(new Error('transient build failure'))
  let requestC: Promise<unknown> = Promise.resolve()
  queueMicrotask(() => {
    requestC = fetcher('https://example.com/')
  })

  expect(await requestA).toBe('a-failed')
  expect(await requestL).toBe('l-failed')
  await requestC

  // A later request must reuse C's cached build instead of building a third.
  await fetcher('https://example.com/')
  expect(build).toHaveBeenCalledTimes(2)
})

test('takes apart a Request the current global Request class disowns', async () => {
  const { MintingRequest, GlobalShimRequest } = foreignRequestClasses()

  const seen: Array<{ input: unknown; init?: RequestInit }> = []
  const fakeUndici = {
    Agent: class {},
    ProxyAgent: class {},
    fetch: async (input: unknown, init?: RequestInit) => {
      seen.push({ input, init })
      return new Response('ok')
    },
  } as unknown as UndiciModule

  const request = new MintingRequest('https://api.example.test/sandboxes', {
    method: 'POST',
    headers: { 'x-api-key': 'secret' },
  })

  vi.stubGlobal('Request', GlobalShimRequest)
  try {
    expect(request instanceof globalThis.Request).toBe(false)

    const fetcher = await buildDispatchedFetch({
      connections: 1,
      loadUndici: async () => fakeUndici,
    })
    await fetcher(request)
  } finally {
    vi.unstubAllGlobals()
  }

  // Handed the Request verbatim, undici coerces it to a URL string and every
  // API call dies with `Failed to parse URL from [object Request]`.
  expect(seen).toHaveLength(1)
  expect(seen[0].input).toBe('https://api.example.test/sandboxes')
  expect(seen[0].init?.method).toBe('POST')
  expect(new Headers(seen[0].init?.headers).get('x-api-key')).toBe('secret')
})

test('adopts the body of a Request from another fetch implementation', async () => {
  // A Request minted elsewhere exposes that implementation's stream as its
  // body (node-fetch hands you a Node stream, a polyfill its own class), and
  // undici stringifies those exactly like it stringifies the Request itself.
  const seen: Array<{ input: unknown; init?: RequestInit }> = []
  const fakeUndici = {
    Agent: class {},
    ProxyAgent: class {},
    fetch: async (input: unknown, init?: RequestInit) => {
      seen.push({ input, init })
      return new Response('ok')
    },
  } as unknown as UndiciModule

  const foreignRequest = {
    url: 'https://api.example.test/files',
    method: 'POST',
    headers: new Headers({ 'content-type': 'application/octet-stream' }),
    body: foreignReadableStream([
      new TextEncoder().encode('hel'),
      new TextEncoder().encode('lo'),
    ]),
    clone() {
      return this
    },
  }

  const fetcher = await buildDispatchedFetch({
    connections: 1,
    loadUndici: async () => fakeUndici,
  })
  await fetcher(foreignRequest as unknown as Request)

  expect(seen).toHaveLength(1)
  expect(seen[0].input).toBe('https://api.example.test/files')
  // Whatever arrives has to be something the platform can read; verbatim, it
  // would have been sent as the text "[object ReadableStream]".
  expect(await new Response(seen[0].init?.body).text()).toBe('hello')
})

// loadUndici is only reached in production when the runtime is Node; other
// runtimes (Bun, Deno) use their global fetch instead.
test.skipIf(runtime !== 'node')(
  'loads a real undici module at runtime on Node',
  async () => {
    const undici = await loadUndici()

    expect(undici).toBeDefined()
    expect(typeof undici?.fetch).toBe('function')
    expect(typeof undici?.Agent).toBe('function')
  }
)

// The end of the story the fake undici above can only imply: real undici,
// asked to send a Request it did not mint, throws before touching the network.
test.skipIf(runtime !== 'node')(
  'sends a disowned Request through the real undici fetch',
  async () => {
    const undici = (await loadUndici()) as UndiciModule & {
      MockAgent: new (options: { connections?: number }) => {
        get(origin: string): {
          intercept(options: {
            path: string
            method: string
            headers: Record<string, string>
          }): { reply(status: number, body: string): void }
        }
        disableNetConnect(): void
        assertNoPendingInterceptors(): void
        close(): Promise<void>
      }
    }
    const mockAgent = new undici.MockAgent({ connections: 1 })
    mockAgent.disableNetConnect()
    // An unmatched request throws, so this is the assertion: real undici has to
    // see the method, path and headers of the Request it was handed.
    mockAgent
      .get('https://api.example.test')
      .intercept({
        path: '/sandboxes',
        method: 'POST',
        headers: { 'x-api-key': 'secret' },
      })
      .reply(201, 'created')

    const { MintingRequest, GlobalShimRequest } = foreignRequestClasses()
    const request = new MintingRequest('https://api.example.test/sandboxes', {
      method: 'POST',
      headers: { 'x-api-key': 'secret' },
    })

    vi.stubGlobal('Request', GlobalShimRequest)
    try {
      await withProxyEnv({}, async () => {
        const fetcher = await buildDispatchedFetch({
          connections: 1,
          loadUndici: async () => ({
            ...undici,
            // buildDispatchedFetch builds its own dispatcher; hand it the mock.
            Agent: class {
              constructor() {
                return mockAgent
              }
            } as unknown as UndiciModule['Agent'],
          }),
        })

        const response = await fetcher(request)
        expect(response.status).toBe(201)
        expect(await response.text()).toBe('created')
      })
    } finally {
      vi.unstubAllGlobals()
      mockAgent.assertNoPendingInterceptors()
      await mockAgent.close()
    }
  }
)

function poisonedSessionError(rst = 'NGHTTP2_ENHANCE_YOUR_CALM'): TypeError {
  return new TypeError('fetch failed', {
    cause: Object.assign(new Error(`Stream closed with error code ${rst}`), {
      code: 'ERR_HTTP2_STREAM_ERROR',
    }),
  })
}

test.each([
  ['NGHTTP2_ENHANCE_YOUR_CALM', true],
  ['NGHTTP2_INTERNAL_ERROR', true],
  ['NGHTTP2_CANCEL', false],
  ['NGHTTP2_REFUSED_STREAM', false],
])('isPoisonedHTTP2SessionError on a %s stream reset is %s', (rst, poisoned) =>
  expect(isPoisonedHTTP2SessionError(poisonedSessionError(rst))).toBe(poisoned)
)

test('isPoisonedHTTP2SessionError ignores other transport failures', () => {
  expect(
    isPoisonedHTTP2SessionError(
      new TypeError('fetch failed', {
        cause: Object.assign(new Error('read ECONNRESET'), {
          code: 'ECONNRESET',
        }),
      })
    )
  ).toBe(false)
  expect(isPoisonedHTTP2SessionError(new TypeError('fetch failed'))).toBe(false)
  expect(isPoisonedHTTP2SessionError('fetch failed')).toBe(false)
})

function fakeUndiciWithDispatchers(responses: Array<() => Promise<Response>>) {
  const agents: Array<{ options: unknown; close: ReturnType<typeof vi.fn> }> =
    []
  const dispatched: unknown[] = []

  class Agent {
    close = vi.fn(() => Promise.resolve())
    constructor(options: unknown) {
      agents.push({ options, close: this.close })
    }
  }

  const undici = {
    Agent,
    EnvHttpProxyAgent: class extends Agent {},
    ProxyAgent: class extends Agent {},
    fetch: (_input: unknown, init?: { dispatcher?: unknown }) => {
      dispatched.push(init?.dispatcher)
      return responses.shift()!()
    },
  } as unknown as UndiciModule

  return { agents, dispatched, undici }
}

test('retires the dispatcher once after its HTTP/2 session is poisoned', async () => {
  const { agents, dispatched, undici } = fakeUndiciWithDispatchers([
    () => Promise.reject(poisonedSessionError()),
    () => Promise.reject(poisonedSessionError()),
    () => Promise.resolve(new Response('ok')),
  ])

  const fetcher = await withProxyEnv({}, () =>
    buildDispatchedFetch({
      connections: 1,
      loadUndici: () => Promise.resolve(undici),
    })
  )

  // Two requests in flight on the same poisoned session: both fail, the
  // dispatcher is replaced once, and the replacement is not closed in turn.
  const results = await withProxyEnv({}, () =>
    Promise.allSettled([
      fetcher('https://example.com/a'),
      fetcher('https://example.com/b'),
    ])
  )
  expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected'])
  expect(agents).toHaveLength(2)
  expect(agents[0].close).toHaveBeenCalledOnce()
  expect(agents[1].close).not.toHaveBeenCalled()

  const res = await fetcher('https://example.com/c')
  expect(await res.text()).toBe('ok')
  expect(dispatched).toEqual(
    [agents[0], agents[0], agents[1]].map(() => expect.any(Object))
  )
  expect(dispatched[0]).toBe(dispatched[1])
  expect(dispatched[2]).not.toBe(dispatched[0])
  expect(dispatched[2]).toBeInstanceOf(undici.Agent)
})

test('keeps the dispatcher on other fetch failures', async () => {
  const { agents, undici } = fakeUndiciWithDispatchers([
    () =>
      Promise.reject(
        new TypeError('fetch failed', {
          cause: Object.assign(new Error('read ECONNRESET'), {
            code: 'ECONNRESET',
          }),
        })
      ),
    () => Promise.resolve(new Response('ok')),
  ])

  const fetcher = await buildDispatchedFetch({
    connections: 1,
    loadUndici: () => Promise.resolve(undici),
  })

  await expect(fetcher('https://example.com/')).rejects.toThrow('fetch failed')
  await fetcher('https://example.com/')
  expect(agents).toHaveLength(1)
  expect(agents[0].close).not.toHaveBeenCalled()
})

test('rejects requests with InvalidArgumentError when proxy is configured and undici cannot load', async () => {
  await expect(
    buildDispatchedFetch({
      connections: 1,
      proxy: 'http://127.0.0.1:8080',
      loadUndici: async () => undefined,
    })
  ).rejects.toThrow(InvalidArgumentError)
})

test.each(['browser', 'deno', 'cloudflare-worker', 'vercel-edge', 'unknown'])(
  'rejects proxy configuration with InvalidArgumentError on %s',
  (unsupportedRuntime) => {
    expect(() =>
      createRuntimeFetch(unsupportedRuntime, vi.fn(), {
        proxy: 'http://127.0.0.1:8080',
      })
    ).toThrow(InvalidArgumentError)
  }
)

test.skipIf(runtime !== 'bun')(
  'routes SDK requests through the configured proxy on Bun',
  async () => {
    const BunRuntime = (
      globalThis as unknown as {
        Bun: {
          serve: (opts: {
            port: number
            fetch: (req: Request) => Response
          }) => { port: number; stop: () => void }
        }
      }
    ).Bun
    const seen: Array<{ url: string; auth: string | null }> = []
    const server = BunRuntime.serve({
      port: 0,
      fetch: (req) => {
        seen.push({
          url: req.url,
          auth: req.headers.get('proxy-authorization'),
        })
        return new Response('[]', {
          headers: { 'content-type': 'application/json' },
        })
      },
    })
    try {
      const items = await Sandbox.list({
        apiKey: 'test-key',
        apiUrl: 'http://example.invalid',
        proxy: `http://user:pass@127.0.0.1:${server.port}`,
      }).nextItems()
      expect(items).toEqual([])
      expect(seen).toEqual([
        {
          url: 'http://example.invalid/v2/sandboxes',
          auth: 'Basic dXNlcjpwYXNz',
        },
      ])
    } finally {
      server.stop()
    }
  }
)

async function withLocalProxyAndOrigin(
  fn: (ctx: {
    originUrl: string
    originHits: string[]
    proxyUrl: string
    proxyEvents: Array<{
      kind: 'http' | 'connect'
      target: string
      auth?: string
    }>
    stopProxy: () => Promise<void>
  }) => Promise<void>
): Promise<void> {
  const { createServer } = await import('node:http')

  const originHits: string[] = []
  const origin = createServer((req, res) => {
    originHits.push(req.url ?? '')
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('[]')
  })
  await new Promise<void>((resolve) => origin.listen(0, '127.0.0.1', resolve))
  const originPort = (origin.address() as { port: number }).port

  const proxyEvents: Array<{
    kind: 'http' | 'connect'
    target: string
    auth?: string
  }> = []
  const proxy = createServer((req, res) => {
    proxyEvents.push({
      kind: 'http',
      target: req.url ?? '',
      auth: req.headers['proxy-authorization'],
    })
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('[]')
  })
  proxy.on('connect', (req, clientSocket) => {
    proxyEvents.push({
      kind: 'connect',
      target: req.url ?? '',
      auth: req.headers['proxy-authorization'],
    })
    clientSocket.write('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n')
    clientSocket.end()
  })
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
  const proxyPort = (proxy.address() as { port: number }).port

  let proxyClosed = false
  const stopProxy = async () => {
    if (proxyClosed) return
    proxyClosed = true
    await new Promise<void>((resolve) => proxy.close(() => resolve()))
  }

  try {
    await fn({
      originUrl: `http://127.0.0.1:${originPort}`,
      originHits,
      proxyUrl: `http://user:pass@127.0.0.1:${proxyPort}`,
      proxyEvents,
      stopProxy,
    })
  } finally {
    await stopProxy()
    await new Promise<void>((resolve) => origin.close(() => resolve()))
  }
}

test.skipIf(runtime !== 'node')(
  'routes HTTPS API requests through HTTPS_PROXY with auth',
  async () => {
    await withLocalProxyAndOrigin(async ({ proxyUrl, proxyEvents }) => {
      await withProxyEnv({ HTTPS_PROXY: proxyUrl }, async () => {
        await expect(
          Sandbox.list({
            apiKey: 'test-key',
            apiUrl: 'https://api.e2b.invalid',
            retries: 0,
          }).nextItems()
        ).rejects.toThrow()
        expect(proxyEvents).toEqual([
          {
            kind: 'connect',
            target: 'api.e2b.invalid:443',
            auth: 'Basic dXNlcjpwYXNz',
          },
        ])
      })
    })
  }
)

test.skipIf(runtime !== 'node')(
  'sends HTTP API requests direct when only HTTPS_PROXY is set',
  async () => {
    await withLocalProxyAndOrigin(
      async ({ originUrl, originHits, proxyUrl, proxyEvents }) => {
        await withProxyEnv({ HTTPS_PROXY: proxyUrl }, async () => {
          const items = await Sandbox.list({
            apiKey: 'test-key',
            apiUrl: originUrl,
            retries: 0,
          }).nextItems()
          expect(items).toEqual([])
          expect(originHits).toEqual(['/v2/sandboxes'])
          expect(proxyEvents).toEqual([])
        })
      }
    )
  }
)

test.skipIf(runtime !== 'node')(
  'routes HTTP API requests through HTTP_PROXY',
  async () => {
    await withLocalProxyAndOrigin(async ({ proxyUrl, proxyEvents }) => {
      await withProxyEnv({ HTTP_PROXY: proxyUrl }, async () => {
        const items = await Sandbox.list({
          apiKey: 'test-key',
          apiUrl: 'http://api.e2b.invalid',
          retries: 0,
        }).nextItems()
        expect(items).toEqual([])
        expect(proxyEvents).toEqual([
          {
            kind: 'http',
            target: 'http://api.e2b.invalid/v2/sandboxes',
            auth: 'Basic dXNlcjpwYXNz',
          },
        ])
      })
    })
  }
)

test.skipIf(runtime !== 'node')(
  'bypasses HTTP_PROXY for hosts matching NO_PROXY',
  async () => {
    await withLocalProxyAndOrigin(
      async ({ originUrl, originHits, proxyUrl, proxyEvents }) => {
        await withProxyEnv(
          { HTTP_PROXY: proxyUrl, NO_PROXY: '127.0.0.1' },
          async () => {
            const items = await Sandbox.list({
              apiKey: 'test-key',
              apiUrl: originUrl,
              retries: 0,
            }).nextItems()
            expect(items).toEqual([])
            expect(originHits).toEqual(['/v2/sandboxes'])
            expect(proxyEvents).toEqual([])
          }
        )
      }
    )
  }
)

test.skipIf(runtime !== 'node')(
  'prefers explicit proxy option over HTTPS_PROXY',
  async () => {
    await withLocalProxyAndOrigin(async ({ proxyUrl, proxyEvents }) => {
      await withProxyEnv({ HTTPS_PROXY: 'http://127.0.0.1:1' }, async () => {
        await expect(
          Sandbox.list({
            apiKey: 'test-key',
            apiUrl: 'https://api.e2b.invalid',
            proxy: proxyUrl,
            retries: 0,
          }).nextItems()
        ).rejects.toThrow()
        expect(proxyEvents).toEqual([
          {
            kind: 'connect',
            target: 'api.e2b.invalid:443',
            auth: 'Basic dXNlcjpwYXNz',
          },
        ])
      })
    })
  }
)

test.skipIf(runtime !== 'node')(
  'falls back to uppercase HTTPS_PROXY when lowercase https_proxy is empty',
  async () => {
    await withLocalProxyAndOrigin(async ({ proxyUrl, proxyEvents }) => {
      await withProxyEnv(
        { https_proxy: '', HTTPS_PROXY: proxyUrl },
        async () => {
          await expect(
            Sandbox.list({
              apiKey: 'test-key',
              apiUrl: 'https://api.e2b.invalid',
              retries: 0,
            }).nextItems()
          ).rejects.toThrow()
          expect(proxyEvents).toEqual([
            {
              kind: 'connect',
              target: 'api.e2b.invalid:443',
              auth: 'Basic dXNlcjpwYXNz',
            },
          ])
        }
      )
    })
  }
)

test.skipIf(runtime !== 'node')(
  'does not poison the cached direct fetcher when HTTP_PROXY changes before the first request',
  async () => {
    vi.resetModules()
    await withLocalProxyAndOrigin(
      async ({ originUrl, originHits, proxyUrl, proxyEvents, stopProxy }) => {
        await withProxyEnv({}, async () => {
          const { ApiClient: FreshApiClient, ConnectionConfig: FreshConfig } =
            await import('../src')

          const clientA = new FreshApiClient(
            new FreshConfig({
              apiKey: 'test-key',
              apiUrl: originUrl,
              httpVersion: '1.1',
              retries: 0,
            })
          )

          process.env.HTTP_PROXY = proxyUrl
          const resA = await clientA.api.GET('/v2/sandboxes')
          expect(resA.response.status).toBe(200)

          delete process.env.HTTP_PROXY
          await stopProxy()

          const clientB = new FreshApiClient(
            new FreshConfig({
              apiKey: 'test-key',
              apiUrl: originUrl,
              httpVersion: '1.1',
              retries: 0,
            })
          )
          const resB = await clientB.api.GET('/v2/sandboxes')
          expect(resB.response.status).toBe(200)
          expect(originHits).toEqual(['/v2/sandboxes', '/v2/sandboxes'])
          expect(proxyEvents).toEqual([])
        })
      }
    )
  }
)
