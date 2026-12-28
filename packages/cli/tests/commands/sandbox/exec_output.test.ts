import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { buffer } from 'node:stream/consumers'
import { expect, onTestFinished, test } from 'vitest'

function connectFrame(message: object, flags = 0) {
  const payload = Buffer.from(JSON.stringify(message))
  const header = Buffer.alloc(5)
  header[0] = flags
  header.writeUInt32BE(payload.length, 1)
  return Buffer.concat([header, payload])
}

test.each([
  ['stdout', 0],
  ['stderr', 7],
] as const)(
  'sandbox exec delivers all piped %s before exiting with status %i',
  async (stream: 'stdout' | 'stderr', exitCode: number) => {
    const expected = Buffer.alloc(1024 * 1024, 'x')
    const envd = createServer((_, res) => {
      // End the command immediately after a write larger than the pipe buffer.
      res.setHeader('Content-Type', 'application/connect+json')
      res.end(
        Buffer.concat([
          connectFrame({ event: { start: { pid: 1 } } }),
          connectFrame({
            event: { data: { [stream]: expected.toString('base64') } },
          }),
          connectFrame({ event: { end: { exited: true, exitCode } } }),
          connectFrame({}, 2), // Connect end-of-stream
        ])
      )
    })
    envd.listen(0, '127.0.0.1')
    await once(envd, 'listening')
    onTestFinished(() => {
      envd.close()
    })
    const { port } = envd.address() as AddressInfo
    const child = spawn(
      process.execPath,
      ['dist/index.js', 'sandbox', 'exec', 'local', 'emit'],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          E2B_API_KEY: 'test',
          E2B_DEBUG: 'true',
          E2B_SANDBOX_URL: `http://127.0.0.1:${port}`,
          NO_UPDATE_NOTIFIER: '1',
        },
        timeout: 10_000,
      }
    )

    const [[code], stdout, stderr] = await Promise.all([
      once(child, 'close'),
      buffer(child.stdout),
      buffer(child.stderr),
    ])
    const actual = stream === 'stdout' ? stdout : stderr
    expect(code).toBe(exitCode)
    expect(actual).toHaveLength(expected.length)
    expect(actual.equals(expected)).toBe(true)
  }
)
