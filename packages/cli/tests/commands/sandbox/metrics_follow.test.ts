import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Sandbox } from 'e2b'

vi.mock('../../../src/api', () => ({
  ensureAuth: async () => ({ apiKey: 'test' }),
}))
vi.mock('../../../src/utils/wait', () => ({ wait: async () => {} }))

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => vi.restoreAllMocks())

test('metrics --follow stops after the sandbox pauses', async () => {
  let polls = 0
  const metrics = vi
    .spyOn(Sandbox, 'getMetrics')
    .mockImplementation(async () => {
      polls++
      if (polls > 5) throw new Error('continued polling after pause')
      return []
    })
  const info = vi.spyOn(Sandbox, 'getInfo').mockImplementation(
    async () =>
      ({
        state: polls < 2 ? 'running' : 'paused',
      }) as never
  )

  const { metricsCommand } =
    await import('../../../src/commands/sandbox/metrics')
  await metricsCommand.parseAsync(['sbx-1', '--follow'], { from: 'user' })

  expect(metrics).toHaveBeenCalledTimes(2)
  expect(info).toHaveBeenCalledTimes(2)
  expect(vi.mocked(console.log)).toHaveBeenCalledWith(
    expect.stringContaining('closed')
  )
})

test('metrics --follow reports a failed status probe', async () => {
  let polls = 0
  vi.spyOn(Sandbox, 'getMetrics').mockImplementation(async () => {
    if (++polls > 5) throw new Error('continued polling after probe failure')
    return []
  })
  vi.spyOn(Sandbox, 'getInfo')
    .mockResolvedValueOnce({ state: 'running' } as never)
    .mockRejectedValueOnce(new Error('network down'))
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('exit 1')
  })

  const { metricsCommand } =
    await import('../../../src/commands/sandbox/metrics')
  await expect(
    metricsCommand.parseAsync(['sbx-1', '--follow'], { from: 'user' })
  ).rejects.toThrow('exit 1')
  expect(exit).toHaveBeenCalledWith(1)
  expect(vi.mocked(console.error)).toHaveBeenCalledWith(
    expect.objectContaining({ message: 'network down' })
  )
})

test('metrics --follow stops when the sandbox is not found', async () => {
  const { SandboxNotFoundError } = await import('e2b')
  vi.spyOn(Sandbox, 'getMetrics').mockResolvedValue([])
  const info = vi
    .spyOn(Sandbox, 'getInfo')
    .mockRejectedValue(new SandboxNotFoundError('sbx-1 not found'))

  const { metricsCommand } =
    await import('../../../src/commands/sandbox/metrics')
  await metricsCommand.parseAsync(['sbx-1', '--follow'], { from: 'user' })

  expect(info).toHaveBeenCalledTimes(1)
  expect(vi.mocked(console.log)).toHaveBeenCalledWith(
    expect.stringContaining('not found')
  )
})

test('metrics --follow stops when fetching metrics finds a deleted sandbox', async () => {
  const { SandboxNotFoundError } = await import('e2b')
  vi.spyOn(Sandbox, 'getMetrics')
    .mockResolvedValueOnce([])
    .mockRejectedValueOnce(new SandboxNotFoundError('sbx-1 not found'))
  const info = vi.spyOn(Sandbox, 'getInfo')
  info.mockResolvedValue({ state: 'running' } as never)

  const { metricsCommand } =
    await import('../../../src/commands/sandbox/metrics')
  await metricsCommand.parseAsync(['sbx-1', '--follow'], { from: 'user' })

  expect(info).toHaveBeenCalledTimes(1)
  expect(vi.mocked(console.log)).toHaveBeenCalledWith(
    expect.stringContaining('closed')
  )
})

test('metrics keeps the existing error for an ID missing on the first poll', async () => {
  const { SandboxNotFoundError } = await import('e2b')
  vi.spyOn(Sandbox, 'getMetrics').mockRejectedValue(
    new SandboxNotFoundError('sbx-1 not found')
  )
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('exit 1')
  })

  const { metricsCommand } =
    await import('../../../src/commands/sandbox/metrics')
  await expect(
    metricsCommand.parseAsync(['sbx-1'], { from: 'user' })
  ).rejects.toThrow('exit 1')
  expect(exit).toHaveBeenCalledWith(1)
})
