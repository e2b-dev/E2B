import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const connect = vi.fn()
  const run = vi.fn()
  const ensureAuth = vi.fn(async () => ({ apiKey: 'test-api-key' }))
  const isPipedStdin = vi.fn()
  const setupSignalHandlers = vi.fn(() => () => {})

  return { connect, run, ensureAuth, isPipedStdin, setupSignalHandlers }
})

vi.mock('e2b', () => ({
  Sandbox: { connect: mocks.connect },
  CommandExitError: class extends Error {},
  NotFoundError: class extends Error {},
}))

vi.mock('../../../src/api', () => ({
  ensureAuth: mocks.ensureAuth,
}))

vi.mock('src/utils/signal', () => ({
  setupSignalHandlers: mocks.setupSignalHandlers,
}))

vi.mock(
  '../../../src/commands/sandbox/exec_helpers',
  async (importOriginal: <T>() => Promise<T>) => {
    const actual =
      await importOriginal<
        typeof import('../../../src/commands/sandbox/exec_helpers')
      >()
    return { ...actual, isPipedStdin: mocks.isPipedStdin }
  }
)

describe('sandbox exec output flushing', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()

    mocks.isPipedStdin.mockReturnValue(false)
    mocks.run.mockImplementation(async (_cmd, opts) => {
      await opts.onStdout('out')
      await opts.onStderr('err')
      return {
        pid: 1234,
        error: undefined,
        wait: vi.fn().mockResolvedValue({ exitCode: 3 }),
        kill: vi.fn().mockResolvedValue(undefined),
      }
    })
    mocks.connect.mockResolvedValue({
      commands: { run: mocks.run, supportsStdinClose: true },
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('waits for stdout and stderr to drain before exiting', async () => {
    // Hold every write callback, like a pipe whose reader hasn't caught up.
    const pending: Array<() => void> = []
    const holdWrite = ((_chunk: unknown, encOrCb?: unknown, cb?: unknown) => {
      const done = typeof encOrCb === 'function' ? encOrCb : cb
      if (typeof done === 'function') pending.push(done as () => void)
      return false
    }) as typeof process.stdout.write
    vi.spyOn(process.stdout, 'write').mockImplementation(holdWrite)
    vi.spyOn(process.stderr, 'write').mockImplementation(holdWrite)
    const exitSpy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => undefined) as never)

    const { execCommand } = await import('../../../src/commands/sandbox/exec')
    const parsed = execCommand.parseAsync(['sandbox-id', 'cat'], {
      from: 'user',
    })

    // Wait until exec either exits or starts waiting on a write callback.
    await vi.waitFor(() =>
      expect(pending.length + exitSpy.mock.calls.length).toBeGreaterThan(0)
    )
    expect(exitSpy).not.toHaveBeenCalled()

    pending.forEach((done) => done())
    await parsed

    expect(exitSpy).toHaveBeenCalledWith(3)
  })
})
