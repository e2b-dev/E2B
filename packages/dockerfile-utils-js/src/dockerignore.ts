/**
 * Matching of `.dockerignore` patterns, following the semantics Docker uses to
 * filter the build context.
 *
 * Port of the pattern matcher from moby/patternmatcher (Apache-2.0):
 * https://github.com/moby/patternmatcher
 */

// Characters that have a meaning in a regex but not in a Docker pattern
const LITERAL_REGEX_CHARS = new Set([
  '.',
  '+',
  '(',
  ')',
  '|',
  '{',
  '}',
  '$',
  '^',
])
const WILDCARD_CHARS = /[*?[\\]/

function escapeRegex(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
}

// Escapes that keep their regex meaning in a bracket expression, like in Python
const CLASS_ESCAPES = new Set('dDwWfnrtv')
// ASCII-only whitespace like Moby, as JS `\s` also matches Unicode spaces
const CLASS_WHITESPACE_ESCAPES: Record<string, string> = {
  s: '\\t-\\r ',
  S: '\\u{0}-\\u{8}\\u{e}-\\u{1f}\\u{21}-\\u{10ffff}',
}
const CLASS_CONTROL_ESCAPES: Record<string, string> = { a: '\\x07', b: '\\x08' }
const CLASS_HEX_ESCAPE_LENGTHS: Record<string, number> = { x: 2, u: 4, U: 8 }
// Characters that must stay escaped in a bracket expression with the `u` flag
const CLASS_SYNTAX_CHARS = new Set('^$\\.*+?()[]{}|/-')

// Make a bracket expression body valid with the regex `u` flag
function translateClass(
  body: string,
  backslashIsEscape: boolean,
  unicodeWhitespace = false,
  literalEscapes = false
): string {
  let cls = ''
  let i = 0
  while (i < body.length) {
    const ch = body[i++]
    if (ch !== '\\') {
      cls += ch
    } else if (!backslashIsEscape || i >= body.length) {
      cls += '\\\\'
    } else {
      const next = body[i++]
      if (literalEscapes) {
        // Like Go's filepath.Match, an escaped character is always literal
        cls += CLASS_SYNTAX_CHARS.has(next) ? '\\' + next : next
      } else if (CLASS_ESCAPES.has(next)) {
        cls += '\\' + next
      } else if (next in CLASS_WHITESPACE_ESCAPES) {
        cls += unicodeWhitespace ? '\\' + next : CLASS_WHITESPACE_ESCAPES[next]
      } else if (next in CLASS_CONTROL_ESCAPES) {
        cls += CLASS_CONTROL_ESCAPES[next]
      } else if (next in CLASS_HEX_ESCAPE_LENGTHS) {
        const length = CLASS_HEX_ESCAPE_LENGTHS[next]
        const hex = body.slice(i, i + length)
        if (hex.length < length || !/^[0-9a-fA-F]+$/.test(hex)) {
          throw new Error(`incomplete escape \\${next}${hex}`)
        }
        const code = parseInt(hex, 16)
        if (code > 0x10ffff) {
          throw new Error(`bad escape \\${next}${hex}`)
        }
        cls += `\\u{${code.toString(16)}}`
        i += length
      } else if (/[0-7]/.test(next)) {
        let octal = next
        while (octal.length < 3 && /[0-7]/.test(body[i] ?? '')) {
          octal += body[i++]
        }
        const code = parseInt(octal, 8)
        if (code > 0o377) {
          throw new Error(
            `octal escape value \\${octal} outside of range 0-0o377`
          )
        }
        cls += `\\u{${code.toString(16)}}`
      } else if (/[A-Za-z0-9]/.test(next)) {
        throw new Error(`bad escape \\${next}`)
      } else {
        cls += CLASS_SYNTAX_CHARS.has(next) ? '\\' + next : next
      }
    }
  }
  if (!unicodeWhitespace) {
    // Reject ranges such as `[\s-x]` that the expanded set would allow
    new RegExp(
      '[' + translateClass(body, backslashIsEscape, true, literalEscapes) + ']',
      'u'
    )
  }
  return cls
}

// Equivalent of Go's filepath.Clean on a slash-separated path
function cleanPath(p: string): string {
  const rooted = p.startsWith('/')
  const out: string[] = []
  for (const segment of p.split('/')) {
    if (segment === '' || segment === '.') {
      continue
    }
    if (segment === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') {
        out.pop()
      } else if (!rooted) {
        out.push('..')
      }
      continue
    }
    out.push(segment)
  }
  const cleaned = (rooted ? '/' : '') + out.join('/')
  return cleaned === '' ? '.' : cleaned
}

type Matcher = (p: string) => boolean

const BAD_PATTERN = 'syntax error in pattern'

// Advances over one (possibly escaped) character of a bracket expression
function classChar(pattern: string, i: number, backslashIsEscape: boolean) {
  const n = pattern.length
  if (i >= n || pattern[i] === '-' || pattern[i] === ']') {
    throw new Error(BAD_PATTERN)
  }
  if (pattern[i] === '\\' && backslashIsEscape) {
    i++
    if (i >= n) {
      throw new Error(BAD_PATTERN)
    }
  }
  i += (pattern.codePointAt(i) as number) > 0xffff ? 2 : 1
  if (i >= n) {
    throw new Error(BAD_PATTERN)
  }
  return i
}

// Rejects what Go's filepath.Match rejects (Docker validates patterns with
// it), as regex engines are more lenient about bracket expressions
function validatePattern(pattern: string, backslashIsEscape: boolean): void {
  const n = pattern.length
  let i = 0
  while (i < n) {
    const ch = pattern[i++]
    if (ch === '\\' && backslashIsEscape) {
      if (i >= n) {
        throw new Error(BAD_PATTERN)
      }
      i++
    } else if (ch === '[') {
      if (pattern[i] === '^') {
        i++
      }
      let ranges = 0
      while (!(ranges > 0 && pattern[i] === ']')) {
        i = classChar(pattern, i, backslashIsEscape)
        if (pattern[i] === '-') {
          i = classChar(pattern, i + 1, backslashIsEscape)
        }
        ranges++
      }
      i++
    }
  }
}

enum MatchType {
  Exact = 'exact',
  Prefix = 'prefix',
  Suffix = 'suffix',
  Regex = 'regex',
}

// Like moby, use plain string checks for patterns without wildcards and only
// fall back to a regex otherwise
function compile(
  pattern: string,
  backslashIsEscape: boolean,
  caseInsensitive = false,
  literalClassEscapes = false
): Matcher {
  validatePattern(pattern, backslashIsEscape)
  let regex = '^'
  let matchType = MatchType.Exact
  const n = pattern.length
  let i = 0
  while (i < n) {
    const first = i === 0
    const ch = pattern[i++]
    if (ch === '*') {
      if (pattern[i] === '*') {
        i++
        // Treat "**/" as "**"
        if (pattern[i] === '/') {
          i++
        }
        if (i >= n) {
          regex += '.*'
          matchType =
            matchType === MatchType.Exact ? MatchType.Prefix : MatchType.Regex
        } else {
          regex += '(.*/)?'
          matchType = MatchType.Regex
        }
        if (first) {
          matchType = MatchType.Suffix
        }
      } else {
        regex += '[^/]*'
        matchType = MatchType.Regex
      }
    } else if (ch === '?') {
      regex += '[^/]'
      matchType = MatchType.Regex
    } else if (ch === '[') {
      // Copy a bracket expression, a leading "^" negates it
      let j = i
      if (pattern[j] === '^') {
        j++
      }
      while (j < n && pattern[j] !== ']') {
        if (pattern[j] === '\\' && backslashIsEscape) {
          j++
        }
        j++
      }
      regex +=
        '[' +
        translateClass(
          pattern.slice(i, Math.min(j, n)),
          backslashIsEscape,
          false,
          literalClassEscapes
        ) +
        (j < n ? ']' : '')
      i = j + 1
      matchType = MatchType.Regex
    } else if (ch === ']') {
      regex += '\\]'
      matchType = MatchType.Regex
    } else if (LITERAL_REGEX_CHARS.has(ch)) {
      regex += '\\' + ch
    } else if (ch === '\\' && backslashIsEscape) {
      // Escape the next character
      if (i < n) {
        regex += escapeRegex(pattern[i++])
        matchType = MatchType.Regex
      } else {
        regex += '\\\\'
      }
    } else {
      regex += ch
    }
  }

  const fold = (p: string) => (caseInsensitive ? p.toLowerCase() : p)
  switch (matchType) {
    case MatchType.Exact: {
      const exact = fold(pattern)
      return (p) => fold(p) === exact
    }
    case MatchType.Prefix: {
      const prefix = fold(pattern.slice(0, -2))
      return (p) => fold(p).startsWith(prefix)
    }
    case MatchType.Suffix: {
      const suffix = fold(pattern.slice(2))
      // "**/foo" also matches "foo"
      return (p) =>
        fold(p).endsWith(suffix) ||
        (suffix[0] === '/' && fold(p) === suffix.slice(1))
    }
    case MatchType.Regex: {
      const re = new RegExp(regex + '$', caseInsensitive ? 'iu' : 'u')
      return (p) => re.test(p)
    }
  }
}

/**
 * Compile a single pattern into a matcher for slash-separated paths, using
 * the syntax of Go's `filepath.Match` that Docker uses for `COPY` sources,
 * plus `**` matching any number of directories.
 *
 * @param pattern Pattern to compile, matched against the whole path
 * @param options Matching options
 * @returns Function telling whether a path matches the pattern
 * @throws {Error} If the pattern is invalid, such as an unterminated `[`
 */
export function compilePattern(
  pattern: string,
  options: PatternMatcherOptions = {}
): (p: string) => boolean {
  const backslashIsSeparator = options.backslashIsSeparator ?? false
  const match = compile(
    backslashIsSeparator ? pattern.replace(/\\/g, '/') : pattern,
    !backslashIsSeparator,
    options.caseInsensitive,
    true
  )
  return backslashIsSeparator ? (p) => match(p.replace(/\\/g, '/')) : match
}

interface Pattern {
  exclusion: boolean
  dirs: string[]
  match: Matcher
}

export interface PatternMatcherOptions {
  /**
   * Whether `\` separates path segments (as on Windows) instead of escaping
   * the next character in a pattern.
   *
   * @default false
   */
  backslashIsSeparator?: boolean
  /**
   * Whether letters match regardless of case.
   *
   * @default false
   */
  caseInsensitive?: boolean
}

/**
 * Match paths relative to the context root against `.dockerignore` patterns.
 *
 * A pattern that matches a directory excludes everything under it, a leading
 * `/` is ignored, and `!` patterns re-include paths (the last matching
 * pattern wins).
 *
 * @throws {Error} If a pattern is invalid, such as an unterminated `[`
 */
export class PatternMatcher {
  private readonly compiled: Pattern[] = []
  private readonly backslashIsSeparator: boolean

  /**
   * The cleaned patterns, `!` prefixed for exclusions. Empty lines and
   * comments are dropped.
   */
  readonly patterns: string[] = []

  private readonly caseInsensitive: boolean

  constructor(patterns: string[], options: PatternMatcherOptions = {}) {
    const backslashIsSeparator = options.backslashIsSeparator ?? false
    this.backslashIsSeparator = backslashIsSeparator
    this.caseInsensitive = options.caseInsensitive ?? false
    for (const original of patterns) {
      if (original.startsWith('#')) {
        continue
      }
      let pattern = original.trim()
      if (!pattern) {
        continue
      }
      const exclusion = pattern.startsWith('!')
      if (exclusion) {
        pattern = pattern.slice(1).trim()
        if (!pattern) {
          throw new Error(
            `Invalid ignore pattern '${original}': illegal exclusion pattern`
          )
        }
      }
      if (backslashIsSeparator) {
        pattern = pattern.replace(/\\/g, '/')
      }
      pattern = cleanPath(pattern)
      if (pattern.length > 1 && pattern.startsWith('/')) {
        pattern = pattern.slice(1)
      }
      let match: Matcher
      try {
        match = compile(pattern, !backslashIsSeparator, options.caseInsensitive)
      } catch (err) {
        throw new Error(
          `Invalid ignore pattern '${original}': ${(err as Error).message}`
        )
      }
      this.compiled.push({ exclusion, dirs: pattern.split('/'), match })
      this.patterns.push((exclusion ? '!' : '') + pattern)
    }
  }

  private toSlash(p: string): string {
    return this.backslashIsSeparator ? p.replace(/\\/g, '/') : p
  }

  /**
   * Whether the path is excluded. Like BuildKit, the patterns are evaluated
   * on each parent directory first, and a pattern that matched a parent
   * directory also matches the paths under it.
   *
   * @param p Slash-separated path relative to the context root
   * @returns True if the path is excluded
   */
  matches(p: string): boolean {
    const segments = this.toSlash(p).split('/')
    let parentMatched: boolean[] = []
    let matched = false
    for (let depth = 1; depth <= segments.length; depth++) {
      const current = segments.slice(0, depth).join('/')
      matched = false
      parentMatched = this.compiled.map((pattern, i) => {
        let match = parentMatched[i] ?? false
        if (!match) {
          // An inclusion can't change an already matched path, and an
          // exclusion can't change a path that hasn't matched yet
          if (pattern.exclusion !== matched) {
            return false
          }
          match = pattern.match(current)
        }
        if (match) {
          matched = !pattern.exclusion
        }
        return match
      })
    }
    return matched
  }

  /**
   * Whether a `!` pattern could re-include a path under the directory,
   * in which case an excluded directory must still be walked.
   *
   * @param dirPath Slash-separated directory path relative to the context root
   * @returns True if a path under the directory could be re-included
   */
  mayMatchUnder(dirPath: string): boolean {
    const dirSegments = this.toSlash(dirPath).split('/')
    return this.compiled.some(
      (pattern) =>
        pattern.exclusion &&
        patternMayMatchUnder(pattern, dirSegments, this.caseInsensitive)
    )
  }
}

function patternMayMatchUnder(
  pattern: Pattern,
  dirSegments: string[],
  caseInsensitive: boolean
) {
  const fold = (p: string) => (caseInsensitive ? p.toLowerCase() : p)
  for (let i = 0; i < dirSegments.length; i++) {
    if (i >= pattern.dirs.length) {
      return false
    }
    const segment = pattern.dirs[i]
    if (segment.includes('**')) {
      return true
    }
    if (
      !WILDCARD_CHARS.test(segment) &&
      fold(segment) !== fold(dirSegments[i])
    ) {
      return false
    }
  }
  return pattern.dirs.length > dirSegments.length
}
