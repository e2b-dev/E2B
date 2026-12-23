import { expect, test } from 'vitest'
import { Template } from '../../../src'

async function runCommands(template: Parameters<typeof Template.toJSON>[0]) {
  const { steps } = JSON.parse(await Template.toJSON(template, false)) as {
    steps: { type: string; args: string[] }[]
  }
  return steps.filter((step) => step.type === 'RUN').map((step) => step.args[0])
}

test('install helpers quote package specifiers for the shell', async () => {
  const template = Template()
    .fromBaseImage()
    .pipInstall(['requests>=2.0', 'pkg[extra]'])
    .npmInstall('left-pad@>=1.0')
    .bunInstall('foo; rm -rf /')
    .aptInstall(['vim', 'curl; touch /pwned'])

  expect(await runCommands(template)).toEqual([
    "pip install 'requests>=2.0' 'pkg[extra]'",
    "npm install 'left-pad@>=1.0'",
    "bun install 'foo; rm -rf /'",
    "apt-get update && DEBIAN_FRONTEND=noninteractive DEBCONF_NOWARNINGS=yes apt-get install -y vim 'curl; touch /pwned'",
  ])
})

test('addMcpServer quotes server names', async () => {
  const template = Template()
    .fromTemplate('mcp-gateway')
    .addMcpServer(['exa', 'server; touch /pwned'])

  expect(await runCommands(template)).toEqual([
    "mcp-gateway pull exa 'server; touch /pwned'",
  ])
})
