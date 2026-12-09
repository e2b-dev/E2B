import { vi } from 'vitest'

// msw mocks the network by patching `globalThis.fetch`, which the undici
// dispatcher the SDK uses on Node bypasses entirely — mocked requests would
// escape to the real API. Registered via `setupFiles` for every Node project,
// this late-binds `globalThis.fetch` so msw suites need no per-file mock.
// Tests that inject their own `loadUndici` (the api/envd/undici transport
// suites) keep the real `buildDispatchedFetch`, so the dispatcher wiring and
// undici-unavailable error paths stay covered.
vi.mock('../src/undici', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/undici')>()
  return {
    ...original,
    buildDispatchedFetch: (
      options: Parameters<typeof original.buildDispatchedFetch>[0]
    ) =>
      options.loadUndici
        ? original.buildDispatchedFetch(options)
        : Promise.resolve(((input, init) =>
            globalThis.fetch(input, init)) as typeof fetch),
  }
})
