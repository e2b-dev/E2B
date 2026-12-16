import pytest

from e2b_desktop import Sandbox


class _Commands:
    def __init__(self):
        self.calls = []

    def run(self, command, **kwargs):
        self.calls.append(command)


def _desktop():
    sandbox = Sandbox.__new__(Sandbox)
    sandbox._commands = _Commands()
    return sandbox


def test_write_chunks_text_by_code_point():
    sandbox = _desktop()

    sandbox.write("a😀b", chunk_size=2, delay_in_ms=0)

    assert sandbox._commands.calls == [
        "xdotool type --delay 0 -- 'a😀'",
        "xdotool type --delay 0 -- b",
    ]


@pytest.mark.parametrize("chunk_size", [0, -1, 1.5, True, "2"])
def test_write_rejects_invalid_chunk_size_before_running_commands(chunk_size):
    sandbox = _desktop()

    with pytest.raises(ValueError, match="chunk_size must be a positive integer"):
        sandbox.write("text", chunk_size=chunk_size, delay_in_ms=0)

    assert sandbox._commands.calls == []
