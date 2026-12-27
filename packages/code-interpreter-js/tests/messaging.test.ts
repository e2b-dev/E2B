import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test, vi } from 'vitest'

import { Sandbox, SandboxError } from '../src'
import {
  Execution,
  OutputMessage,
  extractError,
  parseOutput,
} from '../src/messaging'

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
    })
  } finally {
    server.close()
  }
}

test('saved results identify the main result', async () => {
  const sandbox = await createSandbox()
  const fetch = vi.spyOn(globalThis, 'fetch')
  try {
    fetch.mockResolvedValueOnce(
      new Response(
        '{"type":"result","text":"display","is_main_result":false}\n' +
          '{"type":"result","text":"42","is_main_result":true}\n'
      )
    )
    const execution = await sandbox.runCode('display("display"); 42')
    const payload = JSON.parse(JSON.stringify(execution))
    expect(
      payload.results.map(
        (result: { isMainResult: boolean }) => result.isMainResult
      )
    ).toEqual([false, true])
  } finally {
    fetch.mockRestore()
  }
})

test('includes the response body in server errors', async () => {
  const error = await extractError(
    new Response('  R context failed to initialize  ', {
      status: 500,
      statusText: 'Internal Server Error',
    })
  )

  expect(error).toEqual(
    new SandboxError(
      '500 Internal Server Error: R context failed to initialize'
    )
  )
})

test('falls back to the status text for an empty body', async () => {
  const error = await extractError(
    new Response('', { status: 500, statusText: 'Internal Server Error' })
  )

  expect(error).toEqual(new SandboxError('500 Internal Server Error'))
})

test('stdout output carries the backend timestamp, not the client clock', async () => {
  const backendTimestamp = '1762095600123456789'
  const execution = new Execution()
  let received: OutputMessage | undefined

  await parseOutput(
    execution,
    `{"type":"stdout","text":"hello","timestamp":${backendTimestamp}}`,
    (msg) => {
      received = msg
    }
  )

  expect(received?.timestamp).toBe(Number(backendTimestamp))
  expect(received?.error).toBe(false)
})

test('stderr output carries the backend timestamp, not the client clock', async () => {
  const backendTimestamp = '1762095600123456789'
  const execution = new Execution()
  let received: OutputMessage | undefined

  await parseOutput(
    execution,
    `{"type":"stderr","text":"boom","timestamp":${backendTimestamp}}`,
    undefined,
    (msg) => {
      received = msg
    }
  )

  expect(received?.timestamp).toBe(Number(backendTimestamp))
  expect(received?.error).toBe(true)
})

test('backend nanosecond timestamps are rounded to the nearest representable number', async () => {
  const timestamps: number[] = []

  for (const ts of ['1762095600123456789', '1762095600123456790']) {
    await parseOutput(
      new Execution(),
      `{"type":"stdout","text":"x","timestamp":${ts}}`,
      (msg) => {
        timestamps.push(msg.timestamp)
      }
    )
  }

  expect(timestamps[0]).toBe(timestamps[1])
  const drift = BigInt(timestamps[0]) - 1762095600123456789n
  expect(drift >= -128n && drift <= 128n).toBe(true)
})
