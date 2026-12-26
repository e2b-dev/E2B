import json

from e2b_code_interpreter import Execution, Result


def test_saved_execution_keeps_the_main_result():
    execution = Execution(
        results=[Result(text="display"), Result(text="42", is_main_result=True)]
    )
    payload = json.loads(execution.to_json())
    restored = Execution(results=[Result(**result) for result in payload["results"]])
    assert restored.text == "42"
    assert [result.is_main_result for result in restored.results] == [False, True]
