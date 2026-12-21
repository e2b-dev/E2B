import { afterAll, afterEach, assert, beforeAll, test } from 'vitest'
import { http, HttpResponse } from 'msw'

import { ConnectionConfig, E2B, Sandbox } from '../src'
import { TEST_API_KEY } from './setup'
import { setupMockApi } from './mockApi'

const userAgents: string[] = []

const server = setupMockApi(
  http.post(/\/sandboxes$/, ({ request }) => {
    userAgents.push(request.headers.get('User-Agent') ?? '')
    return HttpResponse.json({
      sandboxID: 'test-sandbox-id',
      templateID: 'base',
      envdVersion: '0.2.4',
    })
  }),
  http.delete(/\/sandboxes\/[^/]+$/, ({ request }) => {
    userAgents.push(request.headers.get('User-Agent') ?? '')
    return new HttpResponse(null, { status: 204 })
  })
)

const envBackup = process.env.E2B_DEBUG

beforeAll(async () => {
  delete process.env.E2B_DEBUG
  await server.listen({ onUnhandledRequest: 'error' })
})

afterAll(async () => {
  await server.close()
  if (envBackup !== undefined) process.env.E2B_DEBUG = envBackup
})

afterEach(() => {
  userAgents.length = 0
  ConnectionConfig.setIntegration(undefined)
})

const tag = (userAgent: string) => userAgent.split(' ').slice(1).join(' ')

const envdUserAgent = (sandbox: Sandbox) =>
  (sandbox as unknown as { connectionConfig: ConnectionConfig })
    .connectionConfig.headers?.['User-Agent'] ?? ''

test('integration option tags only its own client and sandboxes', async () => {
  const agents = new E2B({ apiKey: TEST_API_KEY, integration: 'agents/1.0' })
  const crew = new E2B({ apiKey: TEST_API_KEY, integration: 'crew/2.0' })

  const a = await agents.Sandbox.create()
  const b = await crew.Sandbox.create()
  const plain = await Sandbox.create({ apiKey: TEST_API_KEY })
  await a.kill()
  await b.kill()
  await plain.kill()

  assert.deepEqual(userAgents.map(tag), [
    'agents/1.0',
    'crew/2.0',
    '',
    'agents/1.0',
    'crew/2.0',
    '',
  ])
  assert.equal(tag(envdUserAgent(a)), 'agents/1.0')
  assert.equal(tag(envdUserAgent(plain)), '')
})

test('integration option wins over setIntegration for its client', async () => {
  ConnectionConfig.setIntegration('global/1.0')

  await Sandbox.create({ apiKey: TEST_API_KEY, integration: 'agents/1.0' })
  await Sandbox.create({ apiKey: TEST_API_KEY })
  await Sandbox.create({ apiKey: TEST_API_KEY, integration: '' })

  assert.deepEqual(userAgents.map(tag), [
    'agents/1.0',
    'global/1.0',
    'global/1.0',
  ])
})
