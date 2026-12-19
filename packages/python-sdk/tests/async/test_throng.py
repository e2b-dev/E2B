import asyncio
import httpx
import pytest
from connectrpc.errors import ConnectError
from connectrpc.code import Code
from protobuf import Oneof
from envd_frame_server import make_config
from e2b.envd.versions import Version
from e2b.envd.process.process_pb import ProcessEvent, StartResponse
from e2b.exceptions import SandboxException, NotFoundException
from e2b.sandbox_async.commands.command import Commands


@pytest.mark.parametrize(
    "case",
    [
        "plan",
        "install",
        "exit",
        "early",
        "missing",
        "stopped",
        "interrupt_input",
        "interrupt_wait",
    ],
)
async def test_throng_plan(monkeypatch, case):
    task = "--yes\nReview $(whoami)"
    wire = {}
    async with httpx.AsyncClient() as client:
        commands = Commands(
            "http://127.0.0.1:1", make_config(), Version("0.5.2"), client
        )

        async def start(request, **kwargs):
            wire["command"] = request.process.args[-1]
            wire["cwd"] = request.process.cwd
            wire["timeout"] = kwargs["timeout_ms"]
            yield StartResponse(
                event=ProcessEvent(
                    event=Oneof("start", ProcessEvent.StartEvent(pid=42))
                )
            )
            if case == "interrupt_wait":
                raise asyncio.CancelledError()
            line = b'{"type":"result","exit_code":0,"outcome":{"text":"Inspect the migration."}}'
            if case == "stopped":
                line = b'{"type":"result","exit_code":0,"outcome":{"text":"partial","stopped":"budget"}}'
            data = ProcessEvent.DataEvent(
                output=Oneof("stdout", b'{"type":"tool"}\n' + line + b"\n")
            )
            yield StartResponse(event=ProcessEvent(event=Oneof("data", data)))
            end = ProcessEvent.EndEvent(
                exit_code=2 if case in ("exit", "early") else 0,
                exited=True,
                status="finished",
            )
            yield StartResponse(event=ProcessEvent(event=Oneof("end", end)))

        async def send(request, **kwargs):
            wire["input"] = request.input.input
            wire["send_timeout"] = kwargs["timeout_ms"]
            if case in ("early", "missing"):
                raise ConnectError(Code.NOT_FOUND, "process gone")
            if case == "interrupt_input":
                raise asyncio.CancelledError()

        async def close(request, **kwargs):
            wire["close_timeout"] = kwargs["timeout_ms"]

        async def kill(request, **kwargs):
            wire["signal"] = request.process.selector

        for method, fn in [
            ("start", start),
            ("send_input", send),
            ("close_stdin", close),
            ("send_signal", kill),
        ]:
            monkeypatch.setattr(commands._rpc, method, fn)

        async def plan():
            return await commands.run_throng_plan(
                task, "/repo", install=case == "install", timeout=120, request_timeout=8
            )

        if case.startswith("interrupt"):
            with pytest.raises(asyncio.CancelledError):
                await plan()
            assert wire["signal"] == Oneof("pid", 42)
            assert ("close_timeout" in wire) == (case == "interrupt_wait")
        elif case == "missing":
            with pytest.raises(NotFoundException, match="process gone"):
                await plan()
            assert "signal" not in wire
        elif case in ("exit", "early"):
            with pytest.raises(SandboxException, match="^Throng exited with code 2$"):
                await plan()
            assert "signal" not in wire
        elif case == "stopped":
            with pytest.raises(SandboxException, match="complete plan"):
                await plan()
            assert "signal" not in wire
        else:
            assert await plan() == "Inspect the migration."
            prefix = (
                "mise --no-config x aqua:Mattbusel/throng@0.5.20 -- "
                if case == "install"
                else ""
            )
            assert wire == {
                "command": prefix + "throng --mode plan --repo . --json -p -",
                "cwd": "/repo",
                "timeout": 120000,
                "input": Oneof("stdin", task.encode()),
                "send_timeout": 8000,
                "close_timeout": 8000,
            }
