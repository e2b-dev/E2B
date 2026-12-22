import { Code, ConnectError } from '@connectrpc/connect'
import { describe, expect, it, vi } from 'vitest'

import { EventType } from '../../../src/envd/filesystem/filesystem_pb'
import {
  FilesystemEventType,
  WatchHandle,
} from '../../../src/sandbox/filesystem/watchHandle'

function filesystemEvent(name: string, type: EventType = EventType.WRITE) {
  return {
    event: {
      case: 'filesystem' as const,
      value: { name, type, entry: undefined },
    },
  }
}

function events(items: ReturnType<typeof filesystemEvent>[]) {
  async function* gen() {
    for (const item of items) {
      yield item as any
    }
  }
  return gen()
}

// An async iterable whose events are delivered on demand. Lets a test hold the
// handle's event loop blocked on `next()` and then push a late event after
// `stop()` — the transport condition where abort has not torn the stream down
// yet. `return()` (called when the handle's `for await` breaks) unblocks any
// pending read, mirroring the stream being closed from the client side.
function createControllableEvents() {
  const queue: ReturnType<typeof filesystemEvent>[] = []
  let pending:
    | ((result: IteratorResult<ReturnType<typeof filesystemEvent>>) => void)
    | undefined
  let closed = false

  const iterator: AsyncIterator<ReturnType<typeof filesystemEvent>> = {
    next() {
      if (queue.length > 0) {
        return Promise.resolve({ value: queue.shift()!, done: false })
      }
      if (closed) {
        return Promise.resolve({ value: undefined, done: true })
      }
      return new Promise((resolve) => {
        pending = resolve
      })
    },
    return() {
      closed = true
      if (pending) {
        const resolve = pending
        pending = undefined
        resolve({ value: undefined, done: true })
      }
      return Promise.resolve({ value: undefined, done: true })
    },
  }

  return {
    events: {
      [Symbol.asyncIterator]: () => iterator,
    } as AsyncIterable<ReturnType<typeof filesystemEvent>>,
    push(event: ReturnType<typeof filesystemEvent>) {
      if (pending) {
        const resolve = pending
        pending = undefined
        resolve({ value: event, done: false })
      } else {
        queue.push(event)
      }
    },
  }
}

describe('WatchHandle', () => {
  it('awaits an async onEvent before finishing and firing onExit', async () => {
    let callbackStarted = false
    let releaseCallback: (() => void) | undefined
    const callbackBlocked = new Promise<void>((resolve) => {
      releaseCallback = resolve
    })

    const onEvent = async () => {
      callbackStarted = true
      await callbackBlocked
    }

    let exitCalled = false
    const onExit = () => {
      exitCalled = true
    }

    new WatchHandle(
      () => {},
      events([filesystemEvent('a.txt')]),
      onEvent,
      onExit
    )

    await vi.waitFor(() => {
      expect(callbackStarted).toBe(true)
    })
    // onExit must not fire while onEvent is still pending.
    expect(exitCalled).toBe(false)

    releaseCallback?.()
    await vi.waitFor(() => {
      expect(exitCalled).toBe(true)
    })
  })

  it('routes a rejecting async onEvent to onExit and stops the watch', async () => {
    const error = new Error('callback failed')

    let stopped = false
    let exitErr: Error | undefined | 'unset' = 'unset'

    new WatchHandle(
      () => {
        stopped = true
      },
      events([filesystemEvent('a.txt')]),
      async () => {
        throw error
      },
      (err) => {
        exitErr = err ?? undefined
      }
    )

    await vi.waitFor(() => {
      expect(exitErr).not.toBe('unset')
    })
    expect(exitErr).toBe(error)
    expect(stopped).toBe(true)
  })

  it('calls onExit with no argument when the stream ends cleanly', async () => {
    const received: FilesystemEventType[] = []
    let exitArgs: unknown[] | undefined

    new WatchHandle(
      () => {},
      events([filesystemEvent('a.txt')]),
      (event) => {
        received.push(event.type)
      },
      (...args: unknown[]) => {
        exitArgs = args
      }
    )

    await vi.waitFor(() => {
      expect(exitArgs).toBeDefined()
    })
    // No error is passed on a clean exit — onExit is called with zero args.
    expect(exitArgs).toEqual([])
    expect(received).toEqual([FilesystemEventType.WRITE])
  })

  it('does not let a throwing onExit become an unhandled rejection', async () => {
    let stopped = false

    new WatchHandle(
      () => {
        stopped = true
      },
      events([filesystemEvent('a.txt')]),
      () => {},
      () => {
        throw new Error('onExit failed')
      }
    )

    // handleStop runs after onExit, so observing the stop confirms the loop
    // ran the throwing onExit to completion. A leaked rejection would fail the
    // test run instead.
    await vi.waitFor(() => {
      expect(stopped).toBe(true)
    })
  })

  it('calls onExit with no argument when the watch is stopped by the user', async () => {
    // Simulates the transport: the stream stays open until `handleStop`
    // aborts it, then surfaces the abort as a Connect cancellation (which
    // `handleRpcError` would map to `TimeoutError`).
    let abortStream: (() => void) | undefined
    const stream = (async function* () {
      await new Promise<never>((_, reject) => {
        abortStream = () =>
          reject(new ConnectError('This operation was aborted', Code.Canceled))
      })
    })()

    let exitArgs: unknown[] | undefined

    const handle = new WatchHandle(
      () => abortStream?.(),
      stream,
      undefined,
      (...args: unknown[]) => {
        exitArgs = args
      }
    )

    await handle.stop()

    await vi.waitFor(() => {
      expect(exitArgs).toBeDefined()
    })
    // A user-initiated stop is a clean end - no error is passed to onExit.
    expect(exitArgs).toEqual([])
  })

  it('still reports stream errors when the watch was not stopped by the user', async () => {
    const failure = new Error('stream broke')

    const stream = (async function* () {
      throw failure
    })()

    let exitArgs: unknown[] | undefined

    new WatchHandle(
      () => {},
      stream,
      undefined,
      (...args: unknown[]) => {
        exitArgs = args
      }
    )

    await vi.waitFor(() => {
      expect(exitArgs).toBeDefined()
    })
    expect(exitArgs).toEqual([failure])
  })

  it('still reports onEvent errors raised after the watch is stopped', async () => {
    const failure = new Error('onEvent failed')
    let handle: WatchHandle | undefined
    let exitArgs: unknown[] | undefined

    handle = new WatchHandle(
      () => {},
      events([filesystemEvent('a.txt')]),
      async () => {
        await handle?.stop()
        throw failure
      },
      (...args: unknown[]) => {
        exitArgs = args
      }
    )

    await vi.waitFor(() => {
      expect(exitArgs).toBeDefined()
    })
    expect(exitArgs).toEqual([failure])
  })

  it('does not dispatch onEvent for events that remain after stop()', async () => {
    const controllable = createControllableEvents()
    const received: string[] = []
    let callbackStarted = false
    let releaseCallback: (() => void) | undefined
    const callbackBlocked = new Promise<void>((resolve) => {
      releaseCallback = resolve
    })

    let exitCount = 0
    let exitArgs: unknown[] | undefined

    const handle = new WatchHandle(
      () => {},
      controllable.events,
      async (event) => {
        received.push(event.name)
        if (event.name === 'a.txt') {
          callbackStarted = true
          await callbackBlocked
        }
      },
      (...args: unknown[]) => {
        exitCount++
        exitArgs = args
      }
    )

    controllable.push(filesystemEvent('a.txt'))
    await vi.waitFor(() => {
      expect(callbackStarted).toBe(true)
    })

    // Buffer further events while the first callback is still in flight, then
    // stop before those events can be dispatched.
    controllable.push(filesystemEvent('b.txt'))
    controllable.push(filesystemEvent('c.txt'))
    await handle.stop()
    releaseCallback?.()

    await vi.waitFor(() => {
      expect(exitArgs).toBeDefined()
    })
    expect(received).toEqual(['a.txt'])
    expect(exitArgs).toEqual([])
    expect(exitCount).toBe(1)
  })

  it('does not dispatch onEvent for events pushed after stop() while idle', async () => {
    const controllable = createControllableEvents()
    const received: string[] = []
    let exitCount = 0
    let exitArgs: unknown[] | undefined

    const handle = new WatchHandle(
      () => {},
      controllable.events,
      (event) => {
        received.push(event.name)
      },
      (...args: unknown[]) => {
        exitCount++
        exitArgs = args
      }
    )

    controllable.push(filesystemEvent('a.txt'))
    await vi.waitFor(() => {
      expect(received).toEqual(['a.txt'])
    })

    // Stop while the loop is blocked on the next read, then deliver a late
    // event as if it arrived before the abort tore the stream down.
    await handle.stop()
    controllable.push(filesystemEvent('b.txt'))

    await vi.waitFor(() => {
      expect(exitArgs).toBeDefined()
    })
    expect(received).toEqual(['a.txt'])
    expect(exitArgs).toEqual([])
    expect(exitCount).toBe(1)
  })

  it('stops dispatching further buffered events when onEvent calls stop()', async () => {
    const received: string[] = []
    let handle: WatchHandle | undefined
    let exitCount = 0
    let exitArgs: unknown[] | undefined

    handle = new WatchHandle(
      () => {},
      events([
        filesystemEvent('a.txt'),
        filesystemEvent('b.txt'),
        filesystemEvent('c.txt'),
      ]),
      (event) => {
        received.push(event.name)
        void handle?.stop()
      },
      (...args: unknown[]) => {
        exitCount++
        exitArgs = args
      }
    )

    await vi.waitFor(() => {
      expect(exitArgs).toBeDefined()
    })
    expect(received).toEqual(['a.txt'])
    expect(exitArgs).toEqual([])
    expect(exitCount).toBe(1)
  })

  it('exits without waiting for further stream items when async onEvent calls stop()', async () => {
    const controllable = createControllableEvents()
    const received: string[] = []
    let handle: WatchHandle | undefined
    let exitCount = 0
    let exitArgs: unknown[] | undefined

    handle = new WatchHandle(
      // Leave the stream open: stop() must not depend on abort to finish the
      // loop when onEvent itself requested the stop.
      () => {},
      controllable.events,
      async (event) => {
        received.push(event.name)
        await handle?.stop()
      },
      (...args: unknown[]) => {
        exitCount++
        exitArgs = args
      }
    )

    controllable.push(filesystemEvent('a.txt'))
    controllable.push(filesystemEvent('b.txt'))

    await vi.waitFor(() => {
      expect(exitArgs).toBeDefined()
    })
    expect(received).toEqual(['a.txt'])
    expect(exitArgs).toEqual([])
    expect(exitCount).toBe(1)
  })
})
