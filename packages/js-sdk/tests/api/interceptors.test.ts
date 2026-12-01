import { afterEach, assert, test, vi } from 'vitest'

import { ApiClient } from '../../src/api'
import {
  getTemplates,
  getTemplatesByTemplateIdBuilds,
  getV2TemplatesByTemplateId,
} from '../../src/api/gen/sdk.gen'
import { ConnectionConfig } from '../../src/connectionConfig'

afterEach(() => {
  vi.unstubAllGlobals()
})

test('does not forward the client option into the RequestInit', async () => {
  const inits: RequestInit[] = []
  const OriginalRequest = globalThis.Request
  vi.stubGlobal(
    'Request',
    class extends OriginalRequest {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        if (init) inits.push(init)
        super(input, init)
      }
    }
  )

  const client = new ApiClient(
    new ConnectionConfig({ apiKey: 'e2b_test', retries: 0 })
  )
  await getTemplates({
    client: client.api,
    fetch: async () => Response.json([]),
  })

  assert.isNotEmpty(inits)
  for (const init of inits) {
    assert.notProperty(init, 'client')
  }
})

test('does not send empty array query params', async () => {
  const urls: string[] = []
  const client = new ApiClient(
    new ConnectionConfig({ apiKey: 'e2b_test', retries: 0 })
  )
  await getTemplatesByTemplateIdBuilds({
    client: client.api,
    path: { templateID: 'abc' },
    query: { statuses: [], tags: ['v2'] },
    fetch: async (request: Request) => {
      urls.push(request.url)
      return Response.json({ builds: [] })
    },
  })

  const params = new URL(urls[0]).searchParams
  assert.isFalse(params.has('statuses'))
  assert.equal(params.get('tags'), 'v2')
})

test('reads an empty body as no data', async () => {
  const client = new ApiClient(
    new ConnectionConfig({ apiKey: 'e2b_test', retries: 0 })
  )
  const res = await getV2TemplatesByTemplateId({
    client: client.api,
    path: { templateID: 'abc' },
    fetch: async () => new Response(null, { status: 200 }),
  })

  assert.isUndefined(res.data)
})
