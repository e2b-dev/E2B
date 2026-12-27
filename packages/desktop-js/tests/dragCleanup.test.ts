import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from 'vitest'
import { CommandExitError } from 'e2b'
import { Sandbox } from '../src'

function frame(payload: object, flags = 0) {
  const data = Buffer.from(JSON.stringify(payload))
  const header = Buffer.alloc(5)
  header[0] = flags
  header.writeUInt32BE(data.length, 1)
  return Buffer.concat([header, data])
}

test('a failed drag releases the mouse button', async () => {
  const commands: string[] = []
  const server = createServer(async (request, response) => {
    const path = request.url
    if (path === '/v2/sandboxes') {
      response.writeHead(201, { 'Content-Type': 'application/json' })
      response.end(
        JSON.stringify({
          sandboxID: 'test-sandbox',
          templateID: 'desktop',
          envdVersion: '0.2.4',
        })
      )
      return
    }
    if (path !== '/process.Process/Start') {
      response.writeHead(404).end()
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    const command = JSON.parse(body.subarray(5).toString()).process.args.at(-1)
    commands.push(command)
    const exitCode = command === 'xdotool mousemove 30 40' ? 1 : 0
    const frames = Buffer.concat([
      frame({ event: { start: { pid: commands.length } } }),
      frame({ event: { end: { exited: true, exitCode } } }),
      frame({}, 2),
    ])
    response.writeHead(200, { 'Content-Type': 'application/connect+json' })
    response.end(frames)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const sandbox = await Sandbox.create({
      apiKey: 'e2b_' + 'a'.repeat(40),
      apiUrl: url,
      sandboxUrl: url,
    })
    const drag = sandbox.drag([10, 20], [30, 40])
    await expect(drag).rejects.toBeInstanceOf(CommandExitError)
    await expect(drag).rejects.toMatchObject({ exitCode: 1 })
    expect(commands.slice(-3)).toEqual([
      'xdotool mousedown 1',
      'xdotool mousemove 30 40',
      'xdotool mouseup 1',
    ])
  } finally {
    server.close()
  }
})
