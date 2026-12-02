import { afterEach, expect, test, vi } from 'vitest'

import { defaultBuildLogger, LogEntry } from '../../src/template/logger'

const timestamp = new Date(2024, 0, 1, 12, 34, 56)

function logLines(
  entries: LogEntry[],
  options?: Parameters<typeof defaultBuildLogger>[0]
): string[] {
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
  const logger = defaultBuildLogger(options)
  for (const entry of entries) {
    logger(entry)
  }
  const lines = write.mock.calls.map(([chunk]) => String(chunk))
  write.mockRestore()
  return lines
}

afterEach(() => {
  vi.unstubAllEnvs()
})

test('writes plain lines when colors are not supported', () => {
  vi.stubEnv('FORCE_COLOR', '0')

  const [line] = logLines([new LogEntry(timestamp, 'info', 'hello')])

  expect(line).toMatch(/^0\.0s {2}\| .+ INFO {2}hello\n$/)
  expect(line).not.toContain('\x1b')
})

test.each([
  [
    '1',
    '\x1b[31mERROR\x1b[39m',
    '\x1b[91mWARN \x1b[39m',
    '\x1b[93mINFO \x1b[39m',
  ],
  [
    '2',
    '\x1b[31mERROR\x1b[39m',
    '\x1b[38;5;202mWARN \x1b[39m',
    '\x1b[38;5;214mINFO \x1b[39m',
  ],
  [
    '3',
    '\x1b[31mERROR\x1b[39m',
    '\x1b[38;2;255;68;0mWARN \x1b[39m',
    '\x1b[38;2;255;136;0mINFO \x1b[39m',
  ],
])(
  'FORCE_COLOR=%s colors the level labels',
  (forceColor, error, warn, info) => {
    vi.stubEnv('FORCE_COLOR', forceColor)

    const lines = logLines(
      [
        new LogEntry(timestamp, 'error', 'e'),
        new LogEntry(timestamp, 'warn', 'w'),
        new LogEntry(timestamp, 'info', 'i'),
        new LogEntry(timestamp, 'debug', 'd'),
      ],
      { minLevel: 'debug' }
    )

    expect(lines[0]).toContain(` ${error} e\n`)
    expect(lines[1]).toContain(` ${warn} w\n`)
    expect(lines[2]).toContain(` ${info} i\n`)
    expect(lines[3]).toContain(' \x1b[90mDEBUG\x1b[39m d\n')
    expect(lines[0]).toContain('| \x1b[2m')
    expect(lines[0]).toContain('\x1b[22m ')
  }
)

test('filters entries below the minimum level', () => {
  vi.stubEnv('FORCE_COLOR', '0')

  const lines = logLines([
    new LogEntry(timestamp, 'debug', 'hidden'),
    new LogEntry(timestamp, 'warn', 'shown'),
  ])

  expect(lines).toHaveLength(1)
  expect(lines[0]).toContain('WARN  shown')
})
