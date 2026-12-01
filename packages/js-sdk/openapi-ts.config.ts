import { defineConfig } from '@hey-api/openapi-ts'

const job = (api: string, output: string) => ({
  input: `../../spec/openapi_generated.${api}.yml`,
  output,
  parser: {
    patch: {
      // Map-only schemas (`additionalProperties` without `type`) would
      // otherwise be generated as `unknown`.
      schemas: (_name: string, schema: Record<string, unknown>) => {
        if (schema.additionalProperties && !schema.type) {
          schema.type = 'object'
        }
      },
    },
  },
  plugins: [
    '@hey-api/client-fetch',
    '@hey-api/typescript',
    // Auth headers are set on the client.
    { name: '@hey-api/sdk', auth: false },
  ],
})

export default defineConfig([
  job('js-sdk', 'src/api/gen'),
  job('envd', 'src/envd/gen'),
  job('volume', 'src/volume/gen'),
])
