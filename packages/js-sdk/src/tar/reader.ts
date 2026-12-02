import fs from 'node:fs'
import zlib from 'node:zlib'

import { BLOCK_SIZE, NAME_SIZE } from './utils'

export interface TarEntry {
  path: string
  type: 'File' | 'Directory' | 'SymbolicLink' | 'Other'
  mode: number
  uid: number
  gid: number
  size: number
  mtime: Date
  linkpath: string
  data: Buffer
}

const TYPES: Record<string, TarEntry['type']> = {
  '0': 'File',
  '\0': 'File',
  '2': 'SymbolicLink',
  '5': 'Directory',
}

function readString(block: Buffer, offset: number, size: number): string {
  const field = block.subarray(offset, offset + size)
  const end = field.indexOf(0)
  return field.subarray(0, end === -1 ? size : end).toString('utf8')
}

function readOctal(block: Buffer, offset: number, size: number): number {
  const value = readString(block, offset, size).trim()
  return value ? parseInt(value, 8) : 0
}

function parsePax(data: Buffer): Record<string, string> {
  const records: Record<string, string> = {}
  let offset = 0
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset)
    const length = parseInt(data.subarray(offset, space).toString('ascii'), 10)
    const record = data
      .subarray(space + 1, offset + length - 1)
      .toString('utf8')
    const equals = record.indexOf('=')
    records[record.slice(0, equals)] = record.slice(equals + 1)
    offset += length
  }
  return records
}

/**
 * Read every entry of a tar archive, gzipped or not, written by
 * `writeTarArchive`: ustar headers with PAX `x` extended headers.
 */
export async function readTarArchive(file: string): Promise<TarEntry[]> {
  let archive = await fs.promises.readFile(file)
  if (archive[0] === 0x1f && archive[1] === 0x8b) {
    archive = zlib.gunzipSync(archive)
  }

  const entries: TarEntry[] = []
  let pax: Record<string, string> = {}
  let offset = 0
  while (offset + BLOCK_SIZE <= archive.length) {
    const block = archive.subarray(offset, offset + BLOCK_SIZE)
    offset += BLOCK_SIZE
    if (block.every((byte) => byte === 0)) {
      break
    }

    const typeflag = String.fromCharCode(block[156])
    const size = pax.size ? Number(pax.size) : readOctal(block, 124, 12)
    const data = archive.subarray(offset, offset + size)
    offset += Math.ceil(size / BLOCK_SIZE) * BLOCK_SIZE

    if (typeflag === 'x') {
      pax = parsePax(data)
      continue
    }
    if (typeflag === 'g') {
      continue
    }

    const prefix = readString(block, 345, 155)
    const name = readString(block, 0, NAME_SIZE)
    entries.push({
      path: pax.path ?? (prefix ? `${prefix}/${name}` : name),
      type: TYPES[typeflag] ?? 'Other',
      mode: readOctal(block, 100, 8),
      uid: pax.uid ? Number(pax.uid) : readOctal(block, 108, 8),
      gid: pax.gid ? Number(pax.gid) : readOctal(block, 116, 8),
      size,
      mtime: new Date(
        (pax.mtime ? Number(pax.mtime) : readOctal(block, 136, 12)) * 1000
      ),
      linkpath: pax.linkpath ?? readString(block, 157, NAME_SIZE),
      data: Buffer.from(data),
    })
    pax = {}
  }
  return entries
}
