import { createServer, Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test } from 'vitest'

import { runCliWithPipedStdin } from '../../setup'

let server: Server
let apiUrl: string
let cpuCount: number

beforeAll(async () => {
  server = createServer((req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost')
    res.setHeader('Content-Type', 'application/json')
    if (pathname === '/sandboxes/sbx-1/metrics') {
      res.end(
        JSON.stringify([
          {
            timestamp: '2026-01-01T00:00:00Z',
            timestampUnix: 1767225600,
            cpuCount,
            cpuUsedPct: 0,
            memUsed: 0,
            memTotal: 0,
            memCache: 0,
            diskUsed: 0,
            diskTotal: 0,
          },
        ])
      )
      return
    }
    if (pathname === '/sandboxes/sbx-1') {
      res.end(JSON.stringify({ sandboxID: 'sbx-1', state: 'running' }))
      return
    }
    res.statusCode = 500
    res.end()
  })
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  )
  const { port } = server.address() as AddressInfo
  apiUrl = `http://127.0.0.1:${port}`
})

afterAll(() => {
  server.close()
})

test.each([
  [1, '1 Core |'],
  [2, '2 Cores |'],
])('metrics labels %i vCPU as "%s"', async (count: number, label: string) => {
  cpuCount = count
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    E2B_API_URL: apiUrl,
    E2B_API_KEY: `e2b_${'0'.repeat(40)}`,
  }
  delete env.E2B_DEBUG

  const result = await runCliWithPipedStdin(
    ['sandbox', 'metrics', 'sbx-1'],
    Buffer.alloc(0),
    { timeoutMs: 30_000, env }
  )

  expect(result.error).toBeUndefined()
  expect(result.status, result.stderr.toString()).toBe(0)
  expect(result.stdout.toString()).toContain(label)
})
