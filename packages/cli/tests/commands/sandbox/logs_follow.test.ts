import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const getInfo = vi.fn()
  const apiGet = vi.fn()
  const ensureAuth = vi.fn(async () => ({ apiKey: 'test-api-key' }))
  const apiClient = vi.fn(async () => ({
    api: {
      GET: apiGet,
    },
  }))

  return {
    getInfo,
    apiGet,
    ensureAuth,
    apiClient,
  }
})

vi.mock('e2b', () => ({
  Sandbox: {
    getInfo: mocks.getInfo,
  },
}))

vi.mock('../../../src/api', () => ({
  apiClient: mocks.apiClient,
  connectionConfig: {
    getSignal: () => new AbortController().signal,
  },
  ensureAuth: mocks.ensureAuth,
}))

describe('sandbox logs --follow', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  test('stops without duplicate status polls or dangling background timers', async () => {
    const logLine = (message: string) =>
      JSON.stringify({
        level: 'info',
        logger: 'envd',
        message,
      })

    mocks.apiGet
      .mockResolvedValueOnce({
        data: {
          logs: [{ timestamp: '2026-01-01T00:00:00Z', line: logLine('first') }],
        },
      })
      .mockResolvedValueOnce({
        data: {
          logs: [
            { timestamp: '2026-01-01T00:00:01Z', line: logLine('second') },
          ],
        },
      })

    // Sandbox is running on the first follow poll, then paused on the second.
    mocks.getInfo
      .mockResolvedValueOnce({ state: 'running' })
      .mockResolvedValueOnce({ state: 'paused' })

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const writeSpy = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true)
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')

    const { logsCommand } = await import('../../../src/commands/sandbox/logs')

    const runPromise = logsCommand.parseAsync([
      'node',
      'e2b',
      'sbx-123',
      '--follow',
    ])
    await vi.advanceTimersByTimeAsync(400)
    await runPromise

    expect(mocks.getInfo).toHaveBeenCalledTimes(2)
    expect(
      setTimeoutSpy.mock.calls.map(
        (args: Parameters<typeof setTimeout>) => args[1]
      )
    ).toEqual([400])
    expect(vi.getTimerCount()).toBe(0)

    const output = logSpy.mock.calls
      .map((args: unknown[]) => args.join(' '))
      .join('\n')
    expect(output).toContain('Stopped printing logs')
    expect(output).toContain('closed')
    expect(writeSpy).toHaveBeenCalled()
  })

  test('reports not found when sandbox is already stopped with no logs', async () => {
    mocks.apiGet.mockResolvedValueOnce({
      data: { logs: [] },
    })
    mocks.getInfo.mockResolvedValueOnce({ state: 'paused' })

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

    const { logsCommand } = await import('../../../src/commands/sandbox/logs')

    await logsCommand.parseAsync(['node', 'e2b', 'sbx-missing', '--follow'])

    expect(mocks.getInfo).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)

    const output = logSpy.mock.calls
      .map((args: unknown[]) => args.join(' '))
      .join('\n')
    expect(output).toContain('Stopped printing logs')
    expect(output).toContain('not found')
  })

  test('does not poll sandbox status when --follow is not enabled', async () => {
    mocks.apiGet.mockResolvedValueOnce({
      data: {
        logs: [
          {
            timestamp: '2026-01-01T00:00:00Z',
            line: JSON.stringify({
              level: 'info',
              logger: 'envd',
              message: 'hello',
            }),
          },
        ],
      },
    })

    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)

    const { logsCommand } = await import('../../../src/commands/sandbox/logs')

    await logsCommand.parseAsync(['node', 'e2b', 'sbx-123'])

    expect(mocks.getInfo).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})
