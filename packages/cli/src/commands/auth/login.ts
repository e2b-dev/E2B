import * as commander from '@commander-js/extra-typings'
import * as crypto from 'crypto'
import * as http from 'http'
import type { AddressInfo } from 'net'
import { once } from 'events'

import * as pkg from '../../../package.json'
import {
  CLI_AUTH_URL,
  getConfigRefreshTimestamp,
  getUserConfig,
  writeUserConfig,
  USER_CONFIG_PATH,
  UserConfig,
} from 'src/user'
import { asBold, asFormattedConfig, asFormattedError } from 'src/utils/format'
import { openUrlInBrowser } from 'src/utils/openBrowser'
import {
  blockedWarning,
  fetchMe,
  personalProject,
  pickProject,
} from 'src/workspaces'

export const loginCommand = new commander.Command('login')
  .description('log in to CLI')
  .action(async () => {
    let userConfig: UserConfig | null = null

    try {
      userConfig = getUserConfig()
    } catch (err) {
      console.error(asFormattedError('Failed to read user config', err))
    }
    if (userConfig) {
      console.log(
        `\nAlready logged in. ${asFormattedConfig(
          userConfig
        )}.\n\nIf you want to log in as a different user, log out first by running 'e2b auth logout'.\nTo change the project, run 'e2b project use <project>' (see 'e2b project list').\n`
      )
      return
    } else if (!userConfig) {
      console.log('Attempting to log in...')
      const signInResponse = await signInWithBrowser()
      if (!signInResponse) {
        console.info('Login aborted')
        return
      }

      const accessToken = signInResponse.accessToken

      let selected
      try {
        const me = await fetchMe(accessToken)
        if (!me) {
          throw new Error(
            'Your login was not accepted by workspace-api, please contact support'
          )
        }
        // Ask, with the personal workspace and its project preselected;
        // without a terminal that default (or the only active project) is
        // taken as is.
        selected = await pickProject(me, {
          message: 'Select the project to use',
          selectedId: personalProject(me)?.project.id,
        })
      } catch (err) {
        console.error(
          asFormattedError(err instanceof Error ? err.message : String(err))
        )
        process.exit(1)
      }
      const warning = blockedWarning(selected)
      if (warning) console.warn(warning)

      userConfig = {
        version: 2,
        identity: {
          email: signInResponse.email,
        },
        oauth: {
          token_endpoint: signInResponse.tokenEndpoint,
          revoke_endpoint: signInResponse.revokeEndpoint,
          client_id: signInResponse.clientId,
        },
        tokens: {
          access_token: accessToken,
          refresh_token: signInResponse.refreshToken,
        },
        last_refresh: getConfigRefreshTimestamp(),
        projectName: selected.project.name,
        projectId: selected.project.id,
        projectDomain: selected.project.control_plane_domain,
      }

      writeUserConfig(USER_CONFIG_PATH, userConfig)
    }

    console.log(
      `Logged in as ${asBold(
        userConfig.identity.email
      )} with selected project ${asBold(userConfig.projectName)}`
    )
    process.exit(0)
  })

interface SignInWithBrowserResponse {
  email: string
  accessToken: string
  refreshToken: string
  tokenEndpoint: string
  revokeEndpoint: string
  clientId: string
}

export async function signInWithBrowser(): Promise<SignInWithBrowserResponse> {
  const server = http.createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  const state = crypto.randomBytes(32).toString('base64url')
  const callbackPath = `/callback/${state}`
  const loginUrl = new URL(CLI_AUTH_URL)
  loginUrl.searchParams.set('next', `http://127.0.0.1:${port}${callbackPath}`)
  loginUrl.searchParams.set('cliVersion', pkg.version)

  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (complete: () => void) => {
      if (settled) return
      settled = true
      server.off('request', handleRequest)
      server.close()
      complete()
    }

    const handleRequest: http.RequestListener = (req, res) => {
      const requestUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`)
      if (req.method !== 'GET' || requestUrl.pathname !== callbackPath) {
        res.statusCode = 404
        res.setHeader('connection', 'close')
        res.end('Not found')
        return
      }

      // Close the HTTP connection to prevent `server.close()` from hanging
      res.setHeader('connection', 'close')
      const followUpUrl = new URL(CLI_AUTH_URL)
      const searchParamsObj = Object.fromEntries(
        requestUrl.searchParams.entries()
      ) as unknown as SignInWithBrowserResponse & {
        error?: string
      }
      const { error } = searchParamsObj
      if (error) {
        followUpUrl.searchParams.set('state', 'error')
        followUpUrl.searchParams.set('error', error)
        res.statusCode = 302
        res.setHeader('location', followUpUrl.href)
        res.end()
        finish(() => reject(new Error(error)))
        return
      }

      if (
        !searchParamsObj.email ||
        !searchParamsObj.accessToken ||
        !searchParamsObj.refreshToken ||
        !searchParamsObj.tokenEndpoint ||
        !searchParamsObj.revokeEndpoint ||
        !searchParamsObj.clientId
      ) {
        const message = 'Incomplete login response from server'
        followUpUrl.searchParams.set('state', 'error')
        followUpUrl.searchParams.set('error', message)
        res.statusCode = 302
        res.setHeader('location', followUpUrl.href)
        res.end()
        finish(() => reject(new Error(message)))
        return
      }

      followUpUrl.searchParams.set('state', 'success')
      followUpUrl.searchParams.set('email', searchParamsObj.email)
      res.statusCode = 302
      res.setHeader('location', followUpUrl.href)
      res.end()
      finish(() => resolve(searchParamsObj))
    }

    server.on('request', handleRequest)

    let manualUrlPrinted = false
    const printManualUrl = () => {
      if (manualUrlPrinted) return
      manualUrlPrinted = true
      console.log(
        `\nCould not open a browser automatically. Please open the following URL manually to continue:\n\n${loginUrl.toString()}\n\nIf interactive login is unavailable, you can also authenticate by setting the ${asBold(
          'E2B_API_KEY'
        )} environment variable instead.\n`
      )
    }

    openUrlInBrowser(loginUrl.toString(), printManualUrl)
  })
}
