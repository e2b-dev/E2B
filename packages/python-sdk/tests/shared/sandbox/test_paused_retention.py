import json
from datetime import datetime, timezone
from typing import Any, Dict

import pytest

from control_plane_mock import SANDBOX_ID, mock_control_plane
from e2b import AsyncSandbox, Sandbox
from e2b.api.fern.types import ListedSandbox, SandboxDetail
from e2b.exceptions import (
    InvalidArgumentException,
    SandboxException,
    SandboxNotFoundException,
)
from e2b.sandbox.sandbox_api import SandboxInfo

CREATE_PATH = r"/v2/sandboxes"
DAY = 24 * 3600


def _sync_create_body(monkeypatch, api_key: str, lifecycle) -> Dict[str, Any]:
    mock = mock_control_plane(monkeypatch)

    Sandbox.create(api_key=api_key, lifecycle=lifecycle)

    return mock.body(CREATE_PATH)


async def _async_create_body(monkeypatch, api_key: str, lifecycle) -> Dict[str, Any]:
    mock = mock_control_plane(monkeypatch)

    await AsyncSandbox.create(api_key=api_key, lifecycle=lifecycle)

    return mock.body(CREATE_PATH)


VALID_RETENTIONS = [
    pytest.param(3_600, id="1-hour"),
    pytest.param(7 * DAY, id="7-days"),
    pytest.param(3_153_600_000, id="100-years"),
]

# The allowed range (1 hour to 100 years) is the API's to enforce, so values
# outside it go out unchanged and the API answers.
OUT_OF_RANGE_RETENTIONS = [
    pytest.param(3_599, id="below-min"),
    pytest.param(3_153_600_001, id="above-max"),
    pytest.param(0, id="zero"),
    pytest.param(-3_600, id="negative"),
]

# Not a whole number of seconds.
INVALID_RETENTIONS = [
    pytest.param(3_600.5, id="fraction"),
    pytest.param(3_600.0, id="float"),
    pytest.param("3600", id="string"),
    pytest.param(True, id="bool"),
]


@pytest.mark.parametrize("paused_retention", VALID_RETENTIONS)
def test_create_sends_paused_retention(monkeypatch, test_api_key, paused_retention):
    body = _sync_create_body(
        monkeypatch,
        test_api_key,
        {"on_timeout": "pause", "paused_retention": paused_retention},
    )

    assert body["pausedRetentionSeconds"] == paused_retention
    assert body["autoPause"] is True


@pytest.mark.parametrize("paused_retention", VALID_RETENTIONS)
async def test_async_create_sends_paused_retention(
    monkeypatch, test_api_key, paused_retention
):
    body = await _async_create_body(
        monkeypatch,
        test_api_key,
        {"on_timeout": "pause", "paused_retention": paused_retention},
    )

    assert body["pausedRetentionSeconds"] == paused_retention
    assert body["autoPause"] is True


@pytest.mark.parametrize("paused_retention", OUT_OF_RANGE_RETENTIONS)
def test_create_sends_out_of_range_paused_retention_unchanged(
    monkeypatch, test_api_key, paused_retention
):
    body = _sync_create_body(
        monkeypatch,
        test_api_key,
        {"on_timeout": "pause", "paused_retention": paused_retention},
    )

    assert body["pausedRetentionSeconds"] == paused_retention


@pytest.mark.parametrize("paused_retention", OUT_OF_RANGE_RETENTIONS)
async def test_async_create_sends_out_of_range_paused_retention_unchanged(
    monkeypatch, test_api_key, paused_retention
):
    body = await _async_create_body(
        monkeypatch,
        test_api_key,
        {"on_timeout": "pause", "paused_retention": paused_retention},
    )

    assert body["pausedRetentionSeconds"] == paused_retention


@pytest.mark.parametrize(
    "lifecycle",
    [
        pytest.param(None, id="no-lifecycle"),
        pytest.param({"on_timeout": "pause"}, id="unset"),
        pytest.param({"on_timeout": "pause", "paused_retention": None}, id="none"),
    ],
)
def test_create_omits_unset_paused_retention(monkeypatch, test_api_key, lifecycle):
    body = _sync_create_body(monkeypatch, test_api_key, lifecycle)

    assert "pausedRetentionSeconds" not in body


@pytest.mark.parametrize("paused_retention", INVALID_RETENTIONS)
def test_create_rejects_invalid_paused_retention(
    monkeypatch, test_api_key, paused_retention
):
    mock = mock_control_plane(monkeypatch)

    with pytest.raises(
        InvalidArgumentException, match=r'^lifecycle\["paused_retention"\] must be'
    ):
        Sandbox.create(
            api_key=test_api_key,
            lifecycle={"on_timeout": "pause", "paused_retention": paused_retention},
        )

    assert mock.requests == []


@pytest.mark.parametrize("paused_retention", INVALID_RETENTIONS)
async def test_async_create_rejects_invalid_paused_retention(
    monkeypatch, test_api_key, paused_retention
):
    mock = mock_control_plane(monkeypatch)

    with pytest.raises(InvalidArgumentException):
        await AsyncSandbox.create(
            api_key=test_api_key,
            lifecycle={"on_timeout": "pause", "paused_retention": paused_retention},
        )

    assert mock.requests == []


SET_CASES = [
    pytest.param(DAY, {"pausedRetentionSeconds": DAY}, id="set"),
    # The removal must reach the API as an explicit null, not a missing key.
    pytest.param(None, {"pausedRetentionSeconds": None}, id="remove"),
    *(
        pytest.param(
            case.values[0], {"pausedRetentionSeconds": case.values[0]}, id=case.id
        )
        for case in OUT_OF_RANGE_RETENTIONS
    ),
]


@pytest.mark.parametrize("paused_retention, expected", SET_CASES)
def test_set_paused_retention(monkeypatch, test_api_key, paused_retention, expected):
    requests = mock_control_plane(monkeypatch).requests

    Sandbox.set_paused_retention(SANDBOX_ID, paused_retention, api_key=test_api_key)

    assert len(requests) == 1
    assert requests[0].method == "PUT"
    assert requests[0].url.path == f"/sandboxes/{SANDBOX_ID}/paused-retention"
    assert json.loads(requests[0].content) == expected


@pytest.mark.parametrize("paused_retention, expected", SET_CASES)
async def test_async_set_paused_retention(
    monkeypatch, test_api_key, paused_retention, expected
):
    requests = mock_control_plane(monkeypatch).requests

    await AsyncSandbox.set_paused_retention(
        SANDBOX_ID, paused_retention, api_key=test_api_key
    )

    assert len(requests) == 1
    assert requests[0].url.path == f"/sandboxes/{SANDBOX_ID}/paused-retention"
    assert json.loads(requests[0].content) == expected


def test_instance_set_paused_retention(monkeypatch, test_api_key):
    mock_control_plane(monkeypatch)
    sandbox = Sandbox.create(api_key=test_api_key)
    requests = mock_control_plane(monkeypatch).requests

    sandbox.set_paused_retention(2 * DAY)
    sandbox.set_paused_retention(None)

    assert [r.url.path for r in requests] == [
        f"/sandboxes/{SANDBOX_ID}/paused-retention"
    ] * 2
    assert [json.loads(r.content) for r in requests] == [
        {"pausedRetentionSeconds": 2 * DAY},
        {"pausedRetentionSeconds": None},
    ]


async def test_async_instance_set_paused_retention(monkeypatch, test_api_key):
    mock_control_plane(monkeypatch)
    sandbox = await AsyncSandbox.create(api_key=test_api_key)
    requests = mock_control_plane(monkeypatch).requests

    await sandbox.set_paused_retention(2 * DAY)
    await sandbox.set_paused_retention(None)

    assert [json.loads(r.content) for r in requests] == [
        {"pausedRetentionSeconds": 2 * DAY},
        {"pausedRetentionSeconds": None},
    ]


@pytest.mark.parametrize("paused_retention", INVALID_RETENTIONS)
def test_set_paused_retention_rejects_invalid_values(
    monkeypatch, test_api_key, paused_retention
):
    requests = mock_control_plane(monkeypatch).requests

    with pytest.raises(InvalidArgumentException, match=r"^paused_retention must be"):
        Sandbox.set_paused_retention(SANDBOX_ID, paused_retention, api_key=test_api_key)

    assert requests == []


@pytest.mark.parametrize("paused_retention", INVALID_RETENTIONS)
async def test_async_set_paused_retention_rejects_invalid_values(
    monkeypatch, test_api_key, paused_retention
):
    requests = mock_control_plane(monkeypatch).requests

    with pytest.raises(InvalidArgumentException):
        await AsyncSandbox.set_paused_retention(
            SANDBOX_ID, paused_retention, api_key=test_api_key
        )

    assert requests == []


def test_set_paused_retention_debug_makes_no_request(monkeypatch, test_api_key):
    requests = mock_control_plane(monkeypatch).requests

    Sandbox.set_paused_retention(SANDBOX_ID, DAY, api_key=test_api_key, debug=True)
    sandbox = Sandbox.create(api_key=test_api_key, debug=True)
    sandbox.set_paused_retention(DAY)
    sandbox.set_paused_retention(None)

    assert requests == []


async def test_async_set_paused_retention_debug_makes_no_request(
    monkeypatch, test_api_key
):
    requests = mock_control_plane(monkeypatch).requests

    await AsyncSandbox.set_paused_retention(
        SANDBOX_ID, DAY, api_key=test_api_key, debug=True
    )
    sandbox = await AsyncSandbox.create(api_key=test_api_key, debug=True)
    await sandbox.set_paused_retention(DAY)
    await sandbox.set_paused_retention(None)

    assert requests == []


def test_set_paused_retention_unknown_sandbox(monkeypatch, test_api_key):
    mock_control_plane(
        monkeypatch, lambda _: (404, {"code": 404, "message": "sandbox not found"})
    )

    with pytest.raises(SandboxNotFoundException):
        Sandbox.set_paused_retention(SANDBOX_ID, DAY, api_key=test_api_key)


async def test_async_set_paused_retention_changing_state(monkeypatch, test_api_key):
    mock_control_plane(
        monkeypatch, lambda _: (409, {"code": 409, "message": "sandbox is pausing"})
    )

    with pytest.raises(SandboxException) as exc:
        await AsyncSandbox.set_paused_retention(SANDBOX_ID, DAY, api_key=test_api_key)

    assert exc.value.status_code == 409


def _sandbox_data(**fields) -> Dict[str, Any]:
    return {
        "templateID": "base",
        "sandboxID": SANDBOX_ID,
        "clientID": "client",
        "startedAt": "2026-01-01T00:00:00Z",
        "endAt": "2026-01-01T01:00:00Z",
        "envdVersion": "0.2.4",
        "cpuCount": 2,
        "memoryMB": 512,
        "diskSizeMB": 1024,
        "state": "paused",
        "lifecycle": {"onTimeout": "pause", "autoResume": True},
        **fields,
    }


def test_info_reports_paused_retention_and_expiry():
    data = _sandbox_data(pausedRetentionSeconds=DAY, expiresAt="2026-01-02T01:00:00Z")

    info = SandboxInfo._from_sandbox_detail(SandboxDetail.model_validate(data))

    assert info.lifecycle == {
        "on_timeout": "pause",
        "auto_resume": True,
        "paused_retention": DAY,
    }
    assert info.paused_expires_at == datetime(2026, 1, 2, 1, tzinfo=timezone.utc)


def test_info_without_paused_retention():
    data = _sandbox_data(pausedRetentionSeconds=None, expiresAt=None)

    info = SandboxInfo._from_sandbox_detail(SandboxDetail.model_validate(data))

    assert info.lifecycle is not None
    assert info.lifecycle["paused_retention"] is None
    assert info.paused_expires_at is None


@pytest.mark.parametrize(
    "expires_at, expected",
    [
        ("2026-01-01T02:00:00Z", datetime(2026, 1, 1, 2, tzinfo=timezone.utc)),
        (None, None),
    ],
)
def test_listed_sandbox_reports_expiry(expires_at, expected):
    data = _sandbox_data(pausedRetentionSeconds=3_600, expiresAt=expires_at)

    info = SandboxInfo._from_listed_sandbox(ListedSandbox.model_validate(data))

    assert info.paused_expires_at == expected
