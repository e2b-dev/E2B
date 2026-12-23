"""The async template build uploads COPY files concurrently, not serially.

Mirrors the JS SDK's ``Promise.all`` over the per-instruction uploads. These
tests mock the network layer (``request_build``, ``get_file_upload_link``,
``upload_file``, ``trigger_build``) so they run without an API key and assert
the concurrency contract directly: uploads start together, logs fire per file,
a failed upload aborts the build (and never reaches ``trigger_build``), and
cached files are skipped alongside concurrent uploads.

The mocks patch the names as bound in ``e2b.template_async.main`` (which
imports them via ``from .build_api import ...``); ``_build`` resolves them as
module globals at call time, so the patches take effect.
"""

import asyncio
from types import SimpleNamespace
from typing import List
from unittest.mock import AsyncMock

import pytest

import e2b.template_async.main as template_main
from e2b import AsyncTemplate
from e2b.api.client.types import UNSET


def _file_info(*, present: bool = False, url: str = "https://s3.test/u"):
    return SimpleNamespace(url=url, present=present, headers=UNSET)


def _build_request_response():
    return SimpleNamespace(template_id="t-1", build_id="b-1", tags=[])


async def _mock_request_build(*args, **kwargs):
    return _build_request_response()


def _template_with_copies(file_context_path, n: int) -> AsyncTemplate:
    template = AsyncTemplate(file_context_path=file_context_path).from_base_image()
    for i in range(n):
        template = template.copy(f"file{i}.txt", f"/app/file{i}.txt", force_upload=True)
    return template


@pytest.fixture(autouse=True)
def _api_key(monkeypatch, test_api_key):
    monkeypatch.setenv("E2B_API_KEY", test_api_key)


def _patch_build_fns(monkeypatch, *, get_link, upload, trigger=None):
    """Patch the build helpers ``_build`` calls, returning the trigger mock."""
    trigger_mock = trigger if trigger is not None else AsyncMock(return_value=None)
    monkeypatch.setattr(template_main, "get_file_upload_link", get_link)
    monkeypatch.setattr(template_main, "upload_file", upload)
    monkeypatch.setattr(template_main, "request_build", _mock_request_build)
    monkeypatch.setattr(template_main, "trigger_build", trigger_mock)
    return trigger_mock


async def test_uploads_run_concurrently(tmp_path, monkeypatch):
    """Each upload must start without waiting for the previous one to finish."""
    for i in range(3):
        (tmp_path / f"file{i}.txt").write_text(f"content{i}")

    started: List[float] = []
    # Released only once every upload has announced itself started. A serial
    # loop could never have more than one upload blocked here at a time, so the
    # count proves concurrency without depending on wall-clock timing.
    gate = asyncio.Event()
    started_count = 0

    async def mock_get_file_upload_link(*args, **kwargs):
        return _file_info()

    async def mock_upload_file(*args, **kwargs):
        nonlocal started_count
        started.append(asyncio.get_event_loop().time())
        started_count += 1
        if started_count == 3:
            gate.set()
        await gate.wait()

    _patch_build_fns(
        monkeypatch, get_link=mock_get_file_upload_link, upload=mock_upload_file
    )

    template = _template_with_copies(tmp_path, 3)
    await AsyncTemplate._build(
        api_client=object(),
        template=template,
        name="test",
    )

    # All three uploads reached mock_upload_file before any of them returned —
    # impossible under a serial loop, where the second cannot start until the
    # first's `gate.wait()` resolves.
    assert len(started) == 3


async def test_on_build_logs_fires_for_each_uploaded_file(tmp_path, monkeypatch):
    """The per-file 'Uploaded' log fires once per COPY instruction."""
    for i in range(3):
        (tmp_path / f"file{i}.txt").write_text(f"content{i}")

    messages: List[str] = []

    async def mock_get_file_upload_link(*args, **kwargs):
        return _file_info()

    async def mock_upload_file(*args, **kwargs):
        return None

    _patch_build_fns(
        monkeypatch, get_link=mock_get_file_upload_link, upload=mock_upload_file
    )

    template = _template_with_copies(tmp_path, 3)
    await AsyncTemplate._build(
        api_client=object(),
        template=template,
        name="test",
        on_build_logs=lambda entry: messages.append(entry.message),
    )

    uploaded = [m for m in messages if m.startswith("Uploaded '")]
    assert len(uploaded) == 3
    assert "All file uploads completed" in messages


async def test_a_failed_upload_aborts_the_build(tmp_path, monkeypatch):
    """A failing upload propagates and never reaches trigger_build."""
    for i in range(2):
        (tmp_path / f"file{i}.txt").write_text(f"content{i}")

    class UploadFailed(Exception):
        pass

    async def mock_get_file_upload_link(*args, **kwargs):
        return _file_info()

    async def mock_upload_file(*args, **kwargs):
        raise UploadFailed("boom")

    trigger_mock = _patch_build_fns(
        monkeypatch, get_link=mock_get_file_upload_link, upload=mock_upload_file
    )

    template = _template_with_copies(tmp_path, 2)
    with pytest.raises(UploadFailed):
        await AsyncTemplate._build(
            api_client=object(),
            template=template,
            name="test",
        )

    # The build must not have started after a failed upload.
    assert trigger_mock.call_count == 0


async def test_cached_files_are_skipped_under_concurrency(tmp_path, monkeypatch):
    """The cached/skip branch completes normally when run concurrently.

    Every instruction takes the `else` branch (already present, no upload), so
    no `upload_file` runs. This guards that the skip path — which short-circuits
    before `upload_file` and so finishes immediately — does not deadlock or
    misbehave when gathered alongside itself.
    """
    for i in range(3):
        (tmp_path / f"file{i}.txt").write_text(f"content{i}")

    messages: List[str] = []
    upload_calls = 0

    async def mock_get_file_upload_link(
        api_client, template_id, files_hash, stack_trace
    ):
        return _file_info(present=True, url=None)

    async def mock_upload_file(*args, **kwargs):
        nonlocal upload_calls
        upload_calls += 1
        return None

    _patch_build_fns(
        monkeypatch, get_link=mock_get_file_upload_link, upload=mock_upload_file
    )

    template = _template_with_copies(tmp_path, 3)
    await AsyncTemplate._build(
        api_client=object(),
        template=template,
        name="test",
        on_build_logs=lambda entry: messages.append(entry.message),
    )

    skipping = [m for m in messages if m.startswith("Skipping upload of '")]
    assert len(skipping) == 3
    # Cached files must not trigger an upload.
    assert upload_calls == 0
    assert "All file uploads completed" in messages
