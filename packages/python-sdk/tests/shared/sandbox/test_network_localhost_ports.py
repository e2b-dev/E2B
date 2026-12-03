from e2b.api.http import to_builtins, convert
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

from e2b import AsyncSandbox, Sandbox
from e2b.api.endpoints import post_v2_sandboxes
from e2b.api.models import Sandbox as SandboxModel
from e2b.api.models import SandboxNetworkConfig
from e2b.sandbox.sandbox_api import from_client_network_config


NETWORK_CASES = [
    pytest.param({}, None, id="omitted"),
    pytest.param(
        {"expose_localhost_ports": True}, {"exposeLocalhostPorts": True}, id="exposed"
    ),
    pytest.param(
        {"expose_localhost_ports": False},
        {"exposeLocalhostPorts": False},
        id="hidden",
    ),
]


def _created_sandbox():
    return SimpleNamespace(
        status_code=200,
        parsed=SandboxModel(
            client_id="client-id",
            envd_version="0.12.0",
            sandbox_id="sbx-test",
            template_id="template-id",
        ),
    )


@pytest.mark.parametrize("network, expected", NETWORK_CASES)
def test_create_localhost_ports_payload(monkeypatch, test_api_key, network, expected):
    request = Mock(return_value=_created_sandbox())
    monkeypatch.setattr(post_v2_sandboxes, "sync_detailed", request)

    Sandbox.create(api_key=test_api_key, network=network)

    body = to_builtins(request.call_args.kwargs["body"])
    if expected is None:
        assert "network" not in body
    else:
        assert body["network"] == expected


@pytest.mark.parametrize("network, expected", NETWORK_CASES)
async def test_async_create_localhost_ports_payload(
    monkeypatch, test_api_key, network, expected
):
    request = AsyncMock(return_value=_created_sandbox())
    monkeypatch.setattr(post_v2_sandboxes, "asyncio_detailed", request)

    await AsyncSandbox.create(api_key=test_api_key, network=network)

    body = to_builtins(request.call_args.kwargs["body"])
    if expected is None:
        assert "network" not in body
    else:
        assert body["network"] == expected


@pytest.mark.parametrize(
    "payload, expected",
    [
        ({}, {}),
        ({"exposeLocalhostPorts": None}, {}),
        ({"exposeLocalhostPorts": True}, {"expose_localhost_ports": True}),
        ({"exposeLocalhostPorts": False}, {"expose_localhost_ports": False}),
    ],
)
def test_network_info_localhost_ports(payload, expected):
    info = from_client_network_config(convert(payload, SandboxNetworkConfig))

    assert info == expected
