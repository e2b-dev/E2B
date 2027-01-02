import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setupMockApi } from '../mockApi'

describe('E2B_API_CONNECTIONS validation', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('accepts a positive integer with an explicit plus sign', async () => {
    const server = setupMockApi(
      http.get('https://api.e2b.app/v2/sandboxes', () => HttpResponse.json([]))
    )
    await server.listen()
    try {
      vi.stubEnv('E2B_API_CONNECTIONS', '+8')
      const { Sandbox } = await import('../../src')

      await expect(
        Sandbox.list({ apiKey: 'e2b_test' }).nextItems()
      ).resolves.toEqual([])
    } finally {
      await server.close()
    }
  })

  it.each(['10abc', '10.5', 'abc', '0', '-3'])(
    'rejects invalid E2B_API_CONNECTIONS value %s on API requests',
    async (value) => {
      vi.stubEnv('E2B_API_CONNECTIONS', value)
      const { Sandbox } = await import('../../src')

      await expect(
        Sandbox.list({ apiKey: 'e2b_test' }).nextItems()
      ).rejects.toThrow(/E2B_API_CONNECTIONS/)
    }
  )
})
