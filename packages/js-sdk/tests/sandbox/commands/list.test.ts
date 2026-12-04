import { expect } from 'vitest'
import { sandboxTest } from '../../setup.js'

sandboxTest('list processes', async ({ sandbox }) => {
  const first = await sandbox.commands.run('sleep 10', { background: true })
  const second = await sandbox.commands.run('sleep 10', { background: true })

  const processes = await sandbox.commands.list()

  for (const pid of [first.pid, second.pid]) {
    expect(processes).toContainEqual(expect.objectContaining({ pid }))
  }
})
