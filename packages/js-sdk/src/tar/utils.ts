export const BLOCK_SIZE = 512
export const NAME_SIZE = 100

/**
 * Zero bytes that pad `size` bytes of data up to a whole block.
 */
export function padding(size: number): Buffer {
  return Buffer.alloc((BLOCK_SIZE - (size % BLOCK_SIZE)) % BLOCK_SIZE)
}
