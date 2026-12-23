import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from 'vitest'
import { http, HttpResponse } from 'msw'
import {
  ConnectionConfig,
  LogEntry,
  Sandbox,
  Template,
  defaultBuildLogger,
} from '../../src'
import { setupMockApi } from '../mockApi'

let capturedAuth: string | null = null

const server = setupMockApi(
  http.post(
    'https://49983-sbx-portability.sandbox.e2b.dev/filesystem.Filesystem/Stat',
    ({ request }) => {
      capturedAuth = request.headers.get('Authorization')
      return HttpResponse.json({ entry: { name: 'hello.txt', type: 1 } })
    }
  )
)

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => {
  capturedAuth = null
  server.resetHandlers()
})
afterAll(() => server.close())

describe('non-Node portability', () => {
  test('encodes non-Latin1 UTF-8 usernames in Basic auth without Buffer', async () => {
    const config = new ConnectionConfig()
    const sandbox = new Sandbox({
      ...config,
      sandboxId: 'sbx-portability',
      sandboxDomain: 'sandbox.e2b.dev',
      envdVersion: '0.2.4',
    })

    const exists = await sandbox.files.exists('/tmp/hello.txt', {
      user: 'üser',
    })
    expect(exists).toBe(true)
    // UTF-8 bytes of "üser:" are [0xc3, 0xbc, 0x73, 0x65, 0x72, 0x3a] -> "w7xzZXI6"
    expect(capturedAuth).toBe('Basic w7xzZXI6')
  })

  test('defaultBuildLogger falls back to console.log when process.stdout is unavailable', () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const originalProcess = globalThis.process
    try {
      Object.defineProperty(globalThis, 'process', {
        value: undefined,
        configurable: true,
        writable: true,
      })

      const logger = defaultBuildLogger({ minLevel: 'info' })
      logger(new LogEntry(new Date('2026-01-01T00:00:00Z'), 'info', 'hello'))

      expect(consoleSpy).toHaveBeenCalledTimes(1)
      expect(consoleSpy.mock.calls[0]?.[0]).toContain('hello')
    } finally {
      Object.defineProperty(globalThis, 'process', {
        value: originalProcess,
        configurable: true,
        writable: true,
      })
      consoleSpy.mockRestore()
    }
  })

  test('fromGCPRegistry does not read disk synchronously during builder chaining', async () => {
    // Non-existent path should NOT throw at builder time; only when serialized/built.
    const builder = Template().fromGCPRegistry('gcr.io/demo/app:latest', {
      serviceAccountJSON: '/definitely/does/not/exist.json',
    })

    expect(Template.toDockerfile(builder)).toContain(
      'FROM gcr.io/demo/app:latest'
    )

    // Inline JSON string/object works with zero disk access
    const inlineBuilder = Template().fromGCPRegistry('gcr.io/demo/app:latest', {
      serviceAccountJSON: { type: 'service_account', project_id: 'demo' },
    })
    const json = JSON.parse(await Template.toJSON(inlineBuilder, false))
    expect(json.fromImageRegistry).toEqual({
      type: 'gcp',
      serviceAccountJson: '{"type":"service_account","project_id":"demo"}',
    })
  })
})
