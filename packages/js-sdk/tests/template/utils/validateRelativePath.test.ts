import { describe, expect, test } from 'vitest'
import {
  dirname,
  fileUrlToPath,
  isAbsolutePath,
  normalizePath,
  relativePath,
  validateRelativePath,
} from '../../../src/template/paths'
import { TemplateError } from '../../../src/errors'

const isWindows = process.platform === 'win32'

describe('validateRelativePath', () => {
  describe('valid paths', () => {
    test('accepts simple relative path', () => {
      expect(() => validateRelativePath('foo', undefined)).not.toThrow()
    })

    test('accepts nested relative path', () => {
      expect(() => validateRelativePath('foo/bar', undefined)).not.toThrow()
    })

    test('accepts path with ./ prefix', () => {
      expect(() => validateRelativePath('./foo', undefined)).not.toThrow()
    })

    test('accepts nested path with ./ prefix', () => {
      expect(() => validateRelativePath('./foo/bar', undefined)).not.toThrow()
    })

    test('accepts path with internal parent ref that stays within context', () => {
      expect(() => validateRelativePath('foo/../bar', undefined)).not.toThrow()
    })

    test('accepts current directory', () => {
      expect(() => validateRelativePath('.', undefined)).not.toThrow()
    })

    test('accepts glob patterns', () => {
      expect(() => validateRelativePath('*.txt', undefined)).not.toThrow()
      expect(() => validateRelativePath('**/*.ts', undefined)).not.toThrow()
      expect(() => validateRelativePath('src/**/*', undefined)).not.toThrow()
    })

    test('accepts hidden files and directories', () => {
      expect(() => validateRelativePath('.hidden', undefined)).not.toThrow()
      expect(() =>
        validateRelativePath('.config/settings', undefined)
      ).not.toThrow()
    })

    test('accepts filenames starting with double dots', () => {
      expect(() => validateRelativePath('..myconfig', undefined)).not.toThrow()
      expect(() => validateRelativePath('..cache', undefined)).not.toThrow()
      expect(() =>
        validateRelativePath('...something', undefined)
      ).not.toThrow()
      expect(() =>
        validateRelativePath('foo/..myconfig', undefined)
      ).not.toThrow()
    })
  })

  describe('invalid paths - absolute', () => {
    test('rejects Unix absolute path', () => {
      expect(() => validateRelativePath('/absolute/path', undefined)).toThrow(
        TemplateError
      )
      expect(() => validateRelativePath('/absolute/path', undefined)).toThrow(
        'absolute paths are not allowed'
      )
    })

    test('rejects root path', () => {
      expect(() => validateRelativePath('/', undefined)).toThrow(TemplateError)
    })

    // Windows path tests - only run on Windows where path.isAbsolute detects them
    test.skipIf(!isWindows)('rejects Windows drive letter path', () => {
      expect(() =>
        validateRelativePath('C:\\Windows\\System32', undefined)
      ).toThrow(TemplateError)
      expect(() =>
        validateRelativePath('C:\\Windows\\System32', undefined)
      ).toThrow('absolute paths are not allowed')
    })

    test.skipIf(!isWindows)('rejects Windows UNC path', () => {
      expect(() =>
        validateRelativePath('\\\\server\\share', undefined)
      ).toThrow(TemplateError)
    })
  })

  describe('invalid paths - parent directory escape', () => {
    test('rejects simple parent directory escape', () => {
      expect(() => validateRelativePath('../foo', undefined)).toThrow(
        TemplateError
      )
      expect(() => validateRelativePath('../foo', undefined)).toThrow(
        'path escapes the context directory'
      )
    })

    test('rejects parent directory escape with forward slash', () => {
      expect(() => validateRelativePath('../file.txt', undefined)).toThrow(
        TemplateError
      )
    })

    test.skipIf(!isWindows)(
      'rejects parent directory escape with backslash',
      () => {
        expect(() => validateRelativePath('..\\file.txt', undefined)).toThrow(
          TemplateError
        )
      }
    )

    test('rejects double parent directory escape', () => {
      expect(() => validateRelativePath('../../foo', undefined)).toThrow(
        TemplateError
      )
    })

    test('rejects path that escapes via nested parent refs', () => {
      expect(() => validateRelativePath('foo/../../bar', undefined)).toThrow(
        TemplateError
      )
    })

    test('rejects path with ./ prefix that escapes', () => {
      expect(() =>
        validateRelativePath('./foo/../../../bar', undefined)
      ).toThrow(TemplateError)
    })

    test('rejects just parent directory', () => {
      expect(() => validateRelativePath('..', undefined)).toThrow(TemplateError)
    })

    test('rejects current directory followed by parent', () => {
      expect(() => validateRelativePath('./..', undefined)).toThrow(
        TemplateError
      )
    })

    test('rejects deeply nested escape', () => {
      expect(() =>
        validateRelativePath('a/b/c/../../../../escape', undefined)
      ).toThrow(TemplateError)
    })
  })

  describe('error messages include path', () => {
    test('absolute path error includes the path', () => {
      try {
        validateRelativePath('/etc/passwd', undefined)
        expect.fail('Should have thrown')
      } catch (e) {
        expect(e.message).toContain('/etc/passwd')
      }
    })

    test('escape path error includes the path', () => {
      try {
        validateRelativePath('../secret', undefined)
        expect.fail('Should have thrown')
      } catch (e) {
        expect(e.message).toContain('../secret')
      }
    })
  })

  describe('win32 branch (explicitly tested on every OS)', () => {
    test.each([
      'C:\\Windows\\System32',
      'c:/Users/admin',
      '\\\\server\\share\\file',
      '//server/share/file',
      '\\rooted\\path',
      '/unix/root',
    ])('rejects Windows absolute path %s', (p) => {
      expect(() => validateRelativePath(p, undefined, true)).toThrow(
        TemplateError
      )
      expect(() => validateRelativePath(p, undefined, true)).toThrow(
        'absolute paths are not allowed'
      )
    })

    test.each([
      '..\\file.txt',
      'foo\\..\\..\\bar',
      '.\\foo\\..\\..\\..\\bar',
      'a/b\\..\\..\\..\\escape',
      '..',
    ])('rejects Windows escape path %s', (p) => {
      expect(() => validateRelativePath(p, undefined, true)).toThrow(
        TemplateError
      )
      expect(() => validateRelativePath(p, undefined, true)).toThrow(
        'path escapes the context directory'
      )
    })

    test.each(['foo\\bar', '.\\foo\\bar', 'foo\\..\\bar', '..myconfig'])(
      'accepts Windows relative path %s',
      (p) => {
        expect(() => validateRelativePath(p, undefined, true)).not.toThrow()
      }
    )
  })
})

describe('portable path helpers', () => {
  test.each([
    ['/a/b', false, true],
    ['a/b', false, false],
    ['C:\\a\\b', false, false],
    ['C:\\a\\b', true, true],
    ['C:/a/b', true, true],
    ['C:a\\b', true, false],
    ['\\\\server\\share', true, true],
    ['\\root', true, true],
    ['relative\\path', true, false],
  ])('isAbsolutePath(%s, win32=%s) === %s', (input, win32, expected) => {
    expect(isAbsolutePath(input, win32)).toBe(expected)
  })

  test.each([
    ['', false, '.'],
    ['./foo/../bar', false, 'bar'],
    ['foo/../../bar', false, '../bar'],
    ['/a/b/../c', false, '/a/c'],
    ['C:\\a\\b\\..\\c', true, 'C:\\a\\c'],
    ['foo\\..\\..\\bar', true, '..\\bar'],
    ['\\\\server\\share\\a\\..\\b', true, '\\\\server\\share\\b'],
  ])('normalizePath(%s, win32=%s) === %s', (input, win32, expected) => {
    expect(normalizePath(input, win32)).toBe(expected)
  })

  test.each([
    ['/a/b/c.ts', false, '/a/b'],
    ['/a', false, '/'],
    ['/', false, '/'],
    ['a/b', false, 'a'],
    ['a', false, '.'],
    ['C:\\a\\b\\c.ts', true, 'C:\\a\\b'],
    ['C:\\a', true, 'C:\\'],
    ['C:\\', true, 'C:\\'],
    ['D:/a/b/c.ts', true, 'D:\\a/b'],
  ])('dirname(%s, win32=%s) === %s', (input, win32, expected) => {
    expect(dirname(input, win32)).toBe(expected)
  })

  test.each([
    ['/sdk/src', '/sdk/src', false, ''],
    ['/sdk/src', '/user/app', false, '../../user/app'],
    ['/sdk/src', '/sdk/src/sub', false, 'sub'],
    ['C:\\sdk\\src', 'C:\\user\\app', true, '..\\..\\user\\app'],
    ['C:\\sdk\\src', 'c:\\sdk\\src', true, ''],
    ['C:\\sdk\\src', 'D:\\user\\app', true, 'D:\\user\\app'],
  ])('relativePath(%s, %s, win32=%s) === %s', (from, to, win32, expected) => {
    expect(relativePath(from, to, win32)).toBe(expected)
  })

  test.each([
    [
      'file:///home/user/my%20app/index.ts',
      false,
      '/home/user/my app/index.ts',
    ],
    [
      'file:///C:/Users/dev/my%20app/index.ts',
      true,
      'C:\\Users\\dev\\my app\\index.ts',
    ],
    [
      'file://server/share/dir/file.ts',
      true,
      '\\\\server\\share\\dir\\file.ts',
    ],
  ])('fileUrlToPath(%s, win32=%s) === %s', (input, win32, expected) => {
    expect(fileUrlToPath(input, win32)).toBe(expected)
  })
})
