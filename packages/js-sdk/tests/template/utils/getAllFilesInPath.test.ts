import {
  expect,
  test,
  describe,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  vi,
} from 'vitest'
import { createHash, randomBytes } from 'crypto'
import fs, { statSync } from 'fs'
import {
  appendFile,
  chmod,
  writeFile,
  mkdir,
  mkdtemp,
  rm,
  symlink,
} from 'fs/promises'
import { tmpdir } from 'os'
import { join, basename, relative, resolve } from 'path'
import {
  calculateFilesHash,
  getAllFilesInPath,
  readDockerignore,
} from '../../../src/template/utils'

describe('getAllFilesInPath', () => {
  // A temp directory, so a test run never writes into the repository tree.
  let testDir: string

  beforeAll(async () => {
    testDir = await mkdtemp(join(tmpdir(), 'getAllFilesInPath-test-'))
  })

  afterAll(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  beforeEach(async () => {
    await rm(testDir, { recursive: true, force: true })
    await mkdir(testDir, { recursive: true })
  })

  test('should return files matching a simple pattern', async () => {
    // Create test files
    await writeFile(join(testDir, 'file1.txt'), 'content1')
    await writeFile(join(testDir, 'file2.txt'), 'content2')
    await writeFile(join(testDir, 'file3.js'), 'content3')

    const files = await getAllFilesInPath('*.txt', testDir, [])

    expect(files).toHaveLength(2)
    expect(files.some((f) => f.endsWith('file1.txt'))).toBe(true)
    expect(files.some((f) => f.endsWith('file2.txt'))).toBe(true)
    expect(files.some((f) => f.endsWith('file3.js'))).toBe(false)
  })

  test('should handle directory patterns recursively', async () => {
    // Create nested directory structure
    await mkdir(join(testDir, 'src'), { recursive: true })
    await mkdir(join(testDir, 'src', 'components'), { recursive: true })
    await mkdir(join(testDir, 'src', 'utils'), { recursive: true })

    await writeFile(join(testDir, 'src', 'index.ts'), 'index content')
    await writeFile(
      join(testDir, 'src', 'components', 'Button.tsx'),
      'button content'
    )
    await writeFile(
      join(testDir, 'src', 'utils', 'helper.ts'),
      'helper content'
    )
    await writeFile(join(testDir, 'README.md'), 'readme content')

    const files = await getAllFilesInPath('src', testDir, [])

    expect(files).toHaveLength(6) // 3 files + 3 directories (src, components, utils)
    expect(files.some((f) => f.endsWith('index.ts'))).toBe(true)
    expect(files.some((f) => f.endsWith('Button.tsx'))).toBe(true)
    expect(files.some((f) => f.endsWith('helper.ts'))).toBe(true)
    expect(files.some((f) => f.endsWith('README.md'))).toBe(false)
  })

  test('should respect ignore patterns', async () => {
    // Create test files
    await writeFile(join(testDir, 'file1.txt'), 'content1')
    await writeFile(join(testDir, 'file2.txt'), 'content2')
    await writeFile(join(testDir, 'temp.txt'), 'temp content')
    await writeFile(join(testDir, 'backup.txt'), 'backup content')

    const files = await getAllFilesInPath('*.txt', testDir, [
      'temp*',
      'backup*',
    ])

    expect(files).toHaveLength(2)
    expect(files.some((f) => f.endsWith('file1.txt'))).toBe(true)
    expect(files.some((f) => f.endsWith('file2.txt'))).toBe(true)
    expect(files.some((f) => f.endsWith('temp.txt'))).toBe(false)
    expect(files.some((f) => f.endsWith('backup.txt'))).toBe(false)
  })

  test('should handle complex ignore patterns', async () => {
    // Create nested structure with various file types
    await mkdir(join(testDir, 'src'), { recursive: true })
    await mkdir(join(testDir, 'src', 'components'), { recursive: true })
    await mkdir(join(testDir, 'src', 'utils'), { recursive: true })
    await mkdir(join(testDir, 'tests'), { recursive: true })

    await writeFile(join(testDir, 'src', 'index.ts'), 'index content')
    await writeFile(
      join(testDir, 'src', 'components', 'Button.tsx'),
      'button content'
    )
    await writeFile(
      join(testDir, 'src', 'utils', 'helper.ts'),
      'helper content'
    )
    await writeFile(join(testDir, 'tests', 'test.spec.ts'), 'test content')
    await writeFile(
      join(testDir, 'src', 'components', 'Button.test.tsx'),
      'test content'
    )
    await writeFile(
      join(testDir, 'src', 'utils', 'helper.spec.ts'),
      'spec content'
    )

    const files = await getAllFilesInPath('src', testDir, [
      '**/*.test.*',
      '**/*.spec.*',
    ])

    expect(files).toHaveLength(6) // 3 files + 3 directories (src, components, utils)
    expect(files.some((f) => f.endsWith('index.ts'))).toBe(true)
    expect(files.some((f) => f.endsWith('Button.tsx'))).toBe(true)
    expect(files.some((f) => f.endsWith('helper.ts'))).toBe(true)
    expect(files.some((f) => f.endsWith('Button.test.tsx'))).toBe(false)
    expect(files.some((f) => f.endsWith('helper.spec.ts'))).toBe(false)
  })

  test('should handle empty directories', async () => {
    await mkdir(join(testDir, 'empty'), { recursive: true })
    await writeFile(join(testDir, 'file.txt'), 'content')

    const files = await getAllFilesInPath('empty', testDir, [])

    expect(files).toHaveLength(1) // The empty directory itself
  })

  test('should handle mixed files and directories', async () => {
    // Create a mix of files and directories
    await writeFile(join(testDir, 'file1.txt'), 'content1')
    await mkdir(join(testDir, 'dir1'), { recursive: true })
    await writeFile(join(testDir, 'dir1', 'file2.txt'), 'content2')
    await writeFile(join(testDir, 'file3.txt'), 'content3')

    const files = await getAllFilesInPath('*', testDir, [])

    expect(files).toHaveLength(4) // 3 files + 1 directory
    expect(files.some((f) => f.endsWith('file1.txt'))).toBe(true)
    expect(files.some((f) => f.endsWith('file2.txt'))).toBe(true)
    expect(files.some((f) => f.endsWith('file3.txt'))).toBe(true)
  })

  test('should handle glob patterns with subdirectories', async () => {
    // Create nested structure
    await mkdir(join(testDir, 'src'), { recursive: true })
    await mkdir(join(testDir, 'src', 'components'), { recursive: true })
    await mkdir(join(testDir, 'src', 'utils'), { recursive: true })

    await writeFile(join(testDir, 'src', 'index.ts'), 'index content')
    await writeFile(
      join(testDir, 'src', 'components', 'Button.tsx'),
      'button content'
    )
    await writeFile(
      join(testDir, 'src', 'utils', 'helper.ts'),
      'helper content'
    )
    await writeFile(
      join(testDir, 'src', 'components', 'Button.css'),
      'css content'
    )

    const files = await getAllFilesInPath('src/**/*', testDir, [])

    expect(files).toHaveLength(6) // 4 files + 2 directories (components, utils)
    expect(files.some((f) => f.endsWith('index.ts'))).toBe(true)
    expect(files.some((f) => f.endsWith('Button.tsx'))).toBe(true)
    expect(files.some((f) => f.endsWith('helper.ts'))).toBe(true)
    expect(files.some((f) => f.endsWith('Button.css'))).toBe(true)
  })

  test('should handle specific file extensions', async () => {
    await writeFile(join(testDir, 'file1.ts'), 'ts content')
    await writeFile(join(testDir, 'file2.js'), 'js content')
    await writeFile(join(testDir, 'file3.tsx'), 'tsx content')
    await writeFile(join(testDir, 'file4.css'), 'css content')

    const files = await getAllFilesInPath('*.ts', testDir, [])

    expect(files).toHaveLength(1)
    expect(files.some((f) => f.endsWith('file1.ts'))).toBe(true)
  })

  test('should return sorted files', async () => {
    await writeFile(join(testDir, 'zebra.txt'), 'z content')
    await writeFile(join(testDir, 'apple.txt'), 'a content')
    await writeFile(join(testDir, 'banana.txt'), 'b content')

    const files = await getAllFilesInPath('*.txt', testDir, [])

    expect(files).toHaveLength(3)
    // Files must be returned sorted by full path so the files hash is
    // independent of filesystem traversal order
    const fileNames = files.map((f) => basename(f))
    expect(fileNames).toEqual(['apple.txt', 'banana.txt', 'zebra.txt'])
  })

  test('should return nested files sorted by full path', async () => {
    await mkdir(join(testDir, 'b'), { recursive: true })
    await mkdir(join(testDir, 'a'), { recursive: true })
    await writeFile(join(testDir, 'zebra.txt'), 'z content')
    await writeFile(join(testDir, 'b', 'file.txt'), 'b content')
    await writeFile(join(testDir, 'a', 'file.txt'), 'a content')

    const files = await getAllFilesInPath('*', testDir, [])

    const paths = [...files]
    expect(paths).toEqual([...paths].sort())
  })

  test('should handle no matching files', async () => {
    await writeFile(join(testDir, 'file.txt'), 'content')

    const files = await getAllFilesInPath('*.js', testDir, [])

    expect(files).toHaveLength(0)
  })

  test('should include dotfiles', async () => {
    // Create regular and dotfiles
    await writeFile(join(testDir, 'file.txt'), 'content')
    await writeFile(join(testDir, '.env'), 'SECRET=123')
    await writeFile(join(testDir, '.gitignore'), 'node_modules')

    const files = await getAllFilesInPath('*', testDir, [])

    expect(files).toHaveLength(3)
    expect(files.some((f) => f.endsWith('file.txt'))).toBe(true)
    expect(files.some((f) => f.endsWith('.env'))).toBe(true)
    expect(files.some((f) => f.endsWith('.gitignore'))).toBe(true)
  })

  test('should include dotfiles in subdirectories', async () => {
    await mkdir(join(testDir, 'src'), { recursive: true })
    await writeFile(join(testDir, 'src', 'index.ts'), 'content')
    await writeFile(join(testDir, 'src', '.env.local'), 'SECRET=123')

    const files = await getAllFilesInPath('src', testDir, [])

    expect(files.some((f) => f.endsWith('index.ts'))).toBe(true)
    expect(files.some((f) => f.endsWith('.env.local'))).toBe(true)
  })

  test('should include dotdirectories and their contents', async () => {
    await mkdir(join(testDir, '.hidden'), { recursive: true })
    await writeFile(join(testDir, '.hidden', 'config.json'), '{}')
    await writeFile(join(testDir, 'visible.txt'), 'content')

    const files = await getAllFilesInPath('*', testDir, [])

    expect(files.some((f) => f.endsWith('.hidden'))).toBe(true)
    expect(files.some((f) => f.endsWith('config.json'))).toBe(true)
    expect(files.some((f) => f.endsWith('visible.txt'))).toBe(true)
  })

  test('should respect ignore patterns for dotfiles', async () => {
    await writeFile(join(testDir, '.env'), 'SECRET=123')
    await writeFile(join(testDir, '.gitignore'), 'node_modules')
    await writeFile(join(testDir, 'file.txt'), 'content')

    const files = await getAllFilesInPath('*', testDir, ['.env'])

    expect(files).toHaveLength(2)
    expect(files.some((f) => f.endsWith('.env'))).toBe(false)
    expect(files.some((f) => f.endsWith('.gitignore'))).toBe(true)
    expect(files.some((f) => f.endsWith('file.txt'))).toBe(true)
  })

  test('should handle listing all files in current directory with dot pattern', async () => {
    // Create a small directory tree inside the test directory
    await writeFile(join(testDir, 'root.txt'), 'root')
    await mkdir(join(testDir, 'subdir'), { recursive: true })
    await writeFile(join(testDir, 'subdir', 'nested.txt'), 'nested')

    const files = await getAllFilesInPath('.', testDir, [])

    // We should get at least the testDir itself (.) plus its children
    expect(files.length).toBeGreaterThanOrEqual(3)

    // All returned paths must stay within the testDir - we must not traverse the whole filesystem
    const allWithinTestDir = files.every((f) =>
      resolve(testDir, f).startsWith(testDir)
    )
    expect(allWithinTestDir).toBe(true)
  })

  test('should handle complex ignore patterns with directories', async () => {
    // Create a complex structure
    await mkdir(join(testDir, 'src'), { recursive: true })
    await mkdir(join(testDir, 'src', 'components'), { recursive: true })
    await mkdir(join(testDir, 'src', 'utils'), { recursive: true })
    await mkdir(join(testDir, 'src', 'tests'), { recursive: true })
    await mkdir(join(testDir, 'dist'), { recursive: true })

    await writeFile(join(testDir, 'src', 'index.ts'), 'index content')
    await writeFile(
      join(testDir, 'src', 'components', 'Button.tsx'),
      'button content'
    )
    await writeFile(
      join(testDir, 'src', 'utils', 'helper.ts'),
      'helper content'
    )
    await writeFile(
      join(testDir, 'src', 'tests', 'test.spec.ts'),
      'test content'
    )
    await writeFile(join(testDir, 'dist', 'bundle.js'), 'bundle content')
    await writeFile(join(testDir, 'README.md'), 'readme content')

    const files = await getAllFilesInPath('src', testDir, [
      '**/tests/**',
      '**/*.spec.*',
    ])

    // 3 files + 4 directories (src, components, utils and the emptied tests,
    // since `tests/**` matches the contents of `tests`, as in Docker)
    expect(files).toHaveLength(7)
    expect(files.some((f) => f.endsWith('index.ts'))).toBe(true)
    expect(files.some((f) => f.endsWith('Button.tsx'))).toBe(true)
    expect(files.some((f) => f.endsWith('helper.ts'))).toBe(true)
    expect(files.some((f) => f.endsWith('test.spec.ts'))).toBe(false)
  })

  describe('.dockerignore semantics', () => {
    const relativePaths = async (src: string, ignorePatterns: string[]) =>
      (await getAllFilesInPath(src, testDir, ignorePatterns))
        .map((f) => f || '.')
        .sort()

    beforeEach(async () => {
      await mkdir(join(testDir, 'node_modules', 'pkg'), { recursive: true })
      await mkdir(join(testDir, 'src', 'generated'), { recursive: true })
      await mkdir(join(testDir, 'src', 'node_modules'), { recursive: true })
      await mkdir(join(testDir, '.git'), { recursive: true })
      await writeFile(join(testDir, '.env'), 'SECRET=1')
      await writeFile(join(testDir, 'node_modules', 'pkg', 'index.js'), 'x')
      await writeFile(join(testDir, 'src', 'app.ts'), 'x')
      await writeFile(join(testDir, 'src', 'app.spec.ts'), 'x')
      await writeFile(join(testDir, 'src', 'generated', 'api.ts'), 'x')
      await writeFile(join(testDir, 'src', 'node_modules', 'lib.js'), 'x')
      await writeFile(join(testDir, '.git', 'HEAD'), 'ref')
    })

    const patterns = [
      '.env',
      'node_modules',
      '.git',
      '**/*.spec.*',
      'src/generated',
    ]

    test.each(['.', './', './src', 'src', 'src/.', 'src/../src'])(
      'should exclude ignored directories with their contents for %s',
      async (src) => {
        const files = await relativePaths(src, patterns)
        const expected = [
          'src',
          'src/app.ts',
          'src/node_modules',
          'src/node_modules/lib.js',
        ]
        const copiesRoot = src === '.' || src === './'
        expect(files).toEqual(copiesRoot ? ['.', ...expected] : expected)
      }
    )

    test('should ignore a leading slash and a trailing slash', async () => {
      const files = await relativePaths('.', [
        '/node_modules',
        '/.git/',
        'src/',
      ])
      expect(files).toEqual(['.', '.env'])
    })

    test('should never exclude the context root', async () => {
      const files = await relativePaths('.', ['.', '.*', 'src', 'node_modules'])
      expect(files).toEqual(['.'])
    })

    test('should not copy paths inside an ignored directory', async () => {
      const files = await relativePaths('node_modules/pkg', ['node_modules'])
      expect(files).toEqual([])
    })

    test('should re-include paths matched by a negated pattern', async () => {
      const files = await relativePaths('.', [
        '*',
        '!src',
        'src/generated',
        '!node_modules/pkg/index.js',
      ])
      expect(files).toEqual([
        '.',
        'node_modules/pkg/index.js',
        'src',
        'src/app.spec.ts',
        'src/app.ts',
        'src/node_modules',
        'src/node_modules/lib.js',
      ])
    })

    test('should not re-include a path through a negated parent directory', async () => {
      const files = await relativePaths('.', ['src/app.ts', '**/*.js', '!src'])
      expect(files).not.toContain('src/app.ts')
      expect(files).not.toContain('src/node_modules/lib.js')
      expect(files).toContain('src/app.spec.ts')
    })

    test('should match a leading globstar with a literal suffix', async () => {
      for (const name of ['root.txt', 'src/nested.txt', 'keep.txt.bak']) {
        await writeFile(join(testDir, name), 'x')
      }
      const files = await relativePaths('.', ['**.txt', '**/generated'])
      expect(files).not.toContain('root.txt')
      expect(files).not.toContain('src/nested.txt')
      expect(files).not.toContain('src/generated/api.ts')
      expect(files).toContain('keep.txt.bak')
    })

    test('should match characters outside the BMP as a single character', async () => {
      for (const name of ['😀.txt', '😀😀.txt']) {
        await writeFile(join(testDir, name), 'x')
      }
      const files = await relativePaths('*', ['?.txt'])
      expect(files).not.toContain('😀.txt')
      expect(files).toContain('😀😀.txt')
      expect(await relativePaths('*', ['[😀]?.txt'])).not.toContain('😀😀.txt')
    })

    test('should make absolute patterns inside the context relative', async () => {
      const files = await relativePaths('.', [
        join(testDir, 'src'),
        join(testDir, 'node_modules', '**'),
        '.git',
      ])
      expect(files).toEqual(['.', '.env', 'node_modules'])
    })

    test('should match regex special characters literally', async () => {
      await writeFile(join(testDir, 'file (1).txt'), 'x')
      await writeFile(join(testDir, 'c++'), 'x')
      await writeFile(join(testDir, 'a'), 'x')
      const files = await relativePaths('*', ['file (1).txt', 'c++', 'a|b'])
      expect(files).not.toContain('file (1).txt')
      expect(files).not.toContain('c++')
      expect(files).toContain('a')
    })

    test('should throw on an invalid pattern', async () => {
      await expect(getAllFilesInPath('.', testDir, ['[abc'])).rejects.toThrow(
        "Invalid ignore pattern '[abc'"
      )
    })

    test.skipIf(process.platform === 'win32')(
      'should handle escapes in a bracket expression like Python',
      async () => {
        await expect(
          getAllFilesInPath('.', testDir, ['[\\q]'])
        ).rejects.toThrow("Invalid ignore pattern '[\\q]'")
        await writeFile(join(testDir, 'a'), 'x')
        expect(await relativePaths('*', ['[\\a]'])).toContain('a')
        await writeFile(join(testDir, 'b'), 'x')
        await writeFile(join(testDir, 'c'), 'x')
        const files = await relativePaths('*', ['[\\x61]', '[\\142]'])
        expect(files).not.toContain('a')
        expect(files).not.toContain('b')
        expect(files).toContain('c')
      }
    )

    test('should keep the files hash stable when ignored files change', async () => {
      const hash = () =>
        calculateFilesHash('.', '/app', testDir, ['.git'], false, undefined)
      const before = await hash()
      await appendFile(join(testDir, '.git', 'HEAD'), 'x')
      expect(await hash()).toBe(before)
    })

    test('should match a caret literally outside a bracket expression', async () => {
      for (const name of ['report^draft.txt', 'ax', 'bx']) {
        await writeFile(join(testDir, name), 'x')
      }
      const files = await relativePaths('*', ['report^draft.txt', '[^a]x'])
      expect(files).not.toContain('report^draft.txt')
      expect(files).not.toContain('bx')
      expect(files).toContain('ax')
    })

    test('should not walk the recursive matches of a directory again', async () => {
      const files = await relativePaths('**/*', patterns)
      expect(files).toEqual([
        'src',
        'src/app.ts',
        'src/node_modules',
        'src/node_modules/lib.js',
      ])
    })

    test('should not read ignored directories', async () => {
      const readdir = vi.spyOn(fs.promises, 'readdir')
      try {
        await relativePaths('.', patterns)
        const readDirs = readdir.mock.calls.map(([dir]) =>
          relative(testDir, String(dir)).replace(/\\/g, '/')
        )
        expect(readDirs).toContain('src')
        expect(readDirs).not.toContain('node_modules')
        expect(readDirs).not.toContain('.git')
        expect(readDirs).not.toContain('src/generated')
      } finally {
        readdir.mockRestore()
      }
    })

    test.skipIf(process.platform === 'win32')(
      'should copy a symlink to a directory without its contents',
      async () => {
        await mkdir(join(testDir, 'real'))
        await writeFile(join(testDir, 'real', 'secret.txt'), 'x')
        await symlink('real', join(testDir, 'linked'))
        expect(await relativePaths('linked', [])).toEqual(['linked'])
      }
    )

    test('should keep the files hash stable when ignored files grow a directory', async () => {
      const hash = () =>
        calculateFilesHash(
          '.',
          '/app',
          testDir,
          ['node_modules/*'],
          false,
          undefined
        )
      const before = await hash()
      for (let i = 0; i < 300; i++) {
        await writeFile(
          join(testDir, 'node_modules', `ignored-file-with-a-long-name-${i}`),
          'x'
        )
      }
      expect(await hash()).toBe(before)
    })

    test('should not expand braces', async () => {
      await writeFile(join(testDir, 'a.txt'), 'x')
      await writeFile(join(testDir, 'b.{txt,md}'), 'x')
      const files = await relativePaths('*', ['*.{txt,md}'])
      expect(files).toContain('a.txt')
      expect(files).not.toContain('b.{txt,md}')
    })

    test('should strip a UTF-8 BOM from .dockerignore', async () => {
      await writeFile(
        join(testDir, '.dockerignore'),
        '\uFEFF.env\n# comment\n\nsrc\n'
      )
      expect(readDockerignore(testDir)).toEqual(['.env', 'src'])
    })
  })
})

describe('getAllFilesInPath source patterns', () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), 'getAllFilesInPath-src-test-'))
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  test('should match parentheses literally', async () => {
    await writeFile(join(testDir, 'report (1).txt'), 'x')
    await writeFile(join(testDir, 'report 1.txt'), 'x')
    expect(await getAllFilesInPath('report (1).txt', testDir, [])).toEqual([
      'report (1).txt',
    ])
  })

  test('should match braces literally', async () => {
    await writeFile(join(testDir, 'a.ts'), 'x')
    await writeFile(join(testDir, '{a,b}.ts'), 'x')
    expect(await getAllFilesInPath('{a,b}.ts', testDir, [])).toEqual([
      '{a,b}.ts',
    ])
  })

  test('should follow symlinked directories matched by a wildcard', async () => {
    await mkdir(join(testDir, 'src', 'real'), { recursive: true })
    await mkdir(join(testDir, 'target'))
    await writeFile(join(testDir, 'src', 'real', 'config.json'), 'x')
    await writeFile(join(testDir, 'target', 'config.json'), 'x')
    await symlink(join('..', 'target'), join(testDir, 'src', 'link'))
    expect(await getAllFilesInPath('src/*/config.json', testDir, [])).toEqual([
      'src/link/config.json',
      'src/real/config.json',
    ])
  })

  test('should follow one symlink for a globstar that is not first', async () => {
    await mkdir(join(testDir, 'src'))
    await mkdir(join(testDir, 'target', 'inner'), { recursive: true })
    await writeFile(join(testDir, 'target', 'a.ts'), 'x')
    await writeFile(join(testDir, 'target', 'inner', 'b.ts'), 'x')
    await symlink(join('..', 'target'), join(testDir, 'src', 'link'))
    expect(await getAllFilesInPath('src/**/*.ts', testDir, [])).toEqual([
      'src/link/a.ts',
    ])
    expect(await getAllFilesInPath('**/a.ts', testDir, [])).toEqual([
      'target/a.ts',
    ])
    expect(await getAllFilesInPath('./**/a.ts', testDir, [])).toEqual([
      'src/link/a.ts',
      'target/a.ts',
    ])
  })

  test.each(['darwin', 'win32', 'linux'])(
    'should match case %s like the platform default',
    async (platform) => {
      await writeFile(join(testDir, 'README.MD'), 'x')
      const original = process.platform
      Object.defineProperty(process, 'platform', { value: platform })
      try {
        expect(await getAllFilesInPath('*.md', testDir, [])).toEqual(
          platform === 'linux' ? [] : ['README.MD']
        )
      } finally {
        Object.defineProperty(process, 'platform', { value: original })
      }
    }
  )

  test.each(['darwin', 'win32'])(
    'should match literal paths case-insensitively on %s',
    async (platform) => {
      await mkdir(join(testDir, 'src'))
      await writeFile(join(testDir, 'src', 'a.txt'), 'x')
      const original = process.platform
      Object.defineProperty(process, 'platform', { value: platform })
      try {
        expect(await getAllFilesInPath('Src/A.TXT', testDir, [])).toEqual([
          'src/a.txt',
        ])
      } finally {
        Object.defineProperty(process, 'platform', { value: original })
      }
    }
  )

  // On Windows a backslash separates paths instead of escaping
  test.skipIf(process.platform === 'win32')(
    'should match escaped characters in brackets literally',
    async () => {
      await writeFile(join(testDir, 'd.txt'), 'x')
      await writeFile(join(testDir, '5.txt'), 'x')
      expect(await getAllFilesInPath('[\\d].txt', testDir, [])).toEqual([
        'd.txt',
      ])
    }
  )

  test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'should find a literal path under an unreadable directory',
    async () => {
      await mkdir(join(testDir, 'locked'))
      await writeFile(join(testDir, 'locked', 'f.txt'), 'x')
      await chmod(join(testDir, 'locked'), 0o311)
      try {
        expect(await getAllFilesInPath('locked/f.txt', testDir, [])).toEqual([
          'locked/f.txt',
        ])
        expect(await getAllFilesInPath('locked/**', testDir, [])).toEqual([
          'locked',
        ])
      } finally {
        await chmod(join(testDir, 'locked'), 0o755)
      }
    }
  )

  test('should match nothing for an empty source', async () => {
    await writeFile(join(testDir, 'a.txt'), 'x')
    expect(await getAllFilesInPath('', testDir, [])).toEqual([])
  })

  test('should match an invalid source pattern literally', async () => {
    await mkdir(join(testDir, 'logs[2024'))
    await writeFile(join(testDir, 'logs[2024', 'a.txt'), 'x')
    expect(await getAllFilesInPath('logs[2024/a.txt', testDir, [])).toEqual([
      'logs[2024/a.txt',
    ])
    expect(await getAllFilesInPath('src/[', testDir, [])).toEqual([])
  })

  test('should negate a bracket expression with !', async () => {
    await writeFile(join(testDir, 'a.ts'), 'x')
    await writeFile(join(testDir, 'b.ts'), 'x')
    expect(await getAllFilesInPath('[!a].ts', testDir, [])).toEqual(['b.ts'])
    expect(await getAllFilesInPath('[^a].ts', testDir, [])).toEqual(['b.ts'])
  })

  test('should keep ! inside a bracket expression literal', async () => {
    await writeFile(join(testDir, '!.txt'), 'x')
    await writeFile(join(testDir, '^.txt'), 'x')
    expect(await getAllFilesInPath('[[!].txt', testDir, [])).toEqual(['!.txt'])
  })

  test('should keep wildcards after an unclosed bracket', async () => {
    await writeFile(join(testDir, 'report [draft1.txt'), 'x')
    await writeFile(join(testDir, 'other.txt'), 'x')
    expect(await getAllFilesInPath('report [draft*.txt', testDir, [])).toEqual([
      'report [draft1.txt',
    ])
  })
})

describe('calculateFilesHash', () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), 'calculateFilesHash-test-'))
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(testDir, { recursive: true, force: true })
  })

  test('should hash file content spanning multiple read chunks', async () => {
    const content = randomBytes(3 * 1024 * 1024 + 123)
    const filePath = join(testDir, 'big.bin')
    await writeFile(filePath, content)
    const stats = statSync(filePath)

    const expected = createHash('sha256')
      .update('COPY big.bin /app')
      .update('big.bin')
      .update(stats.mode.toString())
      .update(stats.size.toString())
      .update(content)
      .digest('hex')

    expect(
      await calculateFilesHash('big.bin', '/app', testDir, [], false, undefined)
    ).toBe(expected)
  })

  test('should not read whole files into memory', async () => {
    await writeFile(join(testDir, 'big.bin'), randomBytes(2 * 1024 * 1024))
    const readFileSync = vi.spyOn(fs, 'readFileSync')

    await calculateFilesHash('big.bin', '/app', testDir, [], false, undefined)

    expect(readFileSync).not.toHaveBeenCalled()
  })
})
