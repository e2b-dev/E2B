import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, expect, test } from 'vitest'

import { Sandbox } from '../src'

function envelope(flags: number, message: object) {
  const payload = Buffer.from(JSON.stringify(message))
  const header = Buffer.alloc(5)
  header[0] = flags
  header.writeUInt32BE(payload.length, 1)
  return Buffer.concat([header, payload])
}

type StartRequest = { process: { args: string[] } }
let requests: StartRequest[]
let server: Server
let sandbox: Sandbox

beforeEach(async () => {
  requests = []
  server = createServer(async (req, res) => {
    if (req.url !== '/process.Process/Start' || req.method !== 'POST') {
      res.writeHead(404).end()
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of req) {
      chunks.push(chunk as Buffer)
    }
    const body = Buffer.concat(chunks)
    if (
      body.length < 5 ||
      body[0] !== 0 ||
      body.readUInt32BE(1) !== body.length - 5
    ) {
      res.writeHead(400).end()
      return
    }
    requests.push(JSON.parse(body.subarray(5).toString()))
    const response = Buffer.concat([
      envelope(0, { event: { start: { pid: 123 } } }),
      envelope(0, { event: { end: { exited: true, exitCode: 0 } } }),
      envelope(2, {}),
    ])
    res.writeHead(200, {
      'Content-Type': 'application/connect+json',
      'Content-Length': response.length,
    })
    res.end(response)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  sandbox = await Sandbox.connect('test-sandbox-id', {
    debug: true,
    apiKey: 'test-api-key',
    sandboxUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    httpVersion: '1.1',
  })
})

afterEach(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve()))
  )
})

test.each([
  ['/tmp/report final; draft.pdf', "xdg-open '/tmp/report final; draft.pdf'"],
  ["/tmp/it's a report.pdf", `xdg-open '/tmp/it'"'"'s a report.pdf'`],
])(
  'open preserves paths with spaces and shell metacharacters: %s',
  async (path, expected) => {
    await sandbox.open(path)
    expect(requests).toHaveLength(1)
    expect(requests[0].process.args.at(-1)).toBe(expected)
  }
)

test('launch preserves application names and URIs with spaces', async () => {
  await sandbox.launch('my app; draft', "file:///tmp/it's a video.mp4")
  expect(requests).toHaveLength(1)
  expect(requests[0].process.args.at(-1)).toBe(
    `gtk-launch 'my app; draft' 'file:///tmp/it'"'"'s a video.mp4'`
  )
})

test('launch omits an unsupplied URI', async () => {
  await sandbox.launch('vlc')
  expect(requests).toHaveLength(1)
  expect(requests[0].process.args.at(-1)?.trimEnd()).toBe('gtk-launch vlc')
})
