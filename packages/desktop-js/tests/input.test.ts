import { expect } from 'vitest'
import { sandboxTest } from './setup'

const KEYS_TARGET =
  "rm -f /tmp/k.txt; (xfce4-terminal --disable-server --title=keys -x bash -c 'stty -echo; cat > /tmp/k.txt' >/dev/null 2>&1 &); " +
  "for i in $(seq 200); do xdotool search --onlyvisible --name '^keys$' >/dev/null 2>&1 && break; sleep 0.05; done; " +
  "xdotool windowactivate --sync $(xdotool search --onlyvisible --name '^keys$' | head -1); sleep 0.5"

sandboxTest('left click at x = 0 moves the pointer', async ({ sandbox }) => {
  await sandbox.moveMouse(300, 300)
  await sandbox.leftClick(0, 200)
  expect(await sandbox.getCursorPosition()).toEqual({ x: 0, y: 200 })
})

sandboxTest(
  'clicking where the pointer already is does not stall',
  async ({ sandbox }) => {
    await sandbox.leftClick(400, 300)
    const started = Date.now()
    await sandbox.leftClick(400, 300)
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(await sandbox.getCursorPosition()).toEqual({ x: 400, y: 300 })
  }
)

sandboxTest(
  'press keeps X keysym case and single-letter compatibility',
  async ({ sandbox }) => {
    await sandbox.commands.run(KEYS_TARGET, { timeoutMs: 60_000 })
    await sandbox.press('A') // single letters stay lowercase, as before
    await sandbox.press(['shift', 'b'])
    await sandbox.press('Return') // case-sensitive keysym, previously sent as "return"
    await sandbox.press('enter') // alias still works
    await new Promise((resolve) => setTimeout(resolve, 500))
    const typed = (await sandbox.commands.run('cat /tmp/k.txt')).stdout
    expect(typed).toBe('aB\n\n')
  }
)
