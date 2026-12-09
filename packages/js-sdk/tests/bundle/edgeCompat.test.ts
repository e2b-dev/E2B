import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

// Bundlers turn bare `require` references in ESM source into a
// `createRequire(import.meta.url)` helper that is evaluated eagerly when the
// module loads. In edge runtimes (e.g. Cloudflare Workers) `import.meta.url`
// is undefined in bundled code, so importing the SDK crashes before any API
// call is made. See https://github.com/e2b-dev/E2B/issues/1579
//
// Similarly, static `node:*` imports in the shipped bundle break non-Node
// runtimes (Cloudflare Workers without `nodejs_compat`, browsers, WASM) at
// module load time, even when only `Sandbox` is used.
//
// Instead of `require` or static `node:*` imports, load Node builtins lazily
// via `src/template/localFiles.ts` (`dynamicImport` from `src/utils.ts`) or
// use pure-JS helpers.

const esmBundlePath = fileURLToPath(
  new URL('../../dist/index.mjs', import.meta.url)
)
const cjsBundlePath = fileURLToPath(
  new URL('../../dist/index.js', import.meta.url)
)

// CI always builds before testing (see .github/workflows/js_sdk_tests.yml),
// so a missing bundle there is a real failure; locally it just means the
// build hasn't been run.
const bundleExists = existsSync(esmBundlePath) && existsSync(cjsBundlePath)
if (!bundleExists && process.env.CI) {
  throw new Error(
    `dist/index.mjs or dist/index.js not found — run \`pnpm build\` before testing`
  )
}

const BARE_NODE_BUILTINS = [
  'buffer',
  'child_process',
  'crypto',
  'fs',
  'fs/promises',
  'http',
  'https',
  'module',
  'net',
  'os',
  'path',
  'stream',
  'tls',
  'url',
  'util',
  'worker_threads',
  'zlib',
]

test.skipIf(!bundleExists)(
  'ESM bundle contains no require shim (edge-runtime safe)',
  () => {
    const bundle = readFileSync(esmBundlePath, 'utf8')

    expect(bundle).not.toMatch(/from\s*['"]node:module['"]/)
    expect(bundle).not.toMatch(/\bcreateRequire\s*\(/)
    expect(bundle).not.toMatch(/\b__require\b/)
  }
)

test.skipIf(!bundleExists)(
  'ESM bundle contains no static node:* or bare Node builtin imports',
  () => {
    const bundle = readFileSync(esmBundlePath, 'utf8')

    // Match static ES imports (both `import ... from 'node:...'` and side-effect `import 'node:...'`),
    // while allowing lazy `dynamicImport("node:...")` and comments.
    expect(bundle).not.toMatch(/^\s*import\b[^;]*['"]node:[^'"]+['"]/m)

    const barePattern = new RegExp(
      `^\\s*import\\b[^;]*['"](?:${BARE_NODE_BUILTINS.join('|')})['"]`,
      'm'
    )
    expect(bundle).not.toMatch(barePattern)
  }
)

test.skipIf(!bundleExists)(
  'CJS bundle contains no top-level require("node:*") calls',
  () => {
    const bundle = readFileSync(cjsBundlePath, 'utf8')

    expect(bundle).not.toMatch(/\brequire\(\s*['"]node:[^'"]+['"]\s*\)/)
  }
)
