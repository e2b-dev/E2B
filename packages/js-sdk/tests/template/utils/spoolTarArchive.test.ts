import { expect, test, describe, beforeAll, afterAll, beforeEach } from 'vitest'
import {
  writeFile,
  mkdir,
  mkdtemp,
  rm,
  symlink,
  readFile,
  access,
  chmod,
  utimes,
} from 'fs/promises'
import { basename, join, dirname } from 'path'
import { tmpdir } from 'os'
import { createServer } from 'net'
import { execFileSync } from 'child_process'
import { spoolTarArchive } from '../../../src/template/utils'
import { readTarArchive, TarEntry } from '../../../src/tar/reader'

function hasSystemTar(): boolean {
  try {
    execFileSync('tar', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

describe('spoolTarArchive', () => {
  // A temp directory, so a test run never writes into the repository tree.
  let testDir: string

  beforeAll(async () => {
    testDir = await mkdtemp(join(tmpdir(), 'spoolTarArchive-test-'))
  })

  afterAll(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  beforeEach(async () => {
    await rm(testDir, { recursive: true, force: true })
    await mkdir(testDir, { recursive: true })
  })

  /**
   * Read a spooled archive's entries, then remove the spool.
   */
  async function readSpooledArchive(
    archive: Awaited<ReturnType<typeof spoolTarArchive>>
  ): Promise<TarEntry[]> {
    try {
      return await readTarArchive(archive.path)
    } finally {
      await archive.cleanup()
    }
  }

  /**
   * Archive contents as a map of path -> file contents, link target for
   * symlinks, or null for directories.
   */
  async function extractTarContents(
    archive: Awaited<ReturnType<typeof spoolTarArchive>>
  ): Promise<Map<string, Buffer | null>> {
    const contents = new Map<string, Buffer | null>()
    for (const entry of await readSpooledArchive(archive)) {
      if (entry.type === 'File') {
        contents.set(entry.path, entry.data)
      } else if (entry.type === 'Directory') {
        contents.set(entry.path, null)
      } else if (entry.type === 'SymbolicLink') {
        contents.set(entry.path, Buffer.from(entry.linkpath))
      }
    }
    return contents
  }

  /**
   * Archive entries as a map of path -> entry.
   */
  async function getTarMembers(
    archive: Awaited<ReturnType<typeof spoolTarArchive>>
  ): Promise<Map<string, TarEntry>> {
    const entries = await readSpooledArchive(archive)
    return new Map(entries.map((entry) => [entry.path, entry]))
  }

  test('should create tar with simple files', async () => {
    await writeFile(join(testDir, 'file1.txt'), 'content1')
    await writeFile(join(testDir, 'file2.txt'), 'content2')

    const archive = await spoolTarArchive('*.txt', testDir, [], false, true)
    expect(archive.size).toBeGreaterThan(0)

    const contents = await extractTarContents(archive)

    expect(contents.size).toBe(2)
    expect(contents.get('file1.txt')?.toString()).toBe('content1')
    expect(contents.get('file2.txt')?.toString()).toBe('content2')
  })

  test('should create an uncompressed tar when gzip is disabled', async () => {
    await writeFile(join(testDir, 'file1.txt'), 'content1')
    await writeFile(join(testDir, 'file2.txt'), 'content2')

    const archive = await spoolTarArchive('*.txt', testDir, [], false, false)

    try {
      const raw = await readFile(archive.path)

      // gzip streams start with the magic bytes 0x1f 0x8b — an uncompressed tar must not
      expect(raw[0]).not.toBe(0x1f)
      expect(raw.subarray(0, 2).equals(Buffer.from([0x1f, 0x8b]))).toBe(false)

      // And it should still read back to the original files
      const contents = new Map(
        (await readTarArchive(archive.path)).map((entry) => [
          entry.path,
          entry.data.toString(),
        ])
      )
      expect(contents.get('file1.txt')).toBe('content1')
      expect(contents.get('file2.txt')).toBe('content2')
    } finally {
      await archive.cleanup()
    }
  })

  test('should respect ignore patterns', async () => {
    await writeFile(join(testDir, 'file1.txt'), 'content1')
    await writeFile(join(testDir, 'file2.txt'), 'content2')
    await writeFile(join(testDir, 'temp.txt'), 'temp content')
    await writeFile(join(testDir, 'backup.txt'), 'backup content')

    const archive = await spoolTarArchive(
      '*.txt',
      testDir,
      ['temp*', 'backup*'],
      false,
      true
    )

    const contents = await extractTarContents(archive)

    expect(contents.size).toBe(2)
    expect(contents.get('file1.txt')?.toString()).toBe('content1')
    expect(contents.get('file2.txt')?.toString()).toBe('content2')
    expect(contents.has('temp.txt')).toBe(false)
    expect(contents.has('backup.txt')).toBe(false)
  })

  test('should handle nested files', async () => {
    const nestedDir = join(testDir, 'src', 'components')
    await mkdir(nestedDir, { recursive: true })

    await writeFile(join(testDir, 'src', 'index.ts'), 'index content')
    await writeFile(join(nestedDir, 'Button.tsx'), 'button content')

    const archive = await spoolTarArchive('src', testDir, [], false, true)

    const contents = await extractTarContents(archive)
    const paths = Array.from(contents.keys())
    expect(paths.some((p) => p.includes('src'))).toBe(true)
    expect(paths.some((p) => p.includes('index.ts'))).toBe(true)
    expect(paths.some((p) => p.includes('Button.tsx'))).toBe(true)
  })

  test('should resolve symlinks when enabled', async () => {
    await writeFile(join(testDir, 'original.txt'), 'original content')

    try {
      await symlink('original.txt', join(testDir, 'link.txt'))
    } catch (error: any) {
      // Skip test if symlinks are not supported on this platform
      if (error.code === 'ENOSYS' || error.code === 'EPERM') {
        return
      }
      throw error
    }

    // Test with resolveSymlinks=true
    const archive = await spoolTarArchive('*.txt', testDir, [], true, true)

    const contents = await extractTarContents(archive)
    expect(contents.get('original.txt')?.toString()).toBe('original content')
    // Symlink should be resolved (contain actual content, not link)
    expect(contents.get('link.txt')?.toString()).toBe('original content')
  })

  test('should preserve symlinks when disabled', async () => {
    await writeFile(join(testDir, 'original.txt'), 'original content')

    try {
      await symlink('original.txt', join(testDir, 'link.txt'))
    } catch (error: any) {
      // Skip test if symlinks are not supported on this platform
      if (error.code === 'ENOSYS' || error.code === 'EPERM') {
        return
      }
      throw error
    }

    // Test with resolveSymlinks=false
    const archive = await spoolTarArchive('*.txt', testDir, [], false, true)

    const members = await getTarMembers(archive)
    expect(members.get('original.txt')?.type).toBe('File')
    const link = members.get('link.txt')!
    expect(link.type).toBe('SymbolicLink')
    expect(link.linkpath).toBe('original.txt')
  })

  test('should reject dangling symlinks when resolveSymlinks is enabled', async () => {
    await writeFile(join(testDir, 'good.txt'), 'good content')

    try {
      await symlink('nonexistent.txt', join(testDir, 'dangling.txt'))
    } catch (error: any) {
      if (error.code === 'ENOSYS' || error.code === 'EPERM') {
        return
      }
      throw error
    }

    await expect(
      spoolTarArchive('*.txt', testDir, [], true, true)
    ).rejects.toThrow()
  })

  test.skipIf(process.platform === 'win32')(
    'should skip unsupported entries such as Unix sockets',
    async () => {
      await writeFile(join(testDir, 'good.txt'), 'good content')
      const sockPath = join(testDir, 'app.sock')
      const server = createServer()
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(sockPath, () => resolve())
      })

      try {
        const archive = await spoolTarArchive('*', testDir, [], false, true)
        const contents = await extractTarContents(archive)
        expect(contents.get('good.txt')?.toString()).toBe('good content')
        expect(contents.has('app.sock')).toBe(false)
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()))
      }
    }
  )

  test('should keep paths longer than 100 bytes', async () => {
    const longDir = join('a'.repeat(60), 'b'.repeat(60))
    const longName = `${'c'.repeat(120)}.txt`
    await mkdir(join(testDir, longDir), { recursive: true })
    await writeFile(join(testDir, longDir, longName), 'long')
    await symlink(longName, join(testDir, longDir, `${'d'.repeat(110)}.txt`))

    const archive = await spoolTarArchive('**/*.txt', testDir, [], false, true)
    const contents = await extractTarContents(archive)

    const longPath = `${longDir}/${longName}`.split('\\').join('/')
    expect(contents.get(longPath)?.toString()).toBe('long')
    expect(
      contents
        .get(`${longDir}/${'d'.repeat(110)}.txt`.split('\\').join('/'))
        ?.toString()
    ).toBe(longName)
  })

  test.skipIf(process.platform === 'win32')(
    'should preserve file modes and mtimes',
    async () => {
      await writeFile(join(testDir, 'run.sh'), '#!/bin/sh')
      await chmod(join(testDir, 'run.sh'), 0o750)
      await utimes(join(testDir, 'run.sh'), 1700000000, 1700000000)

      const archive = await spoolTarArchive('run.sh', testDir, [], false, true)
      const members = await getTarMembers(archive)

      expect(members.get('run.sh')?.mode).toBe(0o750)
      expect(members.get('run.sh')?.mtime?.getTime()).toBe(1700000000 * 1000)
    }
  )

  test('cleanup removes the spooled archive and its temp dir', async () => {
    await writeFile(join(testDir, 'file1.txt'), 'content1')

    const archive = await spoolTarArchive('*.txt', testDir, [], false, true)
    const spoolDir = dirname(archive.path)
    await access(spoolDir)

    await archive.cleanup()

    await expect(access(spoolDir)).rejects.toThrow()
    // Cleanup is idempotent
    await archive.cleanup()
  })

  test.skipIf(!hasSystemTar())(
    'should be readable by the system tar',
    async () => {
      const longName = `${'c'.repeat(120)}.txt`
      await writeFile(join(testDir, 'file1.txt'), 'content1')
      await writeFile(join(testDir, longName), 'long')

      const archive = await spoolTarArchive('*.txt', testDir, [], false, true)
      try {
        // A relative path, because GNU tar reads `C:\...` as `host:path`.
        const listing = execFileSync('tar', ['-tzf', basename(archive.path)], {
          cwd: dirname(archive.path),
          encoding: 'utf8',
        })
        expect(listing.split(/\r?\n/).filter(Boolean).sort()).toEqual(
          ['file1.txt', longName].sort()
        )
      } finally {
        await archive.cleanup()
      }
    }
  )
})
