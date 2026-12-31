import { describe, expect, it, vi } from 'vitest'
import { Format } from 'src/options'
import { printLog } from 'src/commands/sandbox/logs'

describe('sandbox logs JSON output', () => {
  it('prints unstyled level without ANSI escape codes in JSON format', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      printLog(
        '2026-01-01T00:00:00Z',
        JSON.stringify({ level: 'info', message: 'hello' }),
        undefined as any,
        Format.JSON,
        undefined
      )
      expect(spy).toHaveBeenCalledTimes(1)
      const parsed = JSON.parse(spy.mock.calls[0][0] as string)
      expect(parsed.level).toBe('info')
      expect(parsed.level).not.toContain('\u001b')
      expect(parsed.message).toBe('hello')
    } finally {
      spy.mockRestore()
    }
  })
})
