import * as e2b from 'e2b'

function getStdoutSize() {
  return {
    cols: process.stdout.columns,
    rows: process.stdout.rows,
  }
}

export interface TerminalOpts {
  user?: e2b.Username
  cwd?: string
  envs?: Record<string, string>
}

export async function spawnConnectedTerminal(
  sandbox: e2b.Sandbox,
  opts: TerminalOpts = {}
) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error(
      'e2b sandbox connect requires an interactive terminal with TTY stdin and stdout.'
    )
  }

  let closed = false
  let rawModeEnabled = false
  let input: Awaited<ReturnType<e2b.Sandbox['pty']['streamInput']>> | undefined
  let removeListeners = () => {}

  try {
    process.stdin.setRawMode(true)
    rawModeEnabled = true
    process.stdout.setEncoding('utf-8')

    const terminalSession = await sandbox.pty.create({
      onData: (data) => {
        process.stdout.write(data)
      },
      ...getStdoutSize(),
      timeoutMs: 0,
      ...(opts.user !== undefined ? { user: opts.user } : {}),
      ...(opts.cwd !== undefined ? { cwd: opts.cwd } : {}),
      ...(opts.envs !== undefined ? { envs: opts.envs } : {}),
    })

    const openInput = () =>
      sandbox.pty.streamInput(terminalSession.pid, { timeoutMs: 0 })
    input = openInput()
    let inputErrorReported = false

    const resizeListener = () => {
      sandbox.pty
        .resize(terminalSession.pid, getStdoutSize())
        .catch((err: unknown) => {
          if (!closed) {
            console.error('Error resizing terminal:', err)
          }
        })
    }
    const sendInput = (data: Buffer, retried = false): void => {
      const handle = input
      if (!handle) return
      handle.send(data).then(
        () => {
          inputErrorReported = false
        },
        (err) => {
          if (closed) return
          if (input === handle) input = openInput()
          if (!retried) return sendInput(data, true)
          if (inputErrorReported) {
            return
          }
          inputErrorReported = true
          console.error('Error sending input:', err)
        }
      )
    }
    const stdinListener = (data: Buffer) => sendInput(data)
    process.stdout.on('resize', resizeListener)
    process.stdin.on('data', stdinListener)
    removeListeners = () => {
      process.stdout.off('resize', resizeListener)
      process.stdin.off('data', stdinListener)
    }

    // Wait for terminal session to finish
    await terminalSession.wait()
  } catch (err: any) {
    if (err instanceof e2b.CommandExitError) {
      if (err.exitCode === -1 && err.error === 'signal: killed') {
        return
      }
      if (err.exitCode === 130) {
        console.warn('Terminal session was killed by user')
        return
      }
    }
    throw err
  } finally {
    // Cleanup
    closed = true
    removeListeners()
    if (rawModeEnabled) {
      process.stdin.setRawMode(false)
    }
    if (input) {
      process.stdout.write('\n')
      await input.close().catch(() => {})
    }
  }
}
