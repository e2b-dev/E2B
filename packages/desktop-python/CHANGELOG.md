# @e2b/desktop-python

## 2.7.3

### Patch Changes

- 89e1ba4: Faster, more reliable input: clicking where the pointer already is no longer stalls for ~15 s (`xdotool mousemove` without `--sync`), single clicks no longer sleep 100 ms, `press()` resolves mixed-case X keysyms such as `Return`, `KP_Enter` and `Control_L` in any casing (and maps each part of a combo string like `ctrl+Return`), and clicks at x or y = 0 move the pointer (`null` or `NaN` coordinates in JS still mean the current position).
- 3366537: Drop the unused `requests` and `urllib3` dependencies, and move `pillow` to the dev dependency group, since only the tests use it.

## 2.7.2

### Patch Changes

- 2416fdb: Require `pillow` 13 (`pillow>=13.0.0,<14`) to pick up the fixes for CVE-2026-112404 and CVE-2026-112895

## 2.7.1

### Patch Changes

- d7ed073: Remove Python 3.10 compatibility shims (Python >=3.11 is already required).

## 2.7.0

### Minor Changes

- 547decc: Require Python 3.11 or newer (Python 3.10 is no longer supported).

## 2.6.1

### Patch Changes

- 4065e93: Require `urllib3>=2.8.0` so installs pick up the fixes for CVE-2026-97687 (HTTPS proxy TLS configuration ignored) and CVE-2026-97689 (unbounded chunk-size line buffering).

## 2.6.0

### Minor Changes

- 5c0f6eb: Deprecate the `secure` option of `Sandbox.create` (still accepted, now ignored): every sandbox is created through the v2 API, which always secures envd access. `allow_internet_access` is no longer preset to `True`; when omitted, the API default applies.

## 2.5.0

### Minor Changes

- 390a1bf: Add an `E2B` client to the Desktop SDKs that binds the connection configuration explicitly, so the API key and domain no longer have to come from the environment variables: `new E2B({ apiKey, domain }).Sandbox.create()` in JavaScript and `E2B(api_key=..., domain=...).Sandbox.create()` in Python. The client exposes the package's own `Sandbox` together with the core `Volume`, `Template` and `Secret` resources, per-call options still take precedence, and multiple clients are isolated from each other and from the env-configured top-level exports.

## 2.4.6

### Patch Changes

- ba1587f: Wait for the XFCE session to be fully ready before returning a new Desktop sandbox, and clean up the sandbox if desktop startup fails.

## 2.4.5

### Patch Changes

- de01606: Bump past 2.4.4, which was already published to PyPI from the pre-migration e2b-dev/desktop repository with different file contents, causing `uv publish --check-url` to fail during release.

## 2.4.4

### Patch Changes

- e1532e9: Move the Code Interpreter and Desktop JavaScript and Python SDKs into the E2B monorepo.

## 2.4.3

### Patch Changes

- c5406b0: Update `e2b` (js → `2.38.3`, python → `2.38.0`)
