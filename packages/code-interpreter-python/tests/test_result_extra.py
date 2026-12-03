import json

import pytest

from e2b_code_interpreter.models import (
    Execution,
    Result,
    _parse_output,
    serialize_results,
)


def test_result_getitem_reads_extra_formats():
    result = Result(
        text="ok",
        extra={
            "application/vnd.custom+json": {"a": 1},
            "custom/flag": False,
            "custom/empty": None,
        },
    )

    assert "application/vnd.custom+json" in result.formats()
    assert result["application/vnd.custom+json"] == {"a": 1}
    assert result["custom/flag"] is False
    assert result["custom/empty"] is None
    assert result["text"] == "ok"
    assert result["extra"] == {
        "application/vnd.custom+json": {"a": 1},
        "custom/flag": False,
        "custom/empty": None,
    }


def test_result_getitem_prefers_set_standard_attribute_over_extra():
    set_result = Result(html="<b>real</b>", extra={"html": "<p>extra</p>"})
    unset_result = Result(extra={"html": "<p>extra</p>"})

    assert set_result["html"] == "<b>real</b>"
    assert unset_result["html"] == "<p>extra</p>"


def test_result_getitem_raises_attribute_error_for_unknown_key():
    result = Result(text="ok", extra={"application/vnd.custom+json": {"a": 1}})

    with pytest.raises(AttributeError):
        _ = result["nonexistent"]


def test_serialize_results_and_execution_to_json_include_extra_formats():
    execution = Execution()
    _parse_output(
        execution,
        json.dumps(
            {
                "type": "result",
                "text": "ok",
                "extra": {"application/vnd.custom+json": {"a": 1}},
            }
        ),
    )

    serialized = serialize_results(execution.results)
    assert serialized == [
        {
            "text": "ok",
            "extra": {"application/vnd.custom+json": {"a": 1}},
        }
    ]

    parsed = json.loads(execution.to_json())
    assert parsed["results"] == serialized


def test_serialize_results_preserves_extra_text_and_chart_and_omits_empty_extra():
    fallback = Result(extra={"text": "fallback", "chart": {"series": []}})
    empty_extra = Result(text="plain", extra={})

    assert fallback["text"] == "fallback"
    assert fallback["chart"] == {"series": []}

    execution = Execution(results=[fallback, empty_extra])
    serialized = serialize_results(execution.results)
    assert serialized == [
        {
            "text": None,
            "extra": {"text": "fallback", "chart": {"series": []}},
        },
        {
            "text": "plain",
        },
    ]

    parsed = json.loads(execution.to_json())
    assert parsed["results"] == serialized


def test_serialize_results_preserves_empty_standard_format_precedence():
    result = Result(
        json={},
        html="",
        extra={"json": {"source": "extra"}, "html": "<p>extra</p>"},
    )
    assert result["json"] == {}
    assert result["html"] == ""

    parsed = json.loads(Execution(results=[result]).to_json())
    rebuilt = Result(**parsed["results"][0])
    assert rebuilt["json"] == {}
    assert rebuilt["html"] == ""
    assert rebuilt.extra == {"json": {"source": "extra"}, "html": "<p>extra</p>"}
