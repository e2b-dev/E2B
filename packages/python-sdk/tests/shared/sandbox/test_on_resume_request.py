from types import SimpleNamespace
from typing import Any, Dict, Optional, cast
from unittest.mock import AsyncMock, Mock

import pytest

from e2b import AsyncSandbox, Sandbox
from e2b.exceptions import InvalidArgumentException
from e2b.api.client.api.sandboxes import post_v_2_sandboxes_sandbox_id_connect
from e2b.api.client.models import Sandbox as SandboxModel

SANDBOX_ID = "sbx-test"


def _connected_sandbox():
    return SimpleNamespace(
        status_code=200,
        parsed=SandboxModel(
            client_id="client-id",
            envd_version="0.2.4",
            sandbox_id=SANDBOX_ID,
            template_id="template-id",
        ),
    )


def _sync_request_body(
    monkeypatch, api_key: str, _positional: tuple = (), **kwargs
) -> Dict[str, Any]:
    request = Mock(return_value=_connected_sandbox())
    monkeypatch.setattr(post_v_2_sandboxes_sandbox_id_connect, "sync_detailed", request)

    Sandbox.connect(SANDBOX_ID, *_positional, api_key=api_key, **kwargs)

    return request.call_args.kwargs["body"].to_dict()


async def _async_request_body(
    monkeypatch, api_key: str, _positional: tuple = (), **kwargs
) -> Dict[str, Any]:
    request = AsyncMock(return_value=_connected_sandbox())
    monkeypatch.setattr(
        post_v_2_sandboxes_sandbox_id_connect, "asyncio_detailed", request
    )

    await AsyncSandbox.connect(SANDBOX_ID, *_positional, api_key=api_key, **kwargs)

    return request.call_args.kwargs["body"].to_dict()


# `None` expects memory to be absent from the payload: "restore" is the API's
# own default, so it travels as an omitted field rather than memory: True.
MEMORY_CASES = [
    pytest.param({}, None, id="default"),
    pytest.param({"on_resume": "restore"}, None, id="explicit-restore"),
    pytest.param({"on_resume": "reboot"}, False, id="reboot"),
    # A nullish value is not a choice, so it travels as an omitted field.
    pytest.param(cast(Any, {"on_resume": None}), None, id="none-is-absent"),
]

# The option is resolved into a boolean before the request is built, so the API
# never sees it and cannot reject a typo. Falling back to a restore would
# silently skip the reboot the caller asked for.
UNRECOGNIZED = ["Reboot", "REBOOT", "reboot\n", " reboot", "rebooted", False, 0]


@pytest.mark.parametrize("kwargs, memory", MEMORY_CASES)
def test_connect_sends_memory_only_for_reboot(
    monkeypatch, test_api_key, kwargs, memory: Optional[bool]
):
    body = _sync_request_body(monkeypatch, test_api_key, **kwargs)

    if memory is None:
        assert "memory" not in body
    else:
        assert body["memory"] is memory


@pytest.mark.parametrize("kwargs, memory", MEMORY_CASES)
async def test_async_connect_sends_memory_only_for_reboot(
    monkeypatch, test_api_key, kwargs, memory: Optional[bool]
):
    body = await _async_request_body(monkeypatch, test_api_key, **kwargs)

    if memory is None:
        assert "memory" not in body
    else:
        assert body["memory"] is memory


def test_instance_connect_carries_on_resume(monkeypatch, test_api_key):
    request = Mock(return_value=_connected_sandbox())
    monkeypatch.setattr(post_v_2_sandboxes_sandbox_id_connect, "sync_detailed", request)

    sandbox = Sandbox.connect(SANDBOX_ID, api_key=test_api_key)

    sandbox.connect(on_resume="reboot")
    assert request.call_args.kwargs["body"].to_dict()["memory"] is False

    sandbox.connect()
    assert "memory" not in request.call_args.kwargs["body"].to_dict()


async def test_async_instance_connect_carries_on_resume(monkeypatch, test_api_key):
    request = AsyncMock(return_value=_connected_sandbox())
    monkeypatch.setattr(
        post_v_2_sandboxes_sandbox_id_connect, "asyncio_detailed", request
    )

    sandbox = await AsyncSandbox.connect(SANDBOX_ID, api_key=test_api_key)

    await sandbox.connect(on_resume="reboot")
    assert request.call_args.kwargs["body"].to_dict()["memory"] is False

    await sandbox.connect()
    assert "memory" not in request.call_args.kwargs["body"].to_dict()


# An optional parameter must not extend the positional chain, or
# `connect(sandbox_id, 300, logger, "reboot")` becomes a valid call.
def test_connect_rejects_on_resume_passed_positionally(monkeypatch, test_api_key):
    request = Mock(return_value=_connected_sandbox())
    monkeypatch.setattr(post_v_2_sandboxes_sandbox_id_connect, "sync_detailed", request)

    with pytest.raises(TypeError):
        cast(Any, Sandbox.connect)(
            SANDBOX_ID, 300, None, "reboot", api_key=test_api_key
        )

    request.assert_not_called()


async def test_async_connect_rejects_on_resume_passed_positionally(
    monkeypatch, test_api_key
):
    request = AsyncMock(return_value=_connected_sandbox())
    monkeypatch.setattr(
        post_v_2_sandboxes_sandbox_id_connect, "asyncio_detailed", request
    )

    with pytest.raises(TypeError):
        await cast(Any, AsyncSandbox.connect)(
            SANDBOX_ID, 300, None, "reboot", api_key=test_api_key
        )

    request.assert_not_called()


def test_connect_keeps_timeout_and_logger_positional(monkeypatch, test_api_key):
    body = _sync_request_body(
        monkeypatch, test_api_key, on_resume="reboot", _positional=(300, None)
    )

    assert body["timeout"] == 300
    assert body["memory"] is False


async def test_async_connect_keeps_timeout_and_logger_positional(
    monkeypatch, test_api_key
):
    body = await _async_request_body(
        monkeypatch, test_api_key, on_resume="reboot", _positional=(300, None)
    )

    assert body["timeout"] == 300
    assert body["memory"] is False


def test_instance_connect_takes_on_resume_only_by_keyword(monkeypatch, test_api_key):
    request = Mock(return_value=_connected_sandbox())
    monkeypatch.setattr(post_v_2_sandboxes_sandbox_id_connect, "sync_detailed", request)
    sandbox = Sandbox.connect(SANDBOX_ID, api_key=test_api_key)
    request.reset_mock()

    with pytest.raises(TypeError):
        cast(Any, sandbox.connect)(300, "reboot")
    request.assert_not_called()

    sandbox.connect(300, on_resume="reboot")
    body = request.call_args.kwargs["body"].to_dict()
    assert body["timeout"] == 300
    assert body["memory"] is False


async def test_async_instance_connect_takes_on_resume_only_by_keyword(
    monkeypatch, test_api_key
):
    request = AsyncMock(return_value=_connected_sandbox())
    monkeypatch.setattr(
        post_v_2_sandboxes_sandbox_id_connect, "asyncio_detailed", request
    )
    sandbox = await AsyncSandbox.connect(SANDBOX_ID, api_key=test_api_key)
    request.reset_mock()

    with pytest.raises(TypeError):
        await cast(Any, sandbox.connect)(300, "reboot")
    request.assert_not_called()

    await sandbox.connect(300, on_resume="reboot")
    body = request.call_args.kwargs["body"].to_dict()
    assert body["timeout"] == 300
    assert body["memory"] is False


@pytest.mark.parametrize("value", UNRECOGNIZED)
def test_connect_rejects_an_unrecognized_on_resume(monkeypatch, test_api_key, value):
    request = Mock(return_value=_connected_sandbox())
    monkeypatch.setattr(post_v_2_sandboxes_sandbox_id_connect, "sync_detailed", request)

    with pytest.raises(InvalidArgumentException):
        Sandbox.connect(SANDBOX_ID, api_key=test_api_key, on_resume=cast(Any, value))

    request.assert_not_called()


@pytest.mark.parametrize("value", UNRECOGNIZED)
async def test_async_connect_rejects_an_unrecognized_on_resume(
    monkeypatch, test_api_key, value
):
    request = AsyncMock(return_value=_connected_sandbox())
    monkeypatch.setattr(
        post_v_2_sandboxes_sandbox_id_connect, "asyncio_detailed", request
    )

    with pytest.raises(InvalidArgumentException):
        await AsyncSandbox.connect(
            SANDBOX_ID, api_key=test_api_key, on_resume=cast(Any, value)
        )

    request.assert_not_called()


OBJECT_CASES = [
    pytest.param({"memory_mb": 2048}, {"memoryMB": 2048}, id="memory-only"),
    pytest.param(
        {"action": "reboot", "memory_mb": 4096, "cpu_count": 4},
        {"memory": False, "memoryMB": 4096, "cpuCount": 4},
        id="reboot-with-sizes",
    ),
    pytest.param({"cpu_count": 2}, {"cpuCount": 2}, id="cpu-only"),
    pytest.param({"action": "restore"}, {}, id="restore-object"),
    pytest.param({}, {}, id="empty-object"),
]

RESUME_KEYS = ("memory", "memoryMB", "cpuCount", "onResume")


def _resume_fields(body: Dict[str, Any]) -> Dict[str, Any]:
    return {k: body[k] for k in RESUME_KEYS if k in body}


@pytest.mark.parametrize("on_resume, expected", OBJECT_CASES)
def test_on_resume_object_maps_to_flat_fields(
    monkeypatch, test_api_key, on_resume, expected
):
    body = _sync_request_body(monkeypatch, test_api_key, on_resume=on_resume)

    assert _resume_fields(body) == expected


@pytest.mark.parametrize("on_resume, expected", OBJECT_CASES)
async def test_async_on_resume_object_maps_to_flat_fields(
    monkeypatch, test_api_key, on_resume, expected
):
    body = await _async_request_body(monkeypatch, test_api_key, on_resume=on_resume)

    assert _resume_fields(body) == expected


def test_reboot_string_sends_only_memory_false(monkeypatch, test_api_key):
    body = _sync_request_body(monkeypatch, test_api_key, on_resume="reboot")

    assert _resume_fields(body) == {"memory": False}


INVALID_OBJECTS = [
    pytest.param({"action": "Reboot"}, id="bad-action"),
    pytest.param({"memory_mb": "4096"}, id="memory-str"),
    pytest.param({"memory_mb": 0}, id="memory-zero"),
    pytest.param({"memory_mb": True}, id="memory-bool"),
    pytest.param({"cpu_count": -1}, id="cpu-negative"),
    pytest.param({"cpu_count": 2.5}, id="cpu-float"),
    pytest.param({"memoryMB": 4096}, id="camelcase-key"),
    pytest.param(["reboot"], id="list"),
]


@pytest.mark.parametrize("on_resume", INVALID_OBJECTS)
def test_invalid_on_resume_object_is_rejected(monkeypatch, test_api_key, on_resume):
    request = Mock(return_value=_connected_sandbox())
    monkeypatch.setattr(post_v_2_sandboxes_sandbox_id_connect, "sync_detailed", request)

    with pytest.raises(InvalidArgumentException):
        Sandbox.connect(SANDBOX_ID, api_key=test_api_key, on_resume=on_resume)

    request.assert_not_called()


@pytest.mark.parametrize("on_resume", INVALID_OBJECTS)
async def test_async_invalid_on_resume_object_is_rejected(
    monkeypatch, test_api_key, on_resume
):
    request = AsyncMock(return_value=_connected_sandbox())
    monkeypatch.setattr(
        post_v_2_sandboxes_sandbox_id_connect, "asyncio_detailed", request
    )

    with pytest.raises(InvalidArgumentException):
        await AsyncSandbox.connect(
            SANDBOX_ID, api_key=test_api_key, on_resume=on_resume
        )

    request.assert_not_called()
