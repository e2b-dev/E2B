import { TemplateError } from '../errors'

function isWindowsPlatform(): boolean {
  return globalThis.process?.platform === 'win32'
}

function isSep(ch: string, win32: boolean): boolean {
  return ch === '/' || (win32 && ch === '\\')
}

function isDriveLetter(ch: string): boolean {
  const code = ch.charCodeAt(0)
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
}

/**
 * Pure-JS equivalent of `path.isAbsolute`, supporting both POSIX and Win32
 * semantics without importing `node:path`.
 */
export function isAbsolutePath(
  p: string,
  win32: boolean = isWindowsPlatform()
): boolean {
  if (p.length === 0) {
    return false
  }
  if (isSep(p[0], win32)) {
    return true
  }
  if (win32 && p.length >= 3 && isDriveLetter(p[0]) && p[1] === ':') {
    return isSep(p[2], true)
  }
  return false
}

interface ParsedRoot {
  device: string
  isAbs: boolean
  rest: string
}

function splitRoot(p: string, win32: boolean): ParsedRoot {
  if (!win32) {
    if (p.startsWith('/')) {
      return { device: '', isAbs: true, rest: p.slice(1) }
    }
    return { device: '', isAbs: false, rest: p }
  }

  // UNC path: \\server\share or //server/share
  if (p.length >= 2 && isSep(p[0], true) && isSep(p[1], true)) {
    let i = 2
    while (i < p.length && isSep(p[i], true)) i++
    const hostStart = i
    while (i < p.length && !isSep(p[i], true)) i++
    const host = p.slice(hostStart, i)
    if (host.length > 0 && i < p.length) {
      while (i < p.length && isSep(p[i], true)) i++
      const shareStart = i
      while (i < p.length && !isSep(p[i], true)) i++
      const share = p.slice(shareStart, i)
      if (share.length > 0) {
        return {
          device: `\\\\${host}\\${share}`,
          isAbs: true,
          rest: p.slice(i),
        }
      }
    }
    return { device: '\\\\', isAbs: true, rest: p.slice(2) }
  }

  // Drive prefix: C:\..., C:/..., or drive-relative C:foo
  if (p.length >= 2 && isDriveLetter(p[0]) && p[1] === ':') {
    const isAbs = p.length >= 3 && isSep(p[2], true)
    return {
      device: p.slice(0, 2),
      isAbs,
      rest: p.slice(isAbs ? 3 : 2),
    }
  }

  if (p.length >= 1 && isSep(p[0], true)) {
    return { device: '', isAbs: true, rest: p.slice(1) }
  }

  return { device: '', isAbs: false, rest: p }
}

function splitSegments(rest: string, win32: boolean): string[] {
  return rest.split(win32 ? /[\\/]+/ : /\/+/)
}

/**
 * Pure-JS equivalent of `path.normalize`, supporting both POSIX and Win32
 * semantics without importing `node:path`.
 */
export function normalizePath(
  p: string,
  win32: boolean = isWindowsPlatform()
): string {
  if (p.length === 0) {
    return '.'
  }

  const sep = win32 ? '\\' : '/'
  const { device, isAbs, rest } = splitRoot(p, win32)
  const segments = splitSegments(rest, win32)
  const stack: string[] = []

  for (const segment of segments) {
    if (segment === '' || segment === '.') {
      continue
    }
    if (segment === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') {
        stack.pop()
      } else if (!isAbs) {
        stack.push('..')
      }
    } else {
      stack.push(segment)
    }
  }

  const root = isAbs ? `${device}${sep}` : device
  const body = stack.join(sep)
  if (root === '' && body === '') {
    return '.'
  }
  return root + body
}

/**
 * Pure-JS equivalent of `path.dirname`, supporting both POSIX and Win32
 * semantics without importing `node:path`.
 */
export function dirname(
  p: string,
  win32: boolean = isWindowsPlatform()
): string {
  if (p.length === 0) {
    return '.'
  }

  const sep = win32 ? '\\' : '/'
  const { device, isAbs, rest } = splitRoot(p, win32)

  // Trim trailing separators from rest.
  let end = rest.length
  while (end > 0 && isSep(rest[end - 1], win32)) {
    end--
  }

  if (end === 0) {
    if (isAbs) {
      return `${device}${sep}`
    }
    return device || '.'
  }

  // Find the last separator before the trimmed end.
  let lastSep = -1
  for (let i = end - 1; i >= 0; i--) {
    if (isSep(rest[i], win32)) {
      lastSep = i
      break
    }
  }

  if (lastSep === -1) {
    if (isAbs) {
      return `${device}${sep}`
    }
    return device || '.'
  }

  // Trim any repeated separators before the removed basename.
  while (lastSep > 0 && isSep(rest[lastSep - 1], win32)) {
    lastSep--
  }

  const parent = rest.slice(0, lastSep)
  const root = isAbs ? `${device}${sep}` : device
  if (root === '' && parent === '') {
    return '.'
  }
  return root + parent
}

/**
 * Pure-JS equivalent of `path.relative` for comparing two normalized paths
 * (such as two stack-frame directories) without importing `node:path`.
 */
export function relativePath(
  from: string,
  to: string,
  win32: boolean = isWindowsPlatform()
): string {
  const normFrom = normalizePath(from, win32)
  const normTo = normalizePath(to, win32)
  if (normFrom === normTo) {
    return ''
  }

  const fromParsed = splitRoot(normFrom, win32)
  const toParsed = splitRoot(normTo, win32)

  const sameRoot =
    fromParsed.isAbs === toParsed.isAbs &&
    (win32
      ? fromParsed.device.toLowerCase() === toParsed.device.toLowerCase()
      : fromParsed.device === toParsed.device)

  if (!sameRoot) {
    return normTo
  }

  const fromParts = fromParsed.rest
    ? splitSegments(fromParsed.rest, win32).filter(Boolean)
    : []
  const toParts = toParsed.rest
    ? splitSegments(toParsed.rest, win32).filter(Boolean)
    : []

  let common = 0
  const maxCommon = Math.min(fromParts.length, toParts.length)
  while (common < maxCommon) {
    const a = win32 ? fromParts[common].toLowerCase() : fromParts[common]
    const b = win32 ? toParts[common].toLowerCase() : toParts[common]
    if (a !== b) {
      break
    }
    common++
  }

  const sep = win32 ? '\\' : '/'
  const ups = Array<string>(fromParts.length - common).fill('..')
  const tail = toParts.slice(common)
  return [...ups, ...tail].join(sep)
}

/**
 * Pure-JS equivalent of `url.fileURLToPath` for converting ESM stack-frame
 * `file://` URLs to filesystem paths without importing `node:url`.
 */
export function fileUrlToPath(
  fileUrl: string,
  win32: boolean = isWindowsPlatform()
): string {
  const parsed = new URL(fileUrl)
  if (parsed.protocol !== 'file:') {
    throw new TypeError(`The URL must be of scheme file: ${fileUrl}`)
  }

  const decoded = decodeURIComponent(parsed.pathname)

  if (win32) {
    if (parsed.hostname !== '') {
      return `\\\\${parsed.hostname}${decoded.replace(/\//g, '\\')}`
    }
    // Strip leading slash before drive letter: /C:/foo -> C:\foo
    if (
      decoded.length >= 3 &&
      decoded[0] === '/' &&
      isDriveLetter(decoded[1]) &&
      decoded[2] === ':'
    ) {
      return decoded.slice(1).replace(/\//g, '\\')
    }
    return decoded.replace(/\//g, '\\')
  }

  return decoded
}

/**
 * Validate that a source path for copy operations is a relative path that stays
 * within the context directory. This prevents path traversal attacks and ensures
 * files are copied from within the expected directory.
 *
 * @param src The source path to validate
 * @param stackTrace Optional stack trace for error reporting
 * @param win32 Whether to apply Windows path semantics (defaults to current platform)
 * @throws TemplateError if the path is absolute or escapes the context directory
 *
 * Invalid paths:
 * - Absolute paths: /absolute/path, C:\Windows\path
 * - Parent directory escapes: ../foo, foo/../../bar, ./foo/../../../bar
 *
 * Valid paths:
 * - Simple relative: foo, foo/bar
 * - Current directory prefix: ./foo, ./foo/bar
 * - Internal parent refs that don't escape: foo/../bar (stays within context)
 */
export function validateRelativePath(
  src: string,
  stackTrace: string | undefined,
  win32: boolean = isWindowsPlatform()
): void {
  if (isAbsolutePath(src, win32)) {
    throw new TemplateError(
      `Invalid source path "${src}": absolute paths are not allowed. Use a relative path within the context directory.`,
      stackTrace
    )
  }

  const normalized = normalizePath(src, win32)
  const sep = win32 ? '\\' : '/'
  const escapes = normalized === '..' || normalized.startsWith('..' + sep)

  if (escapes) {
    throw new TemplateError(
      `Invalid source path "${src}": path escapes the context directory. The path must stay within the context directory.`,
      stackTrace
    )
  }
}
