import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  readFileSync,
  existsSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import {
  EntryInfo,
  FileNotFoundError,
  Filesystem,
  FileType,
  InvalidArgumentError,
  SandboxError,
  SandboxPath,
  WriteEntry,
  WriteInfo,
} from '../../../src'

class FakeFilesystem {
  files = new Map<string, Uint8Array>()
  dirs = new Set<string>(['/', '/home', '/home/user'])
  symlinks = new Map<string, string>()

  private norm(p: string): string {
    const abs = p.startsWith('/') ? p : `/home/user/${p}`
    const parts: string[] = []
    for (const seg of abs.split('/')) {
      if (!seg || seg === '.') continue
      if (seg === '..') parts.pop()
      else parts.push(seg)
    }
    return '/' + parts.join('/')
  }

  async read(
    path: string,
    opts?: { format?: 'text' | 'bytes' }
  ): Promise<string | Uint8Array> {
    let p = this.norm(path)
    if (this.symlinks.has(p)) {
      p = this.norm(this.symlinks.get(p)!)
    }
    const data = this.files.get(p)
    if (!data) throw new FileNotFoundError(`File not found: ${path}`)
    if (opts?.format === 'bytes') return new Uint8Array(data)
    return new TextDecoder().decode(data)
  }

  async write(path: string, data: string | ArrayBuffer): Promise<WriteInfo> {
    const p = this.norm(path)
    const parent = p.slice(0, p.lastIndexOf('/')) || '/'
    await this.makeDir(parent)
    const bytes =
      typeof data === 'string'
        ? new TextEncoder().encode(data)
        : new Uint8Array(data)
    this.files.set(p, bytes)
    return {
      name: p.split('/').pop() || '',
      type: FileType.FILE,
      path: p,
    }
  }

  async writeFiles(files: WriteEntry[]): Promise<WriteInfo[]> {
    const out: WriteInfo[] = []
    for (const f of files) {
      out.push(await this.write(f.path, f.data as string | ArrayBuffer))
    }
    return out
  }

  async exists(path: string): Promise<boolean> {
    const p = this.norm(path)
    return this.files.has(p) || this.dirs.has(p) || this.symlinks.has(p)
  }

  async getInfo(path: string): Promise<EntryInfo> {
    const p = this.norm(path)
    const name = p.split('/').pop() || '/'
    const now = new Date()
    if (this.symlinks.has(p)) {
      const target = this.symlinks.get(p)!
      const targetNorm = this.norm(target)
      const targetType = this.dirs.has(targetNorm)
        ? FileType.DIR
        : this.files.has(targetNorm)
          ? FileType.FILE
          : undefined
      return {
        name,
        type: FileType.SYMLINK,
        path: p,
        size: 0,
        mode: 0o777,
        permissions: 'lrwxrwxrwx',
        owner: 'user',
        group: 'user',
        modifiedTime: now,
        symlinkTarget: target,
        symlinkTargetType: targetType,
      }
    }
    if (this.dirs.has(p)) {
      return {
        name,
        type: FileType.DIR,
        path: p,
        size: 4096,
        mode: 0o755,
        permissions: 'drwxr-xr-x',
        owner: 'user',
        group: 'user',
        modifiedTime: now,
      }
    }
    const file = this.files.get(p)
    if (file) {
      return {
        name,
        type: FileType.FILE,
        path: p,
        size: file.byteLength,
        mode: 0o644,
        permissions: '-rw-r--r--',
        owner: 'user',
        group: 'user',
        modifiedTime: now,
      }
    }
    throw new FileNotFoundError(`Not found: ${path}`)
  }

  async list(path: string, opts?: { depth?: number }): Promise<EntryInfo[]> {
    const p = this.norm(path)
    if (!this.dirs.has(p)) throw new FileNotFoundError(`Dir not found: ${path}`)
    const prefix = p === '/' ? '/' : `${p}/`
    const maxDepth = opts?.depth ?? 1
    const entries: EntryInfo[] = []
    const all = [
      ...this.dirs,
      ...this.files.keys(),
      ...this.symlinks.keys(),
    ].sort()
    for (const candidate of all) {
      if (candidate === p || !candidate.startsWith(prefix)) continue
      const rel = candidate.slice(prefix.length)
      const depth = rel.split('/').length
      if (depth <= maxDepth) {
        entries.push(await this.getInfo(candidate))
      }
    }
    return entries
  }

  async makeDir(path: string): Promise<boolean> {
    const p = this.norm(path)
    if (this.dirs.has(p)) return false
    let cur = ''
    for (const part of p.split('/').filter(Boolean)) {
      cur += `/${part}`
      this.dirs.add(cur)
    }
    return true
  }

  async remove(path: string): Promise<void> {
    const p = this.norm(path)
    if (this.files.delete(p) || this.symlinks.delete(p)) return
    if (this.dirs.has(p)) {
      const prefix = `${p}/`
      for (const d of this.dirs) {
        if (d === p || d.startsWith(prefix)) this.dirs.delete(d)
      }
      for (const f of this.files.keys()) {
        if (f.startsWith(prefix)) this.files.delete(f)
      }
      return
    }
    throw new FileNotFoundError(`Not found: ${path}`)
  }

  async rename(oldPath: string, newPath: string): Promise<EntryInfo> {
    const src = this.norm(oldPath)
    const dst = this.norm(newPath)
    const file = this.files.get(src)
    if (file) {
      this.files.delete(src)
      this.files.set(dst, file)
      return this.getInfo(dst)
    }
    throw new FileNotFoundError(`Not found: ${oldPath}`)
  }
}

describe('SandboxPath', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('pure path operations', () => {
    const fs = new FakeFilesystem() as unknown as Filesystem
    const p = new SandboxPath('/home/user/project/main.ts', fs)

    expect(p.name).toBe('main.ts')
    expect(p.stem).toBe('main')
    expect(p.suffix).toBe('.ts')
    expect(p.parent.asPosix()).toBe('/home/user/project')
    expect(p.parts).toEqual(['/', 'home', 'user', 'project', 'main.ts'])
    expect(p.isAbsolute()).toBe(true)
    expect(p.withName('index.js').asPosix()).toBe('/home/user/project/index.js')
    expect(p.withSuffix('.mts').asPosix()).toBe('/home/user/project/main.mts')
    expect(p.relativeTo('/home/user')).toBe('project/main.ts')
  })

  test('unlink rejects directories but allows symlinks to directories', async () => {
    const fake = new FakeFilesystem()
    const fs = fake as unknown as Filesystem
    const userDir = new SandboxPath('/home/user', fs)

    const proj = userDir.join('project')
    await proj.mkdir({ parents: true })
    await proj.join('keep.txt').writeText('keep')

    await expect(proj.unlink()).rejects.toThrow(/Is a directory/)
    expect(await proj.exists()).toBe(true)
    expect(await proj.join('keep.txt').exists()).toBe(true)

    fake.symlinks.set('/home/user/dir_link', '/home/user/project')
    const link = userDir.join('dir_link')
    await link.unlink()
    expect(await link.exists()).toBe(false)
    expect(await proj.exists()).toBe(true)
  })

  test('copyFrom and copyTo transfer directories and skip symlinks', async () => {
    const fake = new FakeFilesystem()
    const fs = fake as unknown as Filesystem
    const userDir = new SandboxPath('/home/user', fs)

    const baseTmp = mkdtempSync(join(tmpdir(), 'e2b-jspath-'))
    tempDirs.push(baseTmp)

    const outsideSecret = join(baseTmp, 'secret.txt')
    writeFileSync(outsideSecret, 'TOP_SECRET', 'utf-8')

    const srcDir = join(baseTmp, 'src')
    mkdirSync(join(srcDir, 'nested'), { recursive: true })
    writeFileSync(join(srcDir, 'a.txt'), 'hello', 'utf-8')
    writeFileSync(join(srcDir, 'nested', 'b.txt'), 'world', 'utf-8')
    symlinkSync(outsideSecret, join(srcDir, 'leak.txt'))

    const remoteDir = userDir.join('uploaded')
    await remoteDir.copyFrom(srcDir)

    expect(await remoteDir.join('a.txt').readText()).toBe('hello')
    expect(await remoteDir.join('nested', 'b.txt').readText()).toBe('world')
    expect(await remoteDir.join('leak.txt').exists()).toBe(false)

    await expect(
      userDir.join('bad').copyFrom(join(srcDir, 'leak.txt'))
    ).rejects.toThrow(InvalidArgumentError)

    const dstDir = join(baseTmp, 'dst')
    await remoteDir.copyTo(dstDir)
    expect(readFileSync(join(dstDir, 'a.txt'), 'utf-8')).toBe('hello')
    expect(readFileSync(join(dstDir, 'nested', 'b.txt'), 'utf-8')).toBe('world')
    expect(existsSync(join(dstDir, 'leak.txt'))).toBe(false)
  })

  test('copyTo skips directory symlinks inside source tree', async () => {
    const fake = new FakeFilesystem()
    const fs = fake as unknown as Filesystem
    const userDir = new SandboxPath('/home/user', fs)

    const src = userDir.join('dl_src')
    await src.join('sub').mkdir({ parents: true })
    await src.join('sub', 'ok.txt').writeText('ok')
    fake.symlinks.set('/home/user/dl_src/dir_link', '/home/user/dl_src/sub')

    const baseTmp = mkdtempSync(join(tmpdir(), 'e2b-jspath-dl-'))
    tempDirs.push(baseTmp)
    await src.copyTo(baseTmp)

    expect(readFileSync(join(baseTmp, 'sub', 'ok.txt'), 'utf-8')).toBe('ok')
    expect(existsSync(join(baseTmp, 'dir_link'))).toBe(false)
  })

  test('iterdir and rename preserve explicit user override on returned paths', async () => {
    const fake = new FakeFilesystem()
    const fs = fake as unknown as Filesystem
    const userDir = new SandboxPath('/home/user', fs, 'user')

    await userDir.join('item.txt').writeText('hello')
    const children = await userDir.iterdir({ user: 'root' })
    expect(children).toHaveLength(1)
    expect((children[0] as unknown as { user?: string }).user).toBe('root')

    const renamed = await userDir
      .join('item.txt')
      .rename('/home/user/renamed.txt', { user: 'root' })
    expect((renamed as unknown as { user?: string }).user).toBe('root')
  })

  test('copyTo downloads file symlinks when symlinkTargetType is undefined', async () => {
    const fake = new FakeFilesystem()
    const origGetInfo = fake.getInfo.bind(fake)
    fake.getInfo = async (path: string) => {
      const info = await origGetInfo(path)
      return { ...info, symlinkTargetType: undefined }
    }

    const fs = fake as unknown as Filesystem
    const userDir = new SandboxPath('/home/user', fs)
    const src = userDir.join('legacy_src')
    await src.join('sub').mkdir({ parents: true })
    await src.join('target.txt').writeText('linked')
    fake.symlinks.set(
      '/home/user/legacy_src/file_link',
      '/home/user/legacy_src/target.txt'
    )
    fake.symlinks.set(
      '/home/user/legacy_src/dir_link',
      '/home/user/legacy_src/sub'
    )

    const baseTmp = mkdtempSync(join(tmpdir(), 'e2b-jspath-legacy-'))
    tempDirs.push(baseTmp)
    await src.copyTo(baseTmp)

    expect(readFileSync(join(baseTmp, 'file_link'), 'utf-8')).toBe('linked')
    expect(existsSync(join(baseTmp, 'dir_link'))).toBe(false)

    // Broken symlinks (ELOOP / ENOTDIR HTTP 500) are skipped without aborting
    fake.symlinks.set(
      '/home/user/legacy_src/loop_link',
      '/home/user/legacy_src/loop_link'
    )
    fake.symlinks.set(
      '/home/user/legacy_src/notdir_link',
      '/home/user/legacy_src/target.txt/child'
    )
    const origRead = fake.read.bind(fake)
    fake.read = async (
      path: string,
      opts?: { format?: 'text' | 'bytes' }
    ): Promise<string | Uint8Array> => {
      if (path === '/home/user/legacy_src/loop_link') {
        throw new SandboxError('too many levels of symbolic links')
      }
      if (path === '/home/user/legacy_src/notdir_link') {
        throw new SandboxError('not a directory')
      }
      if (path === '/home/user/legacy_src/perm_link') {
        throw new SandboxError(
          "error opening file '/home/user/not a directory/perm_link': permission denied"
        )
      }
      return origRead(path, opts)
    }
    const brokenTmp = mkdtempSync(join(tmpdir(), 'e2b-jspath-broken-'))
    tempDirs.push(brokenTmp)
    await src.copyTo(brokenTmp)
    expect(readFileSync(join(brokenTmp, 'file_link'), 'utf-8')).toBe('linked')
    expect(existsSync(join(brokenTmp, 'loop_link'))).toBe(false)
    expect(existsSync(join(brokenTmp, 'notdir_link'))).toBe(false)

    // HTTP 500 permission errors on symlinks without target type must propagate
    fake.symlinks.set('/home/user/legacy_src/perm_link', '/root/secret.txt')
    const permTmp = mkdtempSync(join(tmpdir(), 'e2b-jspath-perm-'))
    tempDirs.push(permTmp)
    await expect(src.copyTo(permTmp)).rejects.toThrow('permission denied')
  })
})
