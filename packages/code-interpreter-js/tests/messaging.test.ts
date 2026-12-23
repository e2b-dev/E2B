import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { expect, test } from 'vitest'

import { Sandbox, SandboxError } from '../src'
import type { OutputMessage, RunCodeOpts } from '../src'

type BackendResponse = {
  status?: number
  statusText?: string
  body: string
}

// Execution and parseOutput are not exported from the package entry point,
// only their types are, so these tests drive the public Sandbox.runCode
// instead. A local HTTP server stands in for the sandbox backend and serves
// the same newline delimited JSON that runCode consumes in production.
// Constructing a Sandbox makes no network requests, and the sandboxUrl
// option points its Jupyter URL at the local server, the same seam
// sandboxUrl.test.ts already relies on.
async function runCodeAgainstLocalBackend(
  response: BackendResponse,
  opts?: RunCodeOpts
) {
  const server = createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      if (req.method !== 'POST' || req.url !== '/execute') {
        res.writeHead(404, { Connection: 'close' })
        res.end('not found')
        return
      }

      if (response.statusText) {
        res.statusMessage = response.statusText
      }
      res.writeHead(response.status ?? 200, {
        'Content-Type': 'application/x-ndjson',
        Connection: 'close',
      })
      res.end(response.body)
    })
  })

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })

  try {
    const { port } = server.address() as AddressInfo
    const SandboxClass = Sandbox as unknown as new (opts: object) => Sandbox
    const sandbox = new SandboxClass({
      sandboxId: 'test-sandbox-id',
      envdVersion: '0.2.0',
      sandboxUrl: `http://127.0.0.1:${port}`,
    })

    return await sandbox.runCode('print("hello")', opts)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
  }
}

test('includes the response body in server errors', async () => {
  await expect(
    runCodeAgainstLocalBackend({
      status: 500,
      statusText: 'Internal Server Error',
      body: '  R context failed to initialize  ',
    })
  ).rejects.toEqual(
    new SandboxError(
      '500 Internal Server Error: R context failed to initialize'
    )
  )
})

test('falls back to the status text for an empty body', async () => {
  await expect(
    runCodeAgainstLocalBackend({
      status: 500,
      statusText: 'Internal Server Error',
      body: '',
    })
  ).rejects.toEqual(new SandboxError('500 Internal Server Error'))
})

test('stdout output carries the backend timestamp, not the client clock', async () => {
  const backendTimestamp = '1762095600123456789'
  let received: OutputMessage | undefined

  const execution = await runCodeAgainstLocalBackend(
    {
      body: `{"type":"stdout","text":"hello","timestamp":${backendTimestamp}}\n`,
    },
    {
      onStdout: (msg) => {
        received = msg
      },
    }
  )

  expect(received?.timestamp).toBe(Number(backendTimestamp))
  expect(received?.error).toBe(false)
  expect(execution.logs.stdout).toEqual(['hello'])
})

test('stderr output carries the backend timestamp, not the client clock', async () => {
  const backendTimestamp = '1762095600123456789'
  let received: OutputMessage | undefined

  const execution = await runCodeAgainstLocalBackend(
    {
      body: `{"type":"stderr","text":"boom","timestamp":${backendTimestamp}}\n`,
    },
    {
      onStderr: (msg) => {
        received = msg
      },
    }
  )

  expect(received?.timestamp).toBe(Number(backendTimestamp))
  expect(received?.error).toBe(true)
  expect(execution.logs.stderr).toEqual(['boom'])
})

test('backend nanosecond timestamps are rounded to the nearest representable number', async () => {
  const timestamps: number[] = []
  const body = ['1762095600123456789', '1762095600123456790']
    .map((ts) => `{"type":"stdout","text":"x","timestamp":${ts}}`)
    .join('\n')

  await runCodeAgainstLocalBackend(
    { body: `${body}\n` },
    {
      onStdout: (msg) => {
        timestamps.push(msg.timestamp)
      },
    }
  )

  expect(timestamps).toHaveLength(2)
  expect(timestamps[0]).toBe(timestamps[1])
  const drift = BigInt(timestamps[0]) - 1762095600123456789n
  expect(drift >= -128n && drift <= 128n).toBe(true)
})

test('result data is preserved in execution JSON', async () => {
  const data = { columns: ['answer'], rows: [[42]] }

  const execution = await runCodeAgainstLocalBackend({
    body: `${JSON.stringify({
      type: 'result',
      text: 'table',
      data,
      is_main_result: true,
    })}\n`,
  })

  const serialized = JSON.parse(JSON.stringify(execution))
  expect(serialized.results[0].data).toEqual(data)
})

test('empty result data is preserved in execution JSON', async () => {
  const execution = await runCodeAgainstLocalBackend({
    body: `${JSON.stringify({
      type: 'result',
      text: 'table',
      data: {},
      is_main_result: true,
    })}\n`,
  })

  const serialized = JSON.parse(JSON.stringify(execution))
  expect(serialized.results[0].data).toEqual({})
})

test('absent result data stays absent in execution JSON', async () => {
  const execution = await runCodeAgainstLocalBackend({
    body: `${JSON.stringify({
      type: 'result',
      text: 'table',
      is_main_result: true,
    })}\n`,
  })

  const serialized = JSON.parse(JSON.stringify(execution))
  expect(serialized.results[0]).not.toHaveProperty('data')
})
