import { expect } from 'vitest'
import { sandboxTest } from './setup'

sandboxTest(
  'stream URL preserves spaces and reserved password characters',
  async ({ sandbox }) => {
    await sandbox.stream.start()
    const authKey = 'a+b&c=# space'
    const url = new URL(sandbox.stream.getUrl({ authKey }))
    const password = url.search.match(/[?&]password=([^&]*)/)?.[1]
    expect(decodeURIComponent(password!)).toBe(authKey)
  }
)
