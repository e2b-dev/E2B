import { expect, test } from 'vitest'

import { ChartType, ScaleType } from '../src/charts'
import { Result } from '../src/messaging'

test.each([{}, { x_scale: 'future-scale' }, { x_scale: null }])(
  'deserializes a point chart with an unknown scale from %o',
  (scale) => {
    const result = new Result(
      {
        chart: {
          type: ChartType.LINE,
          title: 'Example',
          elements: [],
          y_scale: 'log',
          ...scale,
        },
      },
      false
    )

    expect(result.chart).toMatchObject({
      type: ChartType.LINE,
      x_scale: 'unknown',
      y_scale: ScaleType.LOG,
    })
  }
)

test.each([{}, { title: 'Example' }, { type: 'future-chart' }])(
  'preserves a chart with an unknown type from %o',
  (chart) => {
    expect(new Result({ chart }, false).chart).toMatchObject({
      type: ChartType.UNKNOWN,
      elements: [],
    })
  }
)

test('preserves an absent chart as absent', () => {
  expect(new Result({}, false).chart).toBeUndefined()
})
