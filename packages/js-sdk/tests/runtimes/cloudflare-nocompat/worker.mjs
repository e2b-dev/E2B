// Runs inside local workerd WITHOUT nodejs_compat against the built ESM bundle
// (dist/index.mjs). Proves the SDK can be imported and used in Workers with no
// Node compatibility flag at all (typeof process === 'undefined', typeof Buffer === 'undefined').
import {
  BuildError,
  LogEntry,
  Sandbox,
  Template,
  defaultBuildLogger,
} from '../../../dist/index.mjs'

export default {
  async fetch(request) {
    const url = new URL(request.url)

    if (request.method === 'GET' && url.pathname === '/check') {
      try {
        const hasProcess = typeof process !== 'undefined'
        const hasBuffer = typeof Buffer !== 'undefined'

        const fluent = Template().fromImage('ubuntu:22.04').runCmd('echo hi')
        const dockerfile = Template.toDockerfile(fluent)
        const json = JSON.parse(await Template.toJSON(fluent, false))

        const fromDf = Template().fromDockerfile(
          'FROM ubuntu:22.04\nCOPY package.json /app/\nRUN echo from-df'
        )
        const fromDfDockerfile = Template.toDockerfile(fromDf)
        const fromDfJson = JSON.parse(await Template.toJSON(fromDf, false))

        const gcp = Template().fromGCPRegistry('gcr.io/demo/app:latest', {
          serviceAccountJSON: { type: 'service_account' },
        })
        const gcpJson = JSON.parse(await Template.toJSON(gcp, false))

        let copyError = null
        let copyErrorIsBuildError = false
        try {
          await Template.toJSON(
            Template().fromBaseImage().copy('a.txt', '/tmp/a.txt'),
            true
          )
        } catch (err) {
          copyError = err instanceof Error ? err.message : String(err)
          copyErrorIsBuildError = err instanceof BuildError
        }

        const logger = defaultBuildLogger({ minLevel: 'info' })
        logger(new LogEntry(new Date('2026-01-01T00:00:00Z'), 'info', 'ok'))

        return Response.json({
          ok: true,
          hasProcess,
          hasBuffer,
          dockerfile,
          fromImage: json.fromImage,
          fromDfDockerfile,
          fromDfStepTypes: fromDfJson.steps?.map((s) => s.type),
          gcpRegistryType: gcpJson.fromImageRegistry?.type,
          copyError,
          copyErrorIsBuildError,
        })
      } catch (err) {
        return Response.json(
          { ok: false, error: String(err?.stack ?? err) },
          { status: 500 }
        )
      }
    }

    if (request.method === 'POST' && url.pathname === '/sandbox') {
      const { apiKey, domain, template } = await request.json()
      if (!apiKey || !template) {
        return Response.json(
          { ok: false, error: 'missing apiKey or template' },
          { status: 400 }
        )
      }

      try {
        const sbx = await Sandbox.create(template, {
          timeoutMs: 30_000,
          apiKey,
          domain,
        })
        try {
          const isRunning = await sbx.isRunning()
          const text = 'Hello from workerd without nodejs_compat!'
          const cmd = await sbx.commands.run(`echo "${text}"`)

          await sbx.files.write('/tmp/nocompat.txt', text)
          const content = await sbx.files.read('/tmp/nocompat.txt')
          const info = await sbx.getInfo()

          return Response.json({
            ok:
              isRunning &&
              cmd.exitCode === 0 &&
              cmd.stdout === `${text}\n` &&
              content === text &&
              info.sandboxId === sbx.sandboxId,
            isRunning,
            exitCode: cmd.exitCode,
            stdout: cmd.stdout,
            content,
            sandboxId: info.sandboxId,
          })
        } finally {
          await sbx.kill()
        }
      } catch (err) {
        return Response.json(
          { ok: false, error: String(err?.stack ?? err) },
          { status: 500 }
        )
      }
    }

    return new Response('not found', { status: 404 })
  },
}
