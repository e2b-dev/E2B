import {
  createServer,
  IncomingMessage,
  Server,
  ServerResponse,
} from 'node:http'
import { AddressInfo } from 'node:net'
import {
  afterAll,
  expect,
  assert,
  beforeAll,
  beforeEach,
  test,
  vi,
} from 'vitest'

import { E2B, Sandbox, Volume } from '../src'

const API_KEY_A = `e2b_${'a'.repeat(40)}`
const API_KEY_B = `e2b_${'b'.repeat(40)}`
const ENV_API_KEY = `e2b_${'e'.repeat(40)}`

const DOMAIN_A = 'client-a.test'
const DOMAIN_B = 'client-b.test'
const DOMAIN_ENV = 'env.test'

interface RecordedRequest {
  method?: string
  path: string
  apiKey?: string
  headers: Record<string, string | string[] | undefined>
  body: unknown
}

let requests: RecordedRequest[] = []
let server: Server
let apiUrl: string

const lastRequest = () => requests[requests.length - 1]
const apiKeys = () => requests.map((request) => request.apiKey)

async function handler(req: IncomingMessage, res: ServerResponse) {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(chunk as Buffer)
  }
  const raw = Buffer.concat(chunks).toString()

  requests.push({
    method: req.method,
    path: req.url ?? '',
    apiKey: (req.headers['x-api-key'] as string | undefined) ?? undefined,
    headers: { ...req.headers },
    body: raw ? JSON.parse(raw) : undefined,
  })

  const respond = (status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  }

  const path = req.url ?? ''
  if (req.method === 'DELETE' && path === '/sandboxes/test-sandbox-id') {
    res.writeHead(204).end()
  } else if (path.startsWith('/v2/sandboxes')) {
    respond(201, {
      sandboxID: 'test-sandbox-id',
      templateID: 'desktop',
      envdVersion: '0.2.4',
    })
  } else if (path.startsWith('/volumes')) {
    respond(201, {
      volumeID: 'test-volume-id',
      name: 'test-volume',
      token: 'test-volume-token',
    })
  } else if (path.startsWith('/templates/aliases/')) {
    respond(200, { aliases: [], templateID: 'test-template-id' })
  } else if (path.startsWith('/secrets')) {
    respond(201, {
      secretID: 'test-secret-id',
      name: 'test-secret',
      currentVersion: 1,
      metadata: {},
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })
  } else {
    respond(404, { code: 404, message: 'not found' })
  }
}

const envBackup: Record<string, string | undefined> = {}
const envOverrides: Record<string, string | undefined> = {
  E2B_API_KEY: ENV_API_KEY,
  E2B_DOMAIN: DOMAIN_ENV,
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

  // Starting the desktop environment talks to envd inside the sandbox, which
  // does not exist for a mocked API. The API calls that carry the bound
  // configuration all happen before it.
  vi.spyOn(
    Sandbox.prototype as unknown as { _start: () => Promise<void> },
    '_start'
  ).mockResolvedValue(undefined)

  server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  vi.restoreAllMocks()

  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve()))
  )

  for (const [key, value] of Object.entries(envBackup)) {
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }
})

beforeEach(() => {
  requests = []
})

test('client.Sandbox.create uses the client config instead of env vars', async () => {
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A, apiUrl })

  const sandbox = await client.Sandbox.create()

  assert.deepEqual(apiKeys(), [API_KEY_A])
  assert.equal(sandbox.sandboxDomain, DOMAIN_A)
  // The desktop template is still the default.
  assert.equal(
    (lastRequest().body as { templateID: string }).templateID,
    'desktop'
  )
})

test('client.Sandbox instances keep the desktop API', async () => {
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A, apiUrl })

  assert.notEqual(client.Sandbox, Sandbox)
  assert.isTrue(client.Sandbox.prototype instanceof Sandbox)

  const sandbox = await client.Sandbox.create()

  assert.instanceOf(sandbox, Sandbox)
  assert.instanceOf(sandbox, client.Sandbox)
  assert.isFunction(sandbox.screenshot)
  assert.isFunction(sandbox.stream.start)
  assert.equal(sandbox.display, ':0')
})

test('per-call options take precedence over the client config', async () => {
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A, apiUrl })

  const sandbox = await client.Sandbox.create({
    apiKey: API_KEY_B,
    domain: DOMAIN_B,
  })

  assert.deepEqual(apiKeys(), [API_KEY_B])
  assert.equal(sandbox.sandboxDomain, DOMAIN_B)
})

test('per-call options explicitly set to undefined keep the client config', async () => {
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A, apiUrl })

  const sandbox = await client.Sandbox.create({
    apiKey: undefined,
    domain: undefined,
  })

  assert.deepEqual(apiKeys(), [API_KEY_A])
  assert.equal(sandbox.sandboxDomain, DOMAIN_A)
})

test('two clients with different configs stay isolated', async () => {
  const clientA = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A, apiUrl })
  const clientB = new E2B({ apiKey: API_KEY_B, domain: DOMAIN_B, apiUrl })

  const sandboxA = await clientA.Sandbox.create()
  const sandboxB = await clientB.Sandbox.create()

  assert.deepEqual(apiKeys(), [API_KEY_A, API_KEY_B])
  assert.equal(sandboxA.sandboxDomain, DOMAIN_A)
  assert.equal(sandboxB.sandboxDomain, DOMAIN_B)
})

test('mutating the options object does not change the bound config', async () => {
  const opts = { apiKey: API_KEY_A, domain: DOMAIN_A, apiUrl }
  const client = new E2B(opts)
  opts.apiKey = API_KEY_B

  await client.Sandbox.create()

  assert.deepEqual(apiKeys(), [API_KEY_A])
})

test('mutating the header map does not change the bound config', async () => {
  const headers = { 'X-Test': 'bound' }
  const client = new E2B({
    apiKey: API_KEY_A,
    domain: DOMAIN_A,
    apiUrl,
    headers,
  })
  headers['X-Test'] = 'mutated'

  await client.Sandbox.create()

  assert.equal(lastRequest().headers['x-test'], 'bound')
})

test('client.Sandbox can be rebound to a variable', async () => {
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A, apiUrl })
  const S = client.Sandbox

  const sandbox = await S.create()

  assert.deepEqual(apiKeys(), [API_KEY_A])
  assert.equal(sandbox.sandboxDomain, DOMAIN_A)
})

test('the core resources are bound to the client config as well', async () => {
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A, apiUrl })

  const volume = await client.Volume.create('test-volume')
  assert.instanceOf(volume, Volume)

  assert.isTrue(await client.Template.exists('test-template'))
  await client.Secret.create('test-secret', 'value')

  assert.deepEqual(apiKeys(), [API_KEY_A, API_KEY_A, API_KEY_A])
})

test('the top-level Sandbox keeps using the environment configuration', async () => {
  const client = new E2B({ apiKey: API_KEY_A, domain: DOMAIN_A, apiUrl })
  await client.Sandbox.create()

  const sandbox = await Sandbox.create({ apiUrl })

  assert.equal(lastRequest().apiKey, ENV_API_KEY)
  assert.equal(sandbox.sandboxDomain, DOMAIN_ENV)
})

test('options-only create sends the requested display to the sandbox', async () => {
  await Sandbox.create({ apiUrl, display: ':1' })
  assert.deepInclude(lastRequest().body, { envVars: { DISPLAY: ':1' } })
})

test('cancelling a pending startup helper closes the command and kills the sandbox', async () => {
  const controller = new AbortController()
  const envd = createServer((_, response) => {
    controller.abort()
    // Bound the failure case if the command ignores cancellation.
    const timer = setTimeout(() => response.destroy(), 3000)
    response.on('close', () => clearTimeout(timer))
  })
  await new Promise<void>((resolve) => envd.listen(0, '127.0.0.1', resolve))
  try {
    const sandboxUrl = `http://127.0.0.1:${(envd.address() as AddressInfo).port}`
    await expect(
      Sandbox.create('custom', {
        apiUrl,
        sandboxUrl,
        signal: controller.signal,
      })
    ).rejects.toThrow(/abort|cancel/i)
    assert.deepInclude(lastRequest(), {
      method: 'DELETE',
      path: '/sandboxes/test-sandbox-id',
    })
  } finally {
    envd.close()
  }
})
