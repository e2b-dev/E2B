"""Sandbox.create starts the MCP gateway with the config it understands."""

import json
import shlex

from protobuf import Oneof

from e2b import AsyncSandbox, Sandbox
from e2b.envd.process import process_connect, process_pb
from e2b.sandbox.sandbox_api import GitHubMcpServer, GitHubMcpServerConfig

GITHUB_MCP: GitHubMcpServer = {
    "github/example/server": GitHubMcpServerConfig(
        run_cmd="node 'server name.js'",
        install_cmd="npm install",
        envs={"EXAMPLE_TOKEN": "test-only"},
    )
}

GATEWAY_CONFIG: GitHubMcpServer = {
    "github/example/server": {
        "runCmd": "node 'server name.js'",
        "installCmd": "npm install",
        "envs": {"EXAMPLE_TOKEN": "test-only"},
    }
}


def _process_events():
    start = process_pb.ProcessEvent.StartEvent(pid=1)
    end = process_pb.ProcessEvent.EndEvent(exit_code=0, exited=True, status="exited")
    return [
        process_pb.StartResponse(
            event=process_pb.ProcessEvent(event=Oneof("start", start))
        ),
        process_pb.StartResponse(
            event=process_pb.ProcessEvent(event=Oneof("end", end))
        ),
    ]


def _gateway_config(request: process_pb.StartRequest):
    assert request.process is not None
    command = shlex.split(request.process.args[-1])
    assert command[:2] == ["mcp-gateway", "--config"]
    return json.loads(command[2])


def test_sync_create_sends_github_mcp_commands_to_gateway(monkeypatch):
    requests = []

    def start(self, request, **kwargs):
        requests.append(request)
        yield from _process_events()

    monkeypatch.setattr(process_connect.ProcessClientSync, "start", start)

    Sandbox.create(mcp=GITHUB_MCP, debug=True)

    assert [_gateway_config(r) for r in requests] == [GATEWAY_CONFIG]


async def test_async_create_sends_github_mcp_commands_to_gateway(monkeypatch):
    requests = []

    async def start(self, request, **kwargs):
        requests.append(request)
        for event in _process_events():
            yield event

    monkeypatch.setattr(process_connect.ProcessClient, "start", start)

    await AsyncSandbox.create(mcp=GITHUB_MCP, debug=True)

    assert [_gateway_config(r) for r in requests] == [GATEWAY_CONFIG]


def test_sync_create_keeps_gateway_keys_given_in_camel_case(monkeypatch):
    requests = []

    def start(self, request, **kwargs):
        requests.append(request)
        yield from _process_events()

    monkeypatch.setattr(process_connect.ProcessClientSync, "start", start)

    Sandbox.create(mcp=GATEWAY_CONFIG, debug=True)

    assert [_gateway_config(r) for r in requests] == [GATEWAY_CONFIG]
