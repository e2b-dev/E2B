import { Command } from '@commander-js/extra-typings'
import { describe, expect, test } from 'vitest'

import { minFreeDiskMbOption, parseMemoryMb } from '../src/options'
import { integer, zodParser } from '../src/validation'

describe('minimum free disk options', () => {
  test.each(['', '   ', '-1', '1.5', 'abc', '1e3', '0x10'])(
    'rejects malformed value %j',
    (value: string) => {
      expect(() => zodParser(integer('Value', { min: 0 }))(value)).toThrow(
        'Value must be a non-negative integer.'
      )
    }
  )

  test.each([
    [[], undefined],
    [['--min-free-disk-mb', '0'], 0],
    [['--min-free-disk-mb', '20480'], 20480],
  ] as const)(
    'parses %j',
    (args: readonly string[], expected: number | undefined) => {
      const command = new Command().addOption(minFreeDiskMbOption)
      command.parse([...args], { from: 'user' })
      expect(command.opts().minFreeDiskMb).toBe(expected)
      expect(command.helpInformation()).toContain('--min-free-disk-mb')
      expect(command.helpInformation()).not.toContain('--free-disk-space-mb')
    }
  )
})

describe('memory option', () => {
  // The API's MemoryMB schema (spec/openapi.yml) rejects memoryMB below
  // 128, so the CLI must not accept it either.
  test.each(['', '0', '1', '2', '64', '126', '127', '-1', '1.5', 'abc', '1e3'])(
    'rejects value below the API minimum: %j',
    (value: string) => {
      expect(() => parseMemoryMb(value)).toThrow(
        'Memory in megabytes must be an integer of at least 128.'
      )
    }
  )

  test.each(['129', '131', '1023'])('rejects odd value %j', (value: string) => {
    expect(() => parseMemoryMb(value)).toThrow(
      'Memory in megabytes must be an even number.'
    )
  })

  test.each(['128', '130', '1024', ' 2048 '])('accepts %j', (value: string) => {
    expect(parseMemoryMb(value)).toBe(Number(value.trim()))
  })
})
