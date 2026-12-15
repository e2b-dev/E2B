import { runtime } from '../utils'
import { DEFAULT_HTTP_VERSION, type HttpVersion } from '../connectionConfig'
import type { FetchOpts } from '../api/http2'
import { parsePositiveIntEnv } from '../api/metadata'
import {
  buildDispatchedFetch,
  createRuntimeFetch,
  fetcherCacheKey,
  getEnvProxyConfig,
  type EnvProxyConfig,
  type UndiciModule,
} from '../undici'

type EnvdFetchOptions = {
  connectionLimit?: number
  proxy?: string
  envProxy?: EnvProxyConfig
  httpVersion?: HttpVersion
  loadUndici?: () => Promise<UndiciModule | undefined>
}

// Fetchers are cached per proxy and HTTP version so requests without a proxy
// keep sharing a single dispatcher while each distinct proxy URL gets its own.
const envdFetchers = new Map<string, typeof fetch>()
const envdRpcFetchers = new Map<string, typeof fetch>()
const envdUploadFetchers = new Map<string, typeof fetch>()
const DEFAULT_ENVD_CONNECTION_LIMIT = 10
const DEFAULT_ENVD_RPC_CONNECTION_LIMIT = 200
const DEFAULT_ENVD_UPLOAD_CONNECTION_LIMIT = 50

export function createEnvdFetchForRuntime(
  currentRuntime = runtime,
  options: EnvdFetchOptions = {}
): typeof fetch {
  return createRuntimeFetch(
    currentRuntime,
    () =>
      buildDispatchedFetch({
        connections: options.connectionLimit ?? DEFAULT_ENVD_CONNECTION_LIMIT,
        proxy: options.proxy,
        envProxy: options.envProxy,
        httpVersion: options.httpVersion,
        loadUndici: options.loadUndici,
      }),
    { proxy: options.proxy }
  )
}

export function createEnvdFetch({
  proxy,
  httpVersion = DEFAULT_HTTP_VERSION,
}: FetchOpts = {}): typeof fetch {
  const envProxy = proxy ? undefined : getEnvProxyConfig()
  const key = fetcherCacheKey(proxy, httpVersion, envProxy)

  const cached = envdFetchers.get(key)
  if (cached) {
    return cached
  }

  // Keep one origin connection for short envd REST calls. If ALPN falls back
  // to h1, this favors connection pressure over per-sandbox throughput.
  const envdFetch = createEnvdFetchForRuntime(runtime, {
    proxy,
    envProxy,
    httpVersion,
  })
  envdFetchers.set(key, envdFetch)

  return envdFetch
}

export function createEnvdRpcFetch({
  proxy,
  httpVersion = DEFAULT_HTTP_VERSION,
}: FetchOpts = {}): typeof fetch {
  const envProxy = proxy ? undefined : getEnvProxyConfig()
  const key = fetcherCacheKey(proxy, httpVersion, envProxy)

  const cached = envdRpcFetchers.get(key)
  if (cached) {
    return cached
  }

  const envdRpcFetch = createEnvdFetchForRuntime(runtime, {
    connectionLimit: getEnvdRpcConnectionLimit(),
    proxy,
    envProxy,
    httpVersion,
  })
  envdRpcFetchers.set(key, envdRpcFetch)

  return envdRpcFetch
}

export function getEnvdRpcConnectionLimit(): number {
  return parsePositiveIntEnv(
    'E2B_ENVD_RPC_CONNECTIONS',
    DEFAULT_ENVD_RPC_CONNECTION_LIMIT
  )
}

/**
 * Fetch for `/files` uploads, always HTTP/1.1. Node's HTTP/2 client queues
 * each buffered request body in full against the session's memory budget
 * (`maxSessionMemory`, 10 MB) and resets whichever stream's response headers
 * arrive while it is exhausted (ENHANCE_YOUR_CALM), so uploads multiplexed
 * with everything else on the shared envd session fail each other and the
 * reads next to them. HTTP/1.1 gives each upload a connection of its own; the
 * pool is sized for many concurrent uploads per process since the request
 * timeout keeps running while a request waits for a free connection.
 */
export function createEnvdUploadFetch({
  proxy,
}: Pick<FetchOpts, 'proxy'> = {}): typeof fetch {
  const envProxy = proxy ? undefined : getEnvProxyConfig()
  const key = fetcherCacheKey(proxy, '1.1', envProxy)

  const cached = envdUploadFetchers.get(key)
  if (cached) {
    return cached
  }

  const envdUploadFetch = createEnvdFetchForRuntime(runtime, {
    connectionLimit: getEnvdUploadConnectionLimit(),
    proxy,
    envProxy,
    httpVersion: '1.1',
  })
  envdUploadFetchers.set(key, envdUploadFetch)

  return envdUploadFetch
}

export function getEnvdUploadConnectionLimit(): number {
  return parsePositiveIntEnv(
    'E2B_ENVD_UPLOAD_CONNECTIONS',
    DEFAULT_ENVD_UPLOAD_CONNECTION_LIMIT
  )
}
