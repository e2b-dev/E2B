import { afterEach, describe, expect, it } from 'vitest'
import { parsePositiveIntEnv } from '../../src/api/metadata'

const ENV_KEY = 'E2B_TEST_POSITIVE_INT'

describe('parsePositiveIntEnv', () => {
  afterEach(() => {
    delete process.env[ENV_KEY]
  })

  it('returns the default when unset', () => {
    expect(parsePositiveIntEnv(ENV_KEY, 5)).toBe(5)
  })

  it('parses valid positive integers', () => {
    process.env[ENV_KEY] = '42'
    expect(parsePositiveIntEnv(ENV_KEY, 5)).toBe(42)
  })

  it.each(['10abc', '10.5', 'abc', '0', '-3'])(
    'rejects invalid value %s',
    (value) => {
      process.env[ENV_KEY] = value
      expect(() => parsePositiveIntEnv(ENV_KEY, 5)).toThrow()
    }
  )
})
