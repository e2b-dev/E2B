import { afterEach, expect, test, vi } from 'vitest'

import { Sandbox } from '../src'

const data = { columns: ['value'], values: [[42]] }
const chart = {
  type: 'bar',
  title: 'example',
  elements: [{ label: 'a', value: '42', group: 'g' }],
}

const resultPayload = { text: '42', data, chart }

async function runCodeWithResult(payload: Record<string, unknown>) {
  const message = { type: 'result', is_main_result: true, ...payload }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(`${JSON.stringify(message)}\n`))
  )

  const sandbox = await Sandbox.connect('test-sandbox-id', {
    debug: true,
    apiKey: 'test-api-key',
  })
  return sandbox.runCode('42')
}

afterEach(() => {
  vi.unstubAllGlobals()
})

test('result formats report text, data, and chart when present', async () => {
  const execution = await runCodeWithResult(resultPayload)

  expect(execution.results[0].formats()).toEqual(
    expect.arrayContaining(['text', 'data', 'chart'])
  )
})

test('result JSON keeps the dataframe and chart payloads', async () => {
  const execution = await runCodeWithResult(resultPayload)

  const saved = JSON.parse(JSON.stringify(execution))
  expect(saved.results[0].data).toEqual(data)
  expect(saved.results[0].chart).toEqual(chart)
})

test('absent dataframe and chart payloads are omitted', async () => {
  const execution = await runCodeWithResult({ text: '42' })

  const saved = JSON.parse(JSON.stringify(execution))
  expect(saved.results[0]).not.toHaveProperty('data')
  expect(saved.results[0]).not.toHaveProperty('chart')
})
