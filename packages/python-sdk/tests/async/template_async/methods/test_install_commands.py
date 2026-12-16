from e2b import AsyncTemplate
from e2b.template.types import InstructionType


def _run_commands(template):
    return [
        instruction["args"][0]
        for instruction in template._template._instructions
        if instruction["type"] == InstructionType.RUN
    ]


def test_install_helpers_quote_package_specifiers():
    template = (
        AsyncTemplate()
        .from_base_image()
        .pip_install(["requests>=2.0", "pkg[extra]"])
        .npm_install("left-pad@>=1.0")
        .bun_install("foo; rm -rf /")
        .apt_install(["vim", "curl; touch /pwned"])
    )

    assert _run_commands(template) == [
        "pip install 'requests>=2.0' 'pkg[extra]'",
        "npm install 'left-pad@>=1.0'",
        "bun install 'foo; rm -rf /'",
        "apt-get update && DEBIAN_FRONTEND=noninteractive DEBCONF_NOWARNINGS=yes apt-get install -y vim 'curl; touch /pwned'",
    ]


def test_add_mcp_server_quotes_server_names():
    template = (
        AsyncTemplate()
        .from_template("mcp-gateway")
        .add_mcp_server(["exa", "server; touch /pwned"])
    )

    assert _run_commands(template) == ["mcp-gateway pull exa 'server; touch /pwned'"]
