import pytest

from control_plane_mock import CREATED_SANDBOX, mock_control_plane
from e2b import AsyncSandbox, Sandbox
from e2b.api.fern.types import SandboxNetworkConfig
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


def _mock_create(monkeypatch):
    return mock_control_plane(
        monkeypatch,
        lambda request: (201, {**CREATED_SANDBOX, "envdVersion": "0.12.0"}),
    )


@pytest.mark.parametrize("network, expected", NETWORK_CASES)
def test_create_localhost_ports_payload(monkeypatch, test_api_key, network, expected):
    mock = _mock_create(monkeypatch)

    Sandbox.create(api_key=test_api_key, network=network)

    body = mock.body("/v2/sandboxes")
    if expected is None:
        assert "network" not in body
    else:
        assert body["network"] == expected


@pytest.mark.parametrize("network, expected", NETWORK_CASES)
async def test_async_create_localhost_ports_payload(
    monkeypatch, test_api_key, network, expected
):
    mock = _mock_create(monkeypatch)

    await AsyncSandbox.create(api_key=test_api_key, network=network)

    body = mock.body("/v2/sandboxes")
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
    info = from_client_network_config(SandboxNetworkConfig.model_validate(payload))

    assert info == expected
