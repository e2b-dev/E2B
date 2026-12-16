import { CommandExitError } from 'e2b'
import { expect } from 'vitest'
import { Sandbox } from '../src'
import { isDebug, sandboxTest } from './setup'

const STREAM_PORT = 6080

function expectStreamUrl(url: string, sandboxId: string) {
  expect(url.startsWith(`https://${STREAM_PORT}-${sandboxId}.`)).toBe(true)
  expect(url.endsWith('/vnc.html?autoconnect=true&resize=scale')).toBe(true)
}

sandboxTest.skipIf(isDebug)(
  'connected sandbox starts a stream',
  async ({ sandbox }) => {
    const connected = await Sandbox.connect(sandbox.sandboxId)

    await connected.stream.start()

    expectStreamUrl(connected.stream.getUrl(), sandbox.sandboxId)
  }
)

sandboxTest.skipIf(isDebug)(
  'forked sandbox starts a stream',
  async ({ sandbox }) => {
    const [fork] = await sandbox.fork()
    try {
      expect(fork).toBeInstanceOf(Sandbox)
      if (!(fork instanceof Sandbox)) return

      await fork.stream.start()

      expectStreamUrl(fork.stream.getUrl(), fork.sandboxId)
    } finally {
      if (fork instanceof Sandbox) {
        await fork.kill()
      }
    }
  }
)

sandboxTest.skipIf(isDebug)(
  'connected sandbox stops a stream started elsewhere',
  async ({ sandbox }) => {
    await sandbox.stream.start()
    const connected = await Sandbox.connect(sandbox.sandboxId)

    await connected.stream.stop()

    // Nothing serves the stream any more: grep finds no listener and exits 1.
    await expect(
      connected.commands.run(`netstat -tuln | grep ":${STREAM_PORT} "`)
    ).rejects.toBeInstanceOf(CommandExitError)
  }
)
