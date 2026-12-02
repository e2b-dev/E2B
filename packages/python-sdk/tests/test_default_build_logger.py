from datetime import datetime

import pytest

from e2b import LogEntry, default_build_logger

ENTRY = LogEntry(timestamp=datetime(2026, 1, 2, 3, 4, 5), level="warn", message="hi")


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    for name in ("NO_COLOR", "FORCE_COLOR", "COLORTERM", "TERM"):
        monkeypatch.delenv(name, raising=False)


def test_prints_plain_line_when_not_a_tty(capsys):
    default_build_logger()(ENTRY)

    assert capsys.readouterr().out.endswith("| 03:04:05 WARN  hi\n")


def test_colors_level_and_timestamp_when_forced(monkeypatch, capsys):
    monkeypatch.setenv("FORCE_COLOR", "1")

    default_build_logger()(ENTRY)

    assert capsys.readouterr().out.endswith(
        "| \x1b[2m03:04:05\x1b[0m \x1b[38;5;202mWARN \x1b[0m hi\n"
    )


def test_uses_truecolor_when_terminal_supports_it(monkeypatch, capsys):
    monkeypatch.setenv("FORCE_COLOR", "1")
    monkeypatch.setenv("COLORTERM", "truecolor")

    default_build_logger()(ENTRY)

    assert "\x1b[38;2;255;68;0mWARN \x1b[0m" in capsys.readouterr().out


def test_no_color_wins_over_force_color(monkeypatch, capsys):
    monkeypatch.setenv("FORCE_COLOR", "1")
    monkeypatch.setenv("NO_COLOR", "1")

    default_build_logger()(ENTRY)

    assert "\x1b[" not in capsys.readouterr().out


def test_skips_entries_below_min_level(capsys):
    default_build_logger(min_level="error")(ENTRY)

    assert capsys.readouterr().out == ""


def test_strips_carriage_returns_from_messages(monkeypatch, capsys):
    monkeypatch.setenv("NO_COLOR", "1")
    logger = default_build_logger()
    logger(LogEntry(timestamp=ENTRY.timestamp, level="info", message="50%\r100%"))
    assert "| 03:04:05 INFO  50%100%" in capsys.readouterr().out
