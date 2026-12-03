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

test.each([['1'], ['3']])(
  'FORCE_COLOR=%s colors the level labels',
  (forceColor) => {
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

    expect(lines[0]).toContain(' \x1b[31mERROR\x1b[39m e\n')
    expect(lines[1]).toContain(' \x1b[91mWARN \x1b[39m w\n')
    expect(lines[2]).toContain(' \x1b[93mINFO \x1b[39m i\n')
    expect(lines[3]).toContain(' \x1b[90mDEBUG\x1b[39m d\n')
    expect(lines[0]).toContain('| \x1b[2m')
    expect(lines[0]).toContain('\x1b[22m ')
  }
)

test('NO_COLOR disables colors', () => {
  vi.stubEnv('FORCE_COLOR', undefined)
  vi.stubEnv('NO_COLOR', '1')

  const [line] = logLines([new LogEntry(timestamp, 'info', 'hello')])

  expect(line).not.toContain('\x1b')
})

test('filters entries below the minimum level', () => {
  vi.stubEnv('FORCE_COLOR', '0')

  const lines = logLines([
    new LogEntry(timestamp, 'debug', 'hidden'),
    new LogEntry(timestamp, 'warn', 'shown'),
  ])

  expect(lines).toHaveLength(1)
  expect(lines[0]).toContain('WARN  shown')
})
