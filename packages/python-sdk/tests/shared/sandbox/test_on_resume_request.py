import inspect
from typing import Any, Dict, Optional, cast

import pytest

from control_plane_mock import SANDBOX_ID, mock_control_plane
from e2b import AsyncSandbox, Sandbox
from e2b.exceptions import InvalidArgumentException
from e2b.sandbox_async.sandbox_api import SandboxApi as AsyncSandboxApi
from e2b.sandbox_sync.sandbox_api import SandboxApi as SyncSandboxApi

CONNECT_PATH = r"/v2/sandboxes/[^/]+/connect"


def _sync_request_body(monkeypatch, api_key: str, **kwargs) -> Dict[str, Any]:
    mock = mock_control_plane(monkeypatch)

    Sandbox.connect(SANDBOX_ID, api_key=api_key, **kwargs)

    return mock.bodies(CONNECT_PATH)[-1]


async def _async_request_body(monkeypatch, api_key: str, **kwargs) -> Dict[str, Any]:
    mock = mock_control_plane(monkeypatch)

    await AsyncSandbox.connect(SANDBOX_ID, api_key=api_key, **kwargs)

    return mock.bodies(CONNECT_PATH)[-1]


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
    mock = mock_control_plane(monkeypatch)

    sandbox = Sandbox.connect(SANDBOX_ID, api_key=test_api_key)

    sandbox.connect(on_resume="reboot")
    assert mock.bodies(CONNECT_PATH)[-1]["memory"] is False

    sandbox.connect()
    assert "memory" not in mock.bodies(CONNECT_PATH)[-1]


async def test_async_instance_connect_carries_on_resume(monkeypatch, test_api_key):
    mock = mock_control_plane(monkeypatch)

    sandbox = await AsyncSandbox.connect(SANDBOX_ID, api_key=test_api_key)

    await sandbox.connect(on_resume="reboot")
    assert mock.bodies(CONNECT_PATH)[-1]["memory"] is False

    await sandbox.connect()
    assert "memory" not in mock.bodies(CONNECT_PATH)[-1]


# `class_method_variant` wraps the instance method with `functools.wraps`, so
# `inspect.signature(Sandbox.connect)` resolves to `(self, timeout, *, on_resume)`
# and never sees the static-by-id chain.
KEYWORD_ONLY_FORMS = [
    pytest.param(Sandbox, "_cls_connect_sandbox", id="sync-by-id"),
    pytest.param(AsyncSandbox, "_cls_connect_sandbox", id="async-by-id"),
    pytest.param(SyncSandboxApi, "_cls_connect", id="sync-api"),
    pytest.param(AsyncSandboxApi, "_cls_connect", id="async-api"),
]


@pytest.mark.parametrize("owner, attr", KEYWORD_ONLY_FORMS)
def test_on_resume_is_keyword_only(owner, attr):
    # An optional parameter must not extend the positional chain, or
    # `connect(sandbox_id, 300, logger, "reboot")` becomes a valid call.
    signature = inspect.signature(getattr(owner, attr))

    assert signature.parameters["on_resume"].kind is inspect.Parameter.KEYWORD_ONLY
    for pre_existing in ("timeout", "logger"):
        assert (
            signature.parameters[pre_existing].kind
            is not inspect.Parameter.KEYWORD_ONLY
        )

    with pytest.raises(TypeError):
        signature.bind(SANDBOX_ID, 300, None, "reboot")

    assert signature.bind(SANDBOX_ID, on_resume="reboot").arguments["on_resume"] == (
        "reboot"
    )


@pytest.mark.parametrize("sandbox", [Sandbox, AsyncSandbox], ids=["sync", "async"])
def test_on_resume_is_keyword_only_on_the_instance_form(sandbox):
    signature = inspect.signature(sandbox.connect)

    assert signature.parameters["on_resume"].kind is inspect.Parameter.KEYWORD_ONLY
    assert signature.parameters["timeout"].kind is not inspect.Parameter.KEYWORD_ONLY


@pytest.mark.parametrize("value", UNRECOGNIZED)
def test_connect_rejects_an_unrecognized_on_resume(monkeypatch, test_api_key, value):
    mock = mock_control_plane(monkeypatch)

    with pytest.raises(InvalidArgumentException):
        Sandbox.connect(SANDBOX_ID, api_key=test_api_key, on_resume=cast(Any, value))

    assert mock.requests == []


@pytest.mark.parametrize("value", UNRECOGNIZED)
async def test_async_connect_rejects_an_unrecognized_on_resume(
    monkeypatch, test_api_key, value
):
    mock = mock_control_plane(monkeypatch)

    with pytest.raises(InvalidArgumentException):
        await AsyncSandbox.connect(
            SANDBOX_ID, api_key=test_api_key, on_resume=cast(Any, value)
        )

    assert mock.requests == []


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
    mock = mock_control_plane(monkeypatch)

    with pytest.raises(InvalidArgumentException):
        Sandbox.connect(SANDBOX_ID, api_key=test_api_key, on_resume=on_resume)

    assert mock.requests == []


@pytest.mark.parametrize("on_resume", INVALID_OBJECTS)
async def test_async_invalid_on_resume_object_is_rejected(
    monkeypatch, test_api_key, on_resume
):
    mock = mock_control_plane(monkeypatch)

    with pytest.raises(InvalidArgumentException):
        await AsyncSandbox.connect(
            SANDBOX_ID, api_key=test_api_key, on_resume=on_resume
        )

    assert mock.requests == []
