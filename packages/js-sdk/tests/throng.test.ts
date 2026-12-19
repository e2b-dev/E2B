import { expect, test, vi } from 'vitest'
import { runThrongPlan, type Sandbox } from '../src/index.js'

test('a Throng task travels over stdin and only the completed plan is returned', async () => {
  const handle = {
    sendStdin: vi.fn(),
    closeStdin: vi.fn(),
    kill: vi.fn(),
    wait: vi.fn().mockResolvedValue({
      stdout:
        '{"type":"tool","text":"internal"}\n{"type":"result","exit_code":0,"outcome":{"text":"Inspect the migration."}}\n',
    }),
  }
  const run = vi.fn().mockResolvedValue(handle)
  const sandbox = { commands: { run } } as unknown as Sandbox
  const task = '--yes\nReview $(whoami)'
  expect(await runThrongPlan(sandbox, task, { cwd: '/repo' })).toBe(
    'Inspect the migration.'
  )
  expect(run).toHaveBeenCalledWith('throng --mode plan --repo . --json -p -', {
    cwd: '/repo',
    background: true,
    stdin: true,
    timeoutMs: 180000,
  })
  expect(handle.sendStdin).toHaveBeenCalledWith(task)
  expect(handle.closeStdin).toHaveBeenCalledOnce()
})

test('a failed plan does not leak command output', async () => {
  const { CommandExitError } = await import('../src/index.js')
  const handle = {
    sendStdin: vi.fn(),
    closeStdin: vi.fn(),
    wait: vi.fn().mockRejectedValue(
      new CommandExitError({
        stdout: 'task',
        stderr: 'private',
        exitCode: 1,
        error: 'private',
      })
    ),
  }
  const run = vi.fn().mockResolvedValue(handle)
  const sandbox = { commands: { run } } as unknown as Sandbox
  await expect(
    runThrongPlan(sandbox, 'review', { cwd: '/repo', install: true })
  ).rejects.toThrow(/^Throng exited with code 1$/)
  expect(run.mock.calls[0][0]).toBe(
    'mise --no-config x aqua:Mattbusel/throng@0.5.20 -- throng --mode plan --repo . --json -p -'
  )
})
