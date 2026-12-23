import { ApiClient, handleApiError } from '../api'
import { ConnectionConfig, ConnectionOpts } from '../connectionConfig'
import {
  InvalidArgumentError,
  TemplateError,
  TemplateNotFoundError,
} from '../errors'
import { Paginator } from '../paginator'
import { isTemplateNotFound, validateNameOrIdWithoutTag } from './utils'
import {
  convertTemplateBuildWithTags,
  convertTemplateInfo,
  TEMPLATE_BUILD_STATUSES,
} from './types'
import type {
  TemplateBuildListOpts,
  TemplateBuildStatus,
  TemplateBuildWithTags,
  TemplateInfo,
  TemplateListOpts,
} from './types'

/**
 * Paginator for listing templates.
 *
 * @example
 * ```ts
 * const paginator = Template.list()
 * while (paginator.hasNext) {
 *   const templates = await paginator.nextItems()
 *   console.log(templates)
 * }
 * ```
 */
export class TemplatePaginator extends Paginator<TemplateInfo> {
  /**
   * Create a paginator over the team's templates. Prefer `Template.list()`.
   *
   * @param opts page size, starting token and connection options.
   */
  constructor(opts?: TemplateListOpts) {
    super(opts, opts?.limit, opts?.nextToken)
  }

  /**
   * Get the next page of templates.
   *
   * @param opts per-call connection options, merged on top of the ones the paginator was constructed with.
   *
   * @returns next page of templates.
   *
   * @throws Error if there are no more items to fetch. Call this method only if `hasNext` is `true`.
   */
  async nextItems(opts?: ConnectionOpts): Promise<TemplateInfo[]> {
    if (!this.hasNext) {
      throw new Error('No more items to fetch')
    }

    const apiOpts = ConnectionConfig.mergeOpts(this.opts, opts)
    const config = new ConnectionConfig(apiOpts)
    const client = new ApiClient(config)

    const res = await client.api.GET('/v2/templates', {
      params: {
        query: {
          limit: this.limit,
          nextToken: this.nextToken,
        },
      },
      signal: config.getSignal(apiOpts?.requestTimeoutMs, apiOpts?.signal),
    })

    const err = handleApiError(res, TemplateError)
    if (err) {
      throw err
    }

    this.updatePagination(res.response)

    return (res.data ?? []).map(convertTemplateInfo)
  }
}

/**
 * Paginator for listing the builds of a template, newest first.
 *
 * @example
 * ```ts
 * const paginator = Template.listBuilds('my-template')
 * while (paginator.hasNext) {
 *   const builds = await paginator.nextItems()
 *   console.log(builds)
 * }
 * ```
 */
export class TemplateBuildPaginator extends Paginator<TemplateBuildWithTags> {
  private readonly nameOrId: string
  private readonly statuses: TemplateBuildStatus[]
  private readonly tags: string[]

  /**
   * Create a paginator over the builds of a template, newest first. Prefer `Template.listBuilds()`.
   *
   * @param nameOrId template name or ID, without a tag.
   * @param opts status and tag filters, page size, starting token and connection options.
   *
   * @throws InvalidArgumentError if `nameOrId` has a tag, a filter is not a list, a status is unknown, or a tag is empty or contains a comma.
   */
  constructor(nameOrId: string, opts?: TemplateBuildListOpts) {
    super(opts, opts?.limit, opts?.nextToken)

    validateNameOrIdWithoutTag(nameOrId)
    this.nameOrId = nameOrId

    // Each filter is a list. A string is refused rather than read as a list
    // of its characters by a caller without types.
    for (const [name, value] of Object.entries({
      statuses: opts?.statuses,
      tags: opts?.tags,
    })) {
      if (value !== undefined && !Array.isArray(value)) {
        throw new InvalidArgumentError(`'${name}' must be a list.`)
      }
    }

    // Each filter is copied so that a later change to the caller's list does
    // not change the pages still to come. A status given twice is sent once:
    // the API refuses repeated statuses.
    this.statuses = [...new Set(opts?.statuses ?? [])]
    this.tags = [...(opts?.tags ?? [])]

    for (const status of this.statuses) {
      if (!TEMPLATE_BUILD_STATUSES.includes(status)) {
        throw new InvalidArgumentError(
          `Unknown build status '${status}', expected one of: ${TEMPLATE_BUILD_STATUSES.join(', ')}.`
        )
      }
    }

    // Tags are sent as one comma-separated value, so an empty tag or one
    // with a comma would not reach the API as the tag that was given.
    for (const tag of this.tags) {
      if (/^[ \t\n\r\f\v]*$/.test(tag) || tag.includes(',')) {
        throw new InvalidArgumentError(
          `Invalid tag '${tag}': a tag must not be empty or contain a comma.`
        )
      }
    }
  }

  /**
   * Get the next page of builds, newest first.
   *
   * @param opts per-call connection options, merged on top of the ones the paginator was constructed with.
   *
   * @returns next page of builds, newest first.
   *
   * @throws Error if there are no more items to fetch. Call this method only if `hasNext` is `true`.
   */
  async nextItems(opts?: ConnectionOpts): Promise<TemplateBuildWithTags[]> {
    if (!this.hasNext) {
      throw new Error('No more items to fetch')
    }

    const apiOpts = ConnectionConfig.mergeOpts(this.opts, opts)
    const config = new ConnectionConfig(apiOpts)
    const client = new ApiClient(config)

    const res = await client.api.GET('/templates/{templateID}/builds', {
      params: {
        path: {
          templateID: this.nameOrId,
        },
        query: {
          limit: this.limit,
          nextToken: this.nextToken,
          statuses: this.statuses,
          tags: this.tags,
        },
      },
      signal: config.getSignal(apiOpts?.requestTimeoutMs, apiOpts?.signal),
    })

    if (isTemplateNotFound(res.error)) {
      throw new TemplateNotFoundError(`Template '${this.nameOrId}' not found`)
    }

    const err = handleApiError(res, TemplateError)
    if (err) {
      throw err
    }

    this.updatePagination(res.response)

    return (res.data ?? []).map(convertTemplateBuildWithTags)
  }
}
