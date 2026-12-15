from typing import Any, Dict, cast

import pytest

from control_plane_mock import SANDBOX_ID, mock_control_plane
from e2b import (
    Sandbox,
    SandboxEgressProxyTLSOpts,
    SandboxNetworkOpts,
    SandboxNetworkUpdate,
)
from e2b.api.fern.types import SandboxNetworkConfig
from e2b.exceptions import InvalidArgumentException
from e2b.sandbox.sandbox_api import (
    build_network_config,
    build_network_update_body,
    from_client_network_config,
)


def _create_network(monkeypatch, api_key: str, network: Any) -> Dict[str, Any]:
    """The ``network`` field of the create request, ``{}`` when it is omitted."""
    mock = mock_control_plane(monkeypatch)
    Sandbox.create(api_key=api_key, network=network)
    return mock.body("/v2/sandboxes").get("network", {})


def _update_body(monkeypatch, api_key: str, network: Any) -> Dict[str, Any]:
    mock = mock_control_plane(monkeypatch)
    Sandbox.update_network(SANDBOX_ID, network, api_key=api_key)
    return mock.body(f"/sandboxes/{SANDBOX_ID}/network")


def test_create_sends_the_egress_proxy(monkeypatch, test_api_key):
    network: SandboxNetworkOpts = {
        "egress_proxy": {
            "address": "proxy.example.com:1080",
            "username": "proxy-user",
            "password": "proxy-password",
        },
    }

    wire = _create_network(monkeypatch, test_api_key, network)
    assert wire["egressProxy"] == {
        "address": "proxy.example.com:1080",
        "username": "proxy-user",
        "password": "proxy-password",
    }


def test_create_sends_an_address_only_egress_proxy(monkeypatch, test_api_key):
    wire = _create_network(
        monkeypatch,
        test_api_key,
        {"egress_proxy": {"address": "proxy.example.com:1080"}},
    )
    assert wire["egressProxy"] == {"address": "proxy.example.com:1080"}


def test_create_sends_egress_proxy_tls_options(monkeypatch, test_api_key):
    tls: SandboxEgressProxyTLSOpts = {
        "server_name": "proxy.example.com",
        "ca_cert": "-----BEGIN CERTIFICATE-----",
    }
    wire = _create_network(
        monkeypatch,
        test_api_key,
        {"egress_proxy": {"address": "proxy.example.com:1080", "tls": tls}},
    )

    assert wire["egressProxy"] == {
        "address": "proxy.example.com:1080",
        "tls": {
            "enabled": True,
            "serverName": "proxy.example.com",
            "caCert": "-----BEGIN CERTIFICATE-----",
        },
    }


@pytest.mark.parametrize(
    ("tls", "wire_tls"),
    [
        pytest.param(True, {"enabled": True}, id="true"),
        pytest.param({}, {"enabled": True}, id="empty-options"),
    ],
)
def test_create_sends_tls_settings(monkeypatch, test_api_key, tls, wire_tls):
    wire = _create_network(
        monkeypatch,
        test_api_key,
        {"egress_proxy": {"address": "proxy.example.com:1080", "tls": tls}},
    )

    assert wire["egressProxy"] == {
        "address": "proxy.example.com:1080",
        "tls": wire_tls,
    }


def test_create_omits_none_tls_options_and_strips_unknown_keys(
    monkeypatch, test_api_key
):
    network = cast(
        Any,
        {
            "egress_proxy": {
                "address": "proxy.example.com:1080",
                "tls": {
                    "server_name": None,
                    "ca_cert": None,
                    "protocol": "tls",
                },
            },
        },
    )

    wire = _create_network(monkeypatch, test_api_key, network)

    assert wire["egressProxy"] == {
        "address": "proxy.example.com:1080",
        "tls": {"enabled": True},
    }


@pytest.mark.parametrize(
    "tls",
    [
        pytest.param(False, id="false"),
        pytest.param(None, id="none"),
    ],
)
def test_create_omits_false_or_none_tls_options(monkeypatch, test_api_key, tls):
    wire = _create_network(
        monkeypatch,
        test_api_key,
        {"egress_proxy": {"address": "proxy.example.com:1080", "tls": tls}},
    )

    assert "tls" not in wire["egressProxy"]


def test_create_combines_the_egress_proxy_with_allow_and_deny_lists(
    monkeypatch, test_api_key
):
    network: SandboxNetworkOpts = {
        "allow_out": ["api.example.com"],
        "deny_out": lambda ctx: [ctx.all_traffic],
        "egress_proxy": {"address": "proxy.example.com:1080"},
    }

    wire = _create_network(monkeypatch, test_api_key, network)
    assert wire["allowOut"] == ["api.example.com"]
    assert wire["denyOut"] == ["0.0.0.0/0"]
    assert wire["egressProxy"] == {"address": "proxy.example.com:1080"}


@pytest.mark.parametrize(
    "network",
    [
        pytest.param({"allow_out": ["api.example.com"]}, id="omitted"),
        # Untyped callers spell "no proxy" as None; the JS SDK treats an
        # explicit null the same way.
        pytest.param({"egress_proxy": None}, id="none"),
    ],
)
def test_create_omits_the_egress_proxy(monkeypatch, test_api_key, network):
    wire = _create_network(monkeypatch, test_api_key, network)
    assert "egressProxy" not in wire


@pytest.mark.parametrize(
    "egress_proxy",
    [
        # An empty dict is falsy but present — it must not silently disable
        # tunneling the way `or None` used to. Match JS: fail loudly.
        pytest.param({}, id="empty"),
        pytest.param({"username": "proxy-user"}, id="missing-address"),
        pytest.param({"address": 1080}, id="non-string-address"),
        pytest.param("proxy.example.com:1080", id="string"),
    ],
)
def test_create_rejects_a_malformed_egress_proxy(egress_proxy):
    with pytest.raises(InvalidArgumentException, match="egress_proxy"):
        build_network_config(cast(Any, {"egress_proxy": egress_proxy}))


@pytest.mark.parametrize(
    "tls",
    [
        pytest.param("tls", id="string"),
        pytest.param([], id="array"),
    ],
)
def test_create_rejects_malformed_egress_proxy_tls(tls):
    with pytest.raises(
        InvalidArgumentException,
        match="network egress_proxy tls must be a bool or a dict\\.",
    ):
        build_network_config(
            cast(
                Any,
                {
                    "egress_proxy": {
                        "address": "proxy.example.com:1080",
                        "tls": tls,
                    }
                },
            )
        )


@pytest.mark.parametrize(
    "tls",
    [
        pytest.param({"enabled": False}, id="enabled-false"),
        pytest.param({"enabled": True}, id="enabled-true"),
    ],
)
def test_create_rejects_egress_proxy_tls_enabled_key(tls):
    with pytest.raises(
        InvalidArgumentException,
        match="network egress_proxy tls takes no 'enabled'; pass tls=True or tls=False instead\\.",
    ):
        build_network_config(
            cast(
                Any,
                {
                    "egress_proxy": {
                        "address": "proxy.example.com:1080",
                        "tls": tls,
                    }
                },
            )
        )


def test_create_omits_none_credentials(monkeypatch, test_api_key):
    # Reading a credential out of an unset environment variable is how a caller
    # lands here, and it means the proxy takes no credentials — the API only
    # accepts a string.
    network = cast(
        Any,
        {
            "egress_proxy": {
                "address": "proxy.example.com:1080",
                "username": None,
                "password": None,
            },
        },
    )

    wire = _create_network(monkeypatch, test_api_key, network)
    assert wire["egressProxy"] == {"address": "proxy.example.com:1080"}


def test_create_strips_unknown_egress_proxy_keys(monkeypatch, test_api_key):
    # An untyped caller can copy an extra key out of a config file; the API
    # rejects unknown properties.
    network = cast(
        Any,
        {
            "egress_proxy": {
                "address": "proxy.example.com:1080",
                "protocol": "socks5",
            },
        },
    )

    wire = _create_network(monkeypatch, test_api_key, network)
    assert wire["egressProxy"] == {"address": "proxy.example.com:1080"}


def test_update_sets_the_egress_proxy(monkeypatch, test_api_key):
    network: SandboxNetworkUpdate = {
        "allow_out": ["api.example.com"],
        "deny_out": lambda ctx: [ctx.all_traffic],
        "egress_proxy": {"address": "proxy.example.com:1080"},
    }

    assert _update_body(monkeypatch, test_api_key, network) == {
        "allowOut": ["api.example.com"],
        "denyOut": ["0.0.0.0/0"],
        "egressProxy": {"address": "proxy.example.com:1080"},
    }


def test_update_sends_egress_proxy_tls_options(monkeypatch, test_api_key):
    network: SandboxNetworkUpdate = {
        "egress_proxy": {
            "address": "proxy.example.com:1080",
            "tls": {
                "server_name": "proxy.example.com",
                "ca_cert": "-----BEGIN CERTIFICATE-----",
            },
        },
    }

    assert _update_body(monkeypatch, test_api_key, network) == {
        "egressProxy": {
            "address": "proxy.example.com:1080",
            "tls": {
                "enabled": True,
                "serverName": "proxy.example.com",
                "caCert": "-----BEGIN CERTIFICATE-----",
            },
        },
    }


def test_update_sends_true_tls_as_enabled(monkeypatch, test_api_key):
    network: SandboxNetworkUpdate = {
        "egress_proxy": {
            "address": "proxy.example.com:1080",
            "tls": True,
        },
    }

    assert _update_body(monkeypatch, test_api_key, network) == {
        "egressProxy": {
            "address": "proxy.example.com:1080",
            "tls": {"enabled": True},
        },
    }


@pytest.mark.parametrize(
    "tls",
    [
        pytest.param({"enabled": False}, id="enabled-false"),
        pytest.param({"enabled": True}, id="enabled-true"),
    ],
)
def test_update_rejects_egress_proxy_tls_enabled_key(tls):
    with pytest.raises(
        InvalidArgumentException,
        match="network egress_proxy tls takes no 'enabled'; pass tls=True or tls=False instead\\.",
    ):
        build_network_update_body(
            cast(
                Any,
                {
                    "egress_proxy": {
                        "address": "proxy.example.com:1080",
                        "tls": tls,
                    }
                },
            )
        )


@pytest.mark.parametrize(
    "tls",
    [
        pytest.param(False, id="false"),
        pytest.param(None, id="none"),
    ],
)
def test_update_omits_false_or_none_tls_options(monkeypatch, test_api_key, tls):
    network = cast(
        Any,
        {
            "egress_proxy": {
                "address": "proxy.example.com:1080",
                "tls": tls,
            },
        },
    )

    assert _update_body(monkeypatch, test_api_key, network) == {
        "egressProxy": {"address": "proxy.example.com:1080"},
    }


def test_update_without_the_egress_proxy_clears_it(monkeypatch, test_api_key):
    # The update replaces the whole configuration instead of merging into it, so
    # omitting the proxy stops tunneling rather than leaving it in place.
    assert _update_body(monkeypatch, test_api_key, {}) == {}


def test_get_info_reports_the_active_egress_proxy_without_the_password():
    info = from_client_network_config(
        SandboxNetworkConfig.model_validate(
            {
                "allowOut": ["api.example.com"],
                "egressProxy": {
                    "address": "proxy.example.com:1080",
                    "username": "proxy-user",
                    # SandboxEgressProxyInfo says the password is not there, so
                    # it must not be there even if a future API version starts
                    # echoing it back.
                    "password": "proxy-password",
                },
            }
        )
    )

    assert info is not None
    assert info["egress_proxy"] == {
        "address": "proxy.example.com:1080",
        "username": "proxy-user",
    }


def test_get_info_reports_egress_proxy_tls_without_the_ca_certificate():
    info = from_client_network_config(
        SandboxNetworkConfig.model_validate(
            {
                "egressProxy": {
                    "address": "proxy.example.com:1080",
                    "tls": {
                        "enabled": True,
                        "serverName": "proxy.example.com",
                        "caCert": "-----BEGIN CERTIFICATE-----",
                    },
                },
            }
        )
    )

    assert info is not None
    assert info["egress_proxy"] == {
        "address": "proxy.example.com:1080",
        "tls": {"server_name": "proxy.example.com"},
    }


def test_get_info_omits_egress_proxy_tls_when_disabled():
    info = from_client_network_config(
        SandboxNetworkConfig.model_validate(
            {
                "egressProxy": {
                    "address": "proxy.example.com:1080",
                    "tls": {"enabled": False, "serverName": "proxy.example.com"},
                },
            }
        )
    )

    assert info is not None
    assert info["egress_proxy"] == {"address": "proxy.example.com:1080"}


@pytest.mark.parametrize(
    "egress_proxy",
    [
        pytest.param({}, id="unset"),
        # The wire field is nullable; absence has to read the same either way.
        pytest.param({"egressProxy": None}, id="none"),
    ],
)
def test_get_info_reports_no_egress_proxy(egress_proxy):
    info = from_client_network_config(
        SandboxNetworkConfig.model_validate(
            {"allowOut": ["api.example.com"], **egress_proxy}
        )
    )

    assert info is not None
    assert "egress_proxy" not in info
