import pytest
from e2b import CommandExitException

from e2b_desktop import Sandbox

STREAM_PORT = 6080


def assert_stream_url(url: str, sandbox_id: str):
    assert url.startswith(f"https://{STREAM_PORT}-{sandbox_id}.")
    assert url.endswith("/vnc.html?autoconnect=true&resize=scale")


@pytest.mark.skip_debug()
def test_connected_sandbox_has_a_stream(sandbox: Sandbox):
    connected = Sandbox.connect(sandbox.sandbox_id)

    assert_stream_url(connected.stream.get_url(), sandbox.sandbox_id)


@pytest.mark.skip_debug()
def test_forked_sandbox_has_a_stream(sandbox: Sandbox):
    [fork] = sandbox.fork()
    try:
        assert isinstance(fork, Sandbox)
        assert_stream_url(fork.stream.get_url(), fork.sandbox_id)
    finally:
        if isinstance(fork, Sandbox):
            fork.kill()


@pytest.mark.skip_debug()
def test_connected_sandbox_starts_a_stream(sandbox: Sandbox):
    connected = Sandbox.connect(sandbox.sandbox_id)

    connected.stream.start()

    assert_stream_url(connected.stream.get_url(), sandbox.sandbox_id)


@pytest.mark.skip_debug()
def test_connected_sandbox_stops_a_stream_started_elsewhere(sandbox: Sandbox):
    sandbox.stream.start()
    connected = Sandbox.connect(sandbox.sandbox_id)

    connected.stream.stop()

    # Nothing serves the stream any more: grep finds no listener and exits 1.
    with pytest.raises(CommandExitException):
        connected.commands.run(f'netstat -tuln | grep ":{STREAM_PORT} "')
