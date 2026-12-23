import { sha256 } from '../utils'

interface SignatureOpts {
  path: string
  operation: 'read' | 'write'
  user: string | undefined
  expirationInSeconds?: number
  envdAccessToken?: string
}

/**
 * Get the URL signature for the specified path, operation and user.
 *
 * @param opts.path path to the file in the sandbox.
 * @param opts.operation file system operation, `read` or `write`.
 * @param opts.user sandbox user.
 * @param opts.expirationInSeconds signature expiration time in seconds. Defaults to no expiration.
 * @param opts.envdAccessToken access token of the sandbox's envd.
 *
 * @returns signature and its expiration as a Unix timestamp, or `null` when it does not expire.
 *
 * @throws Error if `envdAccessToken` is not set.
 */
export async function getSignature({
  path,
  operation,
  user,
  expirationInSeconds,
  envdAccessToken,
}: SignatureOpts): Promise<{ signature: string; expiration: number | null }> {
  if (!envdAccessToken) {
    throw new Error(
      'Access token is not set and signature cannot be generated!'
    )
  }

  // expiration is unix timestamp
  const signatureExpiration =
    expirationInSeconds != null
      ? Math.floor(Date.now() / 1000) + expirationInSeconds
      : null
  let signatureRaw: string

  // if user is undefined, set it to empty string to handle default user
  if (user == undefined) {
    user = ''
  }

  if (signatureExpiration === null) {
    signatureRaw = `${path}:${operation}:${user}:${envdAccessToken}`
  } else {
    signatureRaw = `${path}:${operation}:${user}:${envdAccessToken}:${signatureExpiration.toString()}`
  }

  const hashBase64 = await sha256(signatureRaw)
  const signature = 'v1_' + hashBase64.replace(/=+$/, '')

  return {
    signature: signature,
    expiration: signatureExpiration,
  }
}
