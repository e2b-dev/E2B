import * as fs from 'fs'
import * as commander from '@commander-js/extra-typings'

const SHELL_SAFE_RE = /^[A-Za-z0-9_@%+=:,./-]+$/

export const shellQuote = (arg: string): string => {
  if (arg === '') {
    return "''"
  }
  if (SHELL_SAFE_RE.test(arg)) {
    return arg
  }
  const q = "'\"'\"'"
  return `'${arg.replace(/'/g, q)}'`
}

export const buildCommand = (commandParts: string[]): string => {
  // `--` only separates e2b options from the command, it is not part of it.
  const parts = commandParts[0] === '--' ? commandParts.slice(1) : commandParts

  if (parts.length === 0) {
    throw new commander.InvalidArgumentError('missing command to execute')
  }

  if (parts.length === 1) {
    return parts[0]
  }

  return parts.map(shellQuote).join(' ')
}

type StatLike = {
  mode?: number
  isFIFO?: () => boolean
  isFile?: () => boolean
  isSocket?: () => boolean
  isCharacterDevice?: () => boolean
}
type FsLike = { fstatSync: (fd: number) => StatLike }

export const isPipedStdin = (fd = 0, fsModule: FsLike = fs as FsLike) => {
  try {
    const stdinStats = fsModule.fstatSync(fd)
    // Treat any non-interactive stdin as "piped": FIFO pipes and file redirection (`< file`).
    // Keep this conservative so normal terminal stdin doesn't get eagerly drained.
    if (stdinStats.isCharacterDevice?.()) {
      return false
    }
    if (
      stdinStats.isFIFO?.() ||
      stdinStats.isFile?.() ||
      stdinStats.isSocket?.()
    ) {
      return true
    }
    // Node's Stats.isFIFO() always returns false on Windows even for pipes,
    // while the raw mode bits still carry S_IFIFO.
    return (
      stdinStats.mode !== undefined &&
      (stdinStats.mode & fs.constants.S_IFMT) === fs.constants.S_IFIFO
    )
  } catch {
    return false
  }
}

type StdinChunk = Uint8Array | Buffer | string

const chunkBytesBySize = (data: Uint8Array, maxBytes: number): Uint8Array[] => {
  if (maxBytes <= 0) {
    throw new Error('maxBytes must be greater than 0')
  }

  const chunks: Uint8Array[] = []
  for (let offset = 0; offset < data.length; offset += maxBytes) {
    chunks.push(data.subarray(offset, offset + maxBytes))
  }
  return chunks
}

export async function streamStdinChunks(
  stream: NodeJS.ReadableStream,
  onChunk: (chunk: Uint8Array) => Promise<void | boolean> | void | boolean,
  maxBytes: number
): Promise<void> {
  if (maxBytes <= 0) {
    throw new Error('maxBytes must be greater than 0')
  }

  for await (const rawChunk of stream as AsyncIterable<StdinChunk>) {
    const chunk =
      typeof rawChunk === 'string'
        ? Buffer.from(rawChunk)
        : Buffer.from(rawChunk)

    if (chunk.byteLength === 0) {
      continue
    }

    const pieces = chunkBytesBySize(chunk, maxBytes)
    for (const piece of pieces) {
      const shouldContinue = await onChunk(piece)
      if (shouldContinue === false) {
        return
      }
    }
  }
}
