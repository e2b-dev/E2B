import { getEnvVar } from '../api/metadata'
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

/**
 * ANSI color support of the output: 0 (none), 1 (16 colors), 2 (256 colors)
 * or 3 (truecolor). `FORCE_COLOR` overrides the terminal's own color depth.
 * @internal
 */
type ColorLevel = 0 | 1 | 2 | 3

function colorLevel(): ColorLevel {
  const forceColor = getEnvVar('FORCE_COLOR')
  if (forceColor !== undefined) {
    if (forceColor === '' || forceColor === 'true') return 1
    if (forceColor === 'false') return 0
    const level = Number.parseInt(forceColor, 10)
    if (Number.isInteger(level)) {
      return Math.min(Math.max(level, 0), 3) as ColorLevel
    }
  }

  const stdout = process.stdout
  if (!stdout.isTTY || typeof stdout.getColorDepth !== 'function') {
    return 0
  }
  const depth = stdout.getColorDepth()
  return depth >= 24 ? 3 : depth >= 8 ? 2 : depth >= 4 ? 1 : 0
}

/**
 * Wrap `text` in an ANSI style, per color level from 1 to 3.
 * @internal
 */
function style(
  text: string,
  level: ColorLevel,
  open: [string, string, string],
  close = '39'
): string {
  if (level === 0) {
    return text
  }
  return `\x1b[${open[level - 1]}m${text}\x1b[${close}m`
}

/**
 * Colored labels for each log level.
 * @internal
 */
function levelLabels(level: ColorLevel): Record<LogEntryLevel, string> {
  return {
    error: style('ERROR', level, ['31', '31', '31']),
    warn: style('WARN ', level, ['91', '38;5;202', '38;2;255;68;0']),
    info: style('INFO ', level, ['93', '38;5;214', '38;2;255;136;0']),
    debug: style('DEBUG', level, ['90', '90', '90']),
  }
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
  private state: DefaultBuildLoggerState
  private colorLevel: ColorLevel
  private levels: Record<LogEntryLevel, string>

  constructor(minLevel?: LogEntryLevel) {
    this.minLevel = minLevel ?? DEFAULT_LEVEL
    this.colorLevel = colorLevel()
    this.levels = levelLabels(this.colorLevel)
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
      line.timestamp.toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      this.colorLevel,
      ['2', '2', '2'],
      '22'
    )

    const level = this.levels[line.level] || this.levels[DEFAULT_LEVEL]

    const msg = line.message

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
