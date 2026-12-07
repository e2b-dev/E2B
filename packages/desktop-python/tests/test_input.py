import time
from typing import List, Union

import pytest
from e2b import InvalidArgumentException

from e2b_desktop import Sandbox

# A focused terminal that writes every key it receives to /tmp/k.txt, unechoed and
# unbuffered, so each test reads back exactly what its one press produced.
KEYS_TARGET = (
    "rm -f /tmp/k.txt; (xfce4-terminal --disable-server --title=keys -x bash -c 'stty -echo -icanon; cat > /tmp/k.txt' >/dev/null 2>&1 &); "
    "for i in $(seq 200); do xdotool search --onlyvisible --name '^keys$' >/dev/null 2>&1 && break; sleep 0.05; done; "
    "xdotool windowactivate --sync $(xdotool search --onlyvisible --name '^keys$' | head -1); sleep 0.5"
)


def typed_after_press(sandbox: Sandbox, key: Union[str, List[str]]) -> str:
    sandbox.commands.run(KEYS_TARGET, timeout=60)
    sandbox.press(key)
    time.sleep(0.5)
    return sandbox.commands.run("cat /tmp/k.txt").stdout


def test_left_click_at_zero_moves_the_pointer(sandbox: Sandbox):
    sandbox.move_mouse(300, 300)
    sandbox.left_click(0, 200)
    assert sandbox.get_cursor_position() == (0, 200)


def test_click_where_the_pointer_already_is_does_not_stall(sandbox: Sandbox):
    sandbox.left_click(400, 300)
    started = time.monotonic()
    sandbox.left_click(400, 300)
    assert time.monotonic() - started < 5


def test_click_with_only_one_coordinate_raises_invalid_argument(sandbox: Sandbox):
    with pytest.raises(InvalidArgumentException):
        sandbox.left_click(100)
    with pytest.raises(InvalidArgumentException):
        sandbox.double_click(100)
    with pytest.raises(InvalidArgumentException):
        sandbox.right_click(y=100)
    with pytest.raises(InvalidArgumentException):
        sandbox.middle_click(y=100)


def test_press_sends_case_sensitive_keysyms_such_as_return(sandbox: Sandbox):
    assert typed_after_press(sandbox, "Return") == "\n"


def test_press_types_a_single_uppercase_letter_in_lowercase(sandbox: Sandbox):
    assert typed_after_press(sandbox, "A") == "a"


def test_press_with_shift_types_an_uppercase_letter(sandbox: Sandbox):
    assert typed_after_press(sandbox, ["shift", "b"]) == "B"


def test_press_accepts_the_enter_alias(sandbox: Sandbox):
    assert typed_after_press(sandbox, "enter") == "\n"


def test_screenshot_leaves_no_file_in_the_sandbox(sandbox: Sandbox):
    sandbox.screenshot()
    # The delete is not awaited by screenshot(), so give it a moment to land.
    count = ""
    for _ in range(50):
        time.sleep(0.1)
        count = sandbox.commands.run(
            "ls /tmp | grep -c '^screenshot-'; true"
        ).stdout.strip()
        if count == "0":
            break
    assert count == "0"
