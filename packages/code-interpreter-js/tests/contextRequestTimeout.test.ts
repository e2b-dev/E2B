import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, test, vi } from 'vitest'
import { Sandbox } from '../src'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function createSandbox() {
  const server = createServer((_request, response) => {
    response.writeHead(201, { 'Content-Type': 'application/json' })
    response.end(
      JSON.stringify({
        sandboxID: 'test-sandbox',
        templateID: 'code-interpreter-v1',
        envdVersion: '0.2.4',
      })
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const port = (server.address() as AddressInfo).port
    return await Sandbox.create({
      apiKey: 'e2b_' + 'a'.repeat(40),
      apiUrl: `http://127.0.0.1:${port}`,
      requestTimeoutMs: 60_000,
    })
  } finally {
    server.close()
  }
}

const cases = [
  {
    behavior: 'disables the timeout at zero',
    requestTimeoutMs: 0,
    expected: undefined,
  },
  {
    behavior: 'honors a positive override',
    requestTimeoutMs: 2500,
    expected: 2500,
  },
  {
    behavior: 'uses the configured timeout by default',
    requestTimeoutMs: undefined,
    expected: 60_000,
  },
]

test.each(cases)(
  'createCodeContext $behavior',
  async ({ requestTimeoutMs, expected }) => {
    const sandbox = await createSandbox()
    vi.spyOn(globalThis, 'fetch')
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ id: 'ctx', language: 'python' })
    )
    await sandbox.createCodeContext({ requestTimeoutMs })
    expect(timeout.mock.calls).toEqual(expected ? [[expected]] : [])
  }
)

test.each(cases)(
  'runCode $behavior',
  async ({ requestTimeoutMs, expected }) => {
    const sandbox = await createSandbox()
    vi.spyOn(globalThis, 'fetch')
    vi.useFakeTimers()
    vi.mocked(fetch).mockImplementationOnce(async (_url, options) => {
      await vi.advanceTimersByTimeAsync((expected ?? 60_000) - 1)
      expect(options?.signal?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(options?.signal?.aborted).toBe(expected !== undefined)
      return new Response(
        '{"type":"number_of_executions","execution_count":1}\n'
      )
    })
    await sandbox.runCode('1', { requestTimeoutMs })
  }
)
