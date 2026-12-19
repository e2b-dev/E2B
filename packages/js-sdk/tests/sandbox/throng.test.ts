import { Code, ConnectError, createRouterTransport } from '@connectrpc/connect'
import { expect, test } from 'vitest'
import { ConnectionConfig } from '../../src/connectionConfig'
import { EnvdApiClient } from '../../src/envd/api'
import { Process } from '../../src/envd/process/process_pb'
import { Commands } from '../../src/sandbox/commands'

test.each([
  'plan',
  'install',
  'exit',
  'early',
  'missing',
  'stopped',
  'interrupt_input',
  'interrupt_wait',
])('Throng plan %s', async (scenario) => {
  const task = '--yes\nReview $(whoami)'
  const wire: Record<string, unknown> = {}
  const transport = createRouterTransport((router) => {
    router.service(Process, {
      async *start(request) {
        wire.command = request.process?.args.at(-1)
        wire.cwd = request.process?.cwd
        yield {
          event: { event: { case: 'start' as const, value: { pid: 42 } } },
        }
        if (scenario === 'interrupt_wait')
          throw new ConnectError('interrupted', Code.Canceled)
        const line = JSON.stringify({
          type: 'result',
          exit_code: 0,
          outcome: {
            text: 'Inspect the migration.',
            stopped: scenario === 'stopped',
          },
        })
        const stdout = new TextEncoder().encode(
          '{"type":"tool"}\n' + line + '\n'
        )
        yield {
          event: {
            event: {
              case: 'data' as const,
              value: { output: { case: 'stdout' as const, value: stdout } },
            },
          },
        }
        const exitCode = ['early', 'exit'].includes(scenario) ? 2 : 0
        yield {
          event: {
            event: {
              case: 'end' as const,
              value: { exitCode, exited: true, status: 'finished' },
            },
          },
        }
      },
      sendInput(request) {
        wire.input = request.input?.input.value
        if (['early', 'missing'].includes(scenario))
          throw new ConnectError('process gone', Code.NotFound)
        if (scenario === 'interrupt_input')
          throw new ConnectError('interrupted', Code.Canceled)
        return {}
      },
      closeStdin() {
        wire.closed = true
        return {}
      },
      sendSignal(request) {
        wire.killed = request.process?.selector.value
        return {}
      },
    })
  })
  const config = new ConnectionConfig()
  const commands = new Commands(
    transport,
    new EnvdApiClient(config, { version: '0.5.2' }),
    config,
    transport
  )
  const plan = commands.runThrongPlan(task, '/repo', {
    install: scenario === 'install',
    timeoutMs: 120000,
    requestTimeoutMs: 8000,
  })
  if (scenario.startsWith('interrupt')) {
    await expect(plan).rejects.toThrow()
    expect(wire.killed).toBe(42)
    expect(Boolean(wire.closed)).toBe(scenario === 'interrupt_wait')
  } else if (scenario === 'missing') {
    await expect(plan).rejects.toThrow(/process gone/)
    expect(wire.killed).toBeUndefined()
  } else if (['early', 'exit'].includes(scenario)) {
    await expect(plan).rejects.toThrow(/^Throng exited with code 2$/)
    expect(wire.killed).toBeUndefined()
  } else if (scenario === 'stopped') {
    await expect(plan).rejects.toThrow(/complete plan/)
    expect(wire.killed).toBeUndefined()
  } else {
    await expect(plan).resolves.toBe('Inspect the migration.')
    const prefix =
      scenario === 'install'
        ? 'mise --no-config x aqua:Mattbusel/throng@0.5.20 -- '
        : ''
    expect(wire).toEqual({
      command: prefix + 'throng --mode plan --repo . --json -p -',
      cwd: '/repo',
      input: new TextEncoder().encode(task),
      closed: true,
    })
  }
})
