import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test } from 'vitest'

import { runCliWithPipedStdin } from '../../setup'

const oldSandbox = {
  sandboxID: 'older-sandbox',
  templateID: 'base',
  metadata: {},
  startedAt: '2026-11-15T10:00:00Z',
  endAt: '2026-11-15T11:00:00Z',
  state: 'running',
  cpuCount: 2,
  memoryMB: 512,
  envdVersion: '0.2.0',
}
const newSandbox = {
  ...oldSandbox,
  sandboxID: 'newer-sandbox',
  startedAt: '2026-11-15T10:15:00Z',
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '', 'http://localhost')
  if (req.method !== 'GET' || url.pathname !== '/v2/sandboxes') {
    res.writeHead(404).end()
    return
  }
  const ascending = url.searchParams.get('order') === 'asc'
  const sandboxes = ascending
    ? [oldSandbox, newSandbox]
    : [newSandbox, oldSandbox]
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify(sandboxes))
})
let apiUrl: string

beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server.close()
})

test.each([
  { format: 'json', flags: [], expected: ['newer-sandbox', 'older-sandbox'] },
  { format: 'pretty', flags: [], expected: ['newer-sandbox', 'older-sandbox'] },
  {
    format: 'json',
    flags: ['--order', 'asc'],
    expected: ['older-sandbox', 'newer-sandbox'],
  },
])(
  'prints $format rows in the requested order ($flags)',
  async ({
    format,
    flags,
    expected,
  }: {
    format: string
    flags: string[]
    expected: string[]
  }) => {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      E2B_API_URL: apiUrl,
      E2B_API_KEY: `e2b_${'0'.repeat(40)}`,
    }
    delete env.E2B_DEBUG
    const result = await runCliWithPipedStdin(
      ['sandbox', 'list', '--format', format, ...flags],
      Buffer.alloc(0),
      { timeoutMs: 10_000, env }
    )

    expect(result.status, result.stderr.toString()).toBe(0)
    const output = result.stdout.toString()
    const sandboxIds =
      format === 'json'
        ? (JSON.parse(output) as { sandboxId: string }[]).map(
            (sandbox) => sandbox.sandboxId
          )
        : output.match(/(?:older|newer)-sandbox/g)
    expect(sandboxIds).toEqual(expected)
  }
)
