import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  vi,
} from 'vitest'
import { writeFile, mkdir, mkdtemp, rm } from 'fs/promises'
import { join, posix } from 'path'
import { tmpdir } from 'os'
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
} from 'http'
import { AddressInfo, connect } from 'net'
import * as tar from 'tar'
import { InvalidArgumentError, Template } from '../../src'
import { uploadFile } from '../../src/template/buildApi'
import { runtime } from '../../src/utils'

// Use the real undici dispatcher rather than the MSW globalFetchFallback mock
// so the Node proxy test exercises undici's ProxyAgent end-to-end.
vi.unmock('../../src/undici')

// Regression test for e2b-dev/e2b#1243 — uploadFile used to pass a Node
// Readable directly to fetch, which made undici fall back to
// Transfer-Encoding: chunked. S3 presigned PUT URLs reject that with 501
// NotImplemented. The fix spools the archive to a temporary file and streams
// it from disk with an explicit Content-Length via undici's fetch, which
// honors the header on stream bodies on every runtime (Deno's native fetch
// ignores it and chunks). This suite runs under both Node and Deno.
describe('uploadFile transfer encoding', () => {
  let testDir: string
  let server: Server
  let baseUrl: string
  let capturedHeaders: IncomingMessage['headers'] = {}
  let capturedBodyLength = 0

  beforeAll(async () => {
    testDir = await mkdtemp(join(tmpdir(), 'uploadFile-test-'))
    await writeFile(join(testDir, 'hello.txt'), 'hello world')

    server = createServer((req, res) => {
      capturedHeaders = req.headers
      let bytes = 0
      req.on('data', (chunk: Buffer) => {
        bytes += chunk.length
      })
      req.on('end', () => {
        capturedBodyLength = bytes
        res.writeHead(200)
        res.end()
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    baseUrl = `http://127.0.0.1:${port}/upload`
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await rm(testDir, { recursive: true, force: true })
  })

  test('sets Content-Length and does not use chunked transfer encoding', async () => {
    await uploadFile(
      {
        fileName: '*.txt',
        fileContextPath: testDir,
        url: baseUrl,
        ignorePatterns: [],
        resolveSymlinks: false,
        gzip: true,
      },
      undefined
    )

    expect(capturedHeaders['content-length']).toBeDefined()
    const contentLength = Number(capturedHeaders['content-length'])
    expect(contentLength).toBeGreaterThan(0)
    expect(contentLength).toBe(capturedBodyLength)

    const transferEncoding = capturedHeaders['transfer-encoding']
    if (transferEncoding !== undefined) {
      expect(transferEncoding.toLowerCase()).not.toContain('chunked')
    }

    // Presigned upload URLs sign the request headers, so an implicit
    // Content-Type (e.g. inferred from the archive's file extension) makes
    // the storage backend reject the upload with 403 Forbidden.
    expect(capturedHeaders['content-type']).toBeUndefined()

    // S3/GCS presigned PUTs sign the header set — the upload must add nothing the API did not ask for.
    expect(capturedHeaders['x-ms-blob-type']).toBeUndefined()
  })

  test('sends the headers the API returned with the upload link', async () => {
    await uploadFile(
      {
        fileName: '*.txt',
        fileContextPath: testDir,
        url: baseUrl,
        headers: { 'x-ms-blob-type': 'BlockBlob' },
        ignorePatterns: [],
        resolveSymlinks: false,
        gzip: true,
      },
      undefined
    )

    // Azure's Put Blob needs a request header a SAS cannot carry, so the API hands it back instead.
    expect(capturedHeaders['x-ms-blob-type']).toBe('BlockBlob')
  })

  test('keeps its own Content-Length when the API returns one', async () => {
    await uploadFile(
      {
        fileName: '*.txt',
        fileContextPath: testDir,
        url: baseUrl,
        // lowercase on purpose: header names are case-insensitive, object keys are not
        headers: { 'content-length': '1' },
        ignorePatterns: [],
        resolveSymlinks: false,
        gzip: true,
      },
      undefined
    )

    expect(Number(capturedHeaders['content-length'])).toBe(capturedBodyLength)
  })
})

// tar reads an argument that starts with `@` as an archive to take entries from,
// so copy() used to fail for such paths or pack another archive's contents.
describe('Template.build uploads top-level paths that start with @', () => {
  let testDir: string
  let server: Server
  let baseUrl: string
  let uploads: Buffer[] = []

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), 'template-at-paths-test-'))
    uploads = []

    // Serves both the control-plane API and the presigned upload URL.
    server = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        const json = (body: object) => {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify(body))
        }
        const { pathname } = new URL(req.url ?? '/', baseUrl)
        const route = `${req.method} ${pathname}`

        if (route === 'POST /v3/templates') {
          json({
            templateID: 'tpl-1',
            buildID: 'bld-1',
            aliases: ['at-paths-test'],
            names: ['at-paths-test'],
            tags: ['default'],
          })
        } else if (route.startsWith('GET /templates/tpl-1/files/')) {
          json({ present: false, url: `${baseUrl}/upload` })
        } else if (route === 'PUT /upload') {
          uploads.push(Buffer.concat(chunks))
          res.writeHead(200)
          res.end()
        } else if (route === 'POST /v2/templates/tpl-1/builds/bld-1') {
          res.writeHead(202)
          res.end()
        } else if (route === 'GET /templates/tpl-1/builds/bld-1/status') {
          json({
            templateID: 'tpl-1',
            buildID: 'bld-1',
            status: 'ready',
            logs: [],
            logEntries: [],
          })
        } else {
          res.writeHead(404)
          res.end()
        }
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    baseUrl = `http://127.0.0.1:${port}`
  })

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await rm(testDir, { recursive: true, force: true })
  })

  // Builds a template that copies `src` and returns the files in the uploaded archive.
  async function buildAndReadUpload(src: string) {
    const template = Template({ fileContextPath: testDir })
      .fromBaseImage()
      .copy(src, '/app/')

    await Template.build(template, 'at-paths-test', {
      apiKey: 'test-key',
      apiUrl: baseUrl,
    })
    expect(uploads).toHaveLength(1)

    const files: Record<string, string> = {}
    await tar.list({
      input: uploads[0],
      onEntry: async (entry) => {
        if (entry.type === 'File') {
          files[posix.normalize(entry.path)] = await entry.text()
        }
      },
    })
    return files
  }

  test('copies them as files and directories', async () => {
    await mkdir(join(testDir, '@types'))
    await writeFile(join(testDir, '@types', 'index.d.ts'), 'types content')
    await writeFile(join(testDir, '@notes.txt'), 'notes content')
    await writeFile(join(testDir, 'index.ts'), 'index content')

    expect(await buildAndReadUpload('.')).toEqual({
      '@types/index.d.ts': 'types content',
      '@notes.txt': 'notes content',
      'index.ts': 'index content',
    })
  })

  test('does not read them as tar archives', async () => {
    await writeFile(join(testDir, 'inner.txt'), 'inner content')
    await tar.create({ file: join(testDir, 'data.tar'), cwd: testDir }, [
      'inner.txt',
    ])
    await writeFile(join(testDir, '@data.tar'), 'requested content')

    expect(await buildAndReadUpload('@data.tar')).toEqual({
      '@data.tar': 'requested content',
    })
  })
})

describe('Template.build proxy handling', () => {
  let testDir: string

  beforeAll(async () => {
    testDir = await mkdtemp(join(tmpdir(), 'template-proxy-test-'))
    await writeFile(join(testDir, 'hello.txt'), 'hello proxy')
  })

  afterAll(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  test.skipIf(runtime !== 'node' && runtime !== 'bun')(
    'routes Template.build file uploads through the configured proxy',
    async () => {
      const seenUploads: Array<{
        contentLength: string | undefined
        bodyLength: number
      }> = []
      const proxyEvents: Array<{ target: string; auth: string | undefined }> =
        []

      // Origin server serving both the control-plane API and the presigned
      // upload URL.
      const origin = createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://origin.invalid')
        if (req.method === 'POST' && url.pathname === '/v3/templates') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(
            JSON.stringify({
              templateID: 'tpl-1',
              buildID: 'bld-1',
              aliases: ['proxy-test'],
              names: ['proxy-test'],
              tags: ['default'],
            })
          )
          return
        }
        if (
          req.method === 'GET' &&
          url.pathname.startsWith('/templates/tpl-1/files/')
        ) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(
            JSON.stringify({
              present: false,
              url: 'http://storage.invalid/upload',
            })
          )
          return
        }
        if (req.method === 'PUT' && url.pathname === '/upload') {
          let bodyLength = 0
          req.on('data', (chunk: Buffer) => {
            bodyLength += chunk.length
          })
          req.on('end', () => {
            seenUploads.push({
              contentLength: req.headers['content-length'],
              bodyLength,
            })
            res.writeHead(200)
            res.end()
          })
          return
        }
        if (
          req.method === 'POST' &&
          url.pathname === '/v2/templates/tpl-1/builds/bld-1'
        ) {
          res.writeHead(202)
          res.end()
          return
        }
        if (
          req.method === 'GET' &&
          url.pathname === '/templates/tpl-1/builds/bld-1/status'
        ) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(
            JSON.stringify({
              templateID: 'tpl-1',
              buildID: 'bld-1',
              status: 'ready',
              logs: [],
              logEntries: [],
            })
          )
          return
        }
        res.writeHead(404)
        res.end()
      })
      await new Promise<void>((resolve) =>
        origin.listen(0, '127.0.0.1', resolve)
      )
      const originPort = (origin.address() as AddressInfo).port

      // Local HTTP proxy supporting both CONNECT tunneling (Node/undici
      // ProxyAgent with proxyTunnel: true) and absolute-URI forwarding (Bun
      // fetch proxy), routing everything to `origin`.
      const proxy = createServer((req, res) => {
        proxyEvents.push({
          target: req.url ?? '',
          auth: req.headers['proxy-authorization'],
        })
        const targetUrl = new URL(req.url ?? '/')
        const forwardHeaders: Record<string, string | string[]> = {}
        for (const [k, v] of Object.entries(req.headers)) {
          if (
            v === undefined ||
            k.toLowerCase() === 'host' ||
            k.toLowerCase() === 'proxy-authorization' ||
            k.toLowerCase() === 'proxy-connection'
          ) {
            continue
          }
          forwardHeaders[k] = v
        }
        const upstream = httpRequest(
          {
            hostname: '127.0.0.1',
            port: originPort,
            method: req.method,
            path: `${targetUrl.pathname}${targetUrl.search}`,
            headers: forwardHeaders,
          },
          (upstreamRes) => {
            res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers)
            upstreamRes.pipe(res)
          }
        )
        upstream.on('error', () => {
          res.writeHead(502)
          res.end()
        })
        req.pipe(upstream)
      })
      proxy.on('connect', (req, clientSocket, head) => {
        proxyEvents.push({
          target: req.url ?? '',
          auth: req.headers['proxy-authorization'],
        })
        const upstream = connect(originPort, '127.0.0.1', () => {
          clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
          if (head.length > 0) {
            upstream.write(head)
          }
          upstream.pipe(clientSocket)
          clientSocket.pipe(upstream)
        })
        upstream.on('error', () => clientSocket.destroy())
        clientSocket.on('error', () => upstream.destroy())
      })
      await new Promise<void>((resolve) =>
        proxy.listen(0, '127.0.0.1', resolve)
      )
      const proxyPort = (proxy.address() as AddressInfo).port

      try {
        const template = Template({ fileContextPath: testDir })
          .fromBaseImage()
          .copy('*.txt', '/app/')

        await Template.build(template, 'proxy-test', {
          apiKey: 'test-key',
          apiUrl: 'http://api.invalid',
          proxy: `http://user:pass@127.0.0.1:${proxyPort}`,
          httpVersion: '1.1',
        })

        expect(seenUploads).toHaveLength(1)
        expect(Number(seenUploads[0].contentLength)).toBe(
          seenUploads[0].bodyLength
        )
        expect(seenUploads[0].bodyLength).toBeGreaterThan(0)
        expect(
          proxyEvents.some(
            (e) =>
              e.target.includes('storage.invalid') &&
              e.auth === 'Basic dXNlcjpwYXNz'
          )
        ).toBe(true)
      } finally {
        await new Promise<void>((resolve) => proxy.close(() => resolve()))
        await new Promise<void>((resolve) => origin.close(() => resolve()))
      }
    }
  )

  test.skipIf(runtime === 'node' || runtime === 'bun')(
    'rejects Template.build with InvalidArgumentError when proxy is configured on unsupported runtimes',
    async () => {
      const template = Template({ fileContextPath: testDir })
        .fromBaseImage()
        .copy('*.txt', '/app/')

      await expect(
        Template.build(template, 'proxy-test', {
          apiKey: 'test-key',
          apiUrl: 'http://api.invalid',
          proxy: 'http://127.0.0.1:8080',
        })
      ).rejects.toThrow(InvalidArgumentError)
    }
  )
})
