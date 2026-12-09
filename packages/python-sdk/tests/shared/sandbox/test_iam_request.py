from typing import Any, Dict, cast

import pytest

from control_plane_mock import mock_control_plane
from e2b import AsyncSandbox, Sandbox, Secret
from e2b.exceptions import InvalidArgumentException

AWS_TOKEN_BODY = {
    "tokens": {
        "aws": {"audience": "sts.amazonaws.com", "tokenType": "JWT-SVID"},
    },
}


def _sync_create_body(monkeypatch, api_key: str, iam) -> Dict[str, Any]:
    mock = mock_control_plane(monkeypatch)

    Sandbox.create(api_key=api_key, iam=iam)

    return mock.body("/v2/sandboxes")


IAM_TOKENS = [
    pytest.param(
        {"audience": "sts.amazonaws.com", "token_type": "JWT-SVID"}, id="dict"
    ),
    pytest.param(
        Secret.iam_token(audience="sts.amazonaws.com", token_type="JWT-SVID"),
        id="secret-iam-token",
    ),
]


@pytest.mark.parametrize("token", IAM_TOKENS)
def test_create_sends_iam_tokens(monkeypatch, test_api_key, token):
    body = _sync_create_body(monkeypatch, test_api_key, {"tokens": {"aws": token}})

    assert body["iam"] == AWS_TOKEN_BODY


@pytest.mark.parametrize("token", IAM_TOKENS)
async def test_async_create_sends_iam_tokens(monkeypatch, test_api_key, token):
    mock = mock_control_plane(monkeypatch)

    await AsyncSandbox.create(api_key=test_api_key, iam={"tokens": {"aws": token}})

    assert mock.body("/v2/sandboxes")["iam"] == AWS_TOKEN_BODY


EMPTY_IAM_CONFIGS = [
    pytest.param(None, id="not-provided"),
    pytest.param({}, id="empty"),
    pytest.param({"tokens": {}}, id="empty-tokens"),
]

MALFORMED_IAM_TOKENS = [
    # The wire-format casing a user might copy from the JS example or a
    # serialized payload must fail with an actionable error, not a KeyError.
    pytest.param(
        {"audience": "sts.amazonaws.com", "tokenType": "JWT-SVID"},
        id="camel-case-token-type",
    ),
    pytest.param(None, id="none"),
    # Non-string values must be rejected too, not serialized as null.
    pytest.param({"audience": None, "token_type": "JWT-SVID"}, id="none-audience"),
]


@pytest.mark.parametrize("iam", EMPTY_IAM_CONFIGS)
def test_create_omits_an_empty_iam_config(monkeypatch, test_api_key, iam):
    body = _sync_create_body(monkeypatch, test_api_key, iam)

    assert "iam" not in body


@pytest.mark.parametrize("iam", EMPTY_IAM_CONFIGS)
async def test_async_create_omits_an_empty_iam_config(monkeypatch, test_api_key, iam):
    mock = mock_control_plane(monkeypatch)

    await AsyncSandbox.create(api_key=test_api_key, iam=iam)

    assert "iam" not in mock.body("/v2/sandboxes")


@pytest.mark.parametrize("token", MALFORMED_IAM_TOKENS)
def test_create_rejects_a_malformed_iam_token(monkeypatch, test_api_key, token):
    mock = mock_control_plane(monkeypatch)

    with pytest.raises(InvalidArgumentException, match="token_type"):
        Sandbox.create(api_key=test_api_key, iam=cast(Any, {"tokens": {"aws": token}}))

    assert mock.requests == []


@pytest.mark.parametrize("token", MALFORMED_IAM_TOKENS)
async def test_async_create_rejects_a_malformed_iam_token(
    monkeypatch, test_api_key, token
):
    mock = mock_control_plane(monkeypatch)

    with pytest.raises(InvalidArgumentException, match="token_type"):
        await AsyncSandbox.create(
            api_key=test_api_key, iam=cast(Any, {"tokens": {"aws": token}})
        )

    assert mock.requests == []
