import { expect, test } from 'vitest'

import { compareVersions } from '../src/version'

// Expected results match the `compare-versions` package this replaces
test.each([
  ['0.4.0', '0.4.0', 0],
  ['0.3.9', '0.4.0', -1],
  ['0.10.0', '0.9.9', 1],
  ['0.5.7', '0.5.10', -1],
  ['1', '1.0.0', 0],
  ['1.2', '1.2.1', -1],
  ['v22.19.0', '22.18.1', 1],
  ['24.0.0', 'v22.19.0', 1],
  ['1.0.0-alpha', '1.0.0', -1],
  ['1.0.0-alpha', '1.0.0-beta', -1],
  ['1.0.0-beta.2', '1.0.0-beta.11', -1],
  ['1.0.0-alpha.1', '1.0.0-alpha.beta', -1],
  ['1.0.0+build.1', '1.0.0', 0],
  ['99.99.99', '0.6.4', 1],
  ['1.2.3.4', '1.2.3', 1],
])('compareVersions(%s, %s) is %i', (a, b, expected) => {
  expect(compareVersions(a, b)).toBe(expected)
  expect(compareVersions(b, a)).toBe(-expected || 0)
})

test.each(['', 'abc', '1.', '1..2', '1.2.3-', '1.2.3.4.5'])(
  'compareVersions rejects %j',
  (version) => {
    expect(() => compareVersions(version, '1.0.0')).toThrow(
      `Invalid version: '${version}'`
    )
  }
)
