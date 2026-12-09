import util from 'node:util'

import { stripAnsi } from '../utils'

/**
 * Log entry severity levels.
 */
export type LogEntryLevel = 'debug' | 'info' | 'warn' | 'error'

/**
 * Represents a single log entry from the template build process.
 */
export class LogEntry {
  public readonly timestamp: Date
  public readonly level: LogEntryLevel
  public readonly message: string

  constructor(timestamp: Date, level: LogEntryLevel, message: string) {
    this.timestamp = timestamp
    this.level = level
    // Strip ANSI escape codes on construction so messages are consistent
    // everywhere (matches the Python SDK behavior)
    this.message = stripAnsi(message)
  }

  toString() {
    return `[${this.timestamp.toISOString()}] [${this.level}] ${this.message}`
  }
}

/**
 * Special log entry indicating the start of a build process.
 */
export class LogEntryStart extends LogEntry {
  constructor(timestamp: Date, message: string) {
    super(timestamp, 'debug', message)
  }
}

/**
 * Special log entry indicating the end of a build process.
 */
export class LogEntryEnd extends LogEntry {
  constructor(timestamp: Date, message: string) {
    super(timestamp, 'debug', message)
  }
}

/**
 * Interval in milliseconds for updating the build timer display.
 * @internal
 */
const TIMER_UPDATE_INTERVAL_MS = 150

/**
 * Default minimum log level to display.
 * @internal
 */
const DEFAULT_LEVEL: LogEntryLevel = 'info'

type Style = Parameters<typeof util.styleText>[0]

/**
 * Whether stdout should get colors. `styleText` already checks this on Node
 * and Bun, but Deno's `styleText` colors every stream regardless.
 * @internal
 */
function colorsEnabled(): boolean {
  const forceColor = process.env.FORCE_COLOR
  if (forceColor !== undefined && forceColor !== '') {
    return forceColor !== '0' && forceColor !== 'false'
  }
  if (
    process.env.NO_COLOR !== undefined ||
    process.env.NODE_DISABLE_COLORS !== undefined
  ) {
    return false
  }
  return !!process.stdout.isTTY
}

/**
 * Style `text` for stdout, leaving it plain when stdout has no color support.
 * @internal
 */
function style(format: Style, text: string, colors: boolean): string {
  if (!colors) {
    return text
  }
  return util.styleText(format, text, { stream: process.stdout })
}

/**
 * Label colors for each log level.
 * @internal
 */
const levelStyles: Record<LogEntryLevel, Style> = {
  error: 'red',
  warn: 'redBright',
  info: 'yellow',
  debug: 'gray',
}

/**
 * Numeric ordering of log levels for comparison (lower = less severe).
 * @internal
 */
const level_order: Record<LogEntryLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
}

interface DefaultBuildLoggerState {
  startTime: number
  animationFrame: number
  timerInterval: NodeJS.Timeout | undefined
}

class DefaultBuildLogger {
  private minLevel: LogEntryLevel
  private colors: boolean
  private state: DefaultBuildLoggerState

  constructor(minLevel?: LogEntryLevel) {
    this.minLevel = minLevel ?? DEFAULT_LEVEL
    this.colors = colorsEnabled()
    this.state = this.getInitialState()
  }

  logger(logEntry: LogEntry) {
    if (logEntry instanceof LogEntryStart) {
      this.startTimer()
      return
    }

    if (logEntry instanceof LogEntryEnd) {
      clearInterval(this.state.timerInterval)
      return
    }

    // Filter by minimum level
    if (level_order[logEntry.level] < level_order[this.minLevel]) {
      return
    }

    const formattedLine = this.formatLogLine(logEntry)
    process.stdout.write(`${formattedLine}\n`)

    // Redraw the timer line
    this.updateTimer()
  }

  private getInitialState(
    timerInterval?: NodeJS.Timeout
  ): DefaultBuildLoggerState {
    return {
      startTime: Date.now(),
      animationFrame: 0,
      timerInterval: timerInterval,
    }
  }

  private formatTimerLine() {
    const elapsedSeconds = ((Date.now() - this.state.startTime) / 1000).toFixed(
      1
    )
    return `${elapsedSeconds}s`
  }

  private animateStatus() {
    const frames = ['⣾', '⣽', '⣻', '⢿', '⡿', '⣟', '⣯', '⣷']
    const idx = this.state.animationFrame % frames.length
    return `${frames[idx]}`
  }

  private formatLogLine(line: LogEntry) {
    const timer = this.formatTimerLine().padEnd(5)

    const timestamp = style(
      'dim',
      line.timestamp.toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      this.colors
    )

    const levelName = levelStyles[line.level] ? line.level : DEFAULT_LEVEL
    const level = style(
      levelStyles[levelName],
      levelName.toUpperCase().padEnd(5),
      this.colors
    )

    // Bell, backspace, vertical tab, form feed and carriage return would let a
    // message overwrite the timer, timestamp and level printed before it
    // eslint-disable-next-line no-control-regex
    const msg = line.message.replace(/[\x07\x08\x0b\x0c\r]/g, '')

    return `${timer} | ${timestamp} ${level} ${msg}`
  }

  private startTimer() {
    if (!process.stdout.isTTY) {
      return
    }

    // Start the timer interval
    const timerInterval = setInterval(
      this.updateTimer.bind(this),
      TIMER_UPDATE_INTERVAL_MS
    )

    this.state = this.getInitialState(timerInterval)

    // Initial timer display
    this.updateTimer()
  }

  private updateTimer() {
    if (!process.stdout.isTTY) {
      return
    }

    this.state.animationFrame++
    const jumpingSquares = this.animateStatus()
    process.stdout.write(
      `${jumpingSquares} Building ${this.formatTimerLine()}\r`
    )
  }
}

/**
 * Create a default build logger with animated timer display.
 *
 * @param options Logger configuration options
 * @param options.minLevel Minimum log level to display (default: 'info')
 * @returns Logger function that accepts LogEntry instances
 *
 * @example
 * ```ts
 * import { Template, defaultBuildLogger } from 'e2b'
 *
 * const template = Template().fromPythonImage()
 *
 * await Template.build(template, {
 *   alias: 'my-template',
 *   onBuildLogs: defaultBuildLogger({ minLevel: 'debug' })
 * })
 * ```
 */
export function defaultBuildLogger(options?: {
  minLevel?: LogEntryLevel
}): (logEntry: LogEntry) => void {
  const buildLogger = new DefaultBuildLogger(options?.minLevel)

  return buildLogger.logger.bind(buildLogger)
}
