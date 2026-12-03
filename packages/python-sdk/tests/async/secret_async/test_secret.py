import json
from datetime import datetime, timezone
from uuid import uuid4

import httpx
import pytest

import e2b.api.client_async as client_async
from e2b import AsyncSecret
from e2b.exceptions import InvalidArgumentException, SecretNotFoundException

# In-memory store for mock secrets, keyed by ID
_secrets: dict[str, dict] = {}
_requests: list[httpx.Request] = []


def _find_secret(selector: str):
    secret = _secrets.get(selector)
    if secret is not None:
        return secret
    return next((s for s in _secrets.values() if s["name"] == selector), None)


def _handle(request: httpx.Request) -> httpx.Response:
    _requests.append(request)
    parts = request.url.path.strip("/").split("/")
    now = datetime.now(timezone.utc).isoformat()

    if parts == ["secrets"] and request.method == "POST":
        body = json.loads(request.content)
        secret = {
            "secretID": f"sec_{uuid4()}",
            "name": body["name"].lower(),
            "currentVersion": 1,
            "metadata": body.get("metadata", {}),
            "createdAt": now,
            "updatedAt": now,
        }
        _secrets[secret["secretID"]] = secret
        return httpx.Response(201, json=secret)

    if parts == ["secrets"] and request.method == "GET":
        secrets = list(_secrets.values())
        page_size = int(request.url.params.get("limit", 100))
        start = int(request.url.params.get("nextToken", 0))
        headers = {}
        if start + page_size < len(secrets):
            headers["x-next-token"] = str(start + page_size)
        return httpx.Response(
            200, json=secrets[start : start + page_size], headers=headers
        )

    secret = _find_secret(parts[1])
    if secret is None:
        return httpx.Response(404, json={"code": 404, "message": "not found"})

    if request.method == "GET":
        return httpx.Response(200, json=secret)

    if request.method == "POST":
        body = json.loads(request.content)
        secret["currentVersion"] += 1
        if "metadata" in body:
            secret["metadata"] = body["metadata"]
        secret["updatedAt"] = now
        return httpx.Response(200, json=secret)

    del _secrets[secret["secretID"]]
    return httpx.Response(204)


@pytest.fixture(autouse=True)
def mock_secret_api(monkeypatch, test_api_key):
    monkeypatch.setenv("E2B_API_KEY", test_api_key)
    _secrets.clear()
    _requests.clear()
    monkeypatch.setattr(
        client_async, "get_transport", lambda config: httpx.MockTransport(_handle)
    )


async def test_requests_carry_api_key(test_api_key):
    await AsyncSecret.create("key", "value")

    assert _requests[0].headers["X-API-KEY"] == test_api_key


async def test_secret_path_is_percent_encoded():
    await AsyncSecret.exists("team/key")

    assert _requests[0].url.raw_path == b"/secrets/team%2Fkey"


async def test_create_without_metadata_omits_it():
    await AsyncSecret.create("key", "value")

    assert json.loads(_requests[0].content) == {"name": "key", "value": "value"}


async def test_create_secret():
    info = await AsyncSecret.create(
        "openai-api-key", "sk-test", metadata={"env": "test"}
    )

    assert info.secret_id.startswith("sec_")
    assert info.name == "openai-api-key"
    assert info.version == 1
    assert info.metadata == {"env": "test"}
    assert isinstance(info.created_at, datetime)
    assert isinstance(info.updated_at, datetime)
    assert not hasattr(info, "value")


async def test_update_secret():
    created = await AsyncSecret.create("rotating-key", "v1")
    updated = await AsyncSecret.update(created.secret_id, "v2")

    assert updated.secret_id == created.secret_id
    assert updated.version == 2


async def test_update_nonexistent_secret():
    with pytest.raises(SecretNotFoundException):
        await AsyncSecret.update("missing", "value")


async def test_get_secret_info():
    created = await AsyncSecret.create("lookup-key", "value")

    by_id = await AsyncSecret.get_info(created.secret_id)
    assert by_id.name == "lookup-key"

    by_name = await AsyncSecret.get_info("lookup-key")
    assert by_name.secret_id == created.secret_id


async def test_get_info_nonexistent_secret():
    with pytest.raises(SecretNotFoundException):
        await AsyncSecret.get_info("missing")


async def test_list_secrets_with_pagination():
    await AsyncSecret.create("key-a", "a")
    await AsyncSecret.create("key-b", "b")
    await AsyncSecret.create("key-c", "c")

    paginator = AsyncSecret.list(limit=2)
    first_page = await paginator.next_items()
    assert len(first_page) == 2
    assert paginator.has_next is True

    second_page = await paginator.next_items()
    assert len(second_page) == 1
    assert paginator.has_next is False


async def test_secret_exists():
    await AsyncSecret.create("present-key", "value")

    assert await AsyncSecret.exists("present-key") is True
    assert await AsyncSecret.exists("absent-key") is False


async def test_destroy_secret():
    created = await AsyncSecret.create("to-delete", "value")

    assert await AsyncSecret.destroy(created.secret_id) is True
    assert await AsyncSecret.exists(created.secret_id) is False


async def test_destroy_nonexistent_secret():
    assert await AsyncSecret.destroy("missing") is False


def test_fill():
    assert AsyncSecret.fill("openai-api-key") == "${e2b.secrets.openai-api-key}"


@pytest.mark.parametrize("name", ["", "{name", "name}", "name\n", "name\x00"])
def test_fill_invalid_name_raises(name):
    with pytest.raises(InvalidArgumentException):
        AsyncSecret.fill(name)
