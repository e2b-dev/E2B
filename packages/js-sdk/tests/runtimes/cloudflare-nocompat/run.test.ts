import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { unstable_startWorker, type Worker } from 'wrangler'

import { template } from '../../template'

const here = path.dirname(fileURLToPath(import.meta.url))
const configPath = path.join(here, 'wrangler.jsonc')

let worker: Worker

beforeAll(async () => {
  worker = await unstable_startWorker({
    config: configPath,
    dev: {
      logLevel: 'error',
    },
  })
}, 30_000)

afterAll(async () => {
  await worker?.dispose()
})

test('imports and runs portable SDK surface in workerd without nodejs_compat', async () => {
  const response = await worker.fetch('http://worker/check')
  const body = (await response.json()) as Record<string, unknown>

  expect(body.error, 'worker reported an error').toBeUndefined()
  expect(response.status).toBe(200)
  expect(body.ok).toBe(true)
  expect(body.hasProcess).toBe(false)
  expect(body.hasBuffer).toBe(false)
  expect(body.fromImage).toBe('ubuntu:22.04')
  expect(body.dockerfile).toBe('FROM ubuntu:22.04\nRUN echo hi\n')
  expect(body.fromDfDockerfile).toContain('FROM ubuntu:22.04')
  expect(body.fromDfDockerfile).toContain('COPY package.json /app/')
  expect(body.fromDfDockerfile).toContain('RUN echo from-df')
  expect(body.fromDfStepTypes).toContain('COPY')
  expect(body.fromDfStepTypes).toContain('RUN')
  expect(body.gcpRegistryType).toBe('gcp')
  expect(body.copyErrorIsBuildError).toBe(true)
  expect(body.copyError).toContain('cloudflare-worker')
})

test.skipIf(!process.env.E2B_API_KEY)(
  'runs full Sandbox lifecycle in workerd without nodejs_compat',
  async () => {
    const response = await worker.fetch('http://worker/sandbox', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        apiKey: process.env.E2B_API_KEY,
        domain: process.env.E2B_DOMAIN || undefined,
        template,
      }),
    })

    const body = (await response.json()) as Record<string, unknown>

    expect(body.error, 'worker reported an error').toBeUndefined()
    expect(response.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.isRunning).toBe(true)
    expect(body.exitCode).toBe(0)
    expect(body.stdout).toBe('Hello from workerd without nodejs_compat!\n')
    expect(body.content).toBe('Hello from workerd without nodejs_compat!')
  }
)
