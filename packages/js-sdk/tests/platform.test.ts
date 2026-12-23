import { expect, test } from 'vitest'

import { nodeOsFamily, parseUserAgent } from '../src/platform'

test.each([
  [
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    { name: 'Chrome', version: '120.0.0.0', os: 'OS X' },
  ],
  [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0',
    { name: 'Firefox', version: '121.0', os: 'Windows' },
  ],
  [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1',
    { name: 'Safari', version: '17.2', os: 'iOS' },
  ],
  [
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0',
    { name: 'Microsoft Edge', version: '120.0.0.0', os: 'Linux' },
  ],
  [
    'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
    { name: 'Chrome', version: '120.0.0.0', os: 'Android' },
  ],
  [
    'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    { name: 'Chrome', version: '120.0.0.0', os: 'Chrome OS' },
  ],
  [
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 OPR/106.0.0.0',
    { name: 'Opera', version: '106.0.0.0', os: 'OS X' },
  ],
  [
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_2) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15',
    { name: 'Safari', version: '17.2', os: 'OS X' },
  ],
  [
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
    { name: 'Chrome', version: '131.0.0.0', os: 'Linux' },
  ],
])('parseUserAgent(%s)', (userAgent, expected) => {
  expect(parseUserAgent(userAgent)).toEqual(expected)
})

test('parseUserAgent returns nothing for unknown user agents', () => {
  expect(parseUserAgent('')).toEqual({})
  expect(parseUserAgent('Cloudflare-Workers')).toEqual({})
})

test('nodeOsFamily capitalizes process.platform like the platform package', () => {
  expect(nodeOsFamily('darwin')).toBe('Darwin')
  expect(nodeOsFamily('linux')).toBe('Linux')
  expect(nodeOsFamily('win32')).toBe('Win32')
  expect(nodeOsFamily('freebsd')).toBe('Freebsd')
  expect(nodeOsFamily('')).toBeUndefined()
})
