import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { config } from 'dotenv'
import { defineConfig } from 'vitest/config'

config()

const here = path.dirname(fileURLToPath(import.meta.url))
const hasDist = existsSync(path.resolve(here, '../../../dist/index.mjs'))

if (!hasDist) {
  const message =
    'dist/index.mjs not found — run `pnpm build` in packages/js-sdk before running the Cloudflare Workers no-compat tests'
  if (process.env.CI) {
    throw new Error(message)
  }
  console.warn(`Skipping Cloudflare Workers no-compat tests: ${message}`)
}

export default defineConfig({
  test: {
    name: 'cloudflare-nocompat',
    include: hasDist ? ['tests/runtimes/cloudflare-nocompat/*.test.ts'] : [],
    passWithNoTests: !hasDist,
    environment: 'node',
    testTimeout: 60_000,
  },
})
