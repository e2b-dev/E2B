import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'vitest'
import { appendFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'fs/promises'
import { createServer } from 'http'
import { AddressInfo } from 'net'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import * as tar from 'tar'

import { Template } from '../../src'
import { TEST_API_KEY, apiUrl } from '../setup'

let uploaded: Buffer | undefined

const storage = createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (chunk: Buffer) => chunks.push(chunk))
  req.on('end', () => {
    uploaded = Buffer.concat(chunks)
    res.end()
  })
})

const server = setupServer(
  http.post(apiUrl('/v3/templates'), () =>
    HttpResponse.json({
      buildID: 'build-id',
      templateID: 'template-id',
      tags: [],
      names: [],
      public: false,
    })
  ),
  http.get(apiUrl('/templates/:templateID/files/:hash'), () =>
    HttpResponse.json({
      present: false,
      url: `http://127.0.0.1:${(storage.address() as AddressInfo).port}/upload`,
    })
  ),
  http.post(apiUrl('/v2/templates/:templateID/builds/:buildID'), () =>
    HttpResponse.json({})
  )
)

let contextDir: string
let archiveDir: string

beforeAll(async () => {
  await new Promise<void>((resolve) => storage.listen(0, '127.0.0.1', resolve))
  server.listen({ onUnhandledRequest: 'bypass' })
})

afterAll(async () => {
  server.close()
  await new Promise((resolve) => storage.close(resolve))
})

beforeEach(async () => {
  contextDir = await mkdtemp(join(tmpdir(), 'copy-files-test-'))
  archiveDir = await mkdtemp(join(tmpdir(), 'copy-files-archive-'))
  uploaded = undefined
})

afterEach(async () => {
  await rm(contextDir, { recursive: true, force: true })
  await rm(archiveDir, { recursive: true, force: true })
})

async function write(file: string) {
  await mkdir(dirname(join(contextDir, file)), { recursive: true })
  await writeFile(join(contextDir, file), 'content')
}

function copy(src: string) {
  return Template({ fileContextPath: contextDir })
    .fromBaseImage()
    .copy(src, '/app')
}

/** Builds a template with one COPY and returns the paths in its upload. */
async function uploadedPaths(src: string): Promise<string[]> {
  await Template.buildInBackground(copy(src), 'test-template', {
    apiKey: TEST_API_KEY,
  })
  const archive = join(archiveDir, 'upload.tar.gz')
  await writeFile(archive, uploaded!)
  const paths = new Set<string>()
  await tar.t({
    file: archive,
    onReadEntry: (entry) => {
      paths.add(entry.path.replace(/\/$/, ''))
    },
  })
  return [...paths].sort()
}

test.each(['[id]', '[...slug]', '{a,b}', '(group)', '+(x)', '!(y)'])(
  'copy() with a wildcard uploads the files inside a directory named %s',
  async (name) => {
    await write(`app/${name}/page.tsx`)

    expect(await uploadedPaths('app/*')).toEqual([
      `app/${name}`,
      `app/${name}/page.tsx`,
    ])
  }
)

test('copy() of an escaped directory name uploads only that directory', async () => {
  await write('app/[id]/page.tsx')
  await write('app/i/other.tsx')

  expect(await uploadedPaths('app/\\[id\\]')).toEqual([
    'app/[id]',
    'app/[id]/page.tsx',
  ])
})

test.skipIf(process.platform === 'win32')(
  'copy() of the whole context keeps symlinked directories as links',
  async () => {
    await write('real/file.txt')
    await symlink('real', join(contextDir, 'linked'))

    const paths = await uploadedPaths('.')

    expect(paths).toContain('linked')
    expect(paths).toContain('real/file.txt')
    expect(paths).not.toContain('linked/file.txt')
  }
)

test('the files hash changes when a file inside such a directory changes', async () => {
  await write('app/[id]/page.tsx')
  const filesHash = async () =>
    JSON.parse(await Template.toJSON(copy('app/*'))).steps[0].filesHash
  const before = await filesHash()

  await appendFile(join(contextDir, 'app/[id]/page.tsx'), ' changed')

  expect(before).toBeTruthy()
  expect(await filesHash()).not.toBe(before)
})
