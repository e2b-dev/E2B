from typing import Any, Dict, Optional, cast

import pytest

from control_plane_mock import SANDBOX_ID, mock_control_plane
from e2b import Sandbox, SandboxIamOpts, SandboxNetworkOpts, Secret
from e2b.exceptions import InvalidArgumentException
from e2b.sandbox.sandbox_api import (
    build_iam_config,
    build_network_config,
    build_network_update_body,
)

AWS_IAM: SandboxIamOpts = {
    "tokens": {
        "aws": Secret.iam_token(audience="sts.amazonaws.com", token_type="JWT-SVID"),
    },
}


def _aws_iam():
    return build_iam_config(AWS_IAM)


def _create_network(
    monkeypatch,
    api_key: str,
    network: SandboxNetworkOpts,
    iam: Optional[SandboxIamOpts] = None,
) -> Dict[str, Any]:
    mock = mock_control_plane(monkeypatch)
    Sandbox.create(api_key=api_key, network=network, iam=iam)
    return mock.body("/v2/sandboxes")["network"]


def test_transform_callable_resolves_iam_token_placeholder(monkeypatch, test_api_key):
    network: SandboxNetworkOpts = {
        "allow_out": lambda ctx: list(ctx.rules.keys()),
        "rules": {
            "api.internal.example.com": [
                {
                    "transform": lambda ctx: {
                        "headers": {
                            "Authorization": f"Bearer {ctx.iam.tokens['aws']}",
                        },
                    },
                },
            ],
        },
    }

    wire = _create_network(monkeypatch, test_api_key, network, AWS_IAM)
    assert wire["allowOut"] == ["api.internal.example.com"]
    # The SDK never resolves the placeholder — the egress proxy substitutes a
    # freshly minted token per request.
    assert wire["rules"] == {
        "api.internal.example.com": [
            {
                "transform": {
                    "headers": {
                        "Authorization": "Bearer ${e2b.identity.tokens.aws}",
                    },
                },
            },
        ],
    }


def test_transform_callable_sees_every_registered_iam_token(monkeypatch, test_api_key):
    token = Secret.iam_token(audience="sts.amazonaws.com", token_type="JWT-SVID")
    iam: SandboxIamOpts = {"tokens": {"aws": token, "gcp": token}}

    network: SandboxNetworkOpts = {
        "rules": {
            "api.internal.example.com": [
                {
                    "transform": lambda ctx: {
                        "headers": {
                            "X-Tokens": ",".join(ctx.iam.tokens),
                            # Membership answers "is it registered?" without
                            # raising, so a callable can branch on it.
                            "X-Has-Aws": str("aws" in ctx.iam.tokens),
                            "X-Has-Gh": str("gh" in ctx.iam.tokens),
                            # Membership must agree with a lookup: a name that
                            # shadows a mapping member is not a token either.
                            "X-Has-Keys": str("keys" in ctx.iam.tokens),
                        },
                    },
                },
            ],
        },
    }

    wire = _create_network(monkeypatch, test_api_key, network, iam)
    assert wire["rules"] == {
        "api.internal.example.com": [
            {
                "transform": {
                    "headers": {
                        "X-Tokens": "aws,gcp",
                        "X-Has-Aws": "True",
                        "X-Has-Gh": "False",
                        "X-Has-Keys": "False",
                    },
                },
            },
        ],
    }


def test_static_transform_is_sent_unchanged(monkeypatch, test_api_key):
    network: SandboxNetworkOpts = {
        "rules": {
            "api.openai.com": [
                {"transform": {"headers": {"Authorization": "Bearer static"}}},
            ],
        },
    }

    wire = _create_network(monkeypatch, test_api_key, network)
    assert wire["rules"] == {
        "api.openai.com": [
            {"transform": {"headers": {"Authorization": "Bearer static"}}},
        ],
    }


def _typo_network(access) -> Any:
    return cast(
        Any,
        {
            "rules": {
                "api.internal.example.com": [
                    {
                        "transform": lambda ctx: {
                            "headers": {"Authorization": f"Bearer {access(ctx)}"},
                        },
                    },
                ],
            },
        },
    )


@pytest.mark.parametrize(
    "access",
    [
        # Every lookup form must reject an unregistered name — `.get()` returning
        # None would ship the literal header "Bearer None".
        pytest.param(lambda ctx: ctx.iam.tokens["awz"], id="getitem"),
        pytest.param(lambda ctx: ctx.iam.tokens.get("awz"), id="get"),
        # A name that shadows an object member is not a registered token either;
        # the JS SDK checks own keys only for the same reason.
        pytest.param(lambda ctx: ctx.iam.tokens["keys"], id="dunder-lookalike"),
    ],
)
def test_transform_callable_rejects_unregistered_iam_token(access):
    # The proxy never turns an unregistered name into a token, so a typo would
    # surface as a confusing auth failure at the destination.
    with pytest.raises(InvalidArgumentException, match="Registered tokens: 'aws'"):
        build_network_config(_typo_network(access), _aws_iam())

    # Same rule without any iam config at all.
    with pytest.raises(InvalidArgumentException, match="not registered"):
        build_network_config(_typo_network(access))


@pytest.mark.parametrize(
    "returned",
    [
        pytest.param(None, id="none"),
        pytest.param("headers", id="str"),
        pytest.param([{"headers": {}}], id="list"),
    ],
)
def test_transform_callable_returning_a_non_transform_is_rejected(returned):
    # Untyped callers can forget the return value or return the wrong shape; the
    # rule would otherwise be created without the headers it exists for.
    network = cast(
        Any,
        {
            "rules": {
                "api.internal.example.com": [{"transform": lambda ctx: returned}]
            },
        },
    )

    with pytest.raises(InvalidArgumentException, match="must return a transform dict"):
        build_network_config(network)


def test_async_transform_callable_is_rejected():
    async def transform(ctx):
        return {"headers": {"Authorization": "Bearer late"}}

    network = cast(
        Any,
        {"rules": {"api.internal.example.com": [{"transform": transform}]}},
    )

    with pytest.raises(InvalidArgumentException, match="must be synchronous"):
        build_network_config(network)


@pytest.mark.parametrize(
    "name",
    [
        pytest.param("a}b", id="closing-brace"),
        pytest.param("a{b", id="opening-brace"),
        pytest.param("aws}${e2b.identity.tokens.gcp", id="smuggled-placeholder"),
        pytest.param("a\nb", id="control-char"),
        pytest.param("", id="empty"),
    ],
)
def test_unusable_iam_token_names_are_rejected(name):
    # The proxy reads a placeholder up to its first "}", so a brace in the name
    # resolves a different token than the one referenced — "a}b" would mint "a"
    # and leave "b}" as literal text.
    with pytest.raises(InvalidArgumentException, match="is not usable"):
        build_iam_config(
            cast(Any, {"tokens": {name: {"audience": "a", "token_type": "JWT-SVID"}}})
        )

    # The update path takes any name from the callable, so it has to check again
    # at the point of interpolation.
    with pytest.raises(InvalidArgumentException, match="is not usable"):
        build_network_update_body(
            cast(
                Any,
                {
                    "rules": {
                        "api.internal.example.com": [
                            {
                                "transform": lambda ctx: {
                                    "headers": {"A": ctx.iam.tokens[name]}
                                }
                            },
                        ],
                    },
                },
            )
        )


def test_ordinary_iam_token_names_are_accepted(monkeypatch, test_api_key):
    iam: SandboxIamOpts = {
        "tokens": {
            "aws.prod-1_x": Secret.iam_token(
                audience="sts.amazonaws.com", token_type="JWT-SVID"
            ),
        },
    }

    wire = _create_network(
        monkeypatch,
        test_api_key,
        {
            "rules": {
                "api.internal.example.com": [
                    {
                        "transform": lambda ctx: {
                            "headers": {"A": ctx.iam.tokens["aws.prod-1_x"]},
                        },
                    },
                ],
            },
        },
        iam,
    )
    assert wire["rules"] == {
        "api.internal.example.com": [
            {"transform": {"headers": {"A": "${e2b.identity.tokens.aws.prod-1_x}"}}},
        ],
    }


def test_update_network_resolves_transform_callables_without_iam(
    monkeypatch, test_api_key
):
    # The update payload carries no iam config, so the sandbox's registered
    # token names are unknown client-side and any name resolves to its
    # placeholder.
    mock = mock_control_plane(monkeypatch)
    Sandbox.update_network(
        SANDBOX_ID,
        {
            "allow_out": lambda ctx: list(ctx.rules.keys()),
            "rules": {
                "api.internal.example.com": [
                    {
                        "transform": lambda ctx: {
                            "headers": {
                                "Authorization": f"Bearer {ctx.iam.tokens['aws']}",
                                "X-Also": f"{ctx.iam.tokens.get('gcp')}",
                            },
                        },
                    },
                ],
            },
        },
        api_key=test_api_key,
    )

    assert mock.body(f"/sandboxes/{SANDBOX_ID}/network") == {
        "allowOut": ["api.internal.example.com"],
        "rules": {
            "api.internal.example.com": [
                {
                    "transform": {
                        "headers": {
                            "Authorization": "Bearer ${e2b.identity.tokens.aws}",
                            "X-Also": "${e2b.identity.tokens.gcp}",
                        },
                    },
                },
            ],
        },
    }
