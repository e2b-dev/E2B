import { afterEach, expect, test, vi } from 'vitest'
import { Sandbox } from 'e2b'

import { metricsCommand } from '../../../src/commands/sandbox/metrics'

vi.mock('../../../src/api', () => ({
  ensureAuth: async () => ({ apiKey: 'test' }),
}))

afterEach(() => vi.restoreAllMocks())

test.each([
  [1, '1 Core |'],
  [2, '2 Cores |'],
])(
  'metrics labels %i vCPU as "%s"',
  async (cpuCount: number, label: string) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(Sandbox, 'getInfo').mockResolvedValue({
      state: 'running',
    } as never)
    vi.spyOn(Sandbox, 'getMetrics').mockResolvedValue([
      {
        timestamp: new Date(0),
        cpuCount,
        cpuUsedPct: 0,
        memUsed: 0,
        memTotal: 0,
        diskUsed: 0,
        diskTotal: 0,
      } as never,
    ])

    await metricsCommand.parseAsync(['sbx-1'], { from: 'user' })

    expect(log).toHaveBeenLastCalledWith(expect.stringContaining(label))
  }
)
