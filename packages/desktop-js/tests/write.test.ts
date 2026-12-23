import { afterEach, expect, test, vi } from 'vitest'

import { Sandbox } from '../src'

afterEach(() => {
  vi.restoreAllMocks()
})

function desktopWithCommands(run: ReturnType<typeof vi.fn>) {
  const sandbox = Object.create(Sandbox.prototype) as Sandbox
  Object.defineProperty(sandbox, 'commands', { value: { run } })
  return sandbox
}

test('write chunks text by code point without splitting surrogate pairs', async () => {
  const run = vi.fn().mockResolvedValue({ exitCode: 0 })
  const sandbox = desktopWithCommands(run)

  await sandbox.write('a😀b', { chunkSize: 2, delayInMs: 0 })

  expect(run.mock.calls.map(([command]) => command)).toEqual([
    "xdotool type --delay 0 -- 'a😀'",
    'xdotool type --delay 0 -- b',
  ])
})

test.each([0, -1, 1.5, Number.NaN])(
  'write rejects invalid chunkSize %s before running commands',
  async (chunkSize) => {
    const run = vi.fn().mockResolvedValue({ exitCode: 0 })
    const sandbox = desktopWithCommands(run)

    await expect(
      sandbox.write('text', { chunkSize, delayInMs: 0 })
    ).rejects.toThrow('chunkSize must be a positive integer')
    expect(run).not.toHaveBeenCalled()
  }
)
