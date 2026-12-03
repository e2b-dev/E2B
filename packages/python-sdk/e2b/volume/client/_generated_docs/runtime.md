# Runtime reference

Import `Client` and `AsyncClient` from `e2b.volume.client` and the records below from
`e2b.volume.client.options`. Async calls require asyncio.
The [README](../README.md) of the package shows how to call its operations.

## Layered options and budgets

A client takes its settings as keywords, a view as the keywords of `with_options(...)`, and one call as
`options=RequestOptions(...)`. The values a layer gives override those below it: the call's, then the nearest
view's, then the client's, then fixed defaults. A setting left None inherits, except where None has a meaning of its
own and UNSET inherits: `timeout=None` lifts every phase limit, `total_timeout=None` removes the optional budget
across attempts, and `auth=None` sends without an Auth. A number as `timeout` limits every phase and an
`httpx2.Timeout` each one. `RetryOptions` merges its fields independently, a set of statuses replacing the inherited
one; `max_retries` is a setting of its own. Set `total_timeout=60` on the client to bound every call to a minute.
The `default_headers` and `default_query` of the client and its views, and a call's `extra_headers` and `extra_query`,
give each name they list their value instead of the lower layers' ones, and None removes that name. They apply over
the generated headers in order: the client's, the views', the call's parameters', then the call's extra ones. Header
names compare case-insensitively and query names exactly. A header's name is an HTTP token and its value HTAB, SP, and
visible ASCII without whitespace at either end, as an idempotency key is: any other raises `ConfigurationError` where
the setting is given.
A body's media type ranks above every layer but the call's extra headers, whose Content-Type relabels the body, and a
multipart one without a boundary keeps the body's.
Native phase timeouts bound each I/O wait rather than the total duration of a call that keeps making progress.

| Setting | Effective default |
|---|---|
| owned-client connect / read / write / pool timeout | 5 / 600 / 600 / 600 seconds |
| injected-client phase timeouts | inherited from the native client unless overridden |
| total timeout | None; opt in across attempts |
| retries / initial delay / maximum delay / jitter | 2 / 0.5 seconds / 8 seconds / full |
| retry statuses | 408, 429, 500, 502, 503, 504 |
| maximum accepted Retry-After | 60 seconds; explicit None removes this cap |
| respect Retry-After / retry pool timeout | True / False |
| follow redirects | the native client's: False for an SDK-created client |
| error body prefix | 64 KiB; response and stream bodies are not capped |

`Client(clock=Clock(monotonic=..., time=..., random=..., sleep=..., asleep=...))` replaces the time, jitter, and wait sources of every call: each retry, poll, and reconnection wait goes through `sleep`, or `asleep` in an asyncio client.

## Retries and replayable input

GET, HEAD, OPTIONS, PUT, and DELETE retry by default; POST and PATCH need an idempotent declaration or a declared key
header. A connect failure, connect timeout, or pool timeout (with `RetryOptions(retry_on_pool_timeout=True)`) retries
any call no earlier attempt delivered; other transport failures, callbacks, decoding, cancellation, and deadlines never
retry, and `retry_safety="never"` forbids every resend. Full jitter samples up to the capped exponential delay. A
Retry-After delay is a minimum; its date is read by `email.utils.parsedate_to_datetime`, UTC without a known zone, and
an RFC 850 date's two-digit year is the latest at most 50 years after receipt; a year below 100 in another form is read
as 1969 to 2068. Raw calls return final statuses, retry exhaustion included; stream bodies never retry after handoff. A
call's `RequestOptions(idempotency_key="...")` gives a stable key and `idempotency_key=None` disables the key an
operation with a declared key header creates once per call; a header of that name among the call's extra headers or the
default headers is the call's key instead, which a protocol helper refuses. One call keeps its key, origin, and encoded
body across attempts.

A binary body is `bytes`, a binary file object, an `os.PathLike` path, or an iterable of `bytes`; async calls also take an async file whose `read` is a coroutine function and an async iterable of `bytes`.
Bytes and seekable files, paths included, are sent with the `Content-Length` measured at call entry and replay from that offset; other inputs are chunked, are never buffered, and cannot replay once consumed.
Text, `bytearray`, `memoryview`, text-mode or closed files, and paths that cannot be opened raise a request `DecodeError` with the reason `unencodable`.
The SDK opens a path when the body is first sent, reads at most 64 KiB at a time, in a worker thread in async calls, and closes it when the call ends; caller files stay open.

## Transport

Requests go through the native HTTPX2 client with its `auth`, event hooks, redirect setting, framing, and content decoding; `follow_redirects` of the client, a view, or a call overrides the redirect setting per call.
A request carrying a credential at a declared scheme's position other than `Authorization` is never redirected: its 3xx is the final response.
An SDK-created client has HTTPX2's defaults, a 600 second timeout, and 5 seconds to connect, and root close closes it once; an HTTPX2 client passed as `http_client` keeps its own construction and stays caller owned.

## Authentication

```python
from e2b.volume.client import Client


def authenticated_client(token: str) -> Client:
    return Client(volume_jwt=token)
```

`Client` and `AsyncClient` take one keyword argument per security scheme an operation requires: `volume_jwt` (bearer token).
A value is a string, a `(username, password)` tuple for HTTP Basic, or a callable returning one, which is called for each request; a bearer argument also takes an OAuth provider.
A call sends the credentials of its operation's first security alternative they all satisfy, at the positions its schemes declare, and only to its server's origin.
An anonymous alternative applies only when no other alternative is satisfied, so an optional operation sends a credential given for a listed scheme; an operation declaring empty security and `request_raw` send none.
A required operation no credential satisfies raises `ConfigurationError` with the reason `missing_credentials` before sending, unless the HTTP client has an Auth of its own.
A callable's failure raises `AuthError` with the reason `provider_failed`.
Credentials beside the client's `auth` or an Auth of an injected HTTP client raise `ConfigurationError` with the reason `conflicting_auth`.
`auth` of the client, a view, or a call's `RequestOptions` takes any `httpx2.Auth`, which replaces the credentials for its calls, and `auth=None` sends without an Auth; unset, the credentials apply, or else the HTTP client's own Auth.
Sign requests with an `httpx2.Auth` of your own, which reads the body natively.
Credential values do not appear in repr; a query credential is part of the request URL, which the `httpx2` logger records at INFO level.

## Errors and cleanup

Every exception derives from `SDKError`, which keeps a short `reason`, the `operation_id`, the call's
`attempt_count`, `elapsed`, and `request_id`, and the original failure as `cause`. `APIConnectionError` is an I/O
failure and `APITimeoutError` a phase or total timeout. A final status the operation does not declare as a success
raises `APIStatusError`, or its subclass for 400, 401, 403, 404, 409, 422, 429, and 5xx, with its decoded error body
or bounded raw bytes. `AuthError` names its `reason`, `DecodeError` names a request argument or response that does not fit its declaration,
and `ConfigurationError` a refused setting or call; messages never carry key, header, or body values. Secondary
cleanup failures are notes of the primary failure, and native cancellation propagates unchanged.
