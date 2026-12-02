import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import url from 'node:url'
import { parse, type StackFrame } from 'error-stack-parser-es'
import { dynamicImport } from '../utils'
import { InvalidArgumentError, TemplateError } from '../errors'
import { BASE_STEP_NAME, FINALIZE_STEP_NAME } from './consts'
import { PatternMatcher, compilePattern } from '@e2b/dockerfile-utils'
import type { BuildOptions } from './types'

/**
 * Validate that a source path for copy operations is a relative path that stays
 * within the context directory. This prevents path traversal attacks and ensures
 * files are copied from within the expected directory.
 *
 * @param src The source path to validate
 * @param stackTrace Optional stack trace for error reporting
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
  stackTrace: string | undefined
): void {
  // Check for absolute paths using Node's cross-platform implementation
  if (path.isAbsolute(src)) {
    const error = new TemplateError(
      `Invalid source path "${src}": absolute paths are not allowed. Use a relative path within the context directory.`,
      stackTrace
    )
    throw error
  }

  // Normalize the path and check if it escapes the context directory
  const normalized = path.normalize(src)

  // After normalization, a path that escapes would be '..' or start with '../'
  // We check for '..' followed by path separator to avoid false positives on filenames like '..myconfig'
  // Examples:
  // - '../foo' -> '../foo' (escapes)
  // - 'foo/../../bar' -> '../bar' (escapes)
  // - './foo/../../../bar' -> '../../bar' (escapes)
  // - 'foo/../bar' -> 'bar' (doesn't escape)
  // - './foo/bar' -> 'foo/bar' (doesn't escape)
  // - '..myconfig' -> '..myconfig' (valid filename, doesn't escape)
  const escapes = normalized === '..' || normalized.startsWith('..' + path.sep)

  if (escapes) {
    const error = new TemplateError(
      `Invalid source path "${src}": path escapes the context directory. The path must stay within the context directory.`,
      stackTrace
    )
    throw error
  }
}

/**
 * Validate a template reference for the calls that take a template name or
 * ID and no tag.
 *
 * @throws InvalidArgumentError if it is empty, `.` or `..` (these would
 * address another API route), or includes a tag
 */
export function validateNameOrIdWithoutTag(nameOrId: string): void {
  if (nameOrId === '' || nameOrId === '.' || nameOrId === '..') {
    throw new InvalidArgumentError(`Invalid template name or ID '${nameOrId}'.`)
  }

  if (nameOrId.includes(':')) {
    throw new InvalidArgumentError(
      `Expected a template name or ID without a tag, got '${nameOrId}'. To read the build a tag points at, pass the tag to Template.listBuilds(nameOrId, { tags: [tag] }).`
    )
  }
}

/**
 * Whether an API error says that the template does not exist.
 *
 * An API without the route also answers 404 with an error body. Its request
 * validator words that as `validation error: ...`, which is not about the
 * template.
 */
export function isTemplateNotFound(error?: {
  code?: number
  message?: string
}): boolean {
  return error?.code === 404 && !error.message?.startsWith('validation error:')
}

/**
 * Normalize build arguments from different overload signatures.
 * Handles string name or legacy options object with alias.
 *
 * @param nameOrOptions Name or legacy options with alias
 * @param options Optional build options (when first arg is name)
 * @returns Object with normalized name, tags, and build options
 * @throws TemplateError if no template name is provided
 */
export function normalizeBuildArguments(
  nameOrOptions: string | BuildOptions,
  options?: Omit<BuildOptions, 'alias'>
): {
  name: string
  buildOptions: Omit<BuildOptions, 'alias'>
} {
  let name: string
  let buildOptions: Omit<BuildOptions, 'alias'>

  if (typeof nameOrOptions === 'string') {
    name = nameOrOptions
    buildOptions = options ?? {}
  } else {
    // Legacy: options object with alias
    const { alias, ...restOpts } = nameOrOptions
    name = alias
    buildOptions = restOpts
  }

  if (!name || name.length === 0) {
    throw new TemplateError('Name must be provided')
  }

  return { name, buildOptions }
}

/**
 * Read and parse a .dockerignore file.
 *
 * @param contextPath Directory path containing the .dockerignore file
 * @returns Array of ignore patterns (empty lines and comments are filtered out)
 */
export function readDockerignore(contextPath: string): string[] {
  const dockerignorePath = path.join(contextPath, '.dockerignore')
  if (!fs.existsSync(dockerignorePath)) {
    return []
  }

  const content = fs
    .readFileSync(dockerignorePath, 'utf-8')
    .replace(/^\uFEFF/, '')
  return content
    .split('\n')
    .filter((line) => !line.startsWith('#'))
    .map((line) => line.trim())
    .filter((line) => line)
}

function normalizeIgnorePattern(pattern: string, contextPath: string): string {
  let trimmed = pattern.trim()
  const negated = trimmed.startsWith('!')
  if (negated) {
    trimmed = trimmed.slice(1).trim()
  }
  // Absolute patterns pointing into the context are made relative to it.
  // Other patterns are anchored at the context root, a leading `/` is ignored.
  if (path.isAbsolute(trimmed)) {
    const relative = path.relative(contextPath, trimmed)
    if (
      relative !== '' &&
      relative !== '..' &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative)
    ) {
      trimmed = relative
    }
  }
  return (negated ? '!' : '') + trimmed
}

type IgnoreMatcher = {
  ignored: (relativePath: string) => boolean
  childrenIgnored: (relativePath: string) => boolean
}

/**
 * Create a matcher that follows `.dockerignore` semantics:
 * patterns are relative to the context root, a pattern matching a directory
 * excludes everything under it, and `!` patterns re-include paths
 * (the last matching pattern wins). The context root is never excluded.
 *
 * @param ignorePatterns Ignore patterns in `.dockerignore` syntax
 * @param contextPath Base directory the patterns are relative to
 * @returns Matcher taking POSIX paths relative to the context root
 */
function createIgnoreMatcher(
  ignorePatterns: string[],
  contextPath: string
): IgnoreMatcher {
  const absoluteContextPath = path.resolve(contextPath)
  let matcher: PatternMatcher
  try {
    matcher = new PatternMatcher(
      ignorePatterns.map((pattern) =>
        normalizeIgnorePattern(pattern, absoluteContextPath)
      ),
      { backslashIsSeparator: path.sep === '\\' }
    )
  } catch (err) {
    throw new TemplateError((err as Error).message)
  }

  const ignored = (relativePath: string) =>
    relativePath !== '' && matcher.matches(relativePath)

  return {
    ignored,
    childrenIgnored: (relativePath) =>
      ignored(relativePath) && !matcher.mayMatchUnder(relativePath),
  }
}

// Like glob, letters match regardless of case where filesystems usually don't
// tell them apart
const CASE_INSENSITIVE_PLATFORMS = new Set(['darwin', 'win32'])

type SourceMatch = { path: string; isDirectory: boolean }

function joinRelative(dir: string, name: string): string {
  return dir === '' ? name : `${dir}/${name}`
}

/**
 * List a directory relative to the context root. Like glob, a directory that
 * can't be read is treated as empty.
 */
async function readDir(
  contextPath: string,
  relativeDir: string
): Promise<fs.Dirent[]> {
  try {
    return await fs.promises.readdir(path.join(contextPath, relativeDir), {
      withFileTypes: true,
    })
  } catch {
    return []
  }
}

async function isDirectoryPath(
  contextPath: string,
  relativePath: string
): Promise<boolean> {
  const stats = await fs.promises
    .stat(path.join(contextPath, relativePath))
    .catch(() => undefined)
  return stats?.isDirectory() ?? false
}

/**
 * Find the paths matching a `COPY` source pattern. Each path segment is
 * matched with the syntax of Go's `filepath.Match`, which Docker uses for
 * `COPY` sources, and `**` matches any number of directories. Like glob,
 * symlinks to directories are followed for wildcard segments but not for `**`.
 *
 * @param src Source pattern relative to the context root
 * @param contextPath Base directory for resolving relative paths
 * @param ignore Matcher for paths excluded by `.dockerignore`
 * @returns Matching paths relative to the context root (`''` for the root)
 */
/**
 * Rewrite a source path segment into `compilePattern` syntax. Like glob and the
 * Python SDK, `[!...]` negates a bracket expression and a `[` without a closing
 * `]` is literal. Within a segment `**` is the same as `*`.
 */
function toSegmentPattern(segment: string): string {
  let result = ''
  let i = 0
  while (i < segment.length) {
    const char = segment[i]
    if (char === '\\') {
      result += segment.slice(i, i + 2)
      i += 2
    } else if (char === '*') {
      result += '*'
      while (segment[i] === '*') {
        i++
      }
    } else if (char === '[') {
      let start = i + 1
      let negate = ''
      if (segment[start] === '!' || segment[start] === '^') {
        negate = '^'
        start++
      }
      // A `]` right after the opening bracket is part of the class
      let end = segment[start] === ']' ? start + 1 : start
      while (end < segment.length && segment[end] !== ']') {
        end += segment[end] === '\\' ? 2 : 1
      }
      if (end >= segment.length) {
        result += '\\['
        i++
      } else {
        result += '[' + negate + segment.slice(start, end + 1)
        i = end + 1
      }
    } else {
      result += char
      i++
    }
  }
  return result
}

async function findSourceMatches(
  src: string,
  contextPath: string,
  ignore: IgnoreMatcher
): Promise<SourceMatch[]> {
  if (src === '') {
    return []
  }
  const pattern = path.sep === '\\' ? src.replace(/\\/g, '/') : src
  const segments = path.posix
    .normalize(pattern)
    .split('/')
    .filter((segment) => segment !== '' && segment !== '.')
  // Like glob, only a `**` that starts the pattern doesn't follow symlinks,
  // so `./**` does
  const globstarFirst = pattern.split('/')[0] === '**'
  const caseInsensitive = CASE_INSENSITIVE_PLATFORMS.has(process.platform)
  // A segment that still isn't a valid pattern matches literally
  const literals = segments.map(
    (segment) => segment !== '**' && !/[*?[\\]/.test(segment)
  )
  const fold = (name: string) =>
    caseInsensitive ? name.normalize('NFC').toLowerCase() : name
  const matchers = segments.map((segment, index) => {
    if (segment === '**') {
      return () => true
    }
    const literal = (name: string) => fold(name) === fold(segment)
    if (literals[index]) {
      return literal
    }
    try {
      return compilePattern(toSegmentPattern(segment), { caseInsensitive })
    } catch {
      literals[index] = true
      return literal
    }
  })

  const matches = new Map<string, boolean>()
  const visited = new Set<string>()
  const walk = async (
    dir: string,
    isDirectory: boolean,
    index: number
  ): Promise<void> => {
    if (index === segments.length) {
      matches.set(dir, isDirectory)
      return
    }
    const key = `${index}:${dir}`
    if (visited.has(key)) {
      return
    }
    visited.add(key)

    const isLast = index === segments.length - 1
    // Case-insensitive platforms list the directory so that a literal segment
    // matches like glob, returning the name as stored on disk
    const entries =
      literals[index] && !caseInsensitive
        ? undefined
        : await fs.promises
            .readdir(path.join(contextPath, dir), { withFileTypes: true })
            .catch(() => undefined)
    if (literals[index] && !entries) {
      // Like glob, look up a literal segment by name, which also works in a
      // directory that is searchable but not readable
      const child = joinRelative(dir, segments[index])
      const stats = await fs.promises
        .lstat(path.join(contextPath, child))
        .catch(() => undefined)
      if (!stats) {
        return
      }
      if (isLast) {
        matches.set(child, stats.isDirectory())
      } else if (
        !ignore.childrenIgnored(child) &&
        (stats.isDirectory() ||
          (stats.isSymbolicLink() &&
            (await isDirectoryPath(contextPath, child))))
      ) {
        await walk(child, stats.isDirectory(), index + 1)
      }
      return
    }

    if (!entries) {
      if (segments[index] === '**') {
        await walk(dir, isDirectory, index + 1)
      }
      return
    }
    if (segments[index] === '**') {
      await walk(dir, isDirectory, index + 1)
      await Promise.all(
        entries.map(async (entry) => {
          const child = joinRelative(dir, entry.name)
          if (entry.isDirectory()) {
            if (!ignore.childrenIgnored(child)) {
              await walk(child, true, index)
            }
          } else if (
            (index > 0 || !globstarFirst) &&
            entry.isSymbolicLink() &&
            !ignore.childrenIgnored(child) &&
            (await isDirectoryPath(contextPath, child))
          ) {
            // Follow one symlink, matching the rest of the pattern inside it
            await walk(child, false, index + 1)
          } else if (isLast) {
            matches.set(child, false)
          }
        })
      )
      return
    }

    await Promise.all(
      entries.map(async (entry) => {
        if (!matchers[index](entry.name)) {
          return
        }
        const child = joinRelative(dir, entry.name)
        if (isLast) {
          matches.set(child, entry.isDirectory())
        } else if (
          !ignore.childrenIgnored(child) &&
          (entry.isDirectory() ||
            (entry.isSymbolicLink() &&
              (await isDirectoryPath(contextPath, child))))
        ) {
          await walk(child, entry.isDirectory(), index + 1)
        }
      })
    )
  }
  await walk('', true, 0)

  // Like glob, a trailing `/` keeps directories and symlinks
  const dirOnly = pattern.endsWith('/')
  const result: SourceMatch[] = []
  for (const [relativePath, isDirectory] of matches) {
    if (
      ignore.ignored(relativePath) ||
      (dirOnly &&
        !isDirectory &&
        !fs.lstatSync(path.join(contextPath, relativePath)).isSymbolicLink())
    ) {
      continue
    }
    result.push({ path: relativePath, isDirectory })
  }
  return result
}

/**
 * Get all files for a given path and ignore patterns.
 *
 * @param src Path to the source directory
 * @param contextPath Base directory for resolving relative paths
 * @param ignorePatterns Ignore patterns in `.dockerignore` syntax
 * @returns POSIX paths relative to `contextPath` (`''` for the context root), sorted
 */
export async function getAllFilesInPath(
  src: string,
  contextPath: string,
  ignorePatterns: string[],
  includeDirectories: boolean = true
): Promise<string[]> {
  const files = new Set<string>()
  const ignore = createIgnoreMatcher(ignorePatterns, contextPath)

  // Add everything under a directory like the glob `<dir>/**/*`: ignored
  // directories are never walked, and a symlink to a directory is followed one
  // level, except under the context root, where `**` is the first segment
  const walkDir = async (
    dir: string,
    followSymlinks: boolean
  ): Promise<void> => {
    const entries = await readDir(contextPath, dir)
    await Promise.all(
      entries.map(async (entry) => {
        const child = joinRelative(dir, entry.name)
        if (entry.isDirectory()) {
          if (ignore.childrenIgnored(child)) {
            return
          }
          if (!ignore.ignored(child)) {
            files.add(child)
          }
          await walkDir(child, followSymlinks)
          return
        }
        if (!ignore.ignored(child)) {
          files.add(child)
        }
        if (
          followSymlinks &&
          entry.isSymbolicLink() &&
          !ignore.childrenIgnored(child) &&
          (await isDirectoryPath(contextPath, child))
        ) {
          for (const linked of await readDir(contextPath, child)) {
            const linkedPath = joinRelative(child, linked.name)
            if (!ignore.ignored(linkedPath)) {
              files.add(linkedPath)
            }
          }
        }
      })
    )
  }

  const sourceMatches = await findSourceMatches(src, contextPath, ignore)

  // Visit parents before their children, so paths under an already walked
  // directory are not walked again
  const depth = (relativePath: string) =>
    relativePath === '' ? 0 : relativePath.split('/').length
  sourceMatches.sort((a, b) => depth(a.path) - depth(b.path))
  const walkedDirs = new Set<string>()
  const isUnderWalkedDir = (relativePath: string) => {
    if (walkedDirs.has('')) {
      return true
    }
    for (
      let parent = path.posix.dirname(relativePath);
      parent !== '.' && parent !== '/';
      parent = path.posix.dirname(parent)
    ) {
      if (walkedDirs.has(parent)) {
        return true
      }
    }
    return false
  }

  for (const match of sourceMatches) {
    if (isUnderWalkedDir(match.path)) {
      continue
    }
    if (match.isDirectory) {
      walkedDirs.add(match.path)
      // For directories, add the directory itself and all files inside it
      if (includeDirectories) {
        files.add(match.path)
      }
      await walkDir(match.path, match.path !== '')
    } else {
      // For files, just add the file
      files.add(match.path)
    }
  }

  // Sort for a deterministic order, so the files hash is independent of
  // filesystem traversal order.
  // Sort with the platform separator, in the order glob gave full paths, so
  // file hashes stay the same on Windows
  const sortKey = (p: string) =>
    path.sep === '/' ? p : p.replaceAll('/', path.sep)
  return Array.from(files).sort((a, b) => {
    const [keyA, keyB] = [sortKey(a), sortKey(b)]
    return keyA < keyB ? -1 : keyA > keyB ? 1 : 0
  })
}

const HASH_CHUNK_SIZE = 1024 * 1024

/**
 * Feed a file's content into a hash in fixed-size chunks, so large files
 * are never loaded into memory at once.
 */
function hashFileContent(
  hash: crypto.Hash,
  filePath: string,
  buffer: Buffer
): void {
  const fd = fs.openSync(filePath, 'r')
  try {
    let bytesRead: number
    while ((bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, bytesRead))
    }
  } finally {
    fs.closeSync(fd)
  }
}

/**
 * Calculate a hash of files being copied to detect changes for cache invalidation.
 * The hash includes file content, metadata (mode, size), and relative paths.
 * Note: uid, gid, and mtime are excluded to ensure stable hashes across environments.
 *
 * @param src Source path pattern for files to copy
 * @param dest Destination path where files will be copied
 * @param contextPath Base directory for resolving relative paths
 * @param ignorePatterns Ignore patterns in `.dockerignore` syntax
 * @param resolveSymlinks Whether to resolve symbolic links when hashing
 * @param stackTrace Optional stack trace for error reporting
 * @returns Hex string hash of all files
 * @throws Error if no files match the source pattern
 */
export async function calculateFilesHash(
  src: string,
  dest: string,
  contextPath: string,
  ignorePatterns: string[],
  resolveSymlinks: boolean,
  stackTrace: string | undefined
): Promise<string> {
  const srcPath = path.join(contextPath, src)
  const hash = crypto.createHash('sha256')
  const content = `COPY ${src} ${dest}`

  hash.update(content)

  const files = await getAllFilesInPath(src, contextPath, ignorePatterns, true)

  if (files.length === 0) {
    const error = new Error(`No files found in ${srcPath}`)
    if (stackTrace) {
      error.stack = stackTrace
    }
    throw error
  }

  // Hash stats - only include stable metadata (mode, size)
  // Exclude uid, gid, and mtime to ensure consistent hashes across environments
  const hashStats = (stats: fs.Stats) => {
    hash.update(stats.mode.toString())
    // A directory's size depends on the filesystem, not on the copied files
    if (!stats.isDirectory()) {
      hash.update(stats.size.toString())
    }
  }

  // Reused across files so many small files don't each allocate a full chunk
  const chunkBuffer = Buffer.allocUnsafe(HASH_CHUNK_SIZE)

  // Process files recursively
  for (const relativePath of files) {
    // Add a relative path to hash calculation
    hash.update(relativePath)
    const filePath = path.resolve(contextPath, relativePath)

    // Add stat information to hash calculation
    let stats = fs.lstatSync(filePath)
    if (stats.isSymbolicLink()) {
      // If the symlink is broken, it will return undefined, otherwise it will return a stats object of the target
      const targetStats = fs.statSync(filePath, { throwIfNoEntry: false })
      const shouldFollow =
        resolveSymlinks && (targetStats?.isFile() || targetStats?.isDirectory())

      if (!shouldFollow || !targetStats) {
        hashStats(stats)

        const content = fs.readlinkSync(filePath)
        hash.update(content)

        continue
      }
      stats = targetStats
    }

    hashStats(stats)

    // Add file content to hash calculation
    if (stats.isFile()) {
      hashFileContent(hash, filePath, chunkBuffer)
    }
  }

  return hash.digest('hex')
}

/**
 * Convert a stack-trace file name to a filesystem path.
 * In ESM modules, stack frames report file:// URLs.
 */
function frameFileToPath(fileName: string): string {
  return fileName.startsWith('file:') ? url.fileURLToPath(fileName) : fileName
}

/**
 * Check whether a stack-trace file name refers to user code, i.e. a file
 * outside the SDK's own directory. Node internals (`node:*`) and native
 * frames are never user code.
 */
function isUserFile(fileName: string, sdkDir: string): boolean {
  if (fileName.startsWith('node:') || fileName === 'native') {
    return false
  }
  try {
    const relative = path.relative(
      sdkDir,
      path.dirname(frameFileToPath(fileName))
    )
    return (
      relative !== '' &&
      (relative.startsWith('..') || path.isAbsolute(relative))
    )
  } catch {
    return false
  }
}

/**
 * Capture the current stack and locate the first frame in user code.
 *
 * Frames are selected by boundary rather than by fixed depth: the SDK's own
 * directory is derived from the top frame (which is always SDK code — this
 * module), and the first frame whose file lies outside it is the user's call
 * site. This keeps the result stable when transpilers inject extra frames
 * (e.g. TS class-field initializers) or runtimes elide delegating frames
 * (e.g. Bun's tail-call elision).
 *
 * @returns Parsed frames and the index of the user's frame, -1 when no user
 *   frame is identifiable (e.g. the SDK is bundled into the caller's file)
 */
function captureUserFrames(): {
  frames: StackFrame[]
  userFrameIndex: number
} {
  const frames = parse(new Error(), { allowEmpty: true })
  const ownFile = frames[0]?.fileName
  if (!ownFile) {
    return { frames, userFrameIndex: -1 }
  }
  const sdkDir = path.dirname(frameFileToPath(ownFile))

  const userFrameIndex = frames.findIndex(
    (frame) =>
      frame.fileName !== undefined && isUserFile(frame.fileName, sdkDir)
  )
  return { frames, userFrameIndex }
}

/**
 * Get the stack trace starting at the caller's frame in user code.
 *
 * @returns The stack trace starting at the user's frame, or undefined when no
 *   user frame is identifiable
 */
export function getCallerFrame(): string | undefined {
  const { frames, userFrameIndex } = captureUserFrames()
  if (userFrameIndex === -1) {
    return
  }

  return frames
    .slice(userFrameIndex)
    .map((frame) => frame.source)
    .filter((source): source is string => source !== undefined)
    .join('\n')
}

/**
 * Get the directory of the caller in user code.
 *
 * @returns The caller's directory path, or undefined if not available
 */
export function getCallerDirectory(): string | undefined {
  const { frames, userFrameIndex } = captureUserFrames()
  const fileName =
    userFrameIndex === -1 ? undefined : frames[userFrameIndex].fileName
  if (!fileName) {
    return undefined
  }

  return path.dirname(frameFileToPath(fileName))
}

/**
 * Convert a numeric file mode to a zero-padded octal string.
 *
 * @param mode File mode as a number (e.g., 493 for 0o755)
 * @returns Zero-padded 4-digit octal string (e.g., "0755")
 *
 * @example
 * ```ts
 * padOctal(0o755) // Returns "0755"
 * padOctal(0o644) // Returns "0644"
 * ```
 */
export function padOctal(mode: number): string {
  return mode.toString(8).padStart(4, '0')
}

/**
 * Create a gzipped tar archive of files matching a pattern, spooled to a
 * temporary file on disk.
 *
 * Spooling instead of buffering keeps memory bounded and gives the archive a
 * known size, so the upload can send an exact `Content-Length`. The caller
 * owns the archive's lifetime and must invoke `cleanup` once done with it.
 * This mirrors the Python SDK's `tar_file_stream`.
 *
 * @param fileName Glob pattern for files to include
 * @param fileContextPath Base directory for resolving file paths
 * @param ignorePatterns Ignore patterns to exclude from the archive
 * @param resolveSymlinks Whether to follow symbolic links
 * @param gzip Whether to gzip the archive
 * @returns The archive path, its size in bytes, and a cleanup callback that
 *   removes the spooled archive. Cleanup is best-effort so it can never mask
 *   the upload result — a leaked temp dir is non-fatal, the OS reclaims it.
 */
export async function spoolTarArchive(
  fileName: string,
  fileContextPath: string,
  ignorePatterns: string[],
  resolveSymlinks: boolean,
  gzip: boolean
): Promise<{ path: string; size: number; cleanup: () => Promise<void> }> {
  const { create } = await dynamicImport<typeof import('tar')>('tar')

  const filePaths = await getAllFilesInPath(
    fileName,
    fileContextPath,
    ignorePatterns,
    true
  )

  const tmpDir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'e2b-template-')
  )
  const tarPath = path.join(tmpDir, 'context.tar.gz')
  const cleanup = () =>
    fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {})

  let entryError: Error | undefined

  try {
    await create(
      {
        gzip,
        cwd: fileContextPath,
        follow: resolveSymlinks,
        noDirRecurse: true,
        file: tarPath,
        onwarn: (code, message, data) => {
          if (code === 'TAR_ENTRY_ERROR' && !entryError) {
            entryError = data instanceof Error ? data : new Error(message)
          }
        },
      },
      filePaths
    )

    if (entryError) {
      throw entryError
    }

    const { size } = await fs.promises.stat(tarPath)
    return { path: tarPath, size, cleanup }
  } catch (err) {
    await cleanup()
    throw err
  }
}

/**
 * Get the array index for a build step based on its name.
 *
 * Special steps:
 * - BASE_STEP_NAME: Returns 0 (first step)
 * - FINALIZE_STEP_NAME: Returns the last index
 * - Numeric strings: Converted to number
 *
 * @param step Build step name or number as string
 * @param stackTracesLength Total number of stack traces (used for FINALIZE_STEP_NAME)
 * @returns Index for the build step
 */
export function getBuildStepIndex(
  step: string,
  stackTracesLength: number
): number {
  if (step === BASE_STEP_NAME) {
    return 0
  }

  if (step === FINALIZE_STEP_NAME) {
    return stackTracesLength - 1
  }

  return Number(step)
}

/**
 * Read GCP service account JSON from a file or object.
 *
 * @param contextPath Base directory for resolving relative file paths
 * @param pathOrContent Either a path to a JSON file or a service account object
 * @returns Service account JSON as a string
 */
export function readGCPServiceAccountJSON(
  contextPath: string,
  pathOrContent: string | object
): string {
  if (typeof pathOrContent === 'string') {
    return fs.readFileSync(path.join(contextPath, pathOrContent), 'utf-8')
  }
  return JSON.stringify(pathOrContent)
}
