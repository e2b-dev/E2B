import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'

import { http, HttpResponse } from 'msw'

import { Sandbox, SandboxError, SandboxNotFoundError } from '../../src'
import { setupMockApi } from '../mockApi'
import { apiUrl, TEST_API_KEY } from '../setup'

// Proxies can answer with a status and no body, so the SDK must branch on the
// status rather than on the parsed error.
const server = setupMockApi(
  http.delete(
    apiUrl('/sandboxes/:sandboxID'),
    () => new HttpResponse(null, { status: 404 })
  ),
  http.get(
    apiUrl('/sandboxes/:sandboxID'),
    () => new HttpResponse(null, { status: 404 })
  ),
  http.post(
    apiUrl('/sandboxes/:sandboxID/pause'),
    () => new HttpResponse(null, { status: 409 })
  )
)

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterAll(() => server.close())
afterEach(() => server.resetHandlers())

test('kill returns false for a 404 without a body', async () => {
  await expect(Sandbox.kill('missing', { apiKey: TEST_API_KEY })).resolves.toBe(
    false
  )
})

test('getInfo throws SandboxNotFoundError for a 404 without a body', async () => {
  await expect(
    Sandbox.getInfo('missing', { apiKey: TEST_API_KEY })
  ).rejects.toBeInstanceOf(SandboxNotFoundError)
})

test('pause returns false for a 409 without a body', async () => {
  await expect(Sandbox.pause('paused', { apiKey: TEST_API_KEY })).resolves.toBe(
    false
  )
})

test('getInfo throws SandboxError for a 2xx without a body', async () => {
  server.use(
    http.get(
      apiUrl('/sandboxes/empty-body'),
      () => new HttpResponse(null, { status: 200 })
    )
  )
  await expect(
    Sandbox.getInfo('empty-body', { apiKey: TEST_API_KEY })
  ).rejects.toBeInstanceOf(SandboxError)
})
