# e2b.api.client

The `e2b.api.client` package is an HTTPX2 client of the API the OpenAPI document describes.
datamodel-code-generator generated it from the document, together with the `e2b.api.models` models of the `msgspec.Struct` backend.
Generation overwrites every file of the package, as it does the models: keep your code outside the package and regenerate the package instead of editing it; see [Regenerating](#regenerating).

HTTPX2 client generation is experimental.
The [runtime reference](_generated_docs/runtime.md) describes the settings, defaults, ownership, cancellation, replay, redirects, and transport costs of the clients.

## Quick start

```python
from e2b.api.client import Client

with Client(base_url="https://api.e2b.app", api_key_auth="...") as client:
    result = client.sandboxes.get_sandboxes()
```

`AsyncClient` has the same resources and methods, and each method is a coroutine:

```python
from e2b.api.client import AsyncClient


async def main() -> None:
    async with AsyncClient(base_url="https://api.e2b.app", api_key_auth="...") as client:
        result = await client.sandboxes.get_sandboxes()
```

Replace each `...` with a value of the type its argument declares; [Operations](#operations) lists the arguments of each method.
A method returns the decoded body of a success response, of the type its signature declares.
Leaving the `with` or `async with` block closes the client, as `close()` or `aclose()` does; keep a streaming response only inside its own context.
Import options, errors, and response types from the public modules of the package.
`request_raw(method, url)` of a client sends a request outside the operations to an absolute URL and returns its raw response.

`Client` and `AsyncClient` take one keyword argument per security scheme an operation requires: `api_key_auth` (API key), `auth_provider_bearer_auth` (bearer token), `auth_provider_team_auth` (API key), `admin_api_key_auth` (API key), `admin_team_auth` (API key), `admin_jwt_auth` (bearer token). The example gives those of the first security alternative of `sandboxes.get_sandboxes`.
See [Authentication](_generated_docs/runtime.md#authentication) in the runtime reference.

## Base URL and servers

Without `base_url`, a call sends to the first server generation resolved for its operation, with the default of each server variable: `https://api.e2b.app` for `sandboxes.get_sandboxes`.
An operation's servers are the OpenAPI `servers` of the operation, its path item, or the document; one without them takes the `--client-default-base-url` of the generation.
`server=ServerSelection(index=..., variables={...})`, with `ServerSelection` from `e2b.api.client.options`, picks another declared server by position and supplies its variables; `base_url=` replaces the servers with one URL.
`Client`, `AsyncClient`, `with_options`, and `RequestOptions` take both, and the nearest one given wins: a call's over its view's, and a view's over the client's.
Giving both on one of them raises `ConfigurationError`.

## Errors

```python
from e2b.api.client import Client
from e2b.api.client.errors import APIConnectionError, APIStatusError, NotFoundError

with Client(base_url="https://api.e2b.app", api_key_auth="...") as client:
    try:
        result = client.sandboxes.get_sandboxes()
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
Every exception of `e2b.api.client.errors` derives from `SDKError`; the runtime reference describes the others.

## Operations

`Client` and `AsyncClient` hold the operations in resource attributes, as `client.<resource>.<method>`; an `AsyncClient` method takes the same arguments.
Each method declares its parameters, its body, and its options as keyword arguments.
A request body is given as `body=`, unless an operation's `body_arguments` is `both`.
An optional argument defaults to its schema's default, or to `UNSET`, which leaves it out of the request; `options=RequestOptions(...)` sets the settings of one call.
The signatures spell types as `resources/<resource>/_sync.py` imports them: from `e2b.api.client.options`, the result types from `e2b.api.client.types.<resource>`, `JSONValue`, the type of any JSON value, from `e2b.api.client.types`, the `e2b.api.models` models, and the other public modules.
`--client-operations` takes the operation reference of each as its key.
The `with_response`, `with_raw_response`, and `with_streaming_response` attributes of a resource hold the same methods, returning the result with its response metadata, the raw response, or a block that streams the response.

### `client.sandboxes.get_sandboxes`

`GET /sandboxes`, operation reference `/paths/~1sandboxes/get`

```python
def get_sandboxes(
    *,
    metadata: str | UNSET = UNSET,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetSandboxesResponse: ...
```

### `client.sandboxes.post_sandboxes`

`POST /sandboxes`, operation reference `/paths/~1sandboxes/post`, request body as `body=` only (`application/json`)

```python
def post_sandboxes(
    *,
    body: models.NewSandbox,
    media_type: Literal['application/json'] | None = None,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PostSandboxesResponse: ...
```

### `client.sandboxes.post_v2_sandboxes`

`POST /v2/sandboxes`, operation reference `/paths/~1v2~1sandboxes/post`, request body as `body=` only (`application/json`)

```python
def post_v2_sandboxes(
    *,
    idempotency_key: str | UNSET = UNSET,
    body: models.NewSandboxV2,
    media_type: Literal['application/json'] | None = None,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PostV2SandboxesResponse: ...
```

### `client.sandboxes.get_v2_sandboxes`

`GET /v2/sandboxes`, operation reference `/paths/~1v2~1sandboxes/get`

```python
def get_v2_sandboxes(
    *,
    metadata: str | UNSET = UNSET,
    state: list[models.SandboxState] | UNSET = UNSET,
    order: models.OrderDirection | UNSET = UNSET,
    started_after: datetime | UNSET = UNSET,
    template: str | UNSET = UNSET,
    next_token: str | UNSET = UNSET,
    limit: int = 100,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetV2SandboxesResponse: ...
```

### `client.sandboxes.get_sandboxes_metrics`

`GET /sandboxes/metrics`, operation reference `/paths/~1sandboxes~1metrics/get`

```python
def get_sandboxes_metrics(
    *,
    sandbox_ids: list[str],
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetSandboxesMetricsResponse: ...
```

### `client.sandboxes.get_sandboxes_by_sandbox_id_logs`

`GET /sandboxes/{sandboxID}/logs`, operation reference `/paths/~1sandboxes~1{sandboxID}~1logs/get`

```python
def get_sandboxes_by_sandbox_id_logs(
    *,
    sandbox_id: str,
    start: int | UNSET = UNSET,
    limit: int = 1000,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetSandboxesBySandboxIdLogsResponse: ...
```

### `client.sandboxes.get_v2_sandboxes_by_sandbox_id_logs`

`GET /v2/sandboxes/{sandboxID}/logs`, operation reference `/paths/~1v2~1sandboxes~1{sandboxID}~1logs/get`

```python
def get_v2_sandboxes_by_sandbox_id_logs(
    *,
    sandbox_id: str,
    cursor: int | UNSET = UNSET,
    limit: int = 1000,
    direction: models.LogsDirection | UNSET = UNSET,
    level: models.LogLevel | UNSET = UNSET,
    search: str | UNSET = UNSET,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetV2SandboxesBySandboxIdLogsResponse: ...
```

### `client.sandboxes.get_sandboxes_by_sandbox_id`

`GET /sandboxes/{sandboxID}`, operation reference `/paths/~1sandboxes~1{sandboxID}/get`

```python
def get_sandboxes_by_sandbox_id(
    *,
    sandbox_id: str,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetSandboxesBySandboxIdResponse: ...
```

### `client.sandboxes.delete_sandboxes_by_sandbox_id`

`DELETE /sandboxes/{sandboxID}`, operation reference `/paths/~1sandboxes~1{sandboxID}/delete`

```python
def delete_sandboxes_by_sandbox_id(
    *,
    sandbox_id: str,
    options: RequestOptions | None = None,
) -> DeleteSandboxesBySandboxIdResponse: ...
```

### `client.sandboxes.get_sandboxes_by_sandbox_id_metrics`

`GET /sandboxes/{sandboxID}/metrics`, operation reference `/paths/~1sandboxes~1{sandboxID}~1metrics/get`

```python
def get_sandboxes_by_sandbox_id_metrics(
    *,
    sandbox_id: str,
    start: int | UNSET = UNSET,
    end: int | UNSET = UNSET,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetSandboxesBySandboxIdMetricsResponse: ...
```

### `client.sandboxes.get_unstable_sandboxes_by_sandbox_id_record`

`GET /unstable/sandboxes/{sandboxID}/record`, operation reference `/paths/~1unstable~1sandboxes~1{sandboxID}~1record/get`

```python
def get_unstable_sandboxes_by_sandbox_id_record(
    *,
    sandbox_id: str,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetUnstableSandboxesBySandboxIdRecordResponse: ...
```

### `client.sandboxes.post_sandboxes_by_sandbox_id_pause`

`POST /sandboxes/{sandboxID}/pause`, operation reference `/paths/~1sandboxes~1{sandboxID}~1pause/post`, request body as `body=` only (`application/json`)

```python
def post_sandboxes_by_sandbox_id_pause(
    *,
    sandbox_id: str,
    body: models.SandboxPauseRequest | UNSET = UNSET,
    media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PostSandboxesBySandboxIdPauseResponse: ...
```

### `client.sandboxes.post_sandboxes_by_sandbox_id_resume`

`POST /sandboxes/{sandboxID}/resume`, operation reference `/paths/~1sandboxes~1{sandboxID}~1resume/post`, request body as `body=` only (`application/json`)

```python
def post_sandboxes_by_sandbox_id_resume(
    *,
    sandbox_id: str,
    body: models.ResumedSandbox | UNSET = UNSET,
    media_type: Literal['application/json'] | None = None,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PostSandboxesBySandboxIdResumeResponse: ...
```

### `client.sandboxes.post_sandboxes_by_sandbox_id_fork`

`POST /sandboxes/{sandboxID}/fork`, operation reference `/paths/~1sandboxes~1{sandboxID}~1fork/post`, request body as `body=` only (`application/json`)

```python
def post_sandboxes_by_sandbox_id_fork(
    *,
    sandbox_id: str,
    body: models.SandboxForkRequest | UNSET = UNSET,
    media_type: Literal['application/json'] | None = None,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PostSandboxesBySandboxIdForkResponse: ...
```

### `client.sandboxes.post_sandboxes_by_sandbox_id_connect`

`POST /sandboxes/{sandboxID}/connect`, operation reference `/paths/~1sandboxes~1{sandboxID}~1connect/post`, request body as `body=` only (`application/json`)

```python
def post_sandboxes_by_sandbox_id_connect(
    *,
    sandbox_id: str,
    body: models.ConnectSandbox,
    media_type: Literal['application/json'] | None = None,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PostSandboxesBySandboxIdConnectResponse: ...
```

### `client.sandboxes.post_v2_sandboxes_by_sandbox_id_connect`

`POST /v2/sandboxes/{sandboxID}/connect`, operation reference `/paths/~1v2~1sandboxes~1{sandboxID}~1connect/post`, request body as `body=` only (`application/json`)

```python
def post_v2_sandboxes_by_sandbox_id_connect(
    *,
    sandbox_id: str,
    body: models.ConnectSandboxV2 | UNSET = UNSET,
    media_type: Literal['application/json'] | None = None,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PostV2SandboxesBySandboxIdConnectResponse: ...
```

### `client.sandboxes.post_sandboxes_by_sandbox_id_timeout`

`POST /sandboxes/{sandboxID}/timeout`, operation reference `/paths/~1sandboxes~1{sandboxID}~1timeout/post`, request body as `body=` only (`application/json`)

```python
def post_sandboxes_by_sandbox_id_timeout(
    *,
    sandbox_id: str,
    body: models.SandboxTimeoutRequest | UNSET = UNSET,
    media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PostSandboxesBySandboxIdTimeoutResponse: ...
```

### `client.sandboxes.put_sandboxes_by_sandbox_id_paused_retention`

`PUT /sandboxes/{sandboxID}/paused-retention`, operation reference `/paths/~1sandboxes~1{sandboxID}~1paused-retention/put`, request body as `body=` only (`application/json`)

```python
def put_sandboxes_by_sandbox_id_paused_retention(
    *,
    sandbox_id: str,
    body: models.SandboxPausedRetentionRequest,
    media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PutSandboxesBySandboxIdPausedRetentionResponse: ...
```

### `client.sandboxes.put_sandboxes_by_sandbox_id_network`

`PUT /sandboxes/{sandboxID}/network`, operation reference `/paths/~1sandboxes~1{sandboxID}~1network/put`, request body as `body=` only (`application/json`)

```python
def put_sandboxes_by_sandbox_id_network(
    *,
    sandbox_id: str,
    body: models.SandboxNetworkUpdateConfig,
    media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PutSandboxesBySandboxIdNetworkResponse: ...
```

### `client.sandboxes.post_sandboxes_by_sandbox_id_refreshes`

`POST /sandboxes/{sandboxID}/refreshes`, operation reference `/paths/~1sandboxes~1{sandboxID}~1refreshes/post`, request body as `body=` only (`application/json`)

```python
def post_sandboxes_by_sandbox_id_refreshes(
    *,
    sandbox_id: str,
    body: models.SandboxRefreshRequest | UNSET = UNSET,
    media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PostSandboxesBySandboxIdRefreshesResponse: ...
```

### `client.sandboxes.post_sandboxes_by_sandbox_id_snapshots`

`POST /sandboxes/{sandboxID}/snapshots`, operation reference `/paths/~1sandboxes~1{sandboxID}~1snapshots/post`, request body as `body=` only (`application/json`)

```python
def post_sandboxes_by_sandbox_id_snapshots(
    *,
    sandbox_id: str,
    idempotency_key: str | UNSET = UNSET,
    body: models.SandboxSnapshotRequest,
    media_type: Literal['application/json'] | None = None,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PostSandboxesBySandboxIdSnapshotsResponse: ...
```

### `client.snapshots.get_snapshots`

`GET /snapshots`, operation reference `/paths/~1snapshots/get`

```python
def get_snapshots(
    *,
    sandbox_id: str | UNSET = UNSET,
    name: str | UNSET = UNSET,
    limit: int = 100,
    next_token: str | UNSET = UNSET,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetSnapshotsResponse: ...
```

### `client.templates.post_v3_templates`

`POST /v3/templates`, operation reference `/paths/~1v3~1templates/post`, request body as `body=` only (`application/json`)

```python
def post_v3_templates(
    *,
    idempotency_key: str | UNSET = UNSET,
    body: models.TemplateBuildRequestV3,
    media_type: Literal['application/json'] | None = None,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PostV3TemplatesResponse: ...
```

### `client.templates.get_v2_templates`

`GET /v2/templates`, operation reference `/paths/~1v2~1templates/get`

```python
def get_v2_templates(
    *,
    team_id: str | UNSET = UNSET,
    next_token: str | UNSET = UNSET,
    limit: int = 100,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetV2TemplatesResponse: ...
```

### `client.templates.get_templates_by_template_id_files_by_hash`

`GET /templates/{templateID}/files/{hash}`, operation reference `/paths/~1templates~1{templateID}~1files~1{hash}/get`

```python
def get_templates_by_template_id_files_by_hash(
    *,
    template_id: str,
    hash: str,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetTemplatesByTemplateIdFilesByHashResponse: ...
```

### `client.templates.get_templates`

`GET /templates`, operation reference `/paths/~1templates/get`

```python
def get_templates(
    *,
    team_id: str | UNSET = UNSET,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetTemplatesResponse: ...
```

### `client.templates.get_default_templates`

`GET /default-templates`, operation reference `/paths/~1default-templates/get`

```python
def get_default_templates(
    *,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetDefaultTemplatesResponse: ...
```

### `client.templates.get_templates_by_template_id`

`GET /templates/{templateID}`, operation reference `/paths/~1templates~1{templateID}/get`

```python
def get_templates_by_template_id(
    *,
    template_id: str,
    next_token: str | UNSET = UNSET,
    limit: int = 100,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetTemplatesByTemplateIdResponse: ...
```

### `client.templates.delete_templates_by_template_id`

`DELETE /templates/{templateID}`, operation reference `/paths/~1templates~1{templateID}/delete`

```python
def delete_templates_by_template_id(
    *,
    template_id: str,
    options: RequestOptions | None = None,
) -> DeleteTemplatesByTemplateIdResponse: ...
```

### `client.templates.patch_templates_by_template_id`

`PATCH /templates/{templateID}`, operation reference `/paths/~1templates~1{templateID}/patch`, request body as `body=` only (`application/json`)

```python
def patch_templates_by_template_id(
    *,
    template_id: str,
    body: models.TemplateUpdateRequest,
    media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PatchTemplatesByTemplateIdResponse: ...
```

### `client.templates.get_templates_by_template_id_builds`

`GET /templates/{templateID}/builds`, operation reference `/paths/~1templates~1{templateID}~1builds/get`

```python
def get_templates_by_template_id_builds(
    *,
    template_id: str,
    next_token: str | UNSET = UNSET,
    limit: int = 100,
    statuses: list[models.TemplateBuildStatus] | UNSET = UNSET,
    tags: list[str] | UNSET = UNSET,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetTemplatesByTemplateIdBuildsResponse: ...
```

### `client.templates.post_v2_templates_by_template_id_builds_by_build_id`

`POST /v2/templates/{templateID}/builds/{buildID}`, operation reference `/paths/~1v2~1templates~1{templateID}~1builds~1{buildID}/post`, request body as `body=` only (`application/json`)

```python
def post_v2_templates_by_template_id_builds_by_build_id(
    *,
    template_id: str,
    build_id: str,
    idempotency_key: str | UNSET = UNSET,
    body: models.TemplateBuildStartV2,
    media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PostV2TemplatesByTemplateIdBuildsByBuildIdResponse: ...
```

### `client.templates.get_v2_templates_by_template_id`

`GET /v2/templates/{templateID}`, operation reference `/paths/~1v2~1templates~1{templateID}/get`

```python
def get_v2_templates_by_template_id(
    *,
    template_id: str,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetV2TemplatesByTemplateIdResponse: ...
```

### `client.templates.patch_v2_templates_by_template_id`

`PATCH /v2/templates/{templateID}`, operation reference `/paths/~1v2~1templates~1{templateID}/patch`, request body as `body=` only (`application/json`)

```python
def patch_v2_templates_by_template_id(
    *,
    template_id: str,
    body: models.TemplateUpdateRequest,
    media_type: Literal['application/json'] | None = None,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PatchV2TemplatesByTemplateIdResponse: ...
```

### `client.templates.get_templates_by_template_id_builds_by_build_id_status`

`GET /templates/{templateID}/builds/{buildID}/status`, operation reference `/paths/~1templates~1{templateID}~1builds~1{buildID}~1status/get`

```python
def get_templates_by_template_id_builds_by_build_id_status(
    *,
    template_id: str,
    build_id: str,
    logs_offset: int = 0,
    limit: int = 100,
    level: models.LogLevel | UNSET = UNSET,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetTemplatesByTemplateIdBuildsByBuildIdStatusResponse: ...
```

### `client.templates.get_templates_by_template_id_builds_by_build_id_logs`

`GET /templates/{templateID}/builds/{buildID}/logs`, operation reference `/paths/~1templates~1{templateID}~1builds~1{buildID}~1logs/get`

```python
def get_templates_by_template_id_builds_by_build_id_logs(
    *,
    template_id: str,
    build_id: str,
    cursor: int | UNSET = UNSET,
    limit: int = 100,
    direction: models.LogsDirection | UNSET = UNSET,
    level: models.LogLevel | UNSET = UNSET,
    source: models.LogsSource | UNSET = UNSET,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetTemplatesByTemplateIdBuildsByBuildIdLogsResponse: ...
```

### `client.tags.post_templates_tags`

`POST /templates/tags`, operation reference `/paths/~1templates~1tags/post`, request body as `body=` only (`application/json`)

```python
def post_templates_tags(
    *,
    idempotency_key: str | UNSET = UNSET,
    body: models.AssignTemplateTagsRequest,
    media_type: Literal['application/json'] | None = None,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PostTemplatesTagsResponse: ...
```

### `client.tags.delete_templates_tags`

`DELETE /templates/tags`, operation reference `/paths/~1templates~1tags/delete`, request body as `body=` only (`application/json`)

```python
def delete_templates_tags(
    *,
    body: models.DeleteTemplateTagsRequest,
    media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> DeleteTemplatesTagsResponse: ...
```

### `client.tags.get_templates_by_template_id_tags`

`GET /templates/{templateID}/tags`, operation reference `/paths/~1templates~1{templateID}~1tags/get`

```python
def get_templates_by_template_id_tags(
    *,
    template_id: str,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetTemplatesByTemplateIdTagsResponse: ...
```

### `client.tags.get_templates_by_template_id_tags_groups`

`GET /templates/{templateID}/tags/groups`, operation reference `/paths/~1templates~1{templateID}~1tags~1groups/get`

```python
def get_templates_by_template_id_tags_groups(
    *,
    template_id: str,
    assignment_limit: int = 6,
    tags_limit: int = 25,
    tags_cursor: str | UNSET = UNSET,
    search: str | UNSET = UNSET,
    sort: models.TagGroupsSortParameter | UNSET = UNSET,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetTemplatesByTemplateIdTagsGroupsResponse: ...
```

### `client.tags.get_templates_by_template_id_tags_count`

`GET /templates/{templateID}/tags/count`, operation reference `/paths/~1templates~1{templateID}~1tags~1count/get`

```python
def get_templates_by_template_id_tags_count(
    *,
    template_id: str,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetTemplatesByTemplateIdTagsCountResponse: ...
```

### `client.tags.get_templates_by_template_id_tags_exists`

`GET /templates/{templateID}/tags/exists`, operation reference `/paths/~1templates~1{templateID}~1tags~1exists/get`

```python
def get_templates_by_template_id_tags_exists(
    *,
    template_id: str,
    tag: str,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetTemplatesByTemplateIdTagsExistsResponse: ...
```

### `client.tags.get_templates_by_template_id_tags_by_tag_assignments`

`GET /templates/{templateID}/tags/{tag}/assignments`, operation reference `/paths/~1templates~1{templateID}~1tags~1{tag}~1assignments/get`

```python
def get_templates_by_template_id_tags_by_tag_assignments(
    *,
    template_id: str,
    tag: str,
    cursor: str | UNSET = UNSET,
    limit: int = 50,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetTemplatesByTemplateIdTagsByTagAssignmentsResponse: ...
```

### `client.templates.get_templates_aliases_by_alias`

`GET /templates/aliases/{alias}`, operation reference `/paths/~1templates~1aliases~1{alias}/get`

```python
def get_templates_aliases_by_alias(
    *,
    alias: str,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetTemplatesAliasesByAliasResponse: ...
```

### `client.volumes.get_volumes`

`GET /volumes`, operation reference `/paths/~1volumes/get`

```python
def get_volumes(
    *,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetVolumesResponse: ...
```

### `client.volumes.post_volumes`

`POST /volumes`, operation reference `/paths/~1volumes/post`, request body as `body=` only (`application/json`)

```python
def post_volumes(
    *,
    body: models.NewVolume,
    media_type: Literal['application/json'] | None = None,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PostVolumesResponse: ...
```

### `client.volumes.get_volumes_by_volume_id`

`GET /volumes/{volumeID}`, operation reference `/paths/~1volumes~1{volumeID}/get`

```python
def get_volumes_by_volume_id(
    *,
    volume_id: str,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetVolumesByVolumeIdResponse: ...
```

### `client.volumes.delete_volumes_by_volume_id`

`DELETE /volumes/{volumeID}`, operation reference `/paths/~1volumes~1{volumeID}/delete`

```python
def delete_volumes_by_volume_id(
    *,
    volume_id: str,
    options: RequestOptions | None = None,
) -> DeleteVolumesByVolumeIdResponse: ...
```

### `client.secrets.get_secrets`

`GET /secrets`, operation reference `/paths/~1secrets/get`

```python
def get_secrets(
    *,
    next_token: str | UNSET = UNSET,
    limit: int = 100,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetSecretsResponse: ...
```

### `client.secrets.post_secrets`

`POST /secrets`, operation reference `/paths/~1secrets/post`, request body as `body=` only (`application/json`)

```python
def post_secrets(
    *,
    idempotency_key: str | UNSET = UNSET,
    body: models.NewSecret,
    media_type: Literal['application/json'] | None = None,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PostSecretsResponse: ...
```

### `client.secrets.get_secrets_by_secret_id`

`GET /secrets/{secretID}`, operation reference `/paths/~1secrets~1{secretID}/get`

```python
def get_secrets_by_secret_id(
    *,
    secret_id: str,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> GetSecretsBySecretIdResponse: ...
```

### `client.secrets.post_secrets_by_secret_id`

`POST /secrets/{secretID}`, operation reference `/paths/~1secrets~1{secretID}/post`, request body as `body=` only (`application/json`)

```python
def post_secrets_by_secret_id(
    *,
    secret_id: str,
    body: models.SecretUpdate,
    media_type: Literal['application/json'] | None = None,
    response_media_type: Literal['application/json'] | None = None,
    options: RequestOptions | None = None,
) -> PostSecretsBySecretIdResponse: ...
```

### `client.secrets.delete_secrets_by_secret_id`

`DELETE /secrets/{secretID}`, operation reference `/paths/~1secrets~1{secretID}/delete`

```python
def delete_secrets_by_secret_id(
    *,
    secret_id: str,
    options: RequestOptions | None = None,
) -> DeleteSecretsBySecretIdResponse: ...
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
| Models | `e2b.api.models` |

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
    "operation": "sandboxes.get_sandboxes",
    "method": "GET",
    "path": "/sandboxes",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.post_sandboxes",
    "method": "POST",
    "path": "/sandboxes",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.post_v2_sandboxes",
    "method": "POST",
    "path": "/v2/sandboxes",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.get_v2_sandboxes",
    "method": "GET",
    "path": "/v2/sandboxes",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.get_sandboxes_metrics",
    "method": "GET",
    "path": "/sandboxes/metrics",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.get_sandboxes_by_sandbox_id_logs",
    "method": "GET",
    "path": "/sandboxes/{sandboxID}/logs",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.get_v2_sandboxes_by_sandbox_id_logs",
    "method": "GET",
    "path": "/v2/sandboxes/{sandboxID}/logs",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.get_sandboxes_by_sandbox_id",
    "method": "GET",
    "path": "/sandboxes/{sandboxID}",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.delete_sandboxes_by_sandbox_id",
    "method": "DELETE",
    "path": "/sandboxes/{sandboxID}",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.get_sandboxes_by_sandbox_id_metrics",
    "method": "GET",
    "path": "/sandboxes/{sandboxID}/metrics",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.get_unstable_sandboxes_by_sandbox_id_record",
    "method": "GET",
    "path": "/unstable/sandboxes/{sandboxID}/record",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.post_sandboxes_by_sandbox_id_pause",
    "method": "POST",
    "path": "/sandboxes/{sandboxID}/pause",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.post_sandboxes_by_sandbox_id_resume",
    "method": "POST",
    "path": "/sandboxes/{sandboxID}/resume",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.post_sandboxes_by_sandbox_id_fork",
    "method": "POST",
    "path": "/sandboxes/{sandboxID}/fork",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.post_sandboxes_by_sandbox_id_connect",
    "method": "POST",
    "path": "/sandboxes/{sandboxID}/connect",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.post_v2_sandboxes_by_sandbox_id_connect",
    "method": "POST",
    "path": "/v2/sandboxes/{sandboxID}/connect",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.post_sandboxes_by_sandbox_id_timeout",
    "method": "POST",
    "path": "/sandboxes/{sandboxID}/timeout",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.put_sandboxes_by_sandbox_id_paused_retention",
    "method": "PUT",
    "path": "/sandboxes/{sandboxID}/paused-retention",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.put_sandboxes_by_sandbox_id_network",
    "method": "PUT",
    "path": "/sandboxes/{sandboxID}/network",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.post_sandboxes_by_sandbox_id_refreshes",
    "method": "POST",
    "path": "/sandboxes/{sandboxID}/refreshes",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "sandboxes.post_sandboxes_by_sandbox_id_snapshots",
    "method": "POST",
    "path": "/sandboxes/{sandboxID}/snapshots",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "snapshots.get_snapshots",
    "method": "GET",
    "path": "/snapshots",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "templates.post_v3_templates",
    "method": "POST",
    "path": "/v3/templates",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "templates.get_v2_templates",
    "method": "GET",
    "path": "/v2/templates",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "templates.get_templates_by_template_id_files_by_hash",
    "method": "GET",
    "path": "/templates/{templateID}/files/{hash}",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "templates.get_templates",
    "method": "GET",
    "path": "/templates",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "templates.get_default_templates",
    "method": "GET",
    "path": "/default-templates",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": []
      },
      {
        "AdminApiKeyAuth": []
      },
      {
        "AdminJWTAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "templates.get_templates_by_template_id",
    "method": "GET",
    "path": "/templates/{templateID}",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "templates.delete_templates_by_template_id",
    "method": "DELETE",
    "path": "/templates/{templateID}",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "templates.patch_templates_by_template_id",
    "method": "PATCH",
    "path": "/templates/{templateID}",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "templates.get_templates_by_template_id_builds",
    "method": "GET",
    "path": "/templates/{templateID}/builds",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "templates.post_v2_templates_by_template_id_builds_by_build_id",
    "method": "POST",
    "path": "/v2/templates/{templateID}/builds/{buildID}",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "templates.get_v2_templates_by_template_id",
    "method": "GET",
    "path": "/v2/templates/{templateID}",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "templates.patch_v2_templates_by_template_id",
    "method": "PATCH",
    "path": "/v2/templates/{templateID}",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "templates.get_templates_by_template_id_builds_by_build_id_status",
    "method": "GET",
    "path": "/templates/{templateID}/builds/{buildID}/status",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "templates.get_templates_by_template_id_builds_by_build_id_logs",
    "method": "GET",
    "path": "/templates/{templateID}/builds/{buildID}/logs",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "tags.post_templates_tags",
    "method": "POST",
    "path": "/templates/tags",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "tags.delete_templates_tags",
    "method": "DELETE",
    "path": "/templates/tags",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "tags.get_templates_by_template_id_tags",
    "method": "GET",
    "path": "/templates/{templateID}/tags",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "tags.get_templates_by_template_id_tags_groups",
    "method": "GET",
    "path": "/templates/{templateID}/tags/groups",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "tags.get_templates_by_template_id_tags_count",
    "method": "GET",
    "path": "/templates/{templateID}/tags/count",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "tags.get_templates_by_template_id_tags_exists",
    "method": "GET",
    "path": "/templates/{templateID}/tags/exists",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "tags.get_templates_by_template_id_tags_by_tag_assignments",
    "method": "GET",
    "path": "/templates/{templateID}/tags/{tag}/assignments",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "templates.get_templates_aliases_by_alias",
    "method": "GET",
    "path": "/templates/aliases/{alias}",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "volumes.get_volumes",
    "method": "GET",
    "path": "/volumes",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "volumes.post_volumes",
    "method": "POST",
    "path": "/volumes",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "volumes.get_volumes_by_volume_id",
    "method": "GET",
    "path": "/volumes/{volumeID}",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "volumes.delete_volumes_by_volume_id",
    "method": "DELETE",
    "path": "/volumes/{volumeID}",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "secrets.get_secrets",
    "method": "GET",
    "path": "/secrets",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "secrets.post_secrets",
    "method": "POST",
    "path": "/secrets",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "secrets.get_secrets_by_secret_id",
    "method": "GET",
    "path": "/secrets/{secretID}",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "secrets.post_secrets_by_secret_id",
    "method": "POST",
    "path": "/secrets/{secretID}",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  },
  {
    "operation": "secrets.delete_secrets_by_secret_id",
    "method": "DELETE",
    "path": "/secrets/{secretID}",
    "retry_safety": "method_default",
    "idempotency": null,
    "retry_after_ms_header": null,
    "should_retry_header": null,
    "security": [
      {
        "ApiKeyAuth": []
      },
      {
        "AuthProviderBearerAuth": [],
        "AuthProviderTeamAuth": []
      },
      {
        "AdminApiKeyAuth": [],
        "AdminTeamAuth": []
      },
      {
        "AdminJWTAuth": [],
        "AdminTeamAuth": []
      }
    ],
    "auth_challenge_less_401": false
  }
]
```

### Capabilities

| Capability | Declared |
| --- | --- |
| Security | `api_key`, `bearer` |
| Helpers | none |

The package copies the runtime modules its capabilities and model backend need:

- `_runtime`: `__init__.py`
- `_runtime/client`: `__init__.py`, `auth.py`, `client.py`, `codecs.py`, `content.py`, `errors.py`, `logical.py`, `media.py`, `native.py`, `operations.py`, `options.py`, `paths.py`, `positions.py`, `raw.py`, `responses.py`, `retry.py`, `security.py`, `timing.py`, `urls.py`
- `_runtime/model_codecs`: `__init__.py`, `errors.py`, `media.py`, `msgspec_structs.py`, `parameter_reads.py`, `parameters.py`, `unset.py`
