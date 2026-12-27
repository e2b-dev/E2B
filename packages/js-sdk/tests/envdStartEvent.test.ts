import { describe, expect, it } from 'vitest'
import {
  handleProcessStartEvent,
  handleWatchDirStartEvent,
} from '../src/envd/api'

async function* emptyStream<T>(): AsyncIterable<T> {}

describe('envd start event helpers', () => {
  it('throws Expected start event when process stream ends without an event', async () => {
    await expect(handleProcessStartEvent(emptyStream())).rejects.toThrow(
      'Expected start event'
    )
  })

  it('throws Expected start event when watchDir stream ends without an event', async () => {
    await expect(handleWatchDirStartEvent(emptyStream())).rejects.toThrow(
      'Expected start event'
    )
  })
})
