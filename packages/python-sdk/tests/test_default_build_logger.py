import sys
import time
from datetime import datetime

import pytest

from e2b import LogEntry, LogEntryEnd, LogEntryStart, default_build_logger

TIMESTAMP = datetime(2026, 1, 2, 3, 4, 5)


def entry(level, message="hi"):
    return LogEntry(timestamp=TIMESTAMP, level=level, message=message)


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    for name in ("NO_COLOR", "FORCE_COLOR", "TERM"):
        monkeypatch.delenv(name, raising=False)


def make_tty(monkeypatch):
    # Patched in the test body: capsys swaps sys.stdout between setup and call
    monkeypatch.setattr(sys.stdout, "isatty", lambda: True)


def test_prints_plain_line_when_not_a_tty(capsys):
    default_build_logger()(entry("warn"))

    assert capsys.readouterr().out.endswith("| 03:04:05 WARN  hi\n")


@pytest.mark.parametrize(
    ("level", "label"),
    [
        ("error", "\x1b[31mERROR\x1b[39m"),
        ("warn", "\x1b[91mWARN \x1b[39m"),
        ("info", "\x1b[33mINFO \x1b[39m"),
        ("debug", "\x1b[90mDEBUG\x1b[39m"),
    ],
)
def test_force_color_colors_level_and_timestamp(monkeypatch, capsys, level, label):
    monkeypatch.setenv("FORCE_COLOR", "1")

    default_build_logger(min_level="debug")(entry(level))

    assert capsys.readouterr().out.endswith(f"| \x1b[2m03:04:05\x1b[22m {label} hi\n")


@pytest.mark.parametrize("value", ["0", "false"])
def test_force_color_off_disables_colors_on_a_tty(monkeypatch, capsys, value):
    make_tty(monkeypatch)
    monkeypatch.setenv("FORCE_COLOR", value)

    default_build_logger()(entry("info"))

    assert "\x1b[" not in capsys.readouterr().out


def test_empty_force_color_counts_as_unset(monkeypatch, capsys):
    monkeypatch.setenv("FORCE_COLOR", "")

    default_build_logger()(entry("info"))

    assert "\x1b[" not in capsys.readouterr().out


@pytest.mark.skipif(sys.platform == "win32", reason="needs a real console")
def test_colors_on_a_tty(monkeypatch, capsys):
    make_tty(monkeypatch)
    default_build_logger()(entry("error"))

    assert "\x1b[31mERROR\x1b[39m" in capsys.readouterr().out


def test_no_color_disables_colors_on_a_tty(monkeypatch, capsys):
    make_tty(monkeypatch)
    monkeypatch.setenv("NO_COLOR", "1")

    default_build_logger()(entry("info"))

    assert "\x1b[" not in capsys.readouterr().out


def test_dumb_terminal_disables_colors(monkeypatch, capsys):
    make_tty(monkeypatch)
    monkeypatch.setenv("TERM", "dumb")

    default_build_logger()(entry("info"))

    assert "\x1b[" not in capsys.readouterr().out


def test_skips_entries_below_min_level(capsys):
    default_build_logger(min_level="error")(entry("warn"))

    assert capsys.readouterr().out == ""


def test_strips_carriage_returns_from_messages(capsys):
    default_build_logger()(entry("info", "50%\r100%"))

    assert "| 03:04:05 INFO  50%100%\n" in capsys.readouterr().out


def test_writes_timer_line_only_on_a_tty(monkeypatch, capsys):
    logger = default_build_logger()
    logger(LogEntryStart(timestamp=TIMESTAMP, message="start"))
    logger(entry("info"))
    logger(LogEntryEnd(timestamp=TIMESTAMP, message="end"))
    assert "Building" not in capsys.readouterr().out

    make_tty(monkeypatch)
    monkeypatch.setenv("NO_COLOR", "1")
    logger = default_build_logger()
    logger(LogEntryStart(timestamp=TIMESTAMP, message="start"))
    logger(entry("info"))
    logger(LogEntryEnd(timestamp=TIMESTAMP, message="end"))
    out = capsys.readouterr().out
    assert " Building " in out
    assert out.endswith("s\r")


def test_timer_does_not_write_inside_a_log_line(monkeypatch):
    class SlowStream:
        def __init__(self):
            self.writes = []

        def isatty(self):
            return True

        def flush(self):
            pass

        def write(self, text):
            self.writes.append(text)
            if text.endswith(" hi"):
                # Give the timer thread several intervals to write mid-line
                time.sleep(0.5)
            return len(text)

    stream = SlowStream()
    monkeypatch.setattr(sys, "stdout", stream)
    logger = default_build_logger()
    logger(LogEntryStart(timestamp=TIMESTAMP, message="start"))
    try:
        logger(entry("info"))
    finally:
        logger(LogEntryEnd(timestamp=TIMESTAMP, message="end"))

    line = next(i for i, text in enumerate(stream.writes) if text.endswith(" hi"))
    assert stream.writes[line + 1] == "\n"
