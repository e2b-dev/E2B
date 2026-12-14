import { defaultUsername, Username } from '../../connectionConfig'
import {
  FileNotFoundError,
  InvalidArgumentError,
  SandboxError,
} from '../../errors'
import { EntryInfo, Filesystem, FileType, WriteEntry } from '.'

const BROKEN_SYMLINK_MARKERS = [
  'too many levels of symbolic links',
  'not a directory',
  'no such file or directory',
  'is a directory',
]

function isBrokenSymlinkError(err: unknown): boolean {
  if (err instanceof FileNotFoundError || err instanceof InvalidArgumentError) {
    return true
  }
  if (err instanceof SandboxError) {
    const msg = err.message.toLowerCase().trim()
    const idx = msg.lastIndexOf(': ')
    const reason = (idx === -1 ? msg : msg.slice(idx + 2)).trim()
    return BROKEN_SYMLINK_MARKERS.includes(reason)
  }
  return false
}

export interface FilesystemOpts {
  user?: Username
  requestTimeoutMs?: number
  signal?: AbortSignal
}

function normalizePosix(p: string): string {
  const isAbs = p.startsWith('/')
  const parts = p.split('/').filter((seg) => seg !== '' && seg !== '.')
  const stack: string[] = []
  for (const part of parts) {
    if (part === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') {
        stack.pop()
      } else if (!isAbs) {
        stack.push('..')
      }
    } else {
      stack.push(part)
    }
  }
  if (isAbs) {
    return '/' + stack.join('/')
  }
  return stack.length > 0 ? stack.join('/') : '.'
}

export function resolveUserHome(user?: Username): string {
  const effectiveUser = user ?? defaultUsername
  if (effectiveUser === 'root') {
    return '/root'
  }
  return `/home/${effectiveUser}`
}

function isPathInside(
  parentReal: string,
  childReal: string,
  sep: string
): boolean {
  if (childReal === parentReal) {
    return true
  }
  const prefix = parentReal.endsWith(sep) ? parentReal : parentReal + sep
  return childReal.startsWith(prefix)
}

export interface SandboxPathMkdirOpts extends FilesystemOpts {
  parents?: boolean
  existOk?: boolean
}

export interface SandboxPathUnlinkOpts extends FilesystemOpts {
  missingOk?: boolean
}

/**
 * A `pathlib.Path`-style interface for interacting with files and directories
 * inside an E2B sandbox.
 */
export class SandboxPath {
  private readonly pathStr: string
  private readonly fs: Filesystem
  private readonly user?: Username

  constructor(path: string | SandboxPath, fs: Filesystem, user?: Username) {
    this.pathStr = normalizePosix(
      path instanceof SandboxPath ? path.pathStr : path
    )
    this.fs = fs
    this.user = user
  }

  private withPath(nextPath: string, user?: Username): SandboxPath {
    return new SandboxPath(nextPath, this.fs, user ?? this.user)
  }

  private withUserOpts(opts?: FilesystemOpts): FilesystemOpts {
    return {
      ...opts,
      user: opts?.user ?? this.user,
    }
  }

  get name(): string {
    if (this.pathStr === '/') return ''
    const idx = this.pathStr.lastIndexOf('/')
    return idx === -1 ? this.pathStr : this.pathStr.slice(idx + 1)
  }

  get suffix(): string {
    const n = this.name
    const idx = n.lastIndexOf('.')
    return idx <= 0 ? '' : n.slice(idx)
  }

  get stem(): string {
    const n = this.name
    const idx = n.lastIndexOf('.')
    return idx <= 0 ? n : n.slice(0, idx)
  }

  get parent(): SandboxPath {
    if (this.pathStr === '/' || this.pathStr === '.') {
      return this
    }
    const idx = this.pathStr.lastIndexOf('/')
    if (idx === -1) return this.withPath('.')
    if (idx === 0) return this.withPath('/')
    return this.withPath(this.pathStr.slice(0, idx))
  }

  get parts(): string[] {
    if (this.pathStr === '/') return ['/']
    if (this.pathStr.startsWith('/')) {
      return ['/', ...this.pathStr.slice(1).split('/').filter(Boolean)]
    }
    return this.pathStr.split('/').filter(Boolean)
  }

  isAbsolute(): boolean {
    return this.pathStr.startsWith('/')
  }

  asPosix(): string {
    return this.pathStr
  }

  toString(): string {
    return this.pathStr
  }

  resolvedPosixPath(): string {
    if (this.isAbsolute()) {
      return this.pathStr
    }
    return normalizePosix(`${resolveUserHome(this.user)}/${this.pathStr}`)
  }

  join(...other: Array<string | SandboxPath>): SandboxPath {
    let cur = this.pathStr
    for (const part of other) {
      const s = part instanceof SandboxPath ? part.pathStr : part
      if (s.startsWith('/')) {
        cur = s
      } else if (cur === '/') {
        cur = `/${s}`
      } else {
        cur = `${cur}/${s}`
      }
    }
    return this.withPath(cur)
  }

  withName(name: string): SandboxPath {
    if (!this.name) {
      throw new InvalidArgumentError(`Path has an empty name: ${this.pathStr}`)
    }
    return this.parent.join(name)
  }

  withSuffix(suffix: string): SandboxPath {
    if (!this.name) {
      throw new InvalidArgumentError(`Path has an empty name: ${this.pathStr}`)
    }
    return this.withName(`${this.stem}${suffix}`)
  }

  relativeTo(other: string | SandboxPath): string {
    const base =
      other instanceof SandboxPath
        ? other.resolvedPosixPath()
        : normalizePosix(other)
    const target = this.resolvedPosixPath()
    if (target === base) return '.'
    const prefix = base === '/' ? '/' : `${base}/`
    if (!target.startsWith(prefix)) {
      throw new InvalidArgumentError(
        `'${target}' is not in the subpath of '${base}'`
      )
    }
    return target.slice(prefix.length)
  }

  async exists(opts?: FilesystemOpts): Promise<boolean> {
    return this.fs.exists(this.pathStr, this.withUserOpts(opts))
  }

  async stat(opts?: FilesystemOpts): Promise<EntryInfo> {
    return this.fs.getInfo(this.pathStr, this.withUserOpts(opts))
  }

  async isDir(opts?: FilesystemOpts): Promise<boolean> {
    try {
      const info = await this.stat(opts)
      if (info.type === FileType.DIR) return true
      return (
        info.type === FileType.SYMLINK &&
        info.symlinkTargetType === FileType.DIR
      )
    } catch (err) {
      if (err instanceof FileNotFoundError) return false
      throw err
    }
  }

  async isFile(opts?: FilesystemOpts): Promise<boolean> {
    try {
      const info = await this.stat(opts)
      if (info.type === FileType.FILE) return true
      return (
        info.type === FileType.SYMLINK &&
        info.symlinkTargetType === FileType.FILE
      )
    } catch (err) {
      if (err instanceof FileNotFoundError) return false
      throw err
    }
  }

  async isSymlink(opts?: FilesystemOpts): Promise<boolean> {
    try {
      const info = await this.stat(opts)
      return info.type === FileType.SYMLINK || info.symlinkTarget !== undefined
    } catch (err) {
      if (err instanceof FileNotFoundError) return false
      throw err
    }
  }

  async readText(opts?: FilesystemOpts): Promise<string> {
    return this.fs.read(this.pathStr, {
      ...this.withUserOpts(opts),
      format: 'text',
    })
  }

  async readBytes(opts?: FilesystemOpts): Promise<Uint8Array> {
    return this.fs.read(this.pathStr, {
      ...this.withUserOpts(opts),
      format: 'bytes' as const,
    })
  }

  async writeText(data: string, opts?: FilesystemOpts): Promise<number> {
    await this.fs.write(this.pathStr, data, this.withUserOpts(opts))
    return data.length
  }

  async writeBytes(data: Uint8Array, opts?: FilesystemOpts): Promise<number> {
    await this.fs.write(
      this.pathStr,
      data.buffer.slice(
        data.byteOffset,
        data.byteOffset + data.byteLength
      ) as ArrayBuffer,
      this.withUserOpts(opts)
    )
    return data.byteLength
  }

  async iterdir(opts?: FilesystemOpts): Promise<SandboxPath[]> {
    const entries = await this.fs.list(this.pathStr, {
      ...this.withUserOpts(opts),
      depth: 1,
    })
    return entries.map((entry) => this.withPath(entry.path, opts?.user))
  }

  async mkdir(opts?: SandboxPathMkdirOpts): Promise<void> {
    const parents = opts?.parents ?? false
    const existOk = opts?.existOk ?? false
    if (!parents && this.parent.pathStr !== this.pathStr) {
      if (!(await this.parent.exists(opts))) {
        throw new FileNotFoundError(
          `Parent directory does not exist: ${this.parent.pathStr}`
        )
      }
    }
    const created = await this.fs.makeDir(this.pathStr, this.withUserOpts(opts))
    if (!created && !existOk) {
      throw new Error(`Directory already exists: ${this.pathStr}`)
    }
  }

  async unlink(opts?: SandboxPathUnlinkOpts): Promise<void> {
    const missingOk = opts?.missingOk ?? false
    let info: EntryInfo
    try {
      info = await this.stat(opts)
    } catch (err) {
      if (missingOk && err instanceof FileNotFoundError) {
        return
      }
      throw err
    }
    if (info.type === FileType.DIR) {
      throw new Error(`Is a directory: ${this.pathStr}`)
    }
    await this.fs.remove(this.pathStr, this.withUserOpts(opts))
  }

  async rmdir(opts?: FilesystemOpts): Promise<void> {
    const entries = await this.fs.list(this.pathStr, {
      ...this.withUserOpts(opts),
      depth: 1,
    })
    if (entries.length > 0) {
      throw new Error(`Directory not empty: ${this.pathStr}`)
    }
    await this.fs.remove(this.pathStr, this.withUserOpts(opts))
  }

  async rename(
    target: string | SandboxPath,
    opts?: FilesystemOpts
  ): Promise<SandboxPath> {
    const targetStr = target instanceof SandboxPath ? target.pathStr : target
    await this.fs.rename(this.pathStr, targetStr, this.withUserOpts(opts))
    return this.withPath(targetStr, opts?.user)
  }

  /**
   * Copy a local file or directory tree recursively into this sandbox path.
   * Symlinks are not followed.
   */
  async copyFrom(
    localPath: string,
    opts?: FilesystemOpts
  ): Promise<SandboxPath> {
    const fsPromises = await import('node:fs/promises')
    const nodePath = await import('node:path')

    const srcStat = await fsPromises.lstat(localPath)
    if (srcStat.isSymbolicLink()) {
      throw new InvalidArgumentError(`Refusing to copy symlink: ${localPath}`)
    }
    if (srcStat.isFile()) {
      const content = await fsPromises.readFile(localPath)
      await this.writeBytes(new Uint8Array(content), opts)
      return this
    }
    if (!srcStat.isDirectory()) {
      throw new InvalidArgumentError(
        `Refusing to copy non-regular file: ${localPath}`
      )
    }

    const srcReal = await fsPromises.realpath(localPath)
    await this.mkdir({ ...opts, parents: true, existOk: true })

    const filesToWrite: WriteEntry[] = []

    const walkLocal = async (dir: string, relBase: string): Promise<void> => {
      const dirEntries = await fsPromises.readdir(dir, { withFileTypes: true })
      for (const entry of dirEntries) {
        if (entry.isSymbolicLink()) {
          continue
        }
        const fullPath = nodePath.join(dir, entry.name)
        const entryStat = await fsPromises.lstat(fullPath)
        if (
          entryStat.isSymbolicLink() ||
          (!entryStat.isDirectory() && !entryStat.isFile())
        ) {
          continue
        }
        const entryReal = await fsPromises.realpath(fullPath)
        if (!isPathInside(srcReal, entryReal, nodePath.sep)) {
          continue
        }
        const relPosix = relBase ? `${relBase}/${entry.name}` : entry.name
        if (entryStat.isDirectory()) {
          await this.join(relPosix).mkdir({
            ...opts,
            parents: true,
            existOk: true,
          })
          await walkLocal(fullPath, relPosix)
        } else if (entryStat.isFile()) {
          const data = await fsPromises.readFile(fullPath)
          filesToWrite.push({
            path: this.join(relPosix).asPosix(),
            data: data.buffer.slice(
              data.byteOffset,
              data.byteOffset + data.byteLength
            ),
          })
        }
      }
    }

    await walkLocal(localPath, '')

    if (filesToWrite.length > 0) {
      await this.fs.writeFiles(filesToWrite, this.withUserOpts(opts))
    }

    return this
  }

  /**
   * Copy this sandbox file or directory tree recursively to `localPath`.
   */
  async copyTo(localPath: string, opts?: FilesystemOpts): Promise<string> {
    const fsPromises = await import('node:fs/promises')
    const nodePath = await import('node:path')

    if (await this.isFile(opts)) {
      await fsPromises.mkdir(nodePath.dirname(localPath), { recursive: true })
      const bytes = await this.readBytes(opts)
      await fsPromises.writeFile(localPath, bytes)
      return localPath
    }

    await fsPromises.mkdir(localPath, { recursive: true })
    const walkRemote = async (
      remoteDir: SandboxPath,
      localDir: string
    ): Promise<void> => {
      const entries = await this.fs.list(remoteDir.asPosix(), {
        ...this.withUserOpts(opts),
        depth: 1,
      })
      for (const entry of entries) {
        const childRemote = remoteDir.join(entry.name)
        const childLocal = nodePath.join(localDir, entry.name)
        if (entry.type === FileType.DIR) {
          await fsPromises.mkdir(childLocal, { recursive: true })
          await walkRemote(childRemote, childLocal)
        } else if (
          entry.type === FileType.FILE ||
          (entry.type === FileType.SYMLINK &&
            entry.symlinkTargetType === FileType.FILE)
        ) {
          const bytes = await childRemote.readBytes(opts)
          await fsPromises.writeFile(childLocal, bytes)
        } else if (
          entry.type === FileType.SYMLINK &&
          entry.symlinkTargetType === undefined
        ) {
          // Older envd runtimes do not report symlinkTargetType;
          // attempt to read as a file and skip if it is a dir/dangling link.
          try {
            const bytes = await childRemote.readBytes(opts)
            await fsPromises.writeFile(childLocal, bytes)
          } catch (err) {
            if (!isBrokenSymlinkError(err)) {
              throw err
            }
          }
        }
      }
    }

    await walkRemote(this, localPath)
    return localPath
  }
}
