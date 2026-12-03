# e2b.volume.client

The `e2b.volume.client` package is an HTTPX2 client of the API the OpenAPI document describes.
datamodel-code-generator generated it from the document, together with the `e2b.volume.models` models of the `msgspec.Struct` backend.
Generation overwrites every file of the package, as it does the models: keep your code outside the package and regenerate the package instead of editing it; see [Regenerating](#regenerating).

HTTPX2 client generation is experimental.
The [runtime reference](_generated_docs/runtime.md) describes the settings, defaults, ownership, cancellation, replay, redirects, and transport costs of the clients.

## Quick start

```python
from e2b.volume.client import Client

with Client(base_url="https://api.e2b.app", volume_jwt="...") as client:
    result = client.volumes.get_volumecontent_by_volume_id_path(volume_id="...", path="...")
```

`AsyncClient` has the same resources and methods, and each method is a coroutine:

```python
from e2b.volume.client import AsyncClient


async def main() -> None:
    async with AsyncClient(base_url="https://api.e2b.app", volume_jwt="...") as client:
        result = await client.volumes.get_volumecontent_by_volume_id_path(volume_id="...", path="...")
```

Replace each `...` with a value of the type its argument declares; [Operations](#operations) lists the arguments of each method.
A method returns the decoded body of a success response, of the type its signature declares.
Leaving the `with` or `async with` block closes the client, as `close()` or `aclose()` does; keep a streaming response only inside its own context.
Import options, bodies, errors, and response types from the public modules of the package.
`request_raw(method, url)` of a client sends a request outside the operations to an absolute URL and returns its raw response.

`Client` and `AsyncClient` take one keyword argument per security scheme an operation requires: `volume_jwt` (bearer token). The example gives those of the first security alternative of `volumes.get_volumecontent_by_volume_id_path`.
See [Authentication](_generated_docs/runtime.md#authentication) in the runtime reference.

## Base URL and servers

Without `base_url`, a call sends to the first server generation resolved for its operation, with the default of each server variable: `https://api.e2b.app` for `volumes.get_volumecontent_by_volume_id_path`.
An operation's servers are the OpenAPI `servers` of the operation, its path item, or the document; one without them takes the `--client-default-base-url` of the generation.
`server=ServerSelection(index=..., variables={...})`, with `ServerSelection` from `e2b.volume.client.options`, picks another declared server by position and supplies its variables; `base_url=` replaces the servers with one URL.
`Client`, `AsyncClient`, `with_options`, and `RequestOptions` take both, and the nearest one given wins: a call's over its view's, and a view's over the client's.
Giving both on one of them raises `ConfigurationError`.

## Errors

```python
from e2b.volume.client import Client
from e2b.volume.client.errors import APIConnectionError, APIStatusError, NotFoundError

with Client(base_url="https://api.e2b.app", volume_jwt="...") as client:
    try:
        result = client.volumes.get_volumecontent_by_volume_id_path(volume_id="...", path="...")
    except NotFoundError as error:
        print("not found:", error.body)
    except APIStatusError as error:
        print(error.status_code, error.body)
    except APIConnectionError as error:
        print(error)
```

A final status the operation does not declare as a success raises `APIStatusError`, or its subclass for the status: `BadRequestError` (400), `AuthenticationError` (401), `PermissionDeniedError` (403), `NotFoundError` (404), `ConflictError` (409), `UnprocessableEntityError` (422), `RateLimitError` (429), or `InternalServerError` (500 and above).
Its `body` is the payload decoded with the error schema the operation declares for the status, such as that of a `default` response, or else the bounded raw bytes; `status_code` and `headers` give the rest of the response.
A failure to reach the server raises `APIConnectionError`, after the retries it allows, and a timeout its subclass `APITimeoutError`.
Every exception of `e2b.volume.client.errors` derives from `SDKError`; the runtime reference describes the others.

## Operations

`Client` and `AsyncClient` hold the operations in resource attributes, as `client.<resource>.<method>`; an `AsyncClient` method takes the same arguments.
Each method declares its parameters, its body, and its options as keyword arguments.
A request body is given as `body=`, unless an operation's `body_arguments` is `both`.
An optional argument defaults to its schema's default, or to `UNSET`, which leaves it out of the request; `options=RequestOptions(...)` sets the settings of one call.
The signatures spell types as `resources/<resource>/_sync.py` imports them: from `e2b.volume.client.options`, the result types from `e2b.volume.client.types.<resource>`, `JSONValue`, the type of any JSON value, from `e2b.volume.client.types`, the `e2b.volume.models` models, and the other public modules.
`--client-operations` takes the operation reference of each as its key.
The `with_response`, `with_raw_response`, and `with_streaming_response` attributes of a resource hold the same methods, returning the result with its response metadata, the raw response, or a block that streams the response.

### `client.volumes.get_volumecontent_by_volume_id_path`

`GET /volumecontent/{volumeID}/path`, operation reference `/paths/~1volumecontent~1{volumeID}~1path/get`

```python
def get_volumecontent_by_volume_id_path(
    *,
    volume_id: str,
    path: str,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetVolumecontentByVolumeIdPathResponse: ...
```

### `client.volumes.patch_volumecontent_by_volume_id_path`

`PATCH /volumecontent/{volumeID}/path`, operation reference `/paths/~1volumecontent~1{volumeID}~1path/patch`, request body as `body=` only (`application/json`)

```python
def patch_volumecontent_by_volume_id_path(
    *,
    volume_id: str,
    path: str,
    body: models.VolumecontentVolumeIDPathPatchRequest,
    media_type: Literal['application/json'] | None = None,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PatchVolumecontentByVolumeIdPathResponse: ...
```

### `client.volumes.delete_volumecontent_by_volume_id_path`

`DELETE /volumecontent/{volumeID}/path`, operation reference `/paths/~1volumecontent~1{volumeID}~1path/delete`

```python
def delete_volumecontent_by_volume_id_path(
    *,
    volume_id: str,
    path: str,
    options: RequestOptions | None = None,
) -> DeleteVolumecontentByVolumeIdPathResponse: ...
```

### `client.volumes.get_volumecontent_by_volume_id_dir`

`GET /volumecontent/{volumeID}/dir`, operation reference `/paths/~1volumecontent~1{volumeID}~1dir/get`

```python
def get_volumecontent_by_volume_id_dir(
    *,
    volume_id: str,
    path: str,
    depth: int = 1,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetVolumecontentByVolumeIdDirResponse: ...
```

### `client.volumes.post_volumecontent_by_volume_id_dir`

`POST /volumecontent/{volumeID}/dir`, operation reference `/paths/~1volumecontent~1{volumeID}~1dir/post`

```python
def post_volumecontent_by_volume_id_dir(
    *,
    volume_id: str,
    path: str,
    uid: int | UNSET = UNSET,
    gid: int | UNSET = UNSET,
    mode: int | UNSET = UNSET,
    force: bool | UNSET = UNSET,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PostVolumecontentByVolumeIdDirResponse: ...
```

### `client.volumes.get_volumecontent_by_volume_id_file`

`GET /volumecontent/{volumeID}/file`, operation reference `/paths/~1volumecontent~1{volumeID}~1file/get`

```python
def get_volumecontent_by_volume_id_file(
    *,
    volume_id: str,
    path: str,
    response_media_type: Literal['application/octet-stream'] | None = None,
    options: RequestOptions | None = None,
) -> GetVolumecontentByVolumeIdFileResponse: ...
```

### `client.volumes.put_volumecontent_by_volume_id_file`

`PUT /volumecontent/{volumeID}/file`, operation reference `/paths/~1volumecontent~1{volumeID}~1file/put`, request body as `body=` only (`application/octet-stream`)

```python
def put_volumecontent_by_volume_id_file(
    *,
    volume_id: str,
    path: str,
    uid: int | UNSET = UNSET,
    gid: int | UNSET = UNSET,
    mode: int | UNSET = UNSET,
    force: bool | UNSET = UNSET,
    body: SyncBinaryBody | UNSET = UNSET,
    media_type: Literal['application/octet-stream'] | None = None,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PutVolumecontentByVolumeIdFileResponse: ...
```

## Dependencies

The package needs these distributions at run time:

- `httpx2>=2.13.0`
- `typing-extensions>=4.16`
- `msgspec>=0.22.0`

Add them to your project with the command each generation prints:

```console
uv add "httpx2>=2.13.0" "typing-extensions>=4.16" "msgspec>=0.22.0"
```

## Regenerating

Run the same generation again whenever the OpenAPI document changes; the `--check` option reports the files it would change without writing them.
Generation overwrites every generated file, restoring any you edited or deleted, and never deletes one: delete the modules of removed resources yourself, which `--check` lists as extra files and each generation warns about.
Each generation prints the `uv add` command that adds the runtime dependencies of the package to your project;
run it again when a new version of datamodel-code-generator changes them.

## Generation details

### Retries

The default is two retries, subject to operation safety, replayable input, delay, and the shared deadline.
The default status set is 408, 429, 500, 502, 503, and 504. Server retry delays are respected by default.
`retry=RetryOptions(respect_retry_after=False)` is an explicit application override that ignores those server hints;
give it deliberately to the client, a view, or a call. This package does not embed that override.

### Profile

| Setting | Value |
| --- | --- |
| `signature_style` | `explicit` |
| `body_arguments` | `body` |
| Model backend | `msgspec.Struct` |
| Models | `e2b.volume.models` |

### Selected operation contracts

These declarations come from the finalized operation selection and generation configuration. A key contract does
not guarantee exactly-once execution. An unsafe method needs a declared header and an active key to be replay-safe.
No vendor retry-header name is inferred. Security requirements preserve ordered OR
alternatives and their AND members; `[]` and `[{}]` remain distinct declared anonymous choices. Missing required
credentials fail before sending. `auth_challenge_less_401` is the explicit generation declaration at
`operations[].runtime.auth_challenge_less_401`; it is false by default and is not a client option.

```json
[
  {
    "operation": "volumes.get_volumecontent_by_volume_id_path",
    "method": "GET",
    "path": "/volumecontent/{volumeID}/path",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "VolumeJWT": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "volumes.patch_volumecontent_by_volume_id_path",
    "method": "PATCH",
    "path": "/volumecontent/{volumeID}/path",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "VolumeJWT": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "volumes.delete_volumecontent_by_volume_id_path",
    "method": "DELETE",
    "path": "/volumecontent/{volumeID}/path",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "VolumeJWT": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "volumes.get_volumecontent_by_volume_id_dir",
    "method": "GET",
    "path": "/volumecontent/{volumeID}/dir",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "VolumeJWT": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "volumes.post_volumecontent_by_volume_id_dir",
    "method": "POST",
    "path": "/volumecontent/{volumeID}/dir",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "VolumeJWT": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "volumes.get_volumecontent_by_volume_id_file",
    "method": "GET",
    "path": "/volumecontent/{volumeID}/file",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "VolumeJWT": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "volumes.put_volumecontent_by_volume_id_file",
    "method": "PUT",
    "path": "/volumecontent/{volumeID}/file",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "VolumeJWT": []
      }
    ],
    "auth_challenge_less_401": false
  }
]
```

### Capabilities

| Capability | Declared |
| --- | --- |
| Security | `bearer` |
| Helpers | none |

The package copies the runtime modules its capabilities and model backend need:

- `_runtime`: `__init__.py`
- `_runtime/client`: `__init__.py`, `auth.py`, `bodies.py`, `body_sources.py`, `client.py`, `content.py`, `errors.py`, `logical.py`, `media.py`, `native.py`, `operations.py`, `options.py`, `paths.py`, `positions.py`, `raw.py`, `responses.py`, `retry.py`, `security.py`, `timing.py`, `urls.py`
- `_runtime/model_codecs`: `__init__.py`, `errors.py`, `media.py`, `msgspec_structs.py`, `parameters.py`, `unset.py`
