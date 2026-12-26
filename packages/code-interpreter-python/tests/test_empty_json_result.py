import json

from e2b_code_interpreter import Execution, Result


def test_empty_json_result_is_available_and_serializable():
    result = Result(json={})
    assert "json" in result.formats()
    assert json.loads(Execution(results=[result]).to_json())["results"][0]["json"] == {}


def test_absent_json_result_is_omitted():
    result = Result()
    assert "json" not in result.formats()
    assert "json" not in json.loads(Execution(results=[result]).to_json())["results"][0]
