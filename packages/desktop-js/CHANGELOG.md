# @e2b/desktop

## 2.5.1

### Patch Changes

- 89e1ba4: Faster, more reliable input: clicking where the pointer already is no longer stalls for ~15 s (`xdotool mousemove` without `--sync`), single clicks no longer sleep 100 ms, `press()` resolves mixed-case X keysyms such as `Return`, `KP_Enter` and `Control_L` in any casing (and maps each part of a combo string like `ctrl+Return`), and clicks at x or y = 0 move the pointer (`null` or `NaN` coordinates in JS still mean the current position).
- Updated dependencies [595fe4b]
- Updated dependencies [8e2bc95]
- Updated dependencies [5ec1bab]
- Updated dependencies [77a14d5]
- Updated dependencies [2986681]
- Updated dependencies [2a6afdc]
- Updated dependencies [88b50cf]
- Updated dependencies [776aa8f]
- Updated dependencies [03dda62]
- Updated dependencies [e1421f5]
- Updated dependencies [9577e02]
- Updated dependencies [5ade9f0]
- Updated dependencies [c43cb95]
- Updated dependencies [d5dbee8]
  - e2b@2.68.0

## 2.5.0

### Minor Changes

- 6a74c39: Require Node.js 22.19.0 or newer and depend on `undici@^8` only (undici 7 is dropped).

  - undici 8 respects the server's HTTP/2 `SETTINGS_MAX_CONCURRENT_STREAMS` and opens more connections when one is saturated.
  - Breaking: the SDK-level in-flight request cap is removed, along with the `E2B_API_INFLIGHT_REQUESTS`, `E2B_ENVD_INFLIGHT_REQUESTS` and `E2B_ENVD_RPC_INFLIGHT_REQUESTS` env vars. Concurrency is governed by undici's connection pools (`E2B_API_CONNECTIONS`, `E2B_ENVD_RPC_CONNECTIONS`).

- 73a784d: Require Node.js 22 or newer (Node.js 20 is no longer supported).

### Patch Changes

- Updated dependencies [6a74c39]
- Updated dependencies [73a784d]
  - e2b@2.56.0

## 2.4.0

### Minor Changes

- 390a1bf: Add an `E2B` client to the Desktop SDKs that binds the connection configuration explicitly, so the API key and domain no longer have to come from the environment variables: `new E2B({ apiKey, domain }).Sandbox.create()` in JavaScript and `E2B(api_key=..., domain=...).Sandbox.create()` in Python. The client exposes the package's own `Sandbox` together with the core `Volume`, `Template` and `Secret` resources, per-call options still take precedence, and multiple clients are isolated from each other and from the env-configured top-level exports.

### Patch Changes

- Updated dependencies [cd921aa]
- Updated dependencies [1980d6b]
- Updated dependencies [043d050]
- Updated dependencies [3289fdc]
  - e2b@2.47.0

## 2.3.4

### Patch Changes

- ba1587f: Wait for the XFCE session to be fully ready before returning a new Desktop sandbox, and clean up the sandbox if desktop startup fails.

## 2.3.3

### Patch Changes

- e1532e9: Move the Code Interpreter and Desktop JavaScript and Python SDKs into the E2B monorepo.
- Updated dependencies [d4a7f41]
  - e2b@2.46.1

## 2.3.2

### Patch Changes

- c5406b0: Update `e2b` (js → `2.38.3`, python → `2.38.0`)
