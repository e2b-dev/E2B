import { existsSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

// Engines built without ICU, like StarlingMonkey under Jco, reject Unicode
// property escapes (`\p{L}`) with "invalid property name in regular
// expression". The bundle compiles every `u` regex literal to `new RegExp`, so
// stubbing the constructor reproduces such an engine.

const bundlePath = fileURLToPath(
  new URL('../../dist/index.mjs', import.meta.url)
)

// CI always builds before testing (see edgeCompat.test.ts).
const bundleExists = existsSync(bundlePath)
if (!bundleExists && process.env.CI) {
  throw new Error(
    `dist/index.mjs not found at ${bundlePath} — run \`pnpm build\` before testing`
  )
}

beforeEach(() => {
  const NativeRegExp = RegExp
  const rejectPropertyEscapes = (args: unknown[]) => {
    const source =
      args[0] instanceof NativeRegExp ? args[0].source : String(args[0])
    if (/\\[pP]\{/.test(source)) {
      throw new SyntaxError('invalid property name in regular expression')
    }
  }
  vi.stubGlobal(
    'RegExp',
    new Proxy(NativeRegExp, {
      construct(target, args, newTarget) {
        rejectPropertyEscapes(args)
        return Reflect.construct(target, args, newTarget)
      },
      apply(target, thisArg, args) {
        rejectPropertyEscapes(args)
        return Reflect.apply(target, thisArg, args)
      },
    })
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

async function importBundle(): Promise<typeof import('../../src')> {
  return import(`${pathToFileURL(bundlePath).href}?no-property-escapes`)
}

test.skipIf(!bundleExists)(
  'parses Dockerfiles and expands heredoc variables without Unicode property escapes',
  async () => {
    const { Template } = await importBundle()

    const template = Template().fromDockerfile(`FROM node:24
ENV GREETING="hello world"\u3000NAME=e2b
COPY <<EOF /etc/app.conf
$NAME_1 \${GREETING:-x} $1
EOF`)
    const { steps } = JSON.parse(await Template.toJSON(template, false)) as {
      steps: { type: string; args: string[] }[]
    }

    expect(
      steps
        .filter((step) => step.type === 'ENV' || step.type === 'RUN')
        .map((step) => step.args)
    ).toEqual([
      ['GREETING', 'hello world', 'NAME', 'e2b'],
      [
        'E2B_HEREDOC_DEST=/etc/app.conf\n' +
          'if [ -d "$E2B_HEREDOC_DEST" ]; then E2B_HEREDOC_DEST="$E2B_HEREDOC_DEST"/EOF; fi\n' +
          'mkdir -p "$(dirname "$E2B_HEREDOC_DEST")" && cat <<E2B_HEREDOC_EOF >"$E2B_HEREDOC_DEST"\n' +
          '$NAME_1 ${GREETING:-x} $1\nE2B_HEREDOC_EOF',
        'root',
      ],
    ])
  }
)

test.skipIf(!bundleExists)(
  'rejects control characters in secret names without Unicode property escapes',
  async () => {
    const { InvalidArgumentError, Secret } = await importBundle()

    expect(() => Secret.fill('name\x00')).toThrow(InvalidArgumentError)
    expect(() => Secret.fill('name\x9f')).toThrow(InvalidArgumentError)
  }
)
