/**
 * Chart types
 */
export enum ChartType {
  LINE = 'line',
  SCATTER = 'scatter',
  BAR = 'bar',
  PIE = 'pie',
  BOX_AND_WHISKER = 'box_and_whisker',
  SUPERCHART = 'superchart',
  UNKNOWN = 'unknown',
}

/**
 * Ax scale types
 */
export enum ScaleType {
  LINEAR = 'linear',
  DATETIME = 'datetime',
  CATEGORICAL = 'categorical',
  LOG = 'log',
  SYMLOG = 'symlog',
  LOGIT = 'logit',
  FUNCTION = 'function',
  FUNCTIONLOG = 'functionlog',
  ASINH = 'asinh',
  UNKNOWN = 'unknown',
}

/**
 * Represents a chart.
 */
export type Chart = {
  type: ChartType
  title: string
  elements: any[]
}

type Chart2D = Chart & {
  x_label?: string
  y_label?: string
  x_unit?: string
  y_unit?: string
}

export type PointData = {
  label: string
  points: [number | string, number | string][]
}

type PointChart = Chart2D & {
  x_ticks: (number | string)[]
  x_scale: ScaleType
  x_tick_labels: string[]
  y_ticks: (number | string)[]
  y_scale: ScaleType
  y_tick_labels: string[]
  elements: PointData[]
}

export type LineChart = PointChart & {
  type: ChartType.LINE
}

export type ScatterChart = PointChart & {
  type: ChartType.SCATTER
}

export type BarData = {
  label: string
  value: string
  group: string
}

export type BarChart = Chart2D & {
  type: ChartType.BAR
  elements: BarData[]
}

export type PieData = {
  label: string
  angle: number
  radius: number
}

export type PieChart = Chart & {
  type: ChartType.PIE
  elements: PieData[]
}

export type BoxAndWhiskerData = {
  label: string
  min: number
  first_quartile: number
  median: number
  third_quartile: number
  max: number
  outliers: number[]
}

export type BoxAndWhiskerChart = Chart2D & {
  type: ChartType.BOX_AND_WHISKER
  elements: BoxAndWhiskerData[]
}

export type SuperChart = Chart & {
  type: ChartType.SUPERCHART
  elements: Chart[]
}

export type ChartTypes =
  | LineChart
  | ScatterChart
  | BarChart
  | PieChart
  | BoxAndWhiskerChart
  | SuperChart
  | (Chart & { type: ChartType.UNKNOWN })

export function deserializeScale(scale: unknown): ScaleType {
  return (
    Object.values(ScaleType).find((value) => value === scale) ??
    ScaleType.UNKNOWN
  )
}

export function deserializePointChart(data: any): PointChart {
  return {
    ...data,
    x_scale: deserializeScale(data.x_scale),
    y_scale: deserializeScale(data.y_scale),
  } as PointChart
}

export function deserializeChart(data: any): ChartTypes {
  switch (data.type) {
    case ChartType.LINE:
      return deserializePointChart(data) as LineChart
    case ChartType.SCATTER:
      return deserializePointChart(data) as ScatterChart
    case ChartType.BAR:
      return { ...data } as BarChart
    case ChartType.PIE:
      return { ...data } as PieChart
    case ChartType.BOX_AND_WHISKER:
      return { ...data } as BoxAndWhiskerChart
    case ChartType.SUPERCHART: {
      const charts: Chart[] = data.elements.map((g: any) => deserializeChart(g))
      return {
        ...data,
        elements: charts,
      } as SuperChart
    }
    default:
      return {
        ...data,
        type: ChartType.UNKNOWN,
        elements: data.elements || [],
      }
  }
}
