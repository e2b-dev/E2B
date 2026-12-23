import { afterAll, afterEach, assert, beforeAll, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'

import DefaultExport, {
  type ConnectionOpts,
  ConnectionConfig,
  E2B,
  Sandbox,
  Secret,
  Template,
  TemplateBase,
  Volume,
} from '../src'
import { runtime } from '../src/utils'
import { TEST_API_KEY } from './setup'
import { setupMockApi } from './mockApi'

const API_KEY_A = `e2b_${'a'.repeat(40)}`
const API_KEY_B = `e2b_${'b'.repeat(40)}`

const DOMAIN_A = 'client-a.test'
const DOMAIN_B = 'client-b.test'
const DOMAIN_ENV = 'env.test'

interface RecordedRequest {
  url: string
  apiKey?: string
}

const requests: RecordedRequest[] = []

function record(request: Request) {
  requests.push({
    url: request.url,
    apiKey: request.headers.get('X-API-KEY') ?? undefined,
  })
}

const lastRequest = () => requests[requests.length - 1]

const sandboxResponse = {
  sandboxID: 'test-sandbox-id',
  templateID: 'base',
  envdVersion: '0.2.4',
}

const secretResponse = {
  secretID: 'test-secret-id',
  name: 'test-secret',
  currentVersion: 1,
  metadata: {},
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
}

const server = setupMockApi(
  http.post(/\/sandboxes$/, async ({ request }) => {
    record(request)
    return HttpResponse.json(sandboxResponse)
  }),
  http.delete(/\/sandboxes\/[^/]+$/, ({ request }) => {
    record(request)
    return new HttpResponse(null, { status: 204 })
  }),
  http.get(/\/v2\/sandboxes/, ({ request }) => {
    record(request)
    return HttpResponse.json([])
  }),
  http.post(/\/volumes$/, ({ request }) => {
    record(request)
    return HttpResponse.json({
      volumeID: 'test-volume-id',
      name: 'test-volume',
      token: 'test-volume-token',
    })
  }),
  http.get(/\/volumes$/, ({ request }) => {
    record(request)
    return HttpResponse.json([])
  }),
  http.get(/\/templates\/aliases\/[^/]+$/, ({ request }) => {
    record(request)
    return HttpResponse.json({ aliases: [], templateID: 'test-template-id' })
  }),
  http.get(/\/templates\/[^/]+\/tags$/, ({ request }) => {
    record(request)
    return HttpResponse.json([])
  }),
  http.post(/\/secrets$/, ({ request }) => {
    record(request)
    return HttpResponse.json(secretResponse)
  }),
  http.get(/\/secrets$/, ({ request }) => {
    record(request)
    return HttpResponse.json([secretResponse])
  }),
  http.get(/\/secrets\/[^/]+$/, ({ request }) => {
    record(request)
    return HttpResponse.json(secretResponse)
  })
)

const envBackup: Record<string, string | undefined> = {}
const envOverrides = {
  E2B_DOMAIN: DOMAIN_ENV,
  E2B_API_KEY: TEST_API_KEY,
  E2B_API_URL: undefined,
  E2B_SANDBOX_URL: undefined,
  E2B_DEBUG: undefined,
}

beforeAll(async () => {
  for (const [key, value] of Object.entries(envOverrides)) {
    envBackup[key] = process.env[key]
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }

  await server.listen({ onUnhandledRequest: 'error' })
})

afterAll(async () => {
  await server.close()

  for (const [key, value] of Object.entries(envBackup)) {
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }
})

afterEach(() => {
  requests.length = 0
  server.resetHandlers()
})

test('client.Sandbox.create uses the client config instead of env vars', async () => {
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A })

  const sandbox = await client.Sandbox.create()

  assert.equal(lastRequest().url, `https://api.${DOMAIN_A}/v2/sandboxes`)
  assert.equal(lastRequest().apiKey, API_KEY_A)
  // The bound config is also carried by the created sandbox instance.
  assert.equal(sandbox.sandboxDomain, DOMAIN_A)
})

test('client.Sandbox instances are subclass instances of Sandbox', async () => {
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A })

  assert.notEqual(client.Sandbox, Sandbox)
  assert.isTrue(client.Sandbox.prototype instanceof Sandbox)
  assert.instanceOf(await client.Sandbox.create(), Sandbox)
  // Class-level defaults are inherited from Sandbox.
  assert.equal(lastRequest().url, `https://api.${DOMAIN_A}/v2/sandboxes`)
})

test('per-call options take precedence over the client config', async () => {
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A })

  await client.Sandbox.create({ apiKey: API_KEY_B, domain: DOMAIN_B })

  assert.equal(lastRequest().url, `https://api.${DOMAIN_B}/v2/sandboxes`)
  assert.equal(lastRequest().apiKey, API_KEY_B)
})

test('client retries rate-limited control-plane requests', async () => {
  let attempts = 0
  server.use(
    http.get(/\/v2\/sandboxes/, () => {
      attempts++
      if (attempts === 1) {
        return new HttpResponse(null, {
          status: 429,
          headers: { 'Should-Retry': 'true', 'Retry-After': '0' },
        })
      }
      return HttpResponse.json([])
    })
  )
  const client = new E2B({
    apiKey: API_KEY_A,
    domain: DOMAIN_A,
  })

  await client.Sandbox.list().nextItems()

  assert.equal(attempts, 2)
})

test('client replays serialized control-plane JSON after a rate limit', async () => {
  const bodies: unknown[] = []
  server.use(
    http.post(/\/sandboxes$/, async ({ request }) => {
      bodies.push(await request.json())
      if (bodies.length === 1) {
        return new HttpResponse(null, {
          status: 429,
          headers: { 'Should-Retry': 'true', 'Retry-After': '0' },
        })
      }
      return HttpResponse.json(sandboxResponse)
    })
  )
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A })

  await client.Sandbox.create()

  expect(bodies).toHaveLength(2)
  expect(bodies[0]).toMatchObject({ templateID: 'base' })
  expect(bodies[1]).toEqual(bodies[0])
})

test('client retries sandbox creation after a 503', async () => {
  let attempts = 0
  server.use(
    http.post(/\/sandboxes$/, () => {
      attempts++
      if (attempts === 1) {
        return HttpResponse.json(
          { code: 503, message: 'not enough capacity' },
          {
            status: 503,
            headers: { 'Should-Retry': 'true', 'Retry-After': '0' },
          }
        )
      }
      return HttpResponse.json(sandboxResponse)
    })
  )
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A })

  await client.Sandbox.create()

  assert.equal(attempts, 2)
})

test('client.Sandbox can be rebound to a variable', async () => {
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A })
  const S = client.Sandbox

  await S.create()
  await S.kill('test-sandbox-id')
  await S.list().nextItems()

  for (const request of requests) {
    expect(request.url).toContain(`api.${DOMAIN_A}`)
    assert.equal(request.apiKey, API_KEY_A)
  }
})

test('two clients with different configs stay isolated', async () => {
  const clientA = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A })
  const clientB = new E2B({ apiKey: API_KEY_B, domain: DOMAIN_B })

  await clientA.Sandbox.create()
  await clientB.Sandbox.create()

  assert.deepEqual(
    requests.map((r) => [r.url, r.apiKey]),
    [
      [`https://api.${DOMAIN_A}/v2/sandboxes`, API_KEY_A],
      [`https://api.${DOMAIN_B}/v2/sandboxes`, API_KEY_B],
    ]
  )
})

test('mutating the options object does not change the bound config', async () => {
  const opts = { apiKey: API_KEY_A, domain: DOMAIN_A }
  const client = new E2B(opts)
  opts.domain = DOMAIN_B

  await client.Sandbox.create()

  assert.equal(lastRequest().url, `https://api.${DOMAIN_A}/v2/sandboxes`)
})

test('per-call options explicitly set to undefined keep the client config', async () => {
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A })

  await client.Sandbox.create({ apiKey: undefined, domain: undefined })
  assert.equal(lastRequest().url, `https://api.${DOMAIN_A}/v2/sandboxes`)
  assert.equal(lastRequest().apiKey, API_KEY_A)

  await client.Sandbox.list().nextItems({ domain: undefined })
  expect(lastRequest().url).toContain(`api.${DOMAIN_A}`)
  assert.equal(lastRequest().apiKey, API_KEY_A)

  const sandbox = await client.Sandbox.create()
  await sandbox.kill({ apiKey: undefined })
  assert.equal(lastRequest().apiKey, API_KEY_A)
})

test('a signal is not bound to the client', async () => {
  const controller = new AbortController()
  const opts: ConnectionOpts = {
    apiKey: API_KEY_A,
    domain: DOMAIN_A,
    signal: controller.signal,
  }
  const client = new E2B(opts)
  controller.abort()

  await client.Sandbox.create()

  assert.equal(lastRequest().url, `https://api.${DOMAIN_A}/v2/sandboxes`)
})

test('a __proto__ option does not pollute the prototype', async () => {
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A })

  await client.Sandbox.create(
    JSON.parse('{"__proto__": {"polluted": "yes"}}') as Record<string, never>
  )

  assert.isUndefined(({} as Record<string, unknown>).polluted)
  assert.equal(lastRequest().url, `https://api.${DOMAIN_A}/v2/sandboxes`)
})

test('Template statics work detached from the class', async () => {
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A })
  const { exists: clientExists } = client.Template
  const { exists } = Template

  await clientExists('test-template')
  assert.equal(lastRequest().apiKey, API_KEY_A)

  await exists('test-template')
  assert.equal(lastRequest().apiKey, TEST_API_KEY)
})

test('client.Volume.create uses the client config', async () => {
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A })

  const volume = await client.Volume.create('test-volume')

  assert.equal(lastRequest().url, `https://api.${DOMAIN_A}/volumes`)
  assert.equal(lastRequest().apiKey, API_KEY_A)
  assert.instanceOf(volume, Volume)
  assert.instanceOf(volume, client.Volume)
  assert.equal(volume.domain, DOMAIN_A)

  await client.Volume.list()
  assert.equal(lastRequest().url, `https://api.${DOMAIN_A}/volumes`)
})

test('client httpVersion is bound and carried by volumes', async () => {
  const client = new E2B({
    apiKey: API_KEY_A,
    domain: DOMAIN_A,
    httpVersion: '1.1',
  })

  assert.equal((await client.Volume.create('test-volume')).httpVersion, '1.1')
  // A per-call value overrides the bound one.
  assert.equal(
    (await client.Volume.create('test-volume', { httpVersion: '2' }))
      .httpVersion,
    '2'
  )
})

test('client.Template statics use the client config', async () => {
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A })

  await client.Template.exists('test-template')
  await client.Template.getTags('test-template-id')

  for (const request of requests) {
    expect(request.url).toContain(`api.${DOMAIN_A}`)
    assert.equal(request.apiKey, API_KEY_A)
  }

  // Per-call options still win.
  await client.Template.getTags('test-template-id', {
    apiKey: API_KEY_B,
    domain: DOMAIN_B,
  })
  assert.equal(
    lastRequest().url,
    `https://api.${DOMAIN_B}/templates/test-template-id/tags`
  )
  assert.equal(lastRequest().apiKey, API_KEY_B)
})

// The template builder is Node-only (node:path/node:fs); tests/template/** is
// excluded from the browser suite for the same reason.
test.skipIf(runtime === 'browser')(
  'client.Template builds template instances',
  async () => {
    const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A })
    const template = client.Template().fromPythonImage('3')

    assert.instanceOf(template, TemplateBase)
    assert.instanceOf(template, client.Template)
    assert.instanceOf(new client.Template(), client.Template)
    assert.equal(
      await client.Template.toDockerfile(template),
      await Template.toDockerfile(Template().fromPythonImage('3'))
    )
  }
)

test('client.Template can be rebound to a variable', async () => {
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A })
  const T = client.Template

  await T.exists('test-template')

  assert.equal(
    lastRequest().url,
    `https://api.${DOMAIN_A}/templates/aliases/test-template`
  )
  assert.equal(lastRequest().apiKey, API_KEY_A)
})

test('client.Secret uses the client config instead of env vars', async () => {
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A })

  await client.Secret.create('test-secret', 'value')
  assert.equal(lastRequest().url, `https://api.${DOMAIN_A}/secrets`)
  assert.equal(lastRequest().apiKey, API_KEY_A)

  await client.Secret.getInfo('test-secret')
  assert.equal(lastRequest().apiKey, API_KEY_A)

  await client.Secret.list().nextItems()
  expect(lastRequest().url).toContain(`api.${DOMAIN_A}/secrets`)
  assert.equal(lastRequest().apiKey, API_KEY_A)

  // Per-call options win over the client's.
  await client.Secret.exists('test-secret', {
    apiKey: API_KEY_B,
    domain: DOMAIN_B,
  })
  assert.equal(lastRequest().apiKey, API_KEY_B)
  expect(lastRequest().url).toContain(`api.${DOMAIN_B}`)

  // Explicit undefined does not erase the client's config.
  await client.Secret.getInfo('test-secret', { apiKey: undefined })
  assert.equal(lastRequest().apiKey, API_KEY_A)

  // Rebinding the class keeps the client's config.
  const S = client.Secret
  await S.getInfo('test-secret')
  assert.equal(lastRequest().apiKey, API_KEY_A)

  // The top-level Secret keeps using the environment configuration.
  await Secret.getInfo('test-secret')
  assert.equal(lastRequest().apiKey, TEST_API_KEY)
  expect(lastRequest().url).toContain(`api.${DOMAIN_ENV}`)
})

test('top-level exports keep using the environment configuration', async () => {
  // Constructed (and used) first to prove clients do not leak into the
  // env-configured default path.
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A })
  await client.Sandbox.create()

  await Sandbox.create()
  assert.equal(lastRequest().url, `https://api.${DOMAIN_ENV}/v2/sandboxes`)
  assert.equal(lastRequest().apiKey, TEST_API_KEY)

  await Volume.list()
  assert.equal(lastRequest().url, `https://api.${DOMAIN_ENV}/volumes`)
  assert.equal(lastRequest().apiKey, TEST_API_KEY)

  await Template.exists('test-template')
  assert.equal(
    lastRequest().url,
    `https://api.${DOMAIN_ENV}/templates/aliases/test-template`
  )
  assert.equal(lastRequest().apiKey, TEST_API_KEY)
})

test('the default export is still Sandbox', async () => {
  assert.equal(DefaultExport, Sandbox)

  await DefaultExport.create()

  assert.equal(lastRequest().url, `https://api.${DOMAIN_ENV}/v2/sandboxes`)
  assert.equal(lastRequest().apiKey, TEST_API_KEY)
})

// Records the User-Agent of control-plane and envd requests, in order.
function recordUserAgents() {
  const userAgents: string[] = []
  const push = (request: Request) =>
    userAgents.push(request.headers.get('User-Agent') ?? '')
  server.use(
    http.post(/\/sandboxes$/, ({ request }) => {
      push(request)
      return HttpResponse.json(sandboxResponse)
    }),
    http.delete(/\/sandboxes\/[^/]+$/, ({ request }) => {
      push(request)
      return new HttpResponse(null, { status: 204 })
    }),
    http.get(/\/health$/, ({ request }) => {
      push(request)
      return new HttpResponse(null, { status: 204 })
    })
  )
  // The integration tag: everything after the SDK's own token.
  return () => userAgents.map((ua) => ua.split(' ').slice(1).join(' '))
}

test('integration option tags only its own client and sandboxes', async () => {
  const tags = recordUserAgents()
  const agents = new E2B({ integration: 'agents/1.0' })
  const crew = new E2B({ integration: 'crew/2.0' })

  const a = await agents.Sandbox.create()
  const b = await crew.Sandbox.create()
  const plain = await Sandbox.create()
  await a.isRunning()
  await plain.isRunning()
  await a.kill()
  await b.kill()
  await plain.kill()

  assert.deepEqual(tags(), [
    'agents/1.0',
    'crew/2.0',
    '',
    'agents/1.0', // envd
    '', // envd
    'agents/1.0',
    'crew/2.0',
    '',
  ])
})

test('integration option wins over setIntegration for its client', async () => {
  const tags = recordUserAgents()
  ConnectionConfig.setIntegration('global/1.0')
  try {
    await Sandbox.create({ integration: 'agents/1.0' })
    await Sandbox.create()
    await Sandbox.create({ integration: '' })
  } finally {
    ConnectionConfig.setIntegration(undefined)
  }

  assert.deepEqual(tags(), ['agents/1.0', 'global/1.0', 'global/1.0'])
})
