import { afterEach, assert, test, vi } from 'vitest'

import { ApiClient } from '../../src/api'
import { getTemplates } from '../../src/api/gen/sdk.gen'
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
