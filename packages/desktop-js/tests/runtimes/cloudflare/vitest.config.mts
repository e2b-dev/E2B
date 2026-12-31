import { defineConfig } from 'vitest/config'

import {
  createCloudflareVitestConfig,
  isConnectRpcRejection,
} from '../../../../../vitest.cloudflare.config.mts'

export default defineConfig(
  createCloudflareVitestConfig({
    exclude: [
      // Serve mocked API/envd endpoints from a local node:http server, which
      // workerd cannot listen on; the Node unit project keeps running them.
      'tests/client.test.ts',
      'tests/apps.offline.test.ts',
    ],
    testTimeout: 90_000,
    maxWorkers: 1,
    isExpectedRejection: isConnectRpcRejection,
  })
)
