import { expect, test, vi } from 'vitest'
import { Sandbox } from '../src'

test('a failed drag releases the mouse button', async () => {
  const failure = new Error('Could not move mouse')
  const run = vi
    .fn()
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({})
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce({})
  const sandbox = Object.create(Sandbox.prototype) as Sandbox
  Object.defineProperty(sandbox, 'commands', { value: { run } })
  await expect(sandbox.drag([10, 20], [30, 40])).rejects.toBe(failure)
  expect(run).toHaveBeenLastCalledWith('xdotool mouseup 1')
})

test('a successful drag releases the mouse button', async () => {
  const run = vi.fn().mockResolvedValue({})
  const sandbox = Object.create(Sandbox.prototype) as Sandbox
  Object.defineProperty(sandbox, 'commands', { value: { run } })
  await sandbox.drag([10, 20], [30, 40])
  expect(run.mock.calls.map(([command]) => command)).toEqual([
    'xdotool mousemove 10 20',
    'xdotool mousedown 1',
    'xdotool mousemove 30 40',
    'xdotool mouseup 1',
  ])
})
