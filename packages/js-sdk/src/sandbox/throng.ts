import { SandboxError } from '../errors'
import { CommandExitError } from './commands/commandHandle'
import type { Sandbox } from './index'

/**
 * Ask Throng to plan against a trusted checkout in a running Sandbox.
 *
 * Install Throng in the template, or explicitly set install to use mise to
 * download the pinned GitHub release on first use. The sandbox needs a
 * configured model. Repository settings can change providers or load MCP
 * servers. The model may receive code and incur charges. Plan mode is not a
 * security boundary.
 *
 * Only the final answer is returned. Task text travels over stdin.
 */
export async function runThrongPlan(
  sandbox: Sandbox,
  task: string,
  opts: { cwd: string; install?: boolean; timeoutMs?: number }
): Promise<string> {
  const prefix = opts.install
    ? 'mise --no-config x aqua:Mattbusel/throng@0.5.20 -- '
    : ''
  const handle = await sandbox.commands.run(
    prefix + 'throng --mode plan --repo . --json -p -',
    {
      cwd: opts.cwd,
      background: true,
      stdin: true,
      timeoutMs: opts.timeoutMs ?? 180_000,
    }
  )
  try {
    await handle.sendStdin(task)
    await handle.closeStdin()
  } catch (error) {
    await handle.kill().catch(() => false)
    throw error
  }
  let stdout: string
  try {
    stdout = (await handle.wait()).stdout.trimEnd()
  } catch (error) {
    if (error instanceof CommandExitError) {
      throw new SandboxError('Throng exited with code ' + error.exitCode)
    }
    throw error
  }
  let result
  try {
    result = JSON.parse(stdout.slice(stdout.lastIndexOf('\n') + 1))
  } catch {
    throw new SandboxError('Throng did not return a complete plan')
  }
  if (
    result?.type !== 'result' ||
    result.exit_code !== 0 ||
    result.outcome?.stopped ||
    typeof result.outcome?.text !== 'string' ||
    !result.outcome.text.trim()
  ) {
    throw new SandboxError('Throng did not return a complete plan')
  }
  return result.outcome.text
}
