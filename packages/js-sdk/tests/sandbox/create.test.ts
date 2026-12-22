import { assert, expect, test, vi } from 'vitest'

import { Sandbox } from '../../src'
import { template, isDebug, listWaitOptions } from '../setup.js'

test.skipIf(isDebug)('create', async () => {
  const sbx = await Sandbox.create(template, { timeoutMs: 5_000 })
  try {
    const isRunning = await sbx.isRunning()
    // @ts-ignore It's only for testing
    assert.isDefined(sbx.envdApi.version)
    assert.isTrue(isRunning)
  } finally {
    await sbx.kill()
  }
})

test.skipIf(isDebug)('metadata', async () => {
  // A unique value, so concurrent runs on the same team don't match. The
  // lifetime outlasts the list retries.
  const metadata = {
    'test-key': `test-value-${crypto.randomUUID()}`,
  }

  const sbx = await Sandbox.create(template, { timeoutMs: 60_000, metadata })

  try {
    // The sandbox list is eventually consistent.
    await vi.waitFor(async () => {
      const paginator = Sandbox.list({ query: { metadata } })
      const sbxs = await paginator.nextItems()
      const sbxInfo = sbxs.find((s) => s.sandboxId === sbx.sandboxId)

      assert.deepEqual(sbxInfo?.metadata, metadata)
    }, listWaitOptions)
  } finally {
    await sbx.kill()
  }
})

test.skipIf(isDebug)(
  'MCP gateway start failure kills the created sandbox',
  async () => {
    const metadata = { mcpGatewayCleanupTestId: crypto.randomUUID() }
    const query = { state: ['running' as const], metadata }
    let remainingSandboxes: Awaited<
      ReturnType<ReturnType<typeof Sandbox.list>['nextItems']>
    > = []

    try {
      // The base template has no mcp-gateway binary, so gateway startup
      // reliably fails after the sandbox has been allocated.
      await expect(
        Sandbox.create(template, {
          timeoutMs: 60_000,
          metadata,
          mcp: { invalid_server: {} } as never,
        })
      ).rejects.toThrow('Failed to start MCP gateway')

      // The sandbox list is eventually consistent, so a killed sandbox can
      // still be listed for a moment.
      await vi.waitFor(async () => {
        remainingSandboxes = await Sandbox.list({ query }).nextItems()
        expect(remainingSandboxes).toEqual([])
      }, listWaitOptions)
    } finally {
      remainingSandboxes = await Sandbox.list({ query })
        .nextItems()
        .catch(() => remainingSandboxes)
      await Promise.all(
        remainingSandboxes.map((sandbox) =>
          Sandbox.kill(sandbox.sandboxId).catch(() => false)
        )
      )
    }
  }
)
