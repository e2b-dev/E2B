from e2b.api.http import to_builtins
from types import SimpleNamespace
from typing import Any, Dict
from unittest.mock import AsyncMock, Mock

from e2b.api.endpoints import post_v3_templates
from e2b.api.models import TemplateRequestResponseV3
from e2b.template_async.build_api import request_build as async_request_build
from e2b.template_sync.build_api import request_build as sync_request_build


def _build_response():
    return SimpleNamespace(
        status_code=200,
        parsed=TemplateRequestResponseV3(
            template_id="template-id",
            build_id="build-id",
            public=False,
            names=[],
            tags=[],
            aliases=[],
        ),
    )


def _sync_build_body(monkeypatch, **kwargs) -> Dict[str, Any]:
    request = Mock(return_value=_build_response())
    monkeypatch.setattr(post_v3_templates, "sync_detailed", request)

    sync_request_build(
        Mock(), name="test-template", tags=None, min_free_disk_mb=None, **kwargs
    )

    return to_builtins(request.call_args.kwargs["body"])


async def _async_build_body(monkeypatch, **kwargs) -> Dict[str, Any]:
    request = AsyncMock(return_value=_build_response())
    monkeypatch.setattr(post_v3_templates, "asyncio_detailed", request)

    await async_request_build(
        Mock(), name="test-template", tags=None, min_free_disk_mb=None, **kwargs
    )

    return to_builtins(request.call_args.kwargs["body"])


def test_build_omits_cpu_and_memory_when_unset(monkeypatch):
    body = _sync_build_body(monkeypatch, cpu_count=None, memory_mb=None)

    assert "cpuCount" not in body
    assert "memoryMB" not in body


def test_build_sends_explicit_cpu_and_memory(monkeypatch):
    body = _sync_build_body(monkeypatch, cpu_count=1, memory_mb=512)

    assert body["cpuCount"] == 1
    assert body["memoryMB"] == 512


async def test_async_build_omits_cpu_and_memory_when_unset(monkeypatch):
    body = await _async_build_body(monkeypatch, cpu_count=None, memory_mb=None)

    assert "cpuCount" not in body
    assert "memoryMB" not in body


async def test_async_build_sends_explicit_cpu_and_memory(monkeypatch):
    body = await _async_build_body(monkeypatch, cpu_count=1, memory_mb=512)

    assert body["cpuCount"] == 1
    assert body["memoryMB"] == 512


def test_build_omits_max_cpu_count_when_unset(monkeypatch):
    body = _sync_build_body(monkeypatch, cpu_count=2, memory_mb=None)

    assert "maxCpuCount" not in body


def test_build_sends_explicit_max_cpu_count(monkeypatch):
    body = _sync_build_body(monkeypatch, cpu_count=2, memory_mb=None, max_cpu_count=4)

    assert body["cpuCount"] == 2
    assert body["maxCpuCount"] == 4


async def test_async_build_sends_explicit_max_cpu_count(monkeypatch):
    body = await _async_build_body(
        monkeypatch, cpu_count=2, memory_mb=None, max_cpu_count=4
    )

    assert body["cpuCount"] == 2
    assert body["maxCpuCount"] == 4


def test_build_omits_max_memory_mb_when_unset(monkeypatch):
    body = _sync_build_body(monkeypatch, cpu_count=None, memory_mb=1024)

    assert "maxMemoryMB" not in body


def test_build_sends_explicit_max_memory_mb(monkeypatch):
    body = _sync_build_body(
        monkeypatch, cpu_count=None, memory_mb=1024, max_memory_mb=3072
    )

    assert body["memoryMB"] == 1024
    assert body["maxMemoryMB"] == 3072


async def test_async_build_sends_explicit_max_memory_mb(monkeypatch):
    body = await _async_build_body(
        monkeypatch, cpu_count=None, memory_mb=1024, max_memory_mb=3072
    )

    assert body["memoryMB"] == 1024
    assert body["maxMemoryMB"] == 3072
