import fs from 'node:fs'
import path from 'node:path'
import stream from 'node:stream'
import zlib from 'node:zlib'

const BLOCK_SIZE = 512
const NAME_SIZE = 100
const MAX_SIZE = 0o77777777777
const MAX_ID = 0o7777777

type EntryType = '0' | '2' | '5'

interface Entry {
  name: string
  type: EntryType
  mode: number
  uid: number
  gid: number
  size: number
  mtime: number
  linkname: string
}

function writeOctal(
  block: Buffer,
  value: number,
  offset: number,
  size: number
): void {
  block.write(value.toString(8).padStart(size - 1, '0'), offset, 'ascii')
}

function header(entry: Entry): Buffer {
  const block = Buffer.alloc(BLOCK_SIZE)
  block.write(entry.name, 0, NAME_SIZE, 'utf8')
  writeOctal(block, entry.mode, 100, 8)
  writeOctal(block, entry.uid > MAX_ID ? 0 : entry.uid, 108, 8)
  writeOctal(block, entry.gid > MAX_ID ? 0 : entry.gid, 116, 8)
  writeOctal(block, entry.size > MAX_SIZE ? 0 : entry.size, 124, 12)
  writeOctal(block, entry.mtime, 136, 12)
  block.write(entry.type, 156, 'ascii')
  block.write(entry.linkname, 157, NAME_SIZE, 'utf8')
  block.write('ustar\x0000', 257, 'ascii')

  block.fill(' ', 148, 156)
  let checksum = 0
  for (const byte of block) {
    checksum += byte
  }
  block.write(`${checksum.toString(8).padStart(6, '0')}\x00 `, 148, 'ascii')
  return block
}

function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`
  const bodySize = Buffer.byteLength(body)
  // The length prefix counts its own digits
  let size = bodySize + 1
  while (size !== bodySize + String(size).length) {
    size = bodySize + String(size).length
  }
  return `${size}${body}`
}

/**
 * PAX extended header for the fields that don't fit in a ustar header,
 * or `undefined` when they all fit.
 */
function paxHeader(entry: Entry): Buffer | undefined {
  let records = ''
  if (Buffer.byteLength(entry.name) > NAME_SIZE) {
    records += paxRecord('path', entry.name)
  }
  if (Buffer.byteLength(entry.linkname) > NAME_SIZE) {
    records += paxRecord('linkpath', entry.linkname)
  }
  if (entry.size > MAX_SIZE) {
    records += paxRecord('size', String(entry.size))
  }
  if (entry.uid > MAX_ID) {
    records += paxRecord('uid', String(entry.uid))
  }
  if (entry.gid > MAX_ID) {
    records += paxRecord('gid', String(entry.gid))
  }
  if (!records) {
    return undefined
  }

  const data = Buffer.from(records)
  return Buffer.concat([
    header({
      ...entry,
      name: `PaxHeader/${path.posix.basename(entry.name)}`,
      type: 'x' as EntryType,
      mode: 0o644,
      size: data.length,
      linkname: '',
    }),
    data,
    padding(data.length),
  ])
}

function padding(size: number): Buffer {
  return Buffer.alloc((BLOCK_SIZE - (size % BLOCK_SIZE)) % BLOCK_SIZE)
}

async function* archiveEntries(
  cwd: string,
  relativePaths: string[],
  followSymlinks: boolean
): AsyncGenerator<Buffer> {
  for (const relativePath of relativePaths) {
    const filePath = path.join(cwd, relativePath)
    const stats = followSymlinks
      ? await fs.promises.stat(filePath)
      : await fs.promises.lstat(filePath)

    let type: EntryType
    let mode = stats.mode & 0o7777
    let name = relativePath || '.'
    let linkname = ''
    if (stats.isFile()) {
      type = '0'
    } else if (stats.isDirectory()) {
      type = '5'
      name = `${name}/`
      // Readable directories must also be searchable
      mode |= (mode & 0o444) >> 2
    } else if (stats.isSymbolicLink()) {
      type = '2'
      linkname = await fs.promises.readlink(filePath)
    } else {
      // Sockets, FIFOs and devices aren't archived
      continue
    }

    const size = type === '0' ? stats.size : 0
    const entry: Entry = {
      name,
      type,
      mode,
      uid: stats.uid,
      gid: stats.gid,
      size,
      mtime: Math.floor(stats.mtimeMs / 1000),
      linkname,
    }
    const pax = paxHeader(entry)
    if (pax) {
      yield pax
    }
    yield header(entry)

    if (size > 0) {
      let read = 0
      for await (const chunk of fs.createReadStream(filePath, {
        start: 0,
        end: size - 1,
      })) {
        read += chunk.length
        yield chunk
      }
      if (read !== size) {
        throw new Error(`File '${relativePath}' changed while being archived`)
      }
      yield padding(size)
    }
  }

  // The archive ends with two zero blocks
  yield Buffer.alloc(BLOCK_SIZE * 2)
}

/**
 * Write a PAX tar archive of the given paths, relative to `cwd`, to `file`.
 * Directories are added without their contents, symlinks as links unless
 * `followSymlinks` is set, and other special files are skipped.
 */
export async function writeTarArchive(options: {
  cwd: string
  paths: string[]
  file: string
  gzip: boolean
  followSymlinks: boolean
}): Promise<void> {
  const entries = archiveEntries(
    options.cwd,
    options.paths,
    options.followSymlinks
  )
  const output = fs.createWriteStream(options.file)
  if (options.gzip) {
    await stream.promises.pipeline(entries, zlib.createGzip(), output)
  } else {
    await stream.promises.pipeline(entries, output)
  }
}
