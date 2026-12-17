"""Empty-body and ``Error``-model API responses must raise typed exceptions.

The volume, secret, and sandbox APIs previously raised a bare ``Exception``
when the server returned a 2xx response with no body (``parsed is None``) or
with an ``Error`` model. That defeated ``except VolumeException`` /
``except SecretException`` / ``except SandboxException`` — the documented way
to catch these failures — and diverged from the JS SDK, which always routes
these paths through a typed error. These tests pin the typed behavior so the
regression cannot return.
"""

from http import HTTPStatus

import pytest

from e2b.api.client.models import Error
from e2b.api.client.types import Response
from e2b.exceptions import (
    SandboxException,
    SecretException,
    VolumeException,
)
import e2b.api.client.api.sandboxes.get_sandboxes_sandbox_id as get_sandbox_mod
import e2b.api.client.api.secrets.post_secrets as post_secret_mod
import e2b.api.client.api.volumes.post_volumes as post_volumes_mod


def _empty_body(status: int = 200) -> Response:
    return Response(
        status_code=HTTPStatus(status), content=b"", headers={}, parsed=None
    )


def _error_body(message: str = "boom", status: int = 200) -> Response:
    return Response(
        status_code=HTTPStatus(status),
        content=b"",
        headers={},
        parsed=Error(code=1, message=message),
    )


@pytest.fixture(autouse=True)
def _api_key(monkeypatch, test_api_key):
    monkeypatch.setenv("E2B_API_KEY", test_api_key)


# --------------------------------------------------------------------------- #
# Volume
# --------------------------------------------------------------------------- #
def test_sync_volume_create_empty_body_raises_volume_exception(monkeypatch):
    from e2b.volume.volume_sync import Volume

    monkeypatch.setattr(post_volumes_mod, "sync_detailed", lambda **_: _empty_body())
    with pytest.raises(VolumeException, match="Body of the request is None"):
        Volume.create("v")


def test_sync_volume_create_error_model_raises_volume_exception(monkeypatch):
    from e2b.volume.volume_sync import Volume

    monkeypatch.setattr(
        post_volumes_mod, "sync_detailed", lambda **_: _error_body("nope")
    )
    with pytest.raises(VolumeException, match="nope: Request failed"):
        Volume.create("v")


async def test_async_volume_create_empty_body_raises_volume_exception(monkeypatch):
    from e2b.volume.volume_async import AsyncVolume

    async def _fake(**_):
        return _empty_body()

    monkeypatch.setattr(post_volumes_mod, "asyncio_detailed", _fake)
    with pytest.raises(VolumeException, match="Body of the request is None"):
        await AsyncVolume.create("v")


async def test_async_volume_create_error_model_raises_volume_exception(monkeypatch):
    from e2b.volume.volume_async import AsyncVolume

    async def _fake(**_):
        return _error_body("nope")

    monkeypatch.setattr(post_volumes_mod, "asyncio_detailed", _fake)
    with pytest.raises(VolumeException, match="nope: Request failed"):
        await AsyncVolume.create("v")


# --------------------------------------------------------------------------- #
# Secret
# --------------------------------------------------------------------------- #
def test_sync_secret_create_empty_body_raises_secret_exception(monkeypatch):
    from e2b.secret.secret_sync import Secret

    monkeypatch.setattr(post_secret_mod, "sync_detailed", lambda **_: _empty_body(201))
    with pytest.raises(SecretException, match="Body of the request is None"):
        Secret.create(name="s", value="x")


async def test_async_secret_create_empty_body_raises_secret_exception(monkeypatch):
    from e2b.secret.secret_async import AsyncSecret

    async def _fake(**_):
        return _empty_body(201)

    monkeypatch.setattr(post_secret_mod, "asyncio_detailed", _fake)
    with pytest.raises(SecretException, match="Body of the request is None"):
        await AsyncSecret.create(name="s", value="x")


# --------------------------------------------------------------------------- #
# Sandbox.getInfo
# --------------------------------------------------------------------------- #
def test_sync_sandbox_get_info_empty_body_raises_sandbox_exception(monkeypatch):
    from e2b.sandbox_sync.sandbox_api import SandboxApi

    monkeypatch.setattr(get_sandbox_mod, "sync_detailed", lambda *a, **k: _empty_body())
    with pytest.raises(SandboxException, match="Body of the request is None"):
        SandboxApi._cls_get_info("sbx_test")


async def test_async_sandbox_get_info_empty_body_raises_sandbox_exception(monkeypatch):
    from e2b.sandbox_async.sandbox_api import SandboxApi

    async def _fake(*a, **k):
        return _empty_body()

    monkeypatch.setattr(get_sandbox_mod, "asyncio_detailed", _fake)
    with pytest.raises(SandboxException, match="Body of the request is None"):
        await SandboxApi._cls_get_info("sbx_test")
