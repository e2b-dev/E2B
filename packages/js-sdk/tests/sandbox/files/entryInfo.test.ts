import { create } from '@bufbuild/protobuf'
import { expect, test } from 'vitest'

import {
  EntryInfoSchema,
  FileType as FsFileType,
} from '../../../src/envd/filesystem/filesystem_pb'
import { FileType, mapEntryInfo } from '../../../src/sandbox/filesystem'

function entry(type: FsFileType, symlinkTarget?: string, isSymlink = false) {
  return create(EntryInfoSchema, {
    name: 'entry',
    type,
    path: '/home/user/entry',
    size: BigInt(0),
    mode: 0o644,
    permissions: '-rw-r--r--',
    owner: 'user',
    group: 'user',
    symlinkTarget,
    isSymlink,
  })
}

test('mapEntryInfo maps every known protobuf file type to the public enum', () => {
  expect(mapEntryInfo(entry(FsFileType.FILE)).type).toBe(FileType.FILE)
  expect(mapEntryInfo(entry(FsFileType.DIRECTORY)).type).toBe(FileType.DIR)
  expect(mapEntryInfo(entry(FsFileType.SYMLINK)).type).toBe(FileType.SYMLINK)
})

test('mapEntryInfo keeps the symlink target on symlink entries', () => {
  const info = mapEntryInfo(entry(FsFileType.SYMLINK, '/home/user/a.txt'))
  expect(info.type).toBe(FileType.SYMLINK)
  expect(info.symlinkTarget).toBe('/home/user/a.txt')
})

test('mapEntryInfo reports a symlink when envd marks the entry itself as one', () => {
  // Newer envd puts the target's type in `type` and sets `isSymlink` on the link.
  const toDir = mapEntryInfo(
    entry(FsFileType.DIRECTORY, '/home/user/releases/v1', true)
  )
  expect(toDir.type).toBe(FileType.SYMLINK)
  expect(toDir.symlinkTarget).toBe('/home/user/releases/v1')
  const toFile = mapEntryInfo(entry(FsFileType.FILE, '/home/user/a.txt', true))
  expect(toFile.type).toBe(FileType.SYMLINK)
  // Without the flag the target type stands, as for a plain file or directory.
  expect(mapEntryInfo(entry(FsFileType.DIRECTORY)).type).toBe(FileType.DIR)
})

test('mapEntryInfo exposes the target type of a symlink', () => {
  const toDir = mapEntryInfo(
    entry(FsFileType.DIRECTORY, '/home/user/releases/v1', true)
  )
  expect(toDir.symlinkTargetType).toBe(FileType.DIR)
  const toFile = mapEntryInfo(entry(FsFileType.FILE, '/home/user/a.txt', true))
  expect(toFile.symlinkTargetType).toBe(FileType.FILE)
})

test('mapEntryInfo leaves symlinkTargetType unset when it is unknown', () => {
  // Not a symlink.
  expect(mapEntryInfo(entry(FsFileType.DIRECTORY)).symlinkTargetType).toBe(
    undefined
  )
  expect(mapEntryInfo(entry(FsFileType.FILE)).symlinkTargetType).toBe(
    undefined
  )
  // Older envd: the link is reported as FILE_TYPE_SYMLINK without a target type.
  expect(
    mapEntryInfo(entry(FsFileType.SYMLINK, '/home/user/a.txt'))
      .symlinkTargetType
  ).toBe(undefined)
  // A symlink whose target type envd could not determine.
  expect(
    mapEntryInfo(entry(FsFileType.UNSPECIFIED, '/home/user/gone', true))
      .symlinkTargetType
  ).toBe(undefined)
})
