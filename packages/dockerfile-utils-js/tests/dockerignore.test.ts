import { assert, test } from 'vitest'

import { PatternMatcher, compilePattern } from '../src'

test('matches like .dockerignore', () => {
  const matcher = new PatternMatcher([
    '# comment',
    '',
    'node_modules',
    '/dist/',
    '*.log',
    '**/*.tmp',
    'docs/**',
    '!docs/README.md',
    'src/[a-c]?.ts',
  ])

  assert.isTrue(matcher.matches('node_modules'))
  assert.isTrue(matcher.matches('node_modules/pkg/index.js'))
  assert.isFalse(matcher.matches('src/node_modules'))
  assert.isTrue(matcher.matches('dist'))
  assert.isTrue(matcher.matches('dist/index.js'))
  assert.isTrue(matcher.matches('app.log'))
  assert.isFalse(matcher.matches('logs/app.log'))
  assert.isTrue(matcher.matches('a/b/c.tmp'))
  assert.isTrue(matcher.matches('docs/guide/intro.md'))
  assert.isFalse(matcher.matches('docs/README.md'))
  assert.isFalse(matcher.matches('docs'))
  assert.isTrue(matcher.matches('src/a1.ts'))
  assert.isFalse(matcher.matches('src/d1.ts'))
  assert.isFalse(matcher.matches('src/index.ts'))
})

test('a parent match excludes everything under it', () => {
  const matcher = new PatternMatcher(['build', '!build/keep'])
  assert.isTrue(matcher.matches('build/out.js'))
  assert.isFalse(matcher.matches('build/keep'))
  assert.isFalse(matcher.matches('build/keep/file'))
})

test('mayMatchUnder tells whether an excluded directory must be walked', () => {
  const matcher = new PatternMatcher(['*', '!src/lib/**', '!a/b/c'])
  assert.isTrue(matcher.mayMatchUnder('src'))
  assert.isTrue(matcher.mayMatchUnder('src/lib'))
  assert.isTrue(matcher.mayMatchUnder('a/b'))
  assert.isFalse(matcher.mayMatchUnder('a/b/c'))
  assert.isFalse(matcher.mayMatchUnder('other'))
})

test('cleans patterns like filepath.Clean', () => {
  const matcher = new PatternMatcher([
    './a//b/',
    'c/./d/../e',
    '/f/',
    '../g',
    '/../h',
  ])
  assert.isTrue(matcher.matches('a/b'))
  assert.isTrue(matcher.matches('c/e'))
  assert.isTrue(matcher.matches('f/x'))
  assert.isTrue(matcher.matches('../g'))
  assert.isTrue(matcher.matches('h'))
})

test('backslash escapes by default and separates with backslashIsSeparator', () => {
  assert.isTrue(new PatternMatcher(['a\\*b']).matches('a*b'))
  assert.isFalse(new PatternMatcher(['a\\*b']).matches('a/b'))
  const windows = new PatternMatcher(['a\\*b', 'c\\d'], {
    backslashIsSeparator: true,
  })
  assert.isTrue(windows.matches('a/xb'))
  assert.isTrue(windows.matches('c/d/e'))
})

test('rejects invalid patterns with a plain Error', () => {
  assert.throws(
    () => new PatternMatcher(['[abc']),
    Error,
    "Invalid ignore pattern '[abc'"
  )
  assert.throws(
    () => new PatternMatcher(['[\\q]']),
    Error,
    "Invalid ignore pattern '[\\q]'"
  )
})

test.each([
  ['[\\d]', '5', true],
  ['[\\d]', '\u0661', false],
  ['[\\d]', 'd', false],
  ['[\\s]', ' ', true],
  ['[\\s]', '\u00a0', false],
  ['[\\S]', '\u00a0', true],
  ['[\\S]', '\t', false],
])('class %s matches %j: %s', (pattern, path, excluded) => {
  assert.strictEqual(new PatternMatcher([pattern]).matches(path), excluded)
})

test('rejects ranges with a whitespace class escape', () => {
  assert.throws(() => new PatternMatcher(['[\\s-x]']), Error)
  assert.throws(() => new PatternMatcher(['[a-\\S]']), Error)
})

test('compilePattern matches a single pattern', () => {
  const match = compilePattern('src/*.ts')
  assert.isTrue(match('src/a.ts'))
  assert.isFalse(match('src/a/b.ts'))
  assert.isTrue(compilePattern('report (1).txt')('report (1).txt'))
  assert.isFalse(compilePattern('report (1).txt')('report 1.txt'))
  assert.isTrue(compilePattern('{a,b}.ts')('{a,b}.ts'))
  assert.isFalse(compilePattern('{a,b}.ts')('a.ts'))
  assert.isTrue(compilePattern('#a')('#a'))
  assert.isTrue(compilePattern('!a')('!a'))
  assert.isTrue(compilePattern('[\\d].txt')('d.txt'))
  assert.isFalse(compilePattern('[\\d].txt')('5.txt'))
  assert.isTrue(compilePattern('[a\\-z]')('-'))
  assert.isFalse(compilePattern('[a\\-z]')('b'))
  assert.isTrue(new PatternMatcher(['[\\d].txt']).matches('5.txt'))
  assert.throws(() => compilePattern('a['), 'syntax error in pattern')
})

test('compilePattern separates with backslashIsSeparator', () => {
  const match = compilePattern('src\\*.ts', { backslashIsSeparator: true })
  assert.isTrue(match('src/a.ts'))
  assert.isTrue(match('src\\a.ts'))
})

test('caseInsensitive matches regardless of case', () => {
  const cases: [string, string][] = [
    ['readme.md', 'README.MD'],
    ['*.md', 'README.MD'],
    ['docs/**', 'DOCS/README.MD'],
    ['**/readme.md', 'DOCS/README.MD'],
  ]
  for (const [pattern, p] of cases) {
    assert.isFalse(compilePattern(pattern)(p), pattern)
    assert.isTrue(
      compilePattern(pattern, { caseInsensitive: true })(p),
      pattern
    )
  }
  const matcher = new PatternMatcher(['*.LOG'], { caseInsensitive: true })
  assert.isTrue(matcher.matches('app.log'))
  assert.isFalse(new PatternMatcher(['*.LOG']).matches('app.log'))
  const reinclude = new PatternMatcher(['*', '!SRC/keep'], {
    caseInsensitive: true,
  })
  assert.isTrue(reinclude.mayMatchUnder('src'))
  assert.isFalse(new PatternMatcher(['*', '!SRC/keep']).mayMatchUnder('src'))
})
