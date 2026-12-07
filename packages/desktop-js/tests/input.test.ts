import { expect } from 'vitest'
import { Sandbox } from '../src'
import { sandboxTest, wait } from './setup'

// A focused terminal that writes every key it receives to /tmp/k.txt, unechoed and
// unbuffered, so each test reads back exactly what its one press produced.
const KEYS_TARGET =
  "rm -f /tmp/k.txt; (xfce4-terminal --disable-server --title=keys -x bash -c 'stty -echo -icanon -isig -iexten; cat > /tmp/k.txt' >/dev/null 2>&1 &); " +
  "for i in $(seq 200); do xdotool search --onlyvisible --name '^keys$' >/dev/null 2>&1 && break; sleep 0.05; done; " +
  "xdotool windowactivate --sync $(xdotool search --onlyvisible --name '^keys$' | head -1); sleep 0.5"

async function typedAfterPress(
  sandbox: Sandbox,
  key: string | string[]
): Promise<string> {
  await sandbox.commands.run(KEYS_TARGET, { timeoutMs: 60_000 })
  await sandbox.press(key)
  await wait(500)
  return (await sandbox.commands.run('cat /tmp/k.txt')).stdout
}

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
  }
)

sandboxTest(
  'press sends case-sensitive keysyms such as Return',
  async ({ sandbox }) => {
    expect(await typedAfterPress(sandbox, 'Return')).toBe('\n')
  }
)

sandboxTest(
  'press types a single uppercase letter in lowercase',
  async ({ sandbox }) => {
    expect(await typedAfterPress(sandbox, 'A')).toBe('a')
  }
)

sandboxTest(
  'press with shift types an uppercase letter',
  async ({ sandbox }) => {
    expect(await typedAfterPress(sandbox, ['shift', 'b'])).toBe('B')
  }
)

sandboxTest('press accepts the enter alias', async ({ sandbox }) => {
  expect(await typedAfterPress(sandbox, 'enter')).toBe('\n')
})

sandboxTest(
  'press sends a combo string without adding shift',
  async ({ sandbox }) => {
    // "ctrl+C" must stay Ctrl+C (ETX), not become Ctrl+Shift+C (the terminal's copy).
    expect(await typedAfterPress(sandbox, 'ctrl+C')).toBe('\x03')
  }
)

sandboxTest(
  'press accepts any casing of lowercase keysyms',
  async ({ sandbox }) => {
    expect(await typedAfterPress(sandbox, 'Minus')).toBe('-')
  }
)

sandboxTest(
  'null or NaN coordinates click at the current pointer position',
  async ({ sandbox }) => {
    await sandbox.moveMouse(250, 250)
    // Callers parsing JSON tool calls can pass null; it means "no position", as before.
    await sandbox.leftClick(
      null as unknown as number,
      null as unknown as number
    )
    expect(await sandbox.getCursorPosition()).toEqual({ x: 250, y: 250 })
  }
)

sandboxTest('screenshot leaves no file in the sandbox', async ({ sandbox }) => {
  await sandbox.screenshot()
  // The delete is not awaited by screenshot(), so give it a moment to land.
  let count = ''
  for (let i = 0; i < 50 && count !== '0'; i++) {
    await wait(100)
    count = (
      await sandbox.commands.run("ls /tmp | grep -c '^screenshot-'; true")
    ).stdout.trim()
  }
  expect(count).toBe('0')
})
