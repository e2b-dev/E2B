import { afterEach, describe, expect, test, vi } from 'vitest'

import { Sandbox } from '../src'

function makeSandbox() {
  return new Sandbox({
    sandboxId: 'sbx_1',
    sandboxDomain: 'e2b.app',
    envdVersion: '0.2.4',
    envdAccessToken: 'envd-token',
    trafficAccessToken: 'traffic-token',
    apiKey: 'e2b_test',
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('code interpreter context request headers', () => {
  test('send the envd access token, traffic token, and sandbox routing headers', async () => {
    const calls: { url: string; method: string; headers: Headers }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.href
              : input.url
        const method = init?.method ?? 'GET'
        calls.push({ url, method, headers: new Headers(init?.headers) })
        if (url.endsWith('/contexts') && method === 'GET') {
          return Response.json([
            { id: 'ctx_1', language: 'python', cwd: '/home/user' },
          ])
        }
        if (url.endsWith('/contexts') && method === 'POST') {
          return Response.json({
            id: 'ctx_1',
            language: 'python',
            cwd: '/home/user',
          })
        }
        return new Response(null, { status: 204 })
      })
    )

    const sandbox = makeSandbox()
    await sandbox.createCodeContext()
    await sandbox.listCodeContexts()
    await sandbox.removeCodeContext('ctx_1')
    await sandbox.restartCodeContext('ctx_1')

    expect(calls).toHaveLength(4)
    for (const call of calls) {
      expect(call.headers.get('x-access-token')).toBe('envd-token')
      expect(call.headers.get('e2b-traffic-access-token')).toBe('traffic-token')
      expect(call.headers.get('e2b-sandbox-id')).toBe('sbx_1')
      expect(call.headers.get('e2b-sandbox-port')).toBe('49999')
    }
  })
})
