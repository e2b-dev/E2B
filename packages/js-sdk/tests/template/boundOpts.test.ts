import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'

import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'

import { Template, TemplateBase } from '../../src'
import { apiUrl, TEST_API_KEY } from '../setup'

const BOUND_API_KEY = `e2b_${'1'.repeat(40)}`
const BOUND_DOMAIN = 'bound.example.com'

/** Stands in for the per-client `client.Template` — same statics, bound config. */
class BoundTemplate extends TemplateBase {
  protected static readonly boundOpts = {
    apiKey: BOUND_API_KEY,
    domain: BOUND_DOMAIN,
  }
}

const requests: { url: string; apiKey: string | null }[] = []
const buildRequestBodies: unknown[] = []

function recordRequest(request: Request) {
  requests.push({
    url: request.url,
    apiKey: request.headers.get('X-API-KEY'),
  })
}

function boundApiUrl(path: string): string {
  return `https://api.${BOUND_DOMAIN}${path}`
}

const templateTags = [
  {
    tag: 'v1.0',
    buildID: '00000000-0000-0000-0000-000000000000',
    createdAt: '2024-01-15T10:30:00Z',
  },
]

const templateDetails = {
  templateID: 'my-template-id',
  names: ['my-template'],
  public: false,
  isDefault: false,
  buildStatus: 'ready',
  buildCount: 1,
  spawnCount: 0,
  createdBy: null,
  createdAt: '2024-01-15T10:30:00Z',
  updatedAt: '2024-01-15T10:30:00Z',
  lastSpawnedAt: null,
}

const handlers = [apiUrl, boundApiUrl].flatMap((url) => [
  http.get(url('/templates/:templateID/tags'), ({ request }) => {
    recordRequest(request)
    return HttpResponse.json(templateTags)
  }),
  http.get(url('/templates/aliases/:alias'), ({ request }) => {
    recordRequest(request)
    return HttpResponse.json({ aliases: [], templateID: 'template-id' })
  }),
  http.get(url('/v2/templates/:templateID'), ({ request }) => {
    recordRequest(request)
    return HttpResponse.json(templateDetails)
  }),
  http.get(url('/templates/:templateID/builds'), ({ request }) => {
    recordRequest(request)
    return HttpResponse.json([])
  }),
  http.post(url('/templates/tags'), async ({ request }) => {
    recordRequest(request)
    return HttpResponse.json({
      buildID: '00000000-0000-0000-0000-000000000000',
      tags: ['production'],
    })
  }),
  http.delete(url('/templates/tags'), async ({ request }) => {
    recordRequest(request)
    return new HttpResponse(null, { status: 204 })
  }),
  http.post(url('/v3/templates'), async ({ request }) => {
    recordRequest(request)
    buildRequestBodies.push(await request.clone().json())
    return HttpResponse.json({
      templateID: 'template-id',
      buildID: '00000000-0000-0000-0000-000000000000',
      tags: [],
    })
  }),
  http.post(
    url('/v2/templates/:templateID/builds/:buildID'),
    async ({ request }) => {
      recordRequest(request)
      return HttpResponse.json({}, { status: 202 })
    }
  ),
])

const server = setupServer(...handlers)

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterAll(() => server.close())
afterEach(() => {
  requests.length = 0
  buildRequestBodies.length = 0
  server.resetHandlers()
})

test('top-level statics resolve config from per-call options', async () => {
  await Template.getTags('my-template-id', { apiKey: TEST_API_KEY })
  await Template.exists('my-template', { apiKey: TEST_API_KEY })
  await Template.assignTags('my-template:v1.0', 'production', {
    apiKey: TEST_API_KEY,
  })
  await Template.removeTags('my-template', 'production', {
    apiKey: TEST_API_KEY,
  })
  await Template.getInfo('my-template', { apiKey: TEST_API_KEY })
  await Template.listBuilds('my-template', {
    apiKey: TEST_API_KEY,
  }).nextItems()
  await Template.buildInBackground(Template().fromBaseImage(), 'my-template', {
    apiKey: TEST_API_KEY,
  })

  expect(requests.length).toBe(8)
  for (const request of requests) {
    expect(request.apiKey).toBe(TEST_API_KEY)
    expect(request.url).toContain(`api.${process.env.E2B_DOMAIN || 'e2b.app'}`)
  }
})

test('subclass bound options are used as defaults', async () => {
  await BoundTemplate.getTags('my-template-id')
  await BoundTemplate.exists('my-template')
  await BoundTemplate.aliasExists('my-template')
  await BoundTemplate.assignTags('my-template:v1.0', 'production')
  await BoundTemplate.removeTags('my-template', 'production')
  await BoundTemplate.getInfo('my-template')
  await BoundTemplate.listBuilds('my-template').nextItems()
  await BoundTemplate.buildInBackground(
    Template().fromBaseImage(),
    'my-template'
  )

  expect(requests.length).toBe(9)
  for (const request of requests) {
    expect(request.apiKey).toBe(BOUND_API_KEY)
    expect(request.url).toContain(`api.${BOUND_DOMAIN}`)
  }
})

test('per-call options override bound options', async () => {
  await BoundTemplate.getTags('my-template-id', { apiKey: TEST_API_KEY })

  expect(requests).toEqual([
    {
      url: boundApiUrl('/templates/my-template-id/tags'),
      apiKey: TEST_API_KEY,
    },
  ])
})

test('undefined per-call options do not clear bound options', async () => {
  await BoundTemplate.getTags('my-template-id', { apiKey: undefined })

  expect(requests[0].apiKey).toBe(BOUND_API_KEY)
})

function holdBuildStatus(ms: number) {
  server.use(
    http.get(
      apiUrl('/templates/:templateID/builds/:buildID/status'),
      async ({ request }) => {
        recordRequest(request)
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, ms)
          request.signal.addEventListener('abort', () => {
            clearTimeout(timer)
            resolve(undefined)
          })
        })
        return HttpResponse.json({
          templateID: 'template-id',
          buildID: '00000000-0000-0000-0000-000000000000',
          status: 'ready',
          logs: [],
          logEntries: [],
        })
      }
    )
  )
}

class BoundTimeoutTemplate extends TemplateBase {
  protected static readonly boundOpts = {
    apiKey: BOUND_API_KEY,
    requestTimeoutMs: 100,
  }
}

test('build uses the bound api key and request timeout', async () => {
  holdBuildStatus(2000)

  await expect(
    BoundTimeoutTemplate.build(Template().fromBaseImage(), 'my-template')
  ).rejects.toThrow(/timed out|timeout|aborted/i)

  expect(requests.map((r) => r.url)).toContainEqual(
    expect.stringContaining(
      '/builds/00000000-0000-0000-0000-000000000000/status'
    )
  )
  for (const request of requests) {
    expect(request.apiKey).toBe(BOUND_API_KEY)
  }
})

test('per-call request timeout overrides the bound one in build', async () => {
  holdBuildStatus(300)

  await BoundTimeoutTemplate.build(Template().fromBaseImage(), 'my-template', {
    requestTimeoutMs: 5000,
  })

  for (const request of requests) {
    expect(request.apiKey).toBe(BOUND_API_KEY)
  }
})

test.each([
  [{}, undefined],
  [{ minFreeDiskMb: 0 }, 0],
  [{ minFreeDiskMb: 20480 }, 20480],
])('build sends the minimum free disk option %j', async (options, expected) => {
  await Template.buildInBackground(
    Template().fromTemplate('parent'),
    'minimum',
    {
      apiKey: TEST_API_KEY,
      ...options,
    }
  )

  expect(buildRequestBodies).toEqual([
    {
      name: 'minimum',
      ...(expected === undefined ? {} : { minFreeDiskMb: expected }),
    },
  ])
})

test.each([
  [{ cpuCount: 2 }, { cpuCount: 2 }],
  [
    { cpuCount: 2, maxCpuCount: 4 },
    { cpuCount: 2, maxCpuCount: 4 },
  ],
])('build sends the CPU options %j', async (options, expected) => {
  await Template.buildInBackground(
    Template().fromTemplate('parent'),
    'resizable',
    {
      apiKey: TEST_API_KEY,
      ...options,
    }
  )

  expect(buildRequestBodies).toEqual([{ name: 'resizable', ...expected }])
})

test.each([
  [{ memoryMB: 1024 }, { memoryMB: 1024 }],
  [
    { memoryMB: 1024, maxMemoryMB: 3072 },
    { memoryMB: 1024, maxMemoryMB: 3072 },
  ],
])('build sends the memory options %j', async (options, expected) => {
  await Template.buildInBackground(
    Template().fromTemplate('parent'),
    'resizable',
    {
      apiKey: TEST_API_KEY,
      ...options,
    }
  )

  expect(buildRequestBodies).toEqual([{ name: 'resizable', ...expected }])
})
