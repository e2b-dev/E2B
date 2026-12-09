import { parse, type StackFrame } from 'error-stack-parser-es'
import { InvalidArgumentError, TemplateError } from '../errors'
import { BASE_STEP_NAME, FINALIZE_STEP_NAME } from './consts'
import { dirname, fileUrlToPath, isAbsolutePath, relativePath } from './paths'
import type { BuildOptions } from './types'

export { validateRelativePath } from './paths'
export {
  calculateFilesHash,
  getAllFilesInPath,
  readDockerignore,
  readGCPServiceAccountJSON,
  spoolTarArchive,
} from './localFiles'

/**
 * Validate a template reference for the calls that take a template name or
 * ID and no tag.
 *
 * @throws InvalidArgumentError if it is empty, `.` or `..` (these would
 * address another API route), or includes a tag
 */
export function validateNameOrIdWithoutTag(nameOrId: string): void {
  if (nameOrId === '' || nameOrId === '.' || nameOrId === '..') {
    throw new InvalidArgumentError(`Invalid template name or ID '${nameOrId}'.`)
  }

  if (nameOrId.includes(':')) {
    throw new InvalidArgumentError(
      `Expected a template name or ID without a tag, got '${nameOrId}'. To read the build a tag points at, pass the tag to Template.listBuilds(nameOrId, { tags: [tag] }).`
    )
  }
}

/**
 * Whether an API error says that the template does not exist.
 *
 * An API without the route also answers 404 with an error body. Its request
 * validator words that as `validation error: ...`, which is not about the
 * template.
 */
export function isTemplateNotFound(error?: {
  code?: number
  message?: string
}): boolean {
  return error?.code === 404 && !error.message?.startsWith('validation error:')
}

/**
 * Normalize build arguments from different overload signatures.
 * Handles string name or legacy options object with alias.
 *
 * @param nameOrOptions Name or legacy options with alias
 * @param options Optional build options (when first arg is name)
 * @returns Object with normalized name, tags, and build options
 * @throws TemplateError if no template name is provided
 */
export function normalizeBuildArguments(
  nameOrOptions: string | BuildOptions,
  options?: Omit<BuildOptions, 'alias'>
): {
  name: string
  buildOptions: Omit<BuildOptions, 'alias'>
} {
  let name: string
  let buildOptions: Omit<BuildOptions, 'alias'>

  if (typeof nameOrOptions === 'string') {
    name = nameOrOptions
    buildOptions = options ?? {}
  } else {
    // Legacy: options object with alias
    const { alias, ...restOpts } = nameOrOptions
    name = alias
    buildOptions = restOpts
  }

  if (!name || name.length === 0) {
    throw new TemplateError('Name must be provided')
  }

  return { name, buildOptions }
}

/**
 * Convert a stack-trace file name to a filesystem path.
 * In ESM modules, stack frames report file:// URLs.
 */
function frameFileToPath(fileName: string): string {
  return fileName.startsWith('file:') ? fileUrlToPath(fileName) : fileName
}

/**
 * Check whether a stack-trace file name refers to user code, i.e. a file
 * outside the SDK's own directory. Node internals (`node:*`) and native
 * frames are never user code.
 */
function isUserFile(fileName: string, sdkDir: string): boolean {
  if (fileName.startsWith('node:') || fileName === 'native') {
    return false
  }
  try {
    const relative = relativePath(sdkDir, dirname(frameFileToPath(fileName)))
    return (
      relative !== '' && (relative.startsWith('..') || isAbsolutePath(relative))
    )
  } catch {
    return false
  }
}

/**
 * Capture the current stack and locate the first frame in user code.
 *
 * Frames are selected by boundary rather than by fixed depth: the SDK's own
 * directory is derived from the top frame (which is always SDK code — this
 * module), and the first frame whose file lies outside it is the user's call
 * site. This keeps the result stable when transpilers inject extra frames
 * (e.g. TS class-field initializers) or runtimes elide delegating frames
 * (e.g. Bun's tail-call elision).
 *
 * @returns Parsed frames and the index of the user's frame, -1 when no user
 *   frame is identifiable (e.g. the SDK is bundled into the caller's file)
 */
function captureUserFrames(): {
  frames: StackFrame[]
  userFrameIndex: number
} {
  const frames = parse(new Error(), { allowEmpty: true })
  const ownFile = frames[0]?.fileName
  if (!ownFile) {
    return { frames, userFrameIndex: -1 }
  }
  const sdkDir = dirname(frameFileToPath(ownFile))

  const userFrameIndex = frames.findIndex(
    (frame) =>
      frame.fileName !== undefined && isUserFile(frame.fileName, sdkDir)
  )
  return { frames, userFrameIndex }
}

/**
 * Get the stack trace starting at the caller's frame in user code.
 *
 * @returns The stack trace starting at the user's frame, or undefined when no
 *   user frame is identifiable
 */
export function getCallerFrame(): string | undefined {
  const { frames, userFrameIndex } = captureUserFrames()
  if (userFrameIndex === -1) {
    return
  }

  return frames
    .slice(userFrameIndex)
    .map((frame) => frame.source)
    .filter((source): source is string => source !== undefined)
    .join('\n')
}

/**
 * Get the directory of the caller in user code.
 *
 * @returns The caller's directory path, or undefined if not available
 */
export function getCallerDirectory(): string | undefined {
  const { frames, userFrameIndex } = captureUserFrames()
  const fileName =
    userFrameIndex === -1 ? undefined : frames[userFrameIndex].fileName
  if (!fileName) {
    return undefined
  }

  return dirname(frameFileToPath(fileName))
}

/**
 * Convert a numeric file mode to a zero-padded octal string.
 *
 * @param mode File mode as a number (e.g., 493 for 0o755)
 * @returns Zero-padded 4-digit octal string (e.g., "0755")
 *
 * @example
 * ```ts
 * padOctal(0o755) // Returns "0755"
 * padOctal(0o644) // Returns "0644"
 * ```
 */
export function padOctal(mode: number): string {
  return mode.toString(8).padStart(4, '0')
}

/**
 * Get the array index for a build step based on its name.
 *
 * Special steps:
 * - BASE_STEP_NAME: Returns 0 (first step)
 * - FINALIZE_STEP_NAME: Returns the last index
 * - Numeric strings: Converted to number
 *
 * @param step Build step name or number as string
 * @param stackTracesLength Total number of stack traces (used for FINALIZE_STEP_NAME)
 * @returns Index for the build step
 */
export function getBuildStepIndex(
  step: string,
  stackTracesLength: number
): number {
  if (step === BASE_STEP_NAME) {
    return 0
  }

  if (step === FINALIZE_STEP_NAME) {
    return stackTracesLength - 1
  }

  return Number(step)
}
