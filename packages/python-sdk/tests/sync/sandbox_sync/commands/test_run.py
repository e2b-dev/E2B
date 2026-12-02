import pytest

from e2b import InvalidArgumentException, Sandbox, TimeoutException


def test_run(sandbox: Sandbox):
    text = "Hello, World!"

    cmd = sandbox.commands.run(f'echo "{text}"')

    assert cmd.exit_code == 0
    assert cmd.stdout == f"{text}\n"


def test_run_with_special_characters(sandbox: Sandbox):
    text = "!@#$%^&*()_+"

    cmd = sandbox.commands.run(f'echo "{text}"')

    assert cmd.exit_code == 0
    assert cmd.stdout == f"{text}\n"


def test_run_with_broken_utf8(sandbox: Sandbox):
    # Create a string with 8191 'a' characters followed by the problematic byte 0xe2
    long_str = "a" * 8191 + "\\xe2"
    result = sandbox.commands.run(f'printf "{long_str}"')
    assert result.exit_code == 0

    # The broken UTF-8 bytes should be replaced with the Unicode replacement character
    assert result.stdout == ("a" * 8191 + "\ufffd")


def test_run_with_multiline_string(sandbox):
    text = "Hello,\nWorld!"

    cmd = sandbox.commands.run(f'echo "{text}"')

    assert cmd.exit_code == 0
    assert cmd.stdout == f"{text}\n"


def test_run_with_timeout(sandbox):
    cmd = sandbox.commands.run('echo "Hello, World!"', timeout=10)

    assert cmd.exit_code == 0


def test_run_with_too_short_timeout(sandbox):
    with pytest.raises(TimeoutException):
        sandbox.commands.run("sleep 10", timeout=2)


def test_run_with_too_short_timeout_iterating(sandbox):
    cmd = sandbox.commands.run("sleep 10", timeout=2, background=True)
    with pytest.raises(TimeoutException):
        for _ in cmd:
            pass


def test_run_without_retaining_output(sandbox: Sandbox):
    stdout = []
    stderr = []

    cmd = sandbox.commands.run(
        "echo out; echo err >&2",
        on_stdout=stdout.append,
        on_stderr=stderr.append,
        retain_output=False,
    )

    assert cmd.exit_code == 0
    assert cmd.stdout is None
    assert cmd.stderr is None
    assert "".join(stdout) == "out\n"
    assert "".join(stderr) == "err\n"


def test_run_in_background_without_retaining_output(sandbox: Sandbox):
    stdout = []

    handle = sandbox.commands.run("echo out", background=True, retain_output=False)
    result = handle.wait(on_stdout=stdout.append)

    assert result.exit_code == 0
    assert result.stdout is None
    assert result.stderr is None
    assert "".join(stdout) == "out\n"


def test_run_with_custom_shell(sandbox: Sandbox):
    cmd = sandbox.commands.run("print(6 * 7)", shell=["python3", "-c"])

    assert cmd.exit_code == 0
    assert cmd.stdout == "42\n"


def test_run_with_shell_without_args(sandbox: Sandbox):
    cmd = sandbox.commands.run("$HOME", shell=["echo"])

    assert cmd.exit_code == 0
    assert cmd.stdout == "$HOME\n"


def test_run_with_empty_shell(sandbox: Sandbox):
    with pytest.raises(InvalidArgumentException):
        sandbox.commands.run("echo hello", shell=[])


def test_run_with_string_shell(sandbox: Sandbox):
    with pytest.raises(InvalidArgumentException):
        sandbox.commands.run("echo hello", shell="/bin/sh")


def test_run_with_non_sequence_shell(sandbox: Sandbox):
    with pytest.raises(InvalidArgumentException):
        sandbox.commands.run(
            "echo hello",
            shell={"/bin/sh", "-c"},  # ty: ignore[invalid-argument-type]
        )
