const BROWSERS: [name: string, pattern: RegExp][] = [
  ['Microsoft Edge', /\bEdg(?:e|A|iOS)?\/([\d.]+)/],
  ['Opera', /\b(?:OPR|Opera)\/([\d.]+)/],
  ['Samsung Internet', /\bSamsungBrowser\/([\d.]+)/],
  ['Firefox', /\b(?:Firefox|FxiOS)\/([\d.]+)/],
  ['Chrome', /\b(?:Chrome|CriOS)\/([\d.]+)/],
  ['Safari', /\bVersion\/([\d.]+).*\bSafari\//],
]

const USER_AGENT_OS: [family: string, pattern: RegExp][] = [
  ['Windows Phone', /\bWindows Phone\b/],
  ['Windows', /\bWindows\b/],
  ['iOS', /\b(?:iPhone|iPad|iPod)\b/],
  ['Android', /\bAndroid\b/],
  ['Chrome OS', /\bCrOS\b/],
  ['OS X', /\bMac OS X\b|\bMacintosh\b/],
  ['Linux', /\bLinux\b/],
]

const NODE_OS: Record<string, string> = {
  aix: 'AIX',
  android: 'Android',
  darwin: 'OS X',
  freebsd: 'FreeBSD',
  linux: 'Linux',
  openbsd: 'OpenBSD',
  sunos: 'SunOS',
  win32: 'Windows',
}

/**
 * The runtime's `navigator.userAgent`, or `''` when there is none.
 */
export function userAgent(): string {
  const userAgent = (globalThis as any).navigator?.userAgent
  return typeof userAgent === 'string' ? userAgent : ''
}

/**
 * Browser name, version and OS family from a `User-Agent` string,
 * e.g. `{ name: 'Chrome', version: '120.0.0.0', os: 'OS X' }`.
 */
export function parseUserAgent(userAgent: string): {
  name?: string
  version?: string
  os?: string
} {
  const os = USER_AGENT_OS.find(([, pattern]) => pattern.test(userAgent))?.[0]
  for (const [name, pattern] of BROWSERS) {
    const match = pattern.exec(userAgent)
    if (match) {
      return { name, version: match[1], os }
    }
  }
  return { os }
}

/**
 * OS family for a Node.js `process.platform` value, e.g. `'darwin'` → `'OS X'`.
 */
export function nodeOsFamily(nodePlatform: string): string | undefined {
  return NODE_OS[nodePlatform]
}
