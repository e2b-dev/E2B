from typing import cast

import pytest

from control_plane_mock import SANDBOX_ID, mock_control_plane
from e2b import Sandbox, SandboxNetworkOpts, SandboxNetworkUpdate
from e2b.api.fern.types import SandboxNetworkConfig
from e2b.sandbox.sandbox_api import (
    build_network_config,
    from_client_network_config,
)


def _create_wire_body(monkeypatch, api_key: str, network: SandboxNetworkOpts) -> dict:
    mock = mock_control_plane(monkeypatch)
    Sandbox.create(api_key=api_key, network=network)
    return mock.body("/v2/sandboxes")["network"]


def _update_wire_body(monkeypatch, api_key: str, network: SandboxNetworkUpdate) -> dict:
    mock = mock_control_plane(monkeypatch)
    Sandbox.update_network(SANDBOX_ID, network, api_key=api_key)
    return mock.body(f"/sandboxes/{SANDBOX_ID}/network")


@pytest.mark.parametrize(
    "dns_servers",
    [[], ["1.1.1.1"], ["1.1.1.1", "9.9.9.9"]],
)
def test_create_sends_dns_servers(monkeypatch, test_api_key, dns_servers):
    wire = _create_wire_body(
        monkeypatch,
        test_api_key,
        {
            "allow_out": ["api.example.com"],
            "deny_out": lambda ctx: [ctx.all_traffic],
            "dns_servers": dns_servers,
        },
    )

    assert wire["allowOut"] == ["api.example.com"]
    assert wire["denyOut"] == ["0.0.0.0/0"]
    assert wire["dnsServers"] == dns_servers


def test_create_omits_dns_servers_when_not_provided(monkeypatch, test_api_key):
    wire = _create_wire_body(
        monkeypatch, test_api_key, {"allow_out": ["api.example.com"]}
    )

    assert wire["allowOut"] == ["api.example.com"]
    assert "dnsServers" not in wire


def test_create_treats_none_as_not_set(monkeypatch, test_api_key):
    network = cast(
        SandboxNetworkOpts, {"allow_out": ["api.example.com"], "dns_servers": None}
    )
    wire = _create_wire_body(monkeypatch, test_api_key, network)

    assert wire["allowOut"] == ["api.example.com"]
    assert "dnsServers" not in wire


def test_create_leaves_out_an_empty_network_config():
    # Both create paths skip the network field when this is empty.
    assert not build_network_config({})


@pytest.mark.parametrize("dns_servers", [[], ["1.1.1.1"]])
def test_update_sends_dns_servers(monkeypatch, test_api_key, dns_servers):
    network: SandboxNetworkUpdate = {
        "allow_out": ["api.example.com"],
        "dns_servers": dns_servers,
    }

    assert _update_wire_body(monkeypatch, test_api_key, network) == {
        "allowOut": ["api.example.com"],
        "dnsServers": dns_servers,
    }


def test_update_omits_dns_servers_when_not_provided(monkeypatch, test_api_key):
    assert _update_wire_body(
        monkeypatch, test_api_key, {"allow_out": ["api.example.com"]}
    ) == {
        "allowOut": ["api.example.com"],
    }


def test_update_treats_none_as_not_set(monkeypatch, test_api_key):
    network = cast(
        SandboxNetworkUpdate, {"allow_out": ["api.example.com"], "dns_servers": None}
    )

    assert _update_wire_body(monkeypatch, test_api_key, network) == {
        "allowOut": ["api.example.com"],
    }


@pytest.mark.parametrize("dns_servers", [[], ["1.1.1.1"]])
def test_get_info_reports_dns_servers(dns_servers):
    info = from_client_network_config(
        SandboxNetworkConfig.model_validate(
            {"allowOut": ["api.example.com"], "dnsServers": dns_servers}
        )
    )

    assert info is not None
    assert info["dns_servers"] == dns_servers


def test_get_info_leaves_dns_servers_unset_when_the_api_omits_it():
    info = from_client_network_config(
        SandboxNetworkConfig.model_validate({"allowOut": ["api.example.com"]})
    )

    assert info is not None
    assert "dns_servers" not in info
