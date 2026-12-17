import { expect, test } from 'vitest'
import { InvalidArgumentError, Template } from '../../../src'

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

test('toDockerfile quotes ENV values with spaces or special characters', () => {
  const template = Template()
    .fromUbuntuImage('24.04')
    .setEnvs({
      GREETING: 'hello world',
      QUOTED: 'a "b" \\c',
      EMPTY: '',
      PORT: '8080',
    })

  const dockerfile = Template.toDockerfile(template)

  expect(dockerfile).toBe(`FROM ubuntu:24.04
ENV GREETING="hello world" QUOTED="a \\"b\\" \\\\c" EMPTY="" PORT=8080
`)
})

test('toDockerfile preserves ENV variable references', () => {
  const template = Template()
    .fromUbuntuImage('24.04')
    .setEnvs({ PATH: '/opt/bin:$PATH', MSG: 'hello $USER' })

  const dockerfile = Template.toDockerfile(template)

  expect(dockerfile).toBe(`FROM ubuntu:24.04
ENV PATH=/opt/bin:$PATH MSG="hello $USER"
`)
})

test('toDockerfile uses JSON array form for COPY paths with spaces or quotes', () => {
  const template = Template()
    .fromUbuntuImage('24.04')
    .copy('my file.txt', '/app/my file.txt')
    .copy("Sam's notes.txt", '/app/notes.txt')

  const dockerfile = Template.toDockerfile(template)

  expect(dockerfile).toBe(`FROM ubuntu:24.04
COPY ["my file.txt", "/app/my file.txt"]
COPY ["Sam\\\\'s notes.txt", "/app/notes.txt"]
`)
})

test('toDockerfile output round-trips through fromDockerfile', () => {
  const template = Template()
    .fromUbuntuImage('24.04')
    .setEnvs({ GREETING: 'hello world', PATH: '/opt/bin:$PATH', PORT: '8080' })
    .copy('my file.txt', '/app/my file.txt')
    .copy("Sam's notes.txt", '/app/notes.txt')

  const dockerfile = Template.toDockerfile(template)
  const roundTripped = Template().fromDockerfile(dockerfile)
  const roundTrippedDockerfile = Template.toDockerfile(roundTripped)

  expect(roundTrippedDockerfile).toContain(
    'ENV GREETING="hello world" PATH=/opt/bin:$PATH PORT=8080\n'
  )
  expect(roundTrippedDockerfile).toContain(
    'COPY ["my file.txt", "/app/my file.txt"]\n'
  )
  expect(roundTrippedDockerfile).toContain(
    'COPY ["Sam\\\\\'s notes.txt", "/app/notes.txt"]\n'
  )
})

test('toDockerfile rejects newline characters in ENV values', () => {
  const template = Template()
    .fromUbuntuImage('24.04')
    .setEnvs({ MULTILINE: 'line1\nline2' })

  expect(() => Template.toDockerfile(template)).toThrow(InvalidArgumentError)
})
