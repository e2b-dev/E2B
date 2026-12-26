import json

import pytest

from e2b_code_interpreter import Execution


@pytest.mark.parametrize("count", [7, 0])
def test_execution_json_preserves_count(count: int):
    payload = json.loads(Execution(execution_count=count).to_json())
    assert payload["execution_count"] == count


def test_execution_json_omits_missing_count():
    assert "execution_count" not in json.loads(Execution().to_json())
