import platform from 'platform'

import { InvalidArgumentError } from './errors'
import { isAsyncIterable, isBlobLike, isReadableStreamLike } from './is'

declare let window: any

type Runtime =
  | 'node'
  | 'browser'
  | 'deno'
  | 'bun'
  | 'vercel-edge'
  | 'cloudflare-worker'
  | 'unknown'

function getRuntime(): { runtime: Runtime; version: string } {
  // @ts-ignore
  if ((globalThis as any).Bun) {
    // @ts-ignore
    return { runtime: 'bun', version: globalThis.Bun.version }
  }

  // @ts-ignore
  if ((globalThis as any).Deno) {
    // @ts-ignore
    return { runtime: 'deno', version: globalThis.Deno.version.deno }
  }

  // @ts-ignore
  if (typeof EdgeRuntime === 'string') {
    return { runtime: 'vercel-edge', version: 'unknown' }
  }

  // Check the explicit Workers marker before the generic Node check — Node
  // compatibility shims (workerd's nodejs_compat, vitest-plugin) can
  // populate process.release.name inside Workers.
  if ((globalThis as any).navigator?.userAgent === 'Cloudflare-Workers') {
    return { runtime: 'cloudflare-worker', version: 'unknown' }
  }

  if ((globalThis as any).process?.release?.name === 'node') {
    return { runtime: 'node', version: platform.version || 'unknown' }
  }

  if (typeof window !== 'undefined') {
    return { runtime: 'browser', version: platform.version || 'unknown' }
  }

  return { runtime: 'unknown', version: 'unknown' }
}

export const { runtime, version: runtimeVersion } = getRuntime()

/**
 * Whether the current runtime has direct local filesystem and Node builtin
 * access (Node.js, Bun, Deno). Edge runtimes (Cloudflare Workers, Vercel Edge),
 * browsers, and WASM environments do not.
 */
export function hasLocalFilesystem(): boolean {
  return runtime === 'node' || runtime === 'bun' || runtime === 'deno'
}

export async function sha256(data: string): Promise<string> {
  // WebCrypto is available in all supported runtimes (Node >= 22, browsers, edge)
  const encoder = new TextEncoder()
  const dataBuffer = encoder.encode(data)
  const hashBuffer = await crypto.subtle.digest('SHA-256', dataBuffer)
  const hashArray = new Uint8Array(hashBuffer)
  return btoa(String.fromCharCode(...hashArray))
}

export function timeoutToSeconds(timeout: number): number {
  return Math.ceil(timeout / 1000)
}

/**
 * Import an optional, runtime-resolved package (e.g. `undici`, `glob`, `tar`,
 * `node:fs`) without letting downstream bundlers resolve it at build time.
 *
 * The variable specifier plus the `webpackIgnore`/`@vite-ignore` annotations
 * keep the import opaque to bundlers, so browser/edge builds don't try to
 * pull node-only packages into the bundle, while plain Node resolves it
 * natively at runtime.
 */
export async function dynamicImport<T>(module: string): Promise<T> {
  if (!hasLocalFilesystem()) {
    throw new Error(
      `Dynamic import of "${module}" is not supported in the ${runtime} runtime`
    )
  }

  // @ts-ignore
  return await import(/* webpackIgnore: true */ /* @vite-ignore */ module)
}

// Source: https://github.com/chalk/ansi-regex/blob/main/index.js
function ansiRegex({ onlyFirst = false } = {}) {
  // Valid string terminator sequences are BEL, ESC\, and 0x9c
  const ST = '(?:\\u0007|\\u001B\\u005C|\\u009C)'
  // String controls (OSC, DCS, SOS, PM, APC): ESC ]/P/X/^/_ ... ST (non-greedy until the first ST)
  const strings = `(?:\\u001B[\\]PX^_][\\s\\S]*?${ST})`
  // CSI and related: ESC/C1, optional intermediates, optional params (supports ; and :) then final byte
  const csi =
    '[\\u001B\\u009B][[\\]()#;?]*(?:\\d{1,4}(?:[;:]\\d{0,4})*)?[\\dA-PR-TZcf-nq-uy=><~]'

  const pattern = `${strings}|${csi}`

  return new RegExp(pattern, onlyFirst ? undefined : 'g')
}

export function stripAnsi(text: string): string {
  return text.replace(ansiRegex(), '')
}

/**
 * The platform's own `ReadableStream` class. A Blob's stream is created by the
 * platform, so this holds even when `globalThis.ReadableStream` was replaced.
 * Falls back to the global when `Blob` itself was replaced by one without
 * `stream()` (jsdom).
 */
function platformStreamClass(): typeof ReadableStream {
  try {
    const stream = new Blob().stream?.()
    if (stream) return stream.constructor as typeof ReadableStream
  } catch {
    // a replaced Blob whose stream() throws
  }
  return ReadableStream
}

/**
 * Adopt a stream from a polyfill, a replaced global, or another realm into the
 * platform's `ReadableStream` class by pumping it through a new one. Reading
 * through the public reader is the portable part of a stream.
 *
 * Needed wherever the stream is handed to another platform primitive that
 * brand-checks it — `pipeThrough(new CompressionStream(…))` on a foreign stream
 * never settles.
 */
function toNativeStream(stream: ReadableStream): ReadableStream {
  // The `instanceof` is kept out of the `if` condition on purpose: as a type
  // guard it would narrow the rest of the function to `never`, and a stream
  // whose class disagrees with the type is the whole reason this exists.
  const PlatformStream = platformStreamClass()
  const isNative: boolean = stream instanceof PlatformStream
  if (isNative) {
    return stream
  }

  const reader = stream.getReader()
  return new PlatformStream({
    async pull(controller) {
      const { done, value } = await reader.read()
      if (done) {
        controller.close()
        return
      }
      controller.enqueue(value)
    },
    cancel(reason) {
      return reader.cancel(reason)
    },
  })
}

/**
 * Adopt a stream only if the platform would not accept it as a request body —
 * handed one it doesn't accept, it stringifies it to
 * `"[object ReadableStream]"`.
 *
 * Two kinds are accepted: the platform's own stream class, and any async
 * iterable. Async iterability is the half that survives a replaced global — a
 * native stream stays async-iterable even when `globalThis.ReadableStream` is a
 * polyfill — so re-wrapping one of those would only trade a stream the platform
 * accepts for one it may not.
 */
export function toDispatchableStream(stream: ReadableStream): ReadableStream {
  const isDispatchable: boolean =
    stream instanceof platformStreamClass() || Symbol.asyncIterator in stream

  return isDispatchable ? stream : toNativeStream(stream)
}

/**
 * Data that can be uploaded to the sandbox: buffered (`string`, `ArrayBuffer`,
 * `Uint8Array` such as a Node.js `Buffer`, `Blob`) or streamed (`ReadableStream`,
 * or any `AsyncIterable` of byte chunks such as an async generator or a Node.js
 * `Readable`).
 */
export type UploadData =
  | string
  | ArrayBuffer
  | Uint8Array
  | Blob
  | ReadableStream
  | AsyncIterable<Uint8Array>

/**
 * Whether `data` is streamed rather than buffered.
 */
export function isStreamableData(
  data: UploadData
): data is ReadableStream | AsyncIterable<Uint8Array> {
  return isReadableStreamLike(data) || isAsyncIterable(data)
}

/**
 * Validate a chunk and copy it: a producer may reuse its buffer after
 * yielding, before the transport has sent it. The copy also adopts a
 * `Uint8Array` from another realm (iframe, `node:vm`, worker), which fails
 * `instanceof` but carries the realm-independent tag.
 */
function checkChunk(chunk: unknown): Uint8Array {
  if (
    chunk instanceof Uint8Array ||
    (ArrayBuffer.isView(chunk) &&
      Object.prototype.toString.call(chunk) === '[object Uint8Array]')
  ) {
    return new Uint8Array(chunk as Uint8Array)
  }
  const kind =
    chunk === null
      ? 'null'
      : typeof chunk === 'object'
        ? (chunk.constructor?.name ?? 'object')
        : typeof chunk
  throw new InvalidArgumentError(
    `AsyncIterable upload data must yield Uint8Array chunks, got ${kind}`
  )
}

/**
 * Wrap an async iterable of byte chunks in a native `ReadableStream`, the one
 * streamed body every runtime's `fetch` accepts.
 */
function asyncIterableToStream(
  iterable: AsyncIterable<Uint8Array>,
  onInvalidChunk: (err: unknown) => void
): ReadableStream<Uint8Array> {
  const iterator = iterable[Symbol.asyncIterator]()
  const PlatformStream = platformStreamClass()
  return new PlatformStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await iterator.next()
      if (done) {
        controller.close()
        return
      }
      let chunk: Uint8Array
      try {
        chunk = checkChunk(value)
      } catch (err) {
        // An error thrown from `pull` doesn't run `cancel`, so release the
        // source here.
        await iterator.return?.().catch(() => {})
        onInvalidChunk(err)
        throw err
      }
      controller.enqueue(chunk)
    },
    async cancel(reason) {
      await iterator.return?.(reason)
    },
  })
}

/**
 * Upload data that is held in memory, as opposed to streamed.
 */
export type BufferedUploadData = string | ArrayBuffer | Uint8Array | Blob

/**
 * Convert in-memory data to a Blob, avoiding unnecessary conversions when
 * possible. Streams are never buffered: their final size is unknown.
 */
export async function toBlob(data: BufferedUploadData): Promise<Blob> {
  // Already a native Blob - use directly
  if (data instanceof Blob) {
    return data
  }
  // A Blob from another Blob class must be copied: the platform brand-checks
  // blob bodies and would stringify this one to "[object Blob]".
  if (isBlobLike(data)) {
    return new Blob([await data.arrayBuffer()], { type: data.type })
  }
  // String, ArrayBuffer or Uint8Array - create Blob. Cross-realm buffers need
  // no special handling: buffer sources are recognized by V8, not by brand.
  return new Blob([data as BlobPart])
}

// Characters that are safe to leave unquoted in a POSIX shell, matching the
// set used by Python's shlex.quote (`[^\w@%+=:,./-]` is considered unsafe).
const UNSAFE_SHELL_CHAR = /[^\w@%+=:,./-]/

/**
 * Quote a string for safe interpolation into a POSIX shell command.
 *
 * Faithful port of Python's `shlex.quote`: an empty string becomes `''`,
 * values containing only safe characters are returned unchanged (keeping
 * generated commands stable and cache-friendly), and anything else is wrapped
 * in single quotes with embedded single quotes escaped as `'"'"'`.
 */
export function shellQuote(s: string): string {
  if (s === '') {
    return "''"
  }
  if (!UNSAFE_SHELL_CHAR.test(s)) {
    return s
  }
  return "'" + s.replace(/'/g, "'\"'\"'") + "'"
}

/**
 * The body to upload, plus whether it is streamed to the API instead of being
 * buffered in memory. Callers need `streamed` to set half-duplex mode and to
 * skip the client-side request timeout, so it is reported here rather than
 * re-derived from the body — only this function knows the decision it made.
 */
export type UploadBody = {
  body: BodyInit
  streamed: boolean
  /**
   * The validation error that failed a streamed body, if any. `fetch` reports
   * it as its own `TypeError` (and browsers drop the cause entirely).
   */
  sourceError: () => unknown
}

/**
 * Whether `fetch` can send a `ReadableStream` request body. Browsers without
 * support ignore `duplex` and stringify the stream, giving it a text type.
 */
function supportsRequestStreams(): boolean {
  let duplexAccessed = false
  const PlatformStream = platformStreamClass()
  const hasContentType = new Request('https://e2b.invalid', {
    body: new PlatformStream(),
    method: 'POST',
    get duplex() {
      duplexAccessed = true
      return 'half'
    },
  } as RequestInit).headers.has('Content-Type')
  return duplexAccessed && !hasContentType
}

/**
 * Prepare data for upload, optionally gzip-compressed.
 *
 * Streams are always uploaded as a `ReadableStream`, never buffered, in every
 * runtime; a browser that can't stream request bodies throws. In-memory
 * data is sent as a Blob, or as a gzip-compressed stream outside the browser.
 */
export async function toUploadBody(
  data: UploadData,
  gzip?: boolean
): Promise<UploadBody> {
  if (isStreamableData(data)) {
    if (runtime === 'browser' && !supportsRequestStreams()) {
      throw new InvalidArgumentError(
        "This browser can't stream request bodies, and stream data is never buffered. Pass the data as a `Blob` instead, e.g. `await new Response(stream).blob()`."
      )
    }
    let sourceError: unknown
    // `pipeThrough` and browser `fetch` only take a stream of their own class,
    // so adopt foreign streams there; undici takes any async iterable.
    const stream =
      isAsyncIterable(data) && !isReadableStreamLike(data)
        ? asyncIterableToStream(data, (err) => {
            sourceError = err
          })
        : gzip || runtime === 'browser'
          ? toNativeStream(data as ReadableStream)
          : toDispatchableStream(data as ReadableStream)
    return {
      body: gzip ? stream.pipeThrough(new CompressionStream('gzip')) : stream,
      streamed: true,
      sourceError: () => sourceError,
    }
  }

  const noSourceError = () => undefined
  if (gzip) {
    const compressed = (await toBlob(data))
      .stream()
      .pipeThrough(new CompressionStream('gzip'))
    return runtime === 'browser'
      ? {
          body: await new Response(compressed).blob(),
          streamed: false,
          sourceError: noSourceError,
        }
      : { body: compressed, streamed: true, sourceError: noSourceError }
  }

  return {
    body: await toBlob(data),
    streamed: false,
    sourceError: noSourceError,
  }
}

export const READ_FORMATS = ['text', 'bytes', 'blob', 'stream'] as const

export type ReadFormat = (typeof READ_FORMATS)[number]

export function assertReadFormat(format: string): asserts format is ReadFormat {
  if (!(READ_FORMATS as readonly string[]).includes(format)) {
    throw new InvalidArgumentError(
      `format must be one of ${READ_FORMATS.join(', ')}.`
    )
  }
}
