import datetime
import json
from http import HTTPStatus

import httpx
import pytest

from e2b.api.client import AsyncClient, Client
from e2b.api.http import UNSET, HttpClient, acall, call, volume_acall, volume_call
from e2b.api.models import (
    Error,
    NewSandboxV2,
    SandboxNetworkConfig,
    SandboxPauseRequest,
    SandboxState,
)
from e2b.volume.http import VolumeApiClient
from e2b.volume.models import VolumeEntryStat
from pyqwest_mock import AsyncHandlerTransport, SyncHandlerTransport, recording

CREATED = {
    "clientID": "client-id",
    "envdVersion": "0.2.4",
    "sandboxID": "sbx-test",
    "templateID": "template-id",
}


def _client(handler, requests, client_class=HttpClient, **kwargs):
    if client_class is HttpClient:
        kwargs.update(client_class=Client, async_client_class=AsyncClient)
    return client_class(
        base_url="https://api.test",
        token="key",
        auth_header_name="X-API-Key",
        prefix="",
        pyqwest_transport=SyncHandlerTransport(recording(handler, requests)),
        async_pyqwest_transport=AsyncHandlerTransport(recording(handler, requests)),
        **kwargs,
    )


def _create_body():
    return NewSandboxV2(
        template_id="base", network=SandboxNetworkConfig(allow_public_traffic=None)
    )


def _assert_create(requests, res):
    request = requests[0]
    assert request.method == "POST"
    assert request.url == "https://api.test/v2/sandboxes"
    assert request.headers["X-API-Key"] == "key"
    assert request.headers["Idempotency-Key"] == "idem"
    assert request.headers["Content-Type"] == "application/json"
    assert json.loads(request.content) == {
        "templateID": "base",
        "network": {"allowPublicTraffic": None},
    }
    assert res.status_code == HTTPStatus.CREATED
    assert res.parsed is not None
    assert res.parsed.sandbox_id == "sbx-test"
    assert res.parsed.envd_version == "0.2.4"


def test_sync_json_body_and_response():
    requests = []
    client = _client(lambda _: httpx.Response(201, json=CREATED), requests)

    res = call(
        client.api.sandboxes.with_response.post_v2_sandboxes,
        body=_create_body(),
        idempotency_key="idem",
    )

    _assert_create(requests, res)


async def test_async_json_body_and_response():
    requests = []
    client = _client(lambda _: httpx.Response(201, json=CREATED), requests)

    res = await acall(
        client.async_api.sandboxes.with_response.post_v2_sandboxes,
        body=_create_body(),
        idempotency_key="idem",
    )

    _assert_create(requests, res)


def test_query_parameters_use_wire_names_and_skip_unset():
    requests = []
    client = _client(lambda _: httpx.Response(200, json=[]), requests)

    res = call(
        client.api.sandboxes.with_response.get_v2_sandboxes,
        state=[SandboxState.RUNNING, SandboxState.PAUSED],
        started_after=datetime.datetime(2026, 1, 2, tzinfo=datetime.timezone.utc),
        next_token="cursor",
        limit=5,
        metadata=UNSET,
    )

    assert dict(requests[0].url.params) == {
        "state": "running,paused",
        "startedAfter": "2026-01-02T00:00:00Z",
        "nextToken": "cursor",
        "limit": "5",
    }
    assert res.parsed == []


def test_empty_bodies_do_not_fail_to_parse():
    requests = []
    responses = iter([httpx.Response(204), httpx.Response(409)])
    client = _client(lambda _: next(responses), requests)

    ok = call(
        client.api.sandboxes.with_response.post_sandboxes_by_sandbox_id_pause,
        sandbox_id="sbx-test",
        body=SandboxPauseRequest(memory=True),
    )
    conflict = call(
        client.api.sandboxes.with_response.post_sandboxes_by_sandbox_id_pause,
        sandbox_id="sbx-test",
        body=SandboxPauseRequest(memory=True),
    )

    assert requests[0].url.path == "/sandboxes/sbx-test/pause"
    assert json.loads(requests[0].content) == {"memory": True}
    assert (ok.status_code, ok.parsed) == (HTTPStatus.NO_CONTENT, None)
    assert (conflict.status_code, conflict.parsed) == (HTTPStatus.CONFLICT, None)


def test_error_body_is_parsed_and_invalid_one_is_kept_raw():
    requests = []
    responses = iter(
        [
            httpx.Response(404, json={"code": 404, "message": "not found"}),
            httpx.Response(502, text="<html>bad gateway</html>"),
        ]
    )
    client = _client(lambda _: next(responses), requests)

    not_found = call(
        client.api.sandboxes.with_response.post_sandboxes_by_sandbox_id_pause,
        sandbox_id="a",
    )
    bad_gateway = call(
        client.api.sandboxes.with_response.post_sandboxes_by_sandbox_id_pause,
        sandbox_id="a",
    )

    assert not_found.parsed == Error(code=404, message="not found")
    assert bad_gateway.parsed is None
    assert bad_gateway.content == b"<html>bad gateway</html>"
    assert "Content-Type" not in requests[0].headers


STAT = {
    "name": "a.txt",
    "type": "file",
    "path": "/a.txt",
    "size": 2,
    "mode": 420,
    "uid": 0,
    "gid": 0,
    "atime": "2026-01-02T00:00:00Z",
    "mtime": "2026-01-02T00:00:00Z",
    "ctime": "2026-01-02T00:00:00Z",
}


async def test_raw_body_is_sent_as_is():
    requests = []
    client = _client(
        lambda _: httpx.Response(201, json=STAT), requests, VolumeApiClient
    )

    res = await volume_acall(
        client.async_api.volumes.with_response.put_volumecontent_by_volume_id_file,
        volume_id="vol-1",
        body=b"hi",
        path="/a.txt",
        force=True,
    )

    request = requests[0]
    assert request.url.path == "/volumecontent/vol-1/file"
    assert dict(request.url.params) == {"path": "/a.txt", "force": "true"}
    assert request.headers["Content-Type"] == "application/octet-stream"
    assert request.content == b"hi"
    assert isinstance(res.parsed, VolumeEntryStat)
    assert res.parsed.size == 2
    assert res.parsed.mtime == datetime.datetime(
        2026, 1, 2, tzinfo=datetime.timezone.utc
    )


def test_null_for_a_non_nullable_optional_field_reads_as_unset():
    requests = []
    client = _client(
        lambda _: httpx.Response(200, json={**STAT, "target": None}),
        requests,
        VolumeApiClient,
    )

    res = volume_call(
        client.api.volumes.with_response.get_volumecontent_by_volume_id_path,
        volume_id="vol-1",
        path="/a.txt",
    )

    assert isinstance(res.parsed, VolumeEntryStat)
    assert res.parsed.target is UNSET


def _rate_limited_then(status, body):
    responses = iter(
        [
            httpx.Response(429, headers={"Retry-After": "0"}),
            httpx.Response(status, json=body),
        ]
    )
    return lambda _: next(responses)


def test_sync_retries_rate_limited_request_with_same_body():
    requests = []
    client = _client(_rate_limited_then(201, CREATED), requests, retries=1)

    res = call(
        client.api.sandboxes.with_response.post_v2_sandboxes,
        body=_create_body(),
        idempotency_key="idem",
    )

    assert len(requests) == 2
    assert requests[0].content == requests[1].content
    _assert_create(requests[1:], res)


@pytest.mark.asyncio
async def test_async_retries_rate_limited_request_with_same_body():
    requests = []
    client = _client(_rate_limited_then(201, CREATED), requests, retries=1)

    res = await acall(
        client.async_api.sandboxes.with_response.post_v2_sandboxes,
        body=_create_body(),
        idempotency_key="idem",
    )

    assert len(requests) == 2
    assert requests[0].content == requests[1].content
    _assert_create(requests[1:], res)


def test_no_retries_returns_rate_limited_response():
    requests = []
    client = _client(_rate_limited_then(201, CREATED), requests)

    res = call(
        client.api.sandboxes.with_response.post_v2_sandboxes, body=_create_body()
    )

    assert len(requests) == 1
    assert res.status_code == HTTPStatus.TOO_MANY_REQUESTS


def test_sync_timeout_raises_httpx_read_timeout():
    def slow(_):
        raise TimeoutError("timed out")

    client = _client(slow, [])

    with pytest.raises(httpx.ReadTimeout):
        call(client.api.sandboxes.with_response.post_v2_sandboxes, body=_create_body())


@pytest.mark.asyncio
async def test_async_timeout_raises_httpx_read_timeout():
    def slow(_):
        raise TimeoutError("timed out")

    client = _client(slow, [])

    with pytest.raises(httpx.ReadTimeout):
        await acall(
            client.async_api.sandboxes.with_response.post_v2_sandboxes,
            body=_create_body(),
        )


def test_logs_requests_and_responses(caplog):
    import logging

    logger = logging.getLogger("e2b-test-http")
    client = _client(lambda _: httpx.Response(404), [], logger=logger)

    with caplog.at_level(logging.INFO, logger="e2b-test-http"):
        call(
            client.api.sandboxes.with_response.post_sandboxes_by_sandbox_id_pause,
            sandbox_id="sbx-test",
        )

    assert [(r.levelname, r.message) for r in caplog.records] == [
        ("INFO", "Request POST https://api.test/sandboxes/sbx-test/pause"),
        ("ERROR", "Response 404"),
    ]


def test_nanosecond_timestamps_are_truncated_not_rounded():
    sandbox = {
        "alias": None,
        "clientID": "client-id",
        "cpuCount": 2,
        "diskSizeMB": 512,
        "endAt": "2026-12-02T21:08:03.0453609Z",
        "envdVersion": "0.2.4",
        "expiresAt": "2026-12-02T21:08:03Z",
        "memoryMB": 512,
        "metadata": {},
        "pausedRetentionSeconds": 0,
        "sandboxID": "sbx-test",
        "startedAt": "2026-12-02T21:08:03.0453605Z",
        "state": "running",
        "templateID": "template-id",
    }
    client = _client(lambda _: httpx.Response(200, json=[sandbox]), [])

    res = call(client.api.sandboxes.with_response.get_v2_sandboxes)

    assert isinstance(res.parsed, list)
    assert res.parsed[0].started_at == datetime.datetime(
        2026, 12, 2, 21, 8, 3, 45360, tzinfo=datetime.timezone.utc
    )
    assert res.parsed[0].end_at.microsecond == 45360
