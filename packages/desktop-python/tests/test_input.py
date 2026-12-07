import time

from e2b_desktop import Sandbox

KEYS_TARGET = (
    "rm -f /tmp/k.txt; (xfce4-terminal --disable-server --title=keys -x bash -c 'stty -echo; cat > /tmp/k.txt' >/dev/null 2>&1 &); "
    "for i in $(seq 200); do xdotool search --onlyvisible --name '^keys$' >/dev/null 2>&1 && break; sleep 0.05; done; "
    "xdotool windowactivate --sync $(xdotool search --onlyvisible --name '^keys$' | head -1); sleep 0.5"
)


def test_left_click_at_zero_moves_the_pointer(sandbox: Sandbox):
    sandbox.move_mouse(300, 300)
    sandbox.left_click(0, 200)
    assert sandbox.get_cursor_position() == (0, 200)


def test_click_where_the_pointer_already_is_does_not_stall(sandbox: Sandbox):
    sandbox.left_click(400, 300)
    started = time.monotonic()
    sandbox.left_click(400, 300)
    assert time.monotonic() - started < 5
    assert sandbox.get_cursor_position() == (400, 300)


def test_press_keeps_keysym_case_and_single_letter_compatibility(sandbox: Sandbox):
    sandbox.commands.run(KEYS_TARGET, timeout=60)
    sandbox.press("A")  # single letters stay lowercase, as before
    sandbox.press(["shift", "b"])
    sandbox.press("Return")  # case-sensitive keysym, previously sent as "return"
    sandbox.press("enter")  # alias still works
    time.sleep(0.5)
    assert sandbox.commands.run("cat /tmp/k.txt").stdout == "aB\n\n"


def test_screenshots_leave_at_most_one_file(sandbox: Sandbox):
    for _ in range(5):
        assert sandbox.screenshot()[:8] == b"\x89PNG\r\n\x1a\n"
    count = sandbox.commands.run(
        "ls /tmp | grep -c '^screenshot-' ; true"
    ).stdout.strip()
    assert count == "1"
