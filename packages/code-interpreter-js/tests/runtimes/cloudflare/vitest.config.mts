import { defineConfig } from 'vitest/config'

import { createCloudflareVitestConfig } from '../../../../../vitest.cloudflare.config.mts'

export default defineConfig(
  createCloudflareVitestConfig({
    exclude: [
      // Serves the mocked backend from a local node:http server, which
      // workerd cannot listen on; the Node test run keeps running it.
      'tests/messaging.test.ts',
    ],
    testTimeout: 90_000,
    maxWorkers: 1,
  })
)
