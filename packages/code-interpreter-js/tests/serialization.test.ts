import { expect, test } from 'vitest'

import { Execution, Result } from '../src/messaging'

test('result JSON keeps the dataframe and chart payloads', () => {
  const data = { columns: ['value'], values: [[42]] }
  const chart = { type: 'bar', data: { labels: ['a'], values: [42] } }
  const result = new Result({ text: '42', data, chart } as never, false)

  expect(result.formats()).toContain('text')
  expect(result.formats()).toContain('data')
  expect(result.formats()).toContain('chart')

  const saved = JSON.parse(JSON.stringify(new Execution([result])))
  expect(saved.results[0].data).toEqual(data)
  expect(saved.results[0].chart).toEqual(chart)
})

test('absent dataframe and chart payloads are omitted', () => {
  const saved = JSON.parse(
    JSON.stringify(new Execution([new Result({}, false)]))
  )

  expect(saved.results[0]).not.toHaveProperty('data')
  expect(saved.results[0]).not.toHaveProperty('chart')
})
