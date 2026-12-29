import pytest

from e2b import AsyncSandbox, InvalidArgumentException, TimeoutException


async def test_run(async_sandbox: AsyncSandbox):
    text = "Hello, World!"

    cmd = await async_sandbox.commands.run(f'echo "{text}"')

    assert cmd.exit_code == 0
    assert cmd.stdout == f"{text}\n"


async def test_run_with_special_characters(async_sandbox: AsyncSandbox):
    text = "!@#$%^&*()_+"

    cmd = await async_sandbox.commands.run(f'echo "{text}"')

    assert cmd.exit_code == 0


#   assert cmd.stdout == f"{text}\n"


async def test_run_with_broken_utf8(async_sandbox: AsyncSandbox):
    # Create a string with 8191 'a' characters followed by the problematic byte 0xe2
    long_str = "a" * 8191 + "\\xe2"
    result = await async_sandbox.commands.run(f'printf "{long_str}"')
    assert result.exit_code == 0

    # The broken UTF-8 bytes should be replaced with the Unicode replacement character
    assert result.stdout == ("a" * 8191 + "\ufffd")


async def test_run_with_multiline_string(async_sandbox: AsyncSandbox):
    text = "Hello,\nWorld!"

    cmd = await async_sandbox.commands.run(f'echo "{text}"')

    assert cmd.exit_code == 0
    assert cmd.stdout == f"{text}\n"


async def test_run_with_timeout(async_sandbox: AsyncSandbox):
    cmd = await async_sandbox.commands.run('echo "Hello, World!"', timeout=10)

    assert cmd.exit_code == 0


async def test_run_with_too_short_timeout(async_sandbox: AsyncSandbox):
    with pytest.raises(TimeoutException):
        await async_sandbox.commands.run("sleep 10", timeout=2)


async def test_run_without_retaining_output(async_sandbox: AsyncSandbox):
    stdout = []
    stderr = []

    cmd = await async_sandbox.commands.run(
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


async def test_run_in_background_without_retaining_output(
    async_sandbox: AsyncSandbox,
):
    handle = await async_sandbox.commands.run(
        "echo out", background=True, retain_output=False
    )
    result = await handle.wait()

    assert result.exit_code == 0
    assert handle.stdout is None
    assert result.stdout is None
    assert result.stderr is None


async def test_run_with_custom_shell(async_sandbox: AsyncSandbox):
    cmd = await async_sandbox.commands.run("print(6 * 7)", shell=["python3", "-c"])

    assert cmd.exit_code == 0
    assert cmd.stdout == "42\n"


async def test_run_with_shell_without_args(async_sandbox: AsyncSandbox):
    cmd = await async_sandbox.commands.run("$HOME", shell=["echo"])

    assert cmd.exit_code == 0
    assert cmd.stdout == "$HOME\n"


async def test_run_with_empty_shell(async_sandbox: AsyncSandbox):
    with pytest.raises(InvalidArgumentException):
        await async_sandbox.commands.run("echo hello", shell=[])


async def test_run_with_string_shell(async_sandbox: AsyncSandbox):
    with pytest.raises(InvalidArgumentException):
        await async_sandbox.commands.run("echo hello", shell="/bin/sh")


async def test_run_with_non_sequence_shell(async_sandbox: AsyncSandbox):
    with pytest.raises(InvalidArgumentException):
        await async_sandbox.commands.run(
            "echo hello",
            shell={"/bin/sh", "-c"},  # ty: ignore[invalid-argument-type]
        )
