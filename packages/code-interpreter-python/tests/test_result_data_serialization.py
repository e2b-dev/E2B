import json

from e2b_code_interpreter.models import Execution, Result


def test_populated_data_is_preserved_in_execution_json():
    data = {"columns": ["answer"], "rows": [[42]]}
    execution = Execution(results=[Result(text="table", data=data)])

    serialized = json.loads(execution.to_json())["results"][0]

    assert serialized["data"] == data
    assert "data" in execution.results[0].formats()


def test_empty_data_is_preserved_in_execution_json():
    execution = Execution(results=[Result(text="table", data={})])

    serialized = json.loads(execution.to_json())["results"][0]

    assert serialized == {"text": "table", "data": {}}
    assert "data" in execution.results[0].formats()


def test_absent_data_stays_absent_in_execution_json():
    execution = Execution(results=[Result(text="table")])

    serialized = json.loads(execution.to_json())["results"][0]

    assert "data" not in serialized
    assert "data" not in execution.results[0].formats()
