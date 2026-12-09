import { afterEach, expect, test, vi } from 'vitest'

import {
  defaultBuildLogger,
  LogEntry,
  LogEntryEnd,
  LogEntryStart,
} from '../../src/template/logger'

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

function withTTY(isTTY: boolean) {
  const original = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY')
  Object.defineProperty(process.stdout, 'isTTY', {
    value: isTTY,
    configurable: true,
  })
  return () => {
    if (original) {
      Object.defineProperty(process.stdout, 'isTTY', original)
    } else {
      delete (process.stdout as { isTTY?: boolean }).isTTY
    }
  }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

test('writes plain lines when stdout is not a terminal', () => {
  vi.stubEnv('FORCE_COLOR', undefined)
  vi.stubEnv('NO_COLOR', undefined)
  const restore = withTTY(false)

  const [line] = logLines([new LogEntry(timestamp, 'info', 'hello')])
  restore()

  expect(line).toMatch(/^0\.0s {2}\| .+ INFO {2}hello\n$/)
  expect(line).not.toContain('\x1b')
})

test.each([
  ['error', ' \x1b[31mERROR\x1b[39m e\n'],
  ['warn', ' \x1b[91mWARN \x1b[39m e\n'],
  ['info', ' \x1b[33mINFO \x1b[39m e\n'],
  ['debug', ' \x1b[90mDEBUG\x1b[39m e\n'],
] as const)('FORCE_COLOR colors the %s label', (level, label) => {
  vi.stubEnv('FORCE_COLOR', '1')

  const [line] = logLines([new LogEntry(timestamp, level, 'e')], {
    minLevel: 'debug',
  })

  expect(line).toContain(label)
  expect(line).toMatch(/\| \x1b\[2m.+\x1b\[22m /)
})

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

test('strips control characters that could overwrite the line prefix', () => {
  vi.stubEnv('FORCE_COLOR', '0')

  const [line] = logLines([
    new LogEntry(timestamp, 'info', 'a\rb\x07c\x08d\x0be\x0cf'),
  ])

  expect(line).toMatch(/INFO {2}abcdef\n$/)
})

test.each([
  [false, 0],
  [true, 2],
])('timer line on a terminal (%s) is written %i times', (isTTY, count) => {
  vi.stubEnv('FORCE_COLOR', '0')
  const restore = withTTY(isTTY)

  const lines = logLines([
    new LogEntryStart(timestamp, 'start'),
    new LogEntry(timestamp, 'info', 'hello'),
    new LogEntryEnd(timestamp, 'end'),
  ])
  restore()

  const timerLines = lines.filter((line) => / Building \d+\.\ds\r$/.test(line))
  expect(timerLines).toHaveLength(count)
})
