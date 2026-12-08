import { describe, it, expect, afterAll, afterEach, beforeAll } from 'vitest'
import { http, HttpResponse } from 'msw'

import {
  InvalidArgumentError,
  Secret,
  SecretInfo,
  SecretNotFoundError,
} from '../../src'
import { apiUrl } from '../setup'
import { setupMockApi } from '../mockApi'

interface MockSecret {
  secretID: string
  name: string
  currentVersion: number
  metadata: Record<string, string>
  createdAt: string
  updatedAt: string
  randomizedPlaceholder: boolean
  placeholder?: string
}

// In-memory store for mock secrets, keyed by both ID and name
const secrets = new Map<string, MockSecret>()

function findSecret(selector: string): MockSecret | undefined {
  return (
    secrets.get(selector) ??
    Array.from(secrets.values()).find((s) => s.name === selector)
  )
}

function withoutPlaceholder(secret: MockSecret): MockSecret {
  return { ...secret, placeholder: undefined }
}

const restHandlers = [
  http.post(apiUrl('/secrets'), async ({ request }) => {
    const { name, metadata, randomizedPlaceholder } = (await request
      .clone()
      .json()) as {
      name: string
      value: string
      metadata?: Record<string, string>
      randomizedPlaceholder?: boolean
    }
    const now = new Date().toISOString()
    const secret: MockSecret = {
      secretID: `sec_${crypto.randomUUID()}`,
      name: name.toLowerCase(),
      currentVersion: 1,
      metadata: metadata ?? {},
      createdAt: now,
      updatedAt: now,
      randomizedPlaceholder: randomizedPlaceholder ?? false,
      placeholder: randomizedPlaceholder
        ? `\${e2b.secrets.v2.${crypto.randomUUID()}}`
        : `\${e2b.secrets.${name.toLowerCase()}}`,
    }
    secrets.set(secret.secretID, secret)
    return HttpResponse.json(secret, { status: 201 })
  }),

  http.get(apiUrl('/secrets'), ({ request }) => {
    const url = new URL(request.url)
    const limit = Number(url.searchParams.get('limit') ?? 100)
    const nextToken = url.searchParams.get('nextToken')

    const all = Array.from(secrets.values())
    const start = nextToken ? Number(nextToken) : 0
    const page = all.slice(start, start + limit)
    const headers: Record<string, string> = {}
    if (start + limit < all.length) {
      headers['x-next-token'] = String(start + limit)
    }
    return HttpResponse.json(page, { headers })
  }),

  http.get<{ secretID: string }>(
    apiUrl('/secrets/:secretID'),
    ({ params, request }) => {
      const secret = findSecret(params.secretID)
      if (!secret) {
        return HttpResponse.json(
          { code: 404, message: 'Not found' },
          { status: 404 }
        )
      }
      const includePlaceholder =
        new URL(request.url).searchParams.get('includePlaceholder') !== 'false'
      return HttpResponse.json(
        includePlaceholder ? secret : withoutPlaceholder(secret)
      )
    }
  ),

  http.post<{ secretID: string }>(
    apiUrl('/secrets/:secretID'),
    async ({ params, request }) => {
      const secret = findSecret(params.secretID)
      if (!secret) {
        return HttpResponse.json(
          { code: 404, message: 'Not found' },
          { status: 404 }
        )
      }
      const { metadata } = (await request.clone().json()) as {
        value: string
        metadata?: Record<string, string>
      }
      secret.currentVersion += 1
      if (metadata) {
        secret.metadata = metadata
      }
      secret.updatedAt = new Date().toISOString()
      return HttpResponse.json(withoutPlaceholder(secret))
    }
  ),

  http.delete<{ secretID: string }>(
    apiUrl('/secrets/:secretID'),
    ({ params }) => {
      const secret = findSecret(params.secretID)
      if (!secret) {
        return HttpResponse.json(
          { code: 404, message: 'Not found' },
          { status: 404 }
        )
      }
      secrets.delete(secret.secretID)
      return new HttpResponse(null, { status: 204 })
    }
  ),
]

const server = setupMockApi(...restHandlers)

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterAll(() => server.close())
afterEach(() => {
  server.resetHandlers()
  secrets.clear()
})

describe('Secret CRUD', () => {
  it('should create a secret', async () => {
    const info = await Secret.create('openai-api-key', 'sk-test', {
      metadata: { env: 'test' },
    })

    expect(info.secretId).toMatch(/^sec_/)
    expect(info.name).toBe('openai-api-key')
    expect(info.version).toBe(1)
    expect(info.metadata).toEqual({ env: 'test' })
    expect(info.createdAt).toBeInstanceOf(Date)
    expect(info.updatedAt).toBeInstanceOf(Date)
    expect(info).not.toHaveProperty('value')
  })

  it('should update a secret', async () => {
    const created = await Secret.create('rotating-key', 'v1')
    const updated = await Secret.update(created.secretId, 'v2')

    expect(updated.secretId).toBe(created.secretId)
    expect(updated.version).toBe(2)
  })

  it('should throw when updating a non-existent secret', async () => {
    await expect(Secret.update('missing', 'value')).rejects.toThrow(
      SecretNotFoundError
    )
  })

  it('should get secret info by ID and by name', async () => {
    const created = await Secret.create('lookup-key', 'value')

    const byId = await Secret.getInfo(created.secretId)
    expect(byId.name).toBe('lookup-key')

    const byName = await Secret.getInfo('lookup-key')
    expect(byName.secretId).toBe(created.secretId)
    expect(byName.placeholder).toBe('${e2b.secrets.lookup-key}')
  })

  it('should pass includePlaceholder to the API', async () => {
    const created = await Secret.create('lookup-key', 'value')

    const withoutPlaceholder = await Secret.getInfo(created.secretId, {
      includePlaceholder: false,
    })
    expect(withoutPlaceholder.placeholder).toBeUndefined()

    const withPlaceholder = await Secret.getInfo(created.secretId, {
      includePlaceholder: true,
    })
    expect(withPlaceholder.placeholder).toBe('${e2b.secrets.lookup-key}')
  })

  it('should throw when getting a non-existent secret', async () => {
    await expect(Secret.getInfo('missing')).rejects.toThrow(SecretNotFoundError)
  })

  it('should list secrets with pagination', async () => {
    await Secret.create('key-a', 'a')
    await Secret.create('key-b', 'b')
    await Secret.create('key-c', 'c')

    const paginator = Secret.list({ limit: 2 })
    const firstPage = await paginator.nextItems()
    expect(firstPage).toHaveLength(2)
    expect(paginator.hasNext).toBe(true)

    const secondPage = await paginator.nextItems()
    expect(secondPage).toHaveLength(1)
    expect(paginator.hasNext).toBe(false)
  })

  it('should check secret existence', async () => {
    await Secret.create('present-key', 'value')

    expect(await Secret.exists('present-key')).toBe(true)
    expect(await Secret.exists('absent-key')).toBe(false)
  })

  it('should destroy a secret', async () => {
    const created = await Secret.create('to-delete', 'value')

    expect(await Secret.destroy(created.secretId)).toBe(true)
    expect(await Secret.exists(created.secretId)).toBe(false)
  })

  it('should return false when destroying a non-existent secret', async () => {
    expect(await Secret.destroy('missing')).toBe(false)
  })
})

describe('Secret.fill', () => {
  it('should return the name reference of a secret', async () => {
    const created = await Secret.create('openai-api-key', 'sk-test')

    expect(created.placeholder).toBe('${e2b.secrets.openai-api-key}')
    expect(Secret.fill(created)).toBe('${e2b.secrets.openai-api-key}')
  })

  it('should fall back to the name reference without a placeholder', async () => {
    const created = await Secret.create('openai-api-key', 'sk-test')
    const info = await Secret.getInfo(created.secretId, {
      includePlaceholder: false,
    })

    expect(info.placeholder).toBeUndefined()
    expect(Secret.fill(info)).toBe('${e2b.secrets.openai-api-key}')
  })

  it('should return the name reference of a secret name', () => {
    expect(Secret.fill('openai-api-key')).toBe('${e2b.secrets.openai-api-key}')
  })

  it('should return the randomized placeholder', async () => {
    const created = await Secret.create('random-key', 'value', {
      randomizedPlaceholder: true,
    })
    expect(created.randomizedPlaceholder).toBe(true)
    expect(created.placeholder).toMatch(/^\$\{e2b\.secrets\.v2\..+\}$/)
    expect(Secret.fill(created)).toBe(created.placeholder)

    const info = await Secret.getInfo('random-key')
    expect(Secret.fill(info)).toBe(created.placeholder)

    const [listed] = await Secret.list().nextItems()
    expect(Secret.fill(listed)).toBe(created.placeholder)
  })

  it('should throw when a randomized placeholder is missing', async () => {
    const created = await Secret.create('random-key', 'value', {
      randomizedPlaceholder: true,
    })
    const info = await Secret.getInfo(created.secretId, {
      includePlaceholder: false,
    })

    expect(() => Secret.fill(info)).toThrow(InvalidArgumentError)
  })

  it('should throw when the placeholder mode is not reported', () => {
    const info: SecretInfo = {
      secretId: 'sec_1',
      name: 'random-key',
      version: 1,
      metadata: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    }

    expect(() => Secret.fill(info)).toThrow(InvalidArgumentError)
  })

  it('should keep a placeholder passed as a name out of the error', () => {
    const placeholder = '${e2b.secrets.v2.abc123}'

    expect(() => Secret.fill(placeholder)).toThrow(InvalidArgumentError)
    expect(() => Secret.fill(placeholder)).not.toThrow(/abc123/)
  })

  it.each(['', '{name', 'name}', 'name\n', 'name\x00'])(
    'should throw InvalidArgumentError for invalid name %j',
    (name) => {
      const info: SecretInfo = {
        secretId: 'sec_1',
        name,
        version: 1,
        metadata: {},
        createdAt: new Date(),
        updatedAt: new Date(),
        randomizedPlaceholder: false,
      }
      expect(() => Secret.fill(info)).toThrow(InvalidArgumentError)
      expect(() => Secret.fill(name)).toThrow(InvalidArgumentError)
    }
  )
})
