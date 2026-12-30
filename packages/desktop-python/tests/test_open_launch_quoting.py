from unittest.mock import MagicMock

from e2b_desktop import Sandbox


def _sandbox_with_fake_commands(monkeypatch):
    commands = MagicMock()
    commands.run.return_value = MagicMock()
    monkeypatch.setattr(Sandbox, "commands", property(lambda _: commands))
    return Sandbox.__new__(Sandbox), commands


def test_open_quotes_the_path(monkeypatch):
    sandbox, commands = _sandbox_with_fake_commands(monkeypatch)

    sandbox.open("/tmp/report final; touch /tmp/pwned")

    commands.run.assert_called_once_with(
        "xdg-open '/tmp/report final; touch /tmp/pwned'", background=True
    )


def test_launch_quotes_the_application_and_uri(monkeypatch):
    sandbox, commands = _sandbox_with_fake_commands(monkeypatch)

    sandbox.launch("vlc", "file:///tmp/report final.mp4")

    commands.run.assert_called_once_with(
        "gtk-launch vlc 'file:///tmp/report final.mp4'",
        background=True,
        timeout=0,
    )
