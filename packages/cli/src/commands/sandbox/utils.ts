import { Sandbox, SandboxState } from 'e2b'
import { z } from 'zod'

import { ensureAuth } from 'src/api'
import { keyValuePairs, zodParser } from 'src/validation'
import { asBold } from '../../utils/format'

export function formatEnum(e: { [key: string]: string }) {
  return Object.values(e)
    .map((level) => asBold(level))
    .join(', ')
}

const SANDBOX_STATES = [
  'running',
  'paused',
] as const satisfies readonly SandboxState[]

/**
 * Parse a comma-separated `--state` filter, eg. `running,paused`, rejecting
 * states the API doesn't know instead of forwarding them.
 */
export const parseSandboxStates = zodParser(
  z
    .string()
    .transform((value) => value.split(',').map((state) => state.trim()))
    .pipe(
      z.array(
        z.enum(SANDBOX_STATES, {
          error: (issue) =>
            `Invalid state ${JSON.stringify(issue.input)}, expected ${SANDBOX_STATES.join(' or ')}.`,
        })
      )
    )
)

/** `--metadata` filter, eg. `key1=value1,key2=value2`. */
export const parseMetadata = zodParser(keyValuePairs)

export async function isRunning(sandboxID: string) {
  // Outside the try: a failed token refresh is not a stopped sandbox.
  const auth = await ensureAuth()
  try {
    const info = await Sandbox.getInfo(sandboxID, auth)
    return info.state === 'running'
  } catch (err) {
    console.error(`Failed to check sandbox status: ${err}`)
    return false
  }
}
