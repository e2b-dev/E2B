import pytest

from control_plane_mock import CREATED_SANDBOX, mock_control_plane
from e2b import AsyncSandbox, Sandbox
from e2b.api.fern.types import SandboxNetworkConfig
from e2b.sandbox.sandbox_api import from_client_network_config


NETWORK_CASES = [
    pytest.param(None, None, id="omitted"),
    pytest.param({}, None, id="empty"),
    pytest.param({"allow_out": ["1.1.1.1"]}, {"allowOut": ["1.1.1.1"]}, id="egress"),
    pytest.param(
        {"allow_public_traffic": True}, {"allowPublicTraffic": True}, id="public"
    ),
    pytest.param(
        {"allow_public_traffic": False}, {"allowPublicTraffic": False}, id="private"
    ),
]


def _mock_create(monkeypatch):
    return mock_control_plane(
        monkeypatch,
        lambda request: (201, {**CREATED_SANDBOX, "envdVersion": "0.2.4"}),
    )


@pytest.mark.parametrize("network, expected", NETWORK_CASES)
def test_create_network_payload(monkeypatch, test_api_key, network, expected):
    mock = _mock_create(monkeypatch)

    Sandbox.create(api_key=test_api_key, network=network)

    body = mock.body("/v2/sandboxes")
    if expected is None:
        assert "network" not in body
    else:
        assert body["network"] == expected


@pytest.mark.parametrize("network, expected", NETWORK_CASES)
async def test_async_create_network_payload(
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
        ({"allowPublicTraffic": None}, {}),
        ({"allowPublicTraffic": True}, {"allow_public_traffic": True}),
        ({"allowPublicTraffic": False}, {"allow_public_traffic": False}),
    ],
)
def test_network_info_public_traffic(payload, expected):
    info = from_client_network_config(SandboxNetworkConfig.model_validate(payload))

    assert info == expected
