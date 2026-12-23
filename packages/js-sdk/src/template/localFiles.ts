import type cryptoType from 'node:crypto'
import type fsType from 'node:fs'
import type osType from 'node:os'
import type pathType from 'node:path'
import type streamType from 'node:stream'
import { PatternMatcher } from '@e2b/dockerfile-utils'
import type { IgnoreLike, Path } from 'glob'
import { BuildError, TemplateError } from '../errors'
import { dynamicImport, hasLocalFilesystem, runtime } from '../utils'

type NodeBuiltins = {
  'node:crypto': typeof cryptoType
  'node:fs': typeof fsType
  'node:os': typeof osType
  'node:path': typeof pathType
  'node:stream': typeof streamType
}

const builtinCache = new Map<string, Promise<unknown>>()

async function loadNodeBuiltin<K extends keyof NodeBuiltins>(
  specifier: K
): Promise<NodeBuiltins[K]> {
  if (!hasLocalFilesystem()) {
    throw new BuildError(
      `Local filesystem operations are not supported in the ${runtime} runtime. Run template builds with local files in Node.js, Bun, or Deno, or pass inline credentials instead of a file path.`
    )
  }

  const cached = builtinCache.get(specifier)
  if (cached) {
    return cached as Promise<NodeBuiltins[K]>
  }

  const promise = dynamicImport<
    NodeBuiltins[K] & { default?: NodeBuiltins[K] }
  >(specifier)
    .then((mod) => mod.default ?? mod)
    .catch((err) => {
      if (builtinCache.get(specifier) === promise) {
        builtinCache.delete(specifier)
      }
      throw new BuildError(
        `Failed to load "${specifier}" in the ${runtime} runtime: ${err instanceof Error ? err.message : String(err)}`
      )
    })

  builtinCache.set(specifier, promise)
  return promise
}

/**
 * Read and parse a .dockerignore file.
 *
 * @param contextPath Directory path containing the .dockerignore file
 * @returns Array of ignore patterns (empty lines and comments are filtered out)
 */
export async function readDockerignore(contextPath: string): Promise<string[]> {
  const [fs, path] = await Promise.all([
    loadNodeBuiltin('node:fs'),
    loadNodeBuiltin('node:path'),
  ])

  const dockerignorePath = path.join(contextPath, '.dockerignore')
  if (!fs.existsSync(dockerignorePath)) {
    return []
  }

  const content = (
    await fs.promises.readFile(dockerignorePath, 'utf-8')
  ).replace(/^\uFEFF/, '')
  return content
    .split('\n')
    .filter((line) => !line.startsWith('#'))
    .map((line) => line.trim())
    .filter((line) => line)
}

/**
 * Normalize path separators to forward slashes for glob patterns (glob expects / even on Windows)
 */
function toPosixPath(p: string): string {
  return p.replace(/\\/g, '/')
}

function normalizeIgnorePattern(
  pattern: string,
  contextPath: string,
  path: typeof pathType
): string {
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

/**
 * Create a glob `ignore` matcher that follows `.dockerignore` semantics:
 * patterns are relative to the context root, a pattern matching a directory
 * excludes everything under it, and `!` patterns re-include paths
 * (the last matching pattern wins). The context root is never excluded.
 */
function createIgnoreMatcher(
  ignorePatterns: string[],
  contextPath: string,
  path: typeof pathType
): IgnoreLike {
  const absoluteContextPath = path.resolve(contextPath)
  let matcher: PatternMatcher
  try {
    matcher = new PatternMatcher(
      ignorePatterns.map((pattern) =>
        normalizeIgnorePattern(pattern, absoluteContextPath, path)
      ),
      { backslashIsSeparator: path.sep === '\\' }
    )
  } catch (err) {
    throw new TemplateError((err as Error).message)
  }

  const ignored = (p: Path) => {
    const relativePath = p.relativePosix()
    return relativePath !== '' && matcher.matches(relativePath)
  }

  return {
    ignored,
    childrenIgnored: (p) =>
      ignored(p) && !matcher.mayMatchUnder(p.relativePosix()),
  }
}

/**
 * Get all files for a given path and ignore patterns.
 */
export async function getAllFilesInPath(
  src: string,
  contextPath: string,
  ignorePatterns: string[],
  includeDirectories: boolean = true
) {
  const [{ glob }, path] = await Promise.all([
    dynamicImport<typeof import('glob')>('glob'),
    loadNodeBuiltin('node:path'),
  ])
  const files = new Map<string, Path>()
  const ignore = createIgnoreMatcher(ignorePatterns, contextPath, path)

  const globFiles = await glob(src, {
    ignore,
    withFileTypes: true,
    dot: true,
    cwd: contextPath,
  })

  // Visit parents before their children, so paths under an already walked
  // directory are not walked again
  const depth = (p: Path) => {
    const relativePath = p.relativePosix()
    return relativePath === '' ? 0 : relativePath.split('/').length
  }
  globFiles.sort((a, b) => depth(a) - depth(b))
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

  for (const file of globFiles) {
    if (isUnderWalkedDir(file.relativePosix())) {
      continue
    }
    if (file.isDirectory()) {
      walkedDirs.add(file.relativePosix())
      // For directories, add the directory itself and all files inside it
      if (includeDirectories) {
        files.set(file.fullpath(), file)
      }
      const dirPattern = toPosixPath(
        // When the matched directory is '.', `file.relative()` can be an empty string.
        // In that case, we want to match all files under the current directory instead of
        // creating an absolute glob like '/**/*' which would traverse the entire filesystem.
        path.join(file.relative() || '.', '**/*')
      )
      const dirFiles = await glob(dirPattern, {
        ignore,
        withFileTypes: true,
        dot: true,
        cwd: contextPath,
      })
      dirFiles.forEach((f) => files.set(f.fullpath(), f))
    } else {
      // For files, just add the file
      files.set(file.fullpath(), file)
    }
  }

  // Sort by full path for a deterministic order — the default sort() would
  // stringify the Path objects to '[object Object]' and keep glob order,
  // making the files hash dependent on filesystem traversal order.
  return Array.from(files.values()).sort((a, b) =>
    a.fullpath() < b.fullpath() ? -1 : a.fullpath() > b.fullpath() ? 1 : 0
  )
}

const HASH_CHUNK_SIZE = 1024 * 1024

/**
 * Feed a file's content into a hash in fixed-size chunks, so large files
 * are never loaded into memory at once.
 */
function hashFileContent(
  fs: typeof fsType,
  hash: cryptoType.Hash,
  filePath: string,
  buffer: Uint8Array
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
 */
export async function calculateFilesHash(
  src: string,
  dest: string,
  contextPath: string,
  ignorePatterns: string[],
  resolveSymlinks: boolean,
  stackTrace: string | undefined
): Promise<string> {
  const [crypto, fs, path] = await Promise.all([
    loadNodeBuiltin('node:crypto'),
    loadNodeBuiltin('node:fs'),
    loadNodeBuiltin('node:path'),
  ])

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
  const hashStats = (stats: fsType.Stats) => {
    hash.update(stats.mode.toString())
    // A directory's size depends on the filesystem, not on the copied files
    if (!stats.isDirectory()) {
      hash.update(stats.size.toString())
    }
  }

  // Reused across files so many small files don't each allocate a full chunk
  const chunkBuffer = new Uint8Array(HASH_CHUNK_SIZE)

  // Process files recursively
  for (const file of files) {
    // Add a relative path to hash calculation
    const relativePath = file.relativePosix()
    hash.update(relativePath)

    // Add stat information to hash calculation
    if (file.isSymbolicLink()) {
      // If the symlink is broken, it will return undefined, otherwise it will return a stats object of the target
      const stats = fs.statSync(file.fullpath(), { throwIfNoEntry: false })
      const shouldFollow =
        resolveSymlinks && (stats?.isFile() || stats?.isDirectory())

      if (!shouldFollow) {
        const stats = fs.lstatSync(file.fullpath())

        hashStats(stats)

        const content = fs.readlinkSync(file.fullpath())
        hash.update(content)

        continue
      }
    }

    const stats = fs.statSync(file.fullpath())
    hashStats(stats)

    // Add file content to hash calculation
    if (stats.isFile()) {
      hashFileContent(fs, hash, file.fullpath(), chunkBuffer)
    }
  }

  return hash.digest('hex')
}

/**
 * Create a gzipped tar archive of files matching a pattern, spooled to a
 * temporary file on disk.
 */
export async function spoolTarArchive(
  fileName: string,
  fileContextPath: string,
  ignorePatterns: string[],
  resolveSymlinks: boolean,
  gzip: boolean
): Promise<{ path: string; size: number; cleanup: () => Promise<void> }> {
  const [{ create }, fs, os, path] = await Promise.all([
    dynamicImport<typeof import('tar')>('tar'),
    loadNodeBuiltin('node:fs'),
    loadNodeBuiltin('node:os'),
    loadNodeBuiltin('node:path'),
  ])

  const allFiles = await getAllFilesInPath(
    fileName,
    fileContextPath,
    ignorePatterns,
    true
  )

  const filePaths = allFiles.map((file) => file.relativePosix())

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
 * Read GCP service account JSON from a file or object.
 */
export async function readGCPServiceAccountJSON(
  contextPath: string,
  pathOrContent: string | object
): Promise<string> {
  if (typeof pathOrContent === 'string') {
    const [fs, path] = await Promise.all([
      loadNodeBuiltin('node:fs'),
      loadNodeBuiltin('node:path'),
    ])
    return fs.promises.readFile(path.join(contextPath, pathOrContent), 'utf-8')
  }
  return JSON.stringify(pathOrContent)
}

/**
 * Create a Web `ReadableStream` backed by a local file on disk.
 */
export async function createLocalFileReadStream(
  filePath: string
): Promise<ReadableStream> {
  const [fs, stream] = await Promise.all([
    loadNodeBuiltin('node:fs'),
    loadNodeBuiltin('node:stream'),
  ])
  return stream.Readable.toWeb(fs.createReadStream(filePath)) as ReadableStream
}
