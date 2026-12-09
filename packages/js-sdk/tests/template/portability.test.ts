import { describe, expect, test, vi } from 'vitest'
import { authenticationHeader } from '../../src/envd/rpc'
import { Template, defaultBuildLogger, LogEntry } from '../../src'

describe('non-Node portability', () => {
  test('authenticationHeader encodes non-Latin1 UTF-8 usernames without Buffer', () => {
    const header = authenticationHeader('1.0.0', 'üser')
    // UTF-8 bytes of "üser:" are [0xc3, 0xbc, 0x73, 0x65, 0x72, 0x3a] -> "w7xzZXI6"
    expect(header).toEqual({ Authorization: 'Basic w7xzZXI6' })
  })

  test('defaultBuildLogger falls back to console.log when process.stdout is unavailable', () => {
    const originalStdout = process.stdout
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      Object.defineProperty(process, 'stdout', {
        value: undefined,
        configurable: true,
      })
      const logger = defaultBuildLogger({ minLevel: 'info' })
      logger(new LogEntry(new Date('2026-01-01T00:00:00Z'), 'info', 'hello'))
      expect(logSpy).toHaveBeenCalledTimes(1)
      expect(logSpy.mock.calls[0][0]).toContain('hello')
    } finally {
      Object.defineProperty(process, 'stdout', {
        value: originalStdout,
        configurable: true,
      })
      logSpy.mockRestore()
    }
  })

  test('fromGCPRegistry defers file reads until serialization', async () => {
    // Constructing the builder with a nonexistent path must not throw synchronously.
    const templateWithPath = Template().fromGCPRegistry(
      'gcr.io/project/image:latest',
      { serviceAccountJSON: 'does-not-exist-service-account.json' }
    )
    await expect(Template.toJSON(templateWithPath, false)).rejects.toThrow()

    // Inline object credentials serialize without touching the filesystem.
    const templateWithObject = Template().fromGCPRegistry(
      'gcr.io/project/image:latest',
      { serviceAccountJSON: { type: 'service_account', project_id: 'demo' } }
    )
    const json = JSON.parse(await Template.toJSON(templateWithObject, false))
    expect(json.fromImageRegistry).toEqual({
      type: 'gcp',
      serviceAccountJson: '{"type":"service_account","project_id":"demo"}',
    })
  })
})
