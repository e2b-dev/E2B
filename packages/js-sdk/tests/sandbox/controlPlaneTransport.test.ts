import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'

import { http, HttpResponse } from 'msw'

import { Sandbox, SandboxError } from '../../src'
import { setupMockApi } from '../mockApi'
import { apiUrl, TEST_API_KEY } from '../setup'

// The sandbox control-plane calls go through the Fern-generated client
// (src/api/fern). These pin the behaviour the SDK keeps on top of it: its
// own retry policy rather than the generated one, and transport failures
// surfacing as the error `fetch` raised.

const server = setupMockApi()

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterAll(() => server.close())
afterEach(() => server.resetHandlers())

test('requests carry only the SDK headers', async () => {
  let headers: Headers | undefined
  server.use(
    http.delete(apiUrl('/sandboxes/:sandboxID'), ({ request }) => {
      headers = request.headers
      return new HttpResponse(null, { status: 204 })
    })
  )

  await Sandbox.kill('sbx', { apiKey: TEST_API_KEY })

  expect(headers?.get('X-API-KEY')).toBe(TEST_API_KEY)
  expect(headers?.get('lang')).toBe('js')
  expect([...headers!.keys()].filter((k) => k.startsWith('x-fern'))).toEqual([])
})

test('a 500 is not retried', async () => {
  let requests = 0
  server.use(
    http.get(apiUrl('/sandboxes/:sandboxID'), () => {
      requests++
      return HttpResponse.json(
        { code: 500, message: 'internal error' },
        { status: 500 }
      )
    })
  )

  const err = await Sandbox.getInfo('sbx', { apiKey: TEST_API_KEY }).catch(
    (e) => e
  )

  expect(err).toBeInstanceOf(SandboxError)
  expect(err.statusCode).toBe(500)
  expect(err.message).toContain('internal error')
  expect(requests).toBe(1)
})

test('a 503 is retried only up to the configured retries', async () => {
  let requests = 0
  server.use(
    http.get(apiUrl('/sandboxes/:sandboxID'), () => {
      requests++
      return HttpResponse.json(
        { code: 503, message: 'busy' },
        { status: 503, headers: { 'Retry-After': '0' } }
      )
    })
  )

  await expect(
    Sandbox.getInfo('sbx', { apiKey: TEST_API_KEY, retries: 1 })
  ).rejects.toThrow(/Service temporarily unavailable/)
  expect(requests).toBe(2)
})

test('a network failure rejects with the fetch error', async () => {
  server.use(
    http.delete(apiUrl('/sandboxes/:sandboxID'), () => Response.error())
  )

  const err = await Sandbox.kill('sbx', {
    apiKey: TEST_API_KEY,
    retries: 0,
  }).catch((e) => e)

  expect(err).toBeInstanceOf(TypeError)
})

test('an aborted request rejects with the abort reason', async () => {
  server.use(
    http.get(
      apiUrl('/sandboxes/:sandboxID'),
      () => new Promise<Response>(() => {})
    )
  )
  const controller = new AbortController()

  const pending = Sandbox.getInfo('sbx', {
    apiKey: TEST_API_KEY,
    signal: controller.signal,
  })
  controller.abort()

  await expect(pending).rejects.toBe(controller.signal.reason)
})

test('a non-JSON error body reaches the error message', async () => {
  server.use(
    http.post(
      apiUrl('/sandboxes/:sandboxID/timeout'),
      () =>
        new HttpResponse('upstream exploded', {
          status: 502,
          headers: { 'Content-Type': 'text/plain' },
        })
    )
  )

  const err = await Sandbox.setTimeout('sbx', 60_000, {
    apiKey: TEST_API_KEY,
    retries: 0,
  }).catch((e) => e)

  expect(err).toBeInstanceOf(SandboxError)
  expect(err.statusCode).toBe(502)
  expect(err.message).toContain('upstream exploded')
})
