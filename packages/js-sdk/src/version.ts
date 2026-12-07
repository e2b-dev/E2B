const VERSION =
  /^v?(\d+(?:\.\d+){0,3})(?:-([\da-z-]+(?:\.[\da-z-]+)*))?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?$/i

function parseVersion(version: string): {
  release: string[]
  prerelease?: string[]
} {
  const match = VERSION.exec(version)
  if (!match) {
    throw new Error(`Invalid version: '${version}'`)
  }
  return { release: match[1].split('.'), prerelease: match[2]?.split('.') }
}

function compareParts(a: string[], b: string[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const partA = a[i] ?? '0'
    const partB = b[i] ?? '0'
    const numberA = /^\d+$/.test(partA) ? Number(partA) : undefined
    const numberB = /^\d+$/.test(partB) ? Number(partB) : undefined
    if (numberA !== undefined && numberB !== undefined) {
      if (numberA !== numberB) return numberA > numberB ? 1 : -1
    } else if (partA !== partB) {
      return partA > partB ? 1 : -1
    }
  }
  return 0
}

/**
 * Compare two versions such as `0.4.0`, `v22.19.0` or `1.0.0-beta.2`:
 * `1` if `a` is newer, `-1` if `b` is newer, `0` if they are equal.
 * Missing parts count as `0`, a prerelease is older than its release,
 * and build metadata (`+...`) is ignored. Throws on invalid versions.
 */
export function compareVersions(a: string, b: string): number {
  const versionA = parseVersion(a)
  const versionB = parseVersion(b)

  const release = compareParts(versionA.release, versionB.release)
  if (release !== 0) {
    return release
  }
  if (versionA.prerelease && versionB.prerelease) {
    return compareParts(versionA.prerelease, versionB.prerelease)
  }
  if (versionA.prerelease || versionB.prerelease) {
    return versionA.prerelease ? -1 : 1
  }
  return 0
}
