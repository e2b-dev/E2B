import { expect, test } from 'vitest'
import { Template } from '../../../src'

test('toDockerfile', { timeout: 180000 }, async () => {
  const template = Template()
    .fromUbuntuImage('24.04')
    .copy('README.md', '/app/README.md')
    .runCmd('echo "Hello, World!"')

  const dockerfile = Template.toDockerfile(template)

  const expectedDockerfile = `FROM ubuntu:24.04
COPY README.md /app/README.md
RUN echo "Hello, World!"
`
  expect(dockerfile).toBe(expectedDockerfile)
})

test('toDockerfile with options', { timeout: 180000 }, async () => {
  const template = Template()
    .fromUbuntuImage('24.04')
    .copy('README.md', '/app/README.md', { user: 'root' })
    .runCmd('echo "Hello, World!"', { user: 'root' })

  const dockerfile = Template.toDockerfile(template)

  const expectedDockerfile = `FROM ubuntu:24.04
COPY README.md /app/README.md
RUN echo "Hello, World!"
`
  expect(dockerfile).toBe(expectedDockerfile)
})

test('toDockerfile with ENV instructions', { timeout: 180000 }, async () => {
  const template = Template()
    .fromUbuntuImage('24.04')
    .setEnvs({ NODE_ENV: 'production', PORT: '8080' })
    .setEnvs({ DEBUG: 'false' })

  const dockerfile = Template.toDockerfile(template)

  const expectedDockerfile = `FROM ubuntu:24.04
ENV NODE_ENV=production PORT=8080
ENV DEBUG=false
`
  expect(dockerfile).toBe(expectedDockerfile)
})

test('toDockerfile quotes ENV values and COPY paths with spaces or special characters', async () => {
  const template = Template()
    .fromUbuntuImage('24.04')
    .setEnvs({
      GREETING: 'hello world',
      QUOTED: 'a "b" \\c $HOME',
      EMPTY: '',
      PORT: '8080',
    })
    .copy('my file.txt', '/app/my file.txt')

  const dockerfile = Template.toDockerfile(template)

  const expectedDockerfile = `FROM ubuntu:24.04
ENV GREETING="hello world" QUOTED="a \\"b\\" \\\\c \\$HOME" EMPTY="" PORT=8080
COPY ["my file.txt", "/app/my file.txt"]
`
  expect(dockerfile).toBe(expectedDockerfile)

  const roundTripped = Template().fromDockerfile(dockerfile)
  const roundTrippedDockerfile = Template.toDockerfile(roundTripped)
  expect(roundTrippedDockerfile).toContain(
    'ENV GREETING="hello world" QUOTED="a \\"b\\" \\\\c \\$HOME" EMPTY="" PORT=8080\n'
  )
  expect(roundTrippedDockerfile).toContain(
    'COPY ["my file.txt", "/app/my file.txt"]\n'
  )
})

test('toDockerfile rejects newline characters in ENV values', () => {
  const template = Template()
    .fromUbuntuImage('24.04')
    .setEnvs({ MULTILINE: 'line1\nline2' })

  expect(() => Template.toDockerfile(template)).toThrow(
    'Dockerfile ENV values cannot contain newline characters'
  )
})
