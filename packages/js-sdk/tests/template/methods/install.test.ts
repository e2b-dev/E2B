import { describe, expect, test } from 'vitest'
import { McpServerName, Template, TemplateClass } from '../../../src'

async function getRunStep(template: TemplateClass): Promise<{
  cmd: string
  user?: string
}> {
  const parsed = JSON.parse(await Template.toJSON(template, false))
  expect(parsed.steps).toHaveLength(1)
  const step = parsed.steps[0]
  expect(step.type).toBe('RUN')
  return {
    cmd: step.args[0],
    user: step.args[1],
  }
}

describe('template install helpers shell quoting', () => {
  describe('pipInstall', () => {
    test('installs from current directory when packages omitted', async () => {
      const globalStep = await getRunStep(
        Template().fromBaseImage().pipInstall()
      )
      expect(globalStep).toEqual({ cmd: 'pip install .', user: 'root' })

      const userStep = await getRunStep(
        Template().fromBaseImage().pipInstall(undefined, { g: false })
      )
      expect(userStep).toEqual({
        cmd: 'pip install --user .',
        user: undefined,
      })
    })

    test('leaves simple package names unquoted', async () => {
      const step = await getRunStep(
        Template()
          .fromBaseImage()
          .pipInstall(['numpy', 'scikit-learn', 'requests==2.31.0'])
      )
      expect(step).toEqual({
        cmd: 'pip install numpy scikit-learn requests==2.31.0',
        user: 'root',
      })
    })

    test('quotes version constraints and extras', async () => {
      const step = await getRunStep(
        Template()
          .fromBaseImage()
          .pipInstall([
            'requests>=2.0',
            'django>=4.0,<5.0',
            'urllib3!=1.25.0',
            'uvicorn[standard]',
            'httpx[http2]>=0.27',
          ])
      )
      expect(step).toEqual({
        cmd: "pip install 'requests>=2.0' 'django>=4.0,<5.0' 'urllib3!=1.25.0' 'uvicorn[standard]' 'httpx[http2]>=0.27'",
        user: 'root',
      })
    })

    test('quotes shell metacharacters and injection payloads', async () => {
      const step = await getRunStep(
        Template()
          .fromBaseImage()
          .pipInstall(
            ['foo; touch /tmp/pwned', '$(id)', '`whoami`', "pkg'name"],
            { g: false }
          )
      )
      expect(step).toEqual({
        cmd: "pip install --user 'foo; touch /tmp/pwned' '$(id)' '`whoami`' 'pkg'\"'\"'name'",
        user: undefined,
      })
    })
  })

  describe('npmInstall', () => {
    test('handles no packages and flags', async () => {
      expect(await getRunStep(Template().fromBaseImage().npmInstall())).toEqual(
        { cmd: 'npm install', user: undefined }
      )

      expect(
        await getRunStep(
          Template()
            .fromBaseImage()
            .npmInstall('typescript', { g: true, dev: true })
        )
      ).toEqual({
        cmd: 'npm install -g --save-dev typescript',
        user: 'root',
      })
    })

    test('handles scoped npm packages and version ranges', async () => {
      const step = await getRunStep(
        Template()
          .fromBaseImage()
          .npmInstall([
            '@types/node',
            '@scope/pkg@1.2.3',
            '@scope/pkg@^1.2.3',
            'lodash@>=4.0.0',
          ])
      )
      expect(step).toEqual({
        cmd: "npm install @types/node @scope/pkg@1.2.3 '@scope/pkg@^1.2.3' 'lodash@>=4.0.0'",
        user: undefined,
      })
    })

    test('quotes shell injection payloads', async () => {
      const step = await getRunStep(
        Template()
          .fromBaseImage()
          .npmInstall(['foo; touch /tmp/pwned', "$(echo 'hi')"], { g: true })
      )
      expect(step).toEqual({
        cmd: "npm install -g 'foo; touch /tmp/pwned' '$(echo '\"'\"'hi'\"'\"')'",
        user: 'root',
      })
    })
  })

  describe('bunInstall', () => {
    test('handles no packages and flags', async () => {
      expect(await getRunStep(Template().fromBaseImage().bunInstall())).toEqual(
        { cmd: 'bun install', user: undefined }
      )

      expect(
        await getRunStep(
          Template().fromBaseImage().bunInstall('tsx', { g: true, dev: true })
        )
      ).toEqual({
        cmd: 'bun install -g --dev tsx',
        user: 'root',
      })
    })

    test('handles scoped packages and version ranges', async () => {
      const step = await getRunStep(
        Template()
          .fromBaseImage()
          .bunInstall(['@types/bun', '@scope/pkg@^1.0.0', 'zod@>=3.0.0'])
      )
      expect(step).toEqual({
        cmd: "bun install @types/bun '@scope/pkg@^1.0.0' 'zod@>=3.0.0'",
        user: undefined,
      })
    })

    test('quotes shell injection payloads', async () => {
      const step = await getRunStep(
        Template()
          .fromBaseImage()
          .bunInstall(['foo; touch /tmp/pwned', 'a && b | c'], { g: true })
      )
      expect(step).toEqual({
        cmd: "bun install -g 'foo; touch /tmp/pwned' 'a && b | c'",
        user: 'root',
      })
    })
  })

  describe('aptInstall', () => {
    test('leaves simple package names and flags unquoted', async () => {
      const step = await getRunStep(
        Template()
          .fromBaseImage()
          .aptInstall(['git', 'curl', 'python3=3.11.2-1+b1'], {
            noInstallRecommends: true,
            fixMissing: true,
          })
      )
      expect(step).toEqual({
        cmd: 'apt-get update && DEBIAN_FRONTEND=noninteractive DEBCONF_NOWARNINGS=yes apt-get install -y --no-install-recommends --fix-missing git curl python3=3.11.2-1+b1',
        user: 'root',
      })
    })

    test('quotes shell injection payloads', async () => {
      const step = await getRunStep(
        Template()
          .fromBaseImage()
          .aptInstall(['vim; touch /tmp/pwned', '$(id)', "pkg'bad"])
      )
      expect(step).toEqual({
        cmd: "apt-get update && DEBIAN_FRONTEND=noninteractive DEBCONF_NOWARNINGS=yes apt-get install -y 'vim; touch /tmp/pwned' '$(id)' 'pkg'\"'\"'bad'",
        user: 'root',
      })
    })
  })

  describe('addMcpServer', () => {
    test('leaves simple server names unquoted', async () => {
      const step = await getRunStep(
        Template()
          .fromTemplate('mcp-gateway')
          .addMcpServer(['exa', 'brave', 'duckduckgo'])
      )
      expect(step).toEqual({
        cmd: 'mcp-gateway pull exa brave duckduckgo',
        user: 'root',
      })
    })

    test('quotes shell injection payloads', async () => {
      const step = await getRunStep(
        Template()
          .fromTemplate('mcp-gateway')
          .addMcpServer([
            'exa; touch /tmp/pwned' as McpServerName,
            '$(whoami)' as McpServerName,
            "srv'name" as McpServerName,
          ])
      )
      expect(step).toEqual({
        cmd: "mcp-gateway pull 'exa; touch /tmp/pwned' '$(whoami)' 'srv'\"'\"'name'",
        user: 'root',
      })
    })
  })
})
