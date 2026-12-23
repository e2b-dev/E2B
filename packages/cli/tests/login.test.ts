import * as http from 'http'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ openedUrl: '' }))

vi.mock('../src/utils/openBrowser', () => ({
  openUrlInBrowser: (url: string) => {
    mocks.openedUrl = url
  },
}))

import { signInWithBrowser } from '../src/commands/auth/login'

function request(url: URL): Promise<{
  status: number
  location?: string
  body: string
}> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => {
        body += chunk
      })
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          location: res.headers.location,
          body,
        })
      })
    })
    req.on('error', reject)
  })
}

async function waitForOpenedUrl() {
  await vi.waitFor(() => {
    expect(mocks.openedUrl).not.toBe('')
  })
  return new URL(mocks.openedUrl)
}

function loginResponseParams() {
  return new URLSearchParams({
    email: 'user@example.com',
    accessToken: 'access-token',
    refreshToken: 'refresh-token',
    tokenEndpoint: 'https://auth.example.com/token',
    revokeEndpoint: 'https://auth.example.com/revoke',
    clientId: 'cli',
  })
}

beforeEach(() => {
  mocks.openedUrl = ''
})

describe('signInWithBrowser', () => {
  test('ignores callbacks without the generated state path and accepts the matching one', async () => {
    const signIn = signInWithBrowser()
    const loginUrl = await waitForOpenedUrl()
    const next = new URL(loginUrl.searchParams.get('next')!)
    const port = Number(next.port)

    expect(next.hostname).toBe('127.0.0.1')
    expect(next.pathname).toMatch(/^\/callback\/[A-Za-z0-9_-]{20,}$/)

    let settled = false
    void signIn.then(
      () => {
        settled = true
      },
      () => {
        settled = true
      }
    )

    const wrongPath = await request(
      new URL(`http://127.0.0.1:${port}/?${loginResponseParams()}`)
    )
    expect(wrongPath.status).toBe(404)
    await new Promise((resolve) => setImmediate(resolve))
    expect(settled).toBe(false)

    const callback = new URL(next)
    callback.search = loginResponseParams().toString()
    const response = await request(callback)

    expect(response.status).toBe(302)
    const result = await signIn
    expect(result.accessToken).toBe('access-token')
    expect(result.refreshToken).toBe('refresh-token')
    expect(result.tokenEndpoint).toBe('https://auth.example.com/token')
    expect(result.clientId).toBe('cli')
  })

  test('reports an OAuth error only on the matching callback path', async () => {
    const signIn = signInWithBrowser()
    const loginUrl = await waitForOpenedUrl()
    const next = new URL(loginUrl.searchParams.get('next')!)

    const wrongPath = await request(
      new URL(
        `http://${next.host}/?${new URLSearchParams({ error: 'ignored' })}`
      )
    )
    expect(wrongPath.status).toBe(404)

    const rejection = expect(signIn).rejects.toThrow('access_denied')
    next.search = new URLSearchParams({ error: 'access_denied' }).toString()
    const response = await request(next)

    expect(response.status).toBe(302)
    expect(response.location).toContain('state=error')
    expect(response.location).toContain('error=access_denied')
    await rejection
  })
})
