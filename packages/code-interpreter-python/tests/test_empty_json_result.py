import json

import pytest

from e2b_code_interpreter import Execution, Result


@pytest.mark.parametrize("field", ["json", "data"])
def test_empty_result_object_is_available_and_serializable(field):
    result = Result(**{field: {}})
    assert field in result.formats()
    assert json.loads(Execution(results=[result]).to_json())["results"][0][field] == {}


@pytest.mark.parametrize("field", ["json", "data"])
def test_absent_result_object_is_omitted(field):
    result = Result()
    assert field not in result.formats()
    assert field not in json.loads(Execution(results=[result]).to_json())["results"][0]
