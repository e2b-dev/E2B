import { CommandExitError, Sandbox as CoreSandbox } from 'e2b'
import { expect, onTestFinished, test } from 'vitest'
import { Sandbox } from '../src'
import { sandboxTest } from './setup'

// Exercise the protocol on real snapshots without requiring a published helper.
async function helperSnapshot(script: string, running?: Sandbox) {
  const source = running ?? (await CoreSandbox.create('desktop'))
  if (!running)
    onTestFinished(async () => {
      await source.kill()
    })
  await source.commands.run(
    `mkdir -p /opt/desktop
cat > /opt/desktop/prepare.sh <<'SH'
#!/bin/sh
set -eu
${script}
SH
chmod +x /opt/desktop/prepare.sh`,
    { user: 'root' }
  )
  const { snapshotId } = await source.createSnapshot()
  onTestFinished(async () => {
    await CoreSandbox.deleteSnapshot(snapshotId)
  })
  return snapshotId
}

sandboxTest(
  'reuses a ready session without starting another desktop',
  async ({ sandbox }) => {
    const id = await helperSnapshot('test "$3" = reuse; echo ready', sandbox)
    const desktop = await Sandbox.create(id)
    onTestFinished(async () => {
      await desktop.kill()
    })
    expect(
      (await desktop.commands.run('pgrep -cx xfce4-session')).stdout.trim()
    ).toBe('1')
    expect(await desktop.getScreenSize()).toEqual({ width: 1024, height: 768 })
  }
)

test('starts a fresh desktop for caller environment variables', async () => {
  const id = await helperSnapshot('echo "$*" > /tmp/request; echo start')
  const desktop = await Sandbox.create(id, {
    envs: { STATE: 'customer' },
    resolution: [1280, 800],
    dpi: 120,
  })
  onTestFinished(async () => {
    await desktop.kill()
  })
  expect((await desktop.files.read('/tmp/request')).trim()).toBe(
    '1280x800 120 restart'
  )
  expect(await desktop.getScreenSize()).toEqual({ width: 1280, height: 800 })
})

test('a failed helper aborts creation and cleans up the sandbox', async () => {
  const id = await helperSnapshot('exit 42')
  const metadata = { startupTest: crypto.randomUUID() }
  await expect(Sandbox.create(id, { metadata })).rejects.toBeInstanceOf(
    CommandExitError
  )
  expect(await Sandbox.list({ query: { metadata } }).nextItems()).toEqual([])
})

test('a tagged template without a helper starts normally', async () => {
  const desktop = await Sandbox.create('desktop:latest')
  onTestFinished(async () => {
    await desktop.kill()
  })
  expect(await desktop.getScreenSize()).toEqual({ width: 1024, height: 768 })
})
