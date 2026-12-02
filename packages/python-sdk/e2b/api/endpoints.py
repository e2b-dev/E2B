"""The E2B REST API operations the SDK calls, typed with the models generated
from the OpenAPI spec (see :mod:`e2b.api.models`)."""

from typing import Union

from e2b.api.http import Endpoint
from e2b.api.models import (
    AssignedTemplateTags,
    Error,
    ListedSandbox,
    Sandbox,
    SandboxDetail,
    SandboxForkResult,
    SandboxMetric,
    Secret,
    SnapshotInfo,
    Template,
    TemplateAliasResponse,
    TemplateBuildFileUpload,
    TemplateBuildInfo,
    TemplateBuildWithTags,
    TemplateRequestResponseV3,
    TemplateTag,
    TemplateV2,
    Volume,
    VolumeAndToken,
)

_IDEMPOTENCY = {"idempotency_key": "Idempotency-Key"}
_PAGINATION = {"next_token": "nextToken"}

# Sandboxes
get_v2_sandboxes = Endpoint[Union[list[ListedSandbox], Error]](
    "get",
    "/v2/sandboxes",
    list[ListedSandbox],
    error=Error,
    query={**_PAGINATION, "started_after": "startedAfter"},
)
post_v2_sandboxes = Endpoint[Union[Sandbox, Error]](
    "post", "/v2/sandboxes", Sandbox, error=Error, headers=_IDEMPOTENCY
)
get_sandboxes_sandbox_id = Endpoint[Union[SandboxDetail, Error]](
    "get", "/sandboxes/{sandbox_id}", SandboxDetail, error=Error
)
delete_sandboxes_sandbox_id = Endpoint[Error](
    "delete", "/sandboxes/{sandbox_id}", error=Error
)
get_sandboxes_sandbox_id_metrics = Endpoint[Union[list[SandboxMetric], Error]](
    "get", "/sandboxes/{sandbox_id}/metrics", list[SandboxMetric], error=Error
)
post_sandboxes_sandbox_id_timeout = Endpoint[Error](
    "post", "/sandboxes/{sandbox_id}/timeout", error=Error
)
put_sandboxes_sandbox_id_paused_retention = Endpoint[Error](
    "put", "/sandboxes/{sandbox_id}/paused-retention", error=Error
)
put_sandboxes_sandbox_id_network = Endpoint[Error](
    "put", "/sandboxes/{sandbox_id}/network", error=Error
)
post_v_2_sandboxes_sandbox_id_connect = Endpoint[Union[Sandbox, Error]](
    "post", "/v2/sandboxes/{sandbox_id}/connect", Sandbox, error=Error
)
post_sandboxes_sandbox_id_fork = Endpoint[Union[list[SandboxForkResult], Error]](
    "post", "/sandboxes/{sandbox_id}/fork", list[SandboxForkResult], error=Error
)
post_sandboxes_sandbox_id_pause = Endpoint[Error](
    "post", "/sandboxes/{sandbox_id}/pause", error=Error
)
post_sandboxes_sandbox_id_snapshots = Endpoint[Union[SnapshotInfo, Error]](
    "post",
    "/sandboxes/{sandbox_id}/snapshots",
    SnapshotInfo,
    error=Error,
    headers=_IDEMPOTENCY,
)

# Snapshots
get_snapshots = Endpoint[Union[list[SnapshotInfo], Error]](
    "get",
    "/snapshots",
    list[SnapshotInfo],
    error=Error,
    query={**_PAGINATION, "sandbox_id": "sandboxID"},
)

# Templates
get_v2_templates = Endpoint[Union[list[Template], Error]](
    "get",
    "/v2/templates",
    list[Template],
    error=Error,
    query={**_PAGINATION, "team_id": "teamID"},
)
post_v3_templates = Endpoint[Union[TemplateRequestResponseV3, Error]](
    "post",
    "/v3/templates",
    TemplateRequestResponseV3,
    error=Error,
    headers=_IDEMPOTENCY,
)
get_v_2_templates_template_id = Endpoint[Union[TemplateV2, Error]](
    "get", "/v2/templates/{template_id}", TemplateV2, error=Error
)
delete_templates_template_id = Endpoint[Error](
    "delete", "/templates/{template_id}", error=Error
)
get_templates_template_id_files_hash = Endpoint[Union[TemplateBuildFileUpload, Error]](
    "get",
    "/templates/{template_id}/files/{hash_}",
    TemplateBuildFileUpload,
    error=Error,
)
post_v_2_templates_template_id_builds_build_id = Endpoint[Error](
    "post",
    "/v2/templates/{template_id}/builds/{build_id}",
    error=Error,
    headers=_IDEMPOTENCY,
)
get_templates_template_id_builds = Endpoint[Union[list[TemplateBuildWithTags], Error]](
    "get",
    "/templates/{template_id}/builds",
    list[TemplateBuildWithTags],
    error=Error,
    query=_PAGINATION,
)
get_templates_template_id_builds_build_id_status = Endpoint[
    Union[TemplateBuildInfo, Error]
](
    "get",
    "/templates/{template_id}/builds/{build_id}/status",
    TemplateBuildInfo,
    error=Error,
    query={"logs_offset": "logsOffset"},
)
get_templates_aliases_alias = Endpoint[Union[TemplateAliasResponse, Error]](
    "get", "/templates/aliases/{alias}", TemplateAliasResponse, error=Error
)

# Tags
post_templates_tags = Endpoint[Union[AssignedTemplateTags, Error]](
    "post", "/templates/tags", AssignedTemplateTags, error=Error, headers=_IDEMPOTENCY
)
delete_templates_tags = Endpoint[Error]("delete", "/templates/tags", error=Error)
get_templates_template_id_tags = Endpoint[Union[list[TemplateTag], Error]](
    "get", "/templates/{template_id}/tags", list[TemplateTag], error=Error
)

# Secrets
get_secrets = Endpoint[Union[list[Secret], Error]](
    "get", "/secrets", list[Secret], error=Error, query=_PAGINATION
)
post_secrets = Endpoint[Union[Secret, Error]](
    "post", "/secrets", Secret, error=Error, headers=_IDEMPOTENCY
)
get_secrets_secret_id = Endpoint[Union[Secret, Error]](
    "get", "/secrets/{secret_id}", Secret, error=Error
)
post_secrets_secret_id = Endpoint[Union[Secret, Error]](
    "post", "/secrets/{secret_id}", Secret, error=Error
)
delete_secrets_secret_id = Endpoint[Error](
    "delete", "/secrets/{secret_id}", error=Error
)

# Volumes
get_volumes = Endpoint[Union[list[Volume], Error]](
    "get", "/volumes", list[Volume], error=Error
)
post_volumes = Endpoint[Union[VolumeAndToken, Error]](
    "post", "/volumes", VolumeAndToken, error=Error
)
get_volumes_volume_id = Endpoint[Union[VolumeAndToken, Error]](
    "get", "/volumes/{volume_id}", VolumeAndToken, error=Error
)
delete_volumes_volume_id = Endpoint[Error](
    "delete", "/volumes/{volume_id}", error=Error
)
