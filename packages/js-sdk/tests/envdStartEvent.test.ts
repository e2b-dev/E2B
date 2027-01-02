import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { Sandbox } from '../src'

// Connect end-of-stream envelope (flag 2, body `{}`) with no message before it.
const EMPTY_STREAM = Buffer.from([2, 0, 0, 0, 2, 0x7b, 0x7d])

let server: Server
let sandbox: Sandbox

beforeAll(async () => {
  server = createServer((req, res) => {
    req.resume()
    res.writeHead(200, { 'Content-Type': 'application/connect+json' })
    res.end(EMPTY_STREAM)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  sandbox = new Sandbox({
    sandboxId: 'sbx-test',
    envdVersion: '0.6.0',
    sandboxUrl: `http://127.0.0.1:${port}`,
  })
})

afterAll(() => {
  server.closeAllConnections()
  server.close()
})

test('commands.run reports a missing start event when the stream is empty', async () => {
  await expect(sandbox.commands.run('true')).rejects.toThrow(
    'Expected start event'
  )
})

test('files.watchDir reports a missing start event when the stream is empty', async () => {
  await expect(sandbox.files.watchDir('/', () => {})).rejects.toThrow(
    'Expected start event'
  )
})
