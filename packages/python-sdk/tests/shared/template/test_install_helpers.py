import json
import shlex
from typing import Optional, Tuple, Type, Union

import pytest

from e2b import AsyncTemplate, Template, TemplateClass

TemplateCls = Union[Type[Template], Type[AsyncTemplate]]


def _get_run_step(
    template_cls: TemplateCls, template: TemplateClass
) -> Tuple[str, Optional[str]]:
    parsed = json.loads(template_cls.to_json(template))
    assert len(parsed["steps"]) == 1
    step = parsed["steps"][0]
    assert step["type"] == "RUN"
    cmd = step["args"][0]
    user = step["args"][1] if len(step["args"]) > 1 else None
    return cmd, user


@pytest.mark.parametrize("template_cls", [Template, AsyncTemplate])
class TestPipInstallQuoting:
    def test_default_current_directory(self, template_cls: TemplateCls):
        cmd, user = _get_run_step(
            template_cls, template_cls().from_base_image().pip_install()
        )
        assert (cmd, user) == ("pip install .", "root")

        cmd, user = _get_run_step(
            template_cls, template_cls().from_base_image().pip_install(g=False)
        )
        assert (cmd, user) == ("pip install --user .", None)

    def test_simple_packages_stay_unquoted(self, template_cls: TemplateCls):
        cmd, user = _get_run_step(
            template_cls,
            template_cls()
            .from_base_image()
            .pip_install(["numpy", "scikit-learn", "requests==2.31.0"]),
        )
        assert (cmd, user) == (
            "pip install numpy scikit-learn requests==2.31.0",
            "root",
        )

    def test_version_constraints_and_extras_are_quoted(self, template_cls: TemplateCls):
        pkgs = [
            "requests>=2.0",
            "django>=4.0,<5.0",
            "urllib3!=1.25.0",
            "uvicorn[standard]",
            "httpx[http2]>=0.27",
        ]
        cmd, user = _get_run_step(
            template_cls, template_cls().from_base_image().pip_install(pkgs)
        )
        assert user == "root"
        assert cmd == (
            "pip install 'requests>=2.0' 'django>=4.0,<5.0' "
            "'urllib3!=1.25.0' 'uvicorn[standard]' 'httpx[http2]>=0.27'"
        )
        assert shlex.split(cmd) == ["pip", "install", *pkgs]

    def test_shell_injection_payloads_are_quoted(self, template_cls: TemplateCls):
        pkgs = ["foo; touch /tmp/pwned", "$(id)", "`whoami`", "pkg'name"]
        cmd, user = _get_run_step(
            template_cls, template_cls().from_base_image().pip_install(pkgs, g=False)
        )
        assert user is None
        assert cmd == (
            "pip install --user 'foo; touch /tmp/pwned' '$(id)' "
            "'`whoami`' 'pkg'\"'\"'name'"
        )
        assert shlex.split(cmd) == ["pip", "install", "--user", *pkgs]


@pytest.mark.parametrize("template_cls", [Template, AsyncTemplate])
class TestNpmInstallQuoting:
    def test_no_packages_and_flags(self, template_cls: TemplateCls):
        assert _get_run_step(
            template_cls, template_cls().from_base_image().npm_install()
        ) == ("npm install", None)
        assert _get_run_step(
            template_cls,
            template_cls()
            .from_base_image()
            .npm_install("typescript", g=True, dev=True),
        ) == ("npm install -g --save-dev typescript", "root")

    def test_scoped_packages_and_version_ranges(self, template_cls: TemplateCls):
        pkgs = [
            "@types/node",
            "@scope/pkg@1.2.3",
            "@scope/pkg@^1.2.3",
            "lodash@>=4.0.0",
        ]
        cmd, user = _get_run_step(
            template_cls, template_cls().from_base_image().npm_install(pkgs)
        )
        assert user is None
        assert (
            cmd
            == "npm install @types/node @scope/pkg@1.2.3 '@scope/pkg@^1.2.3' 'lodash@>=4.0.0'"
        )
        assert shlex.split(cmd) == ["npm", "install", *pkgs]

    def test_shell_injection_payloads_are_quoted(self, template_cls: TemplateCls):
        pkgs = ["foo; touch /tmp/pwned", "$(echo 'hi')"]
        cmd, user = _get_run_step(
            template_cls, template_cls().from_base_image().npm_install(pkgs, g=True)
        )
        assert user == "root"
        assert (
            cmd == "npm install -g 'foo; touch /tmp/pwned' '$(echo '\"'\"'hi'\"'\"')'"
        )
        assert shlex.split(cmd) == ["npm", "install", "-g", *pkgs]


@pytest.mark.parametrize("template_cls", [Template, AsyncTemplate])
class TestBunInstallQuoting:
    def test_no_packages_and_flags(self, template_cls: TemplateCls):
        assert _get_run_step(
            template_cls, template_cls().from_base_image().bun_install()
        ) == ("bun install", None)
        assert _get_run_step(
            template_cls,
            template_cls().from_base_image().bun_install("tsx", g=True, dev=True),
        ) == ("bun install -g --dev tsx", "root")

    def test_scoped_packages_and_version_ranges(self, template_cls: TemplateCls):
        pkgs = ["@types/bun", "@scope/pkg@^1.0.0", "zod@>=3.0.0"]
        cmd, user = _get_run_step(
            template_cls, template_cls().from_base_image().bun_install(pkgs)
        )
        assert user is None
        assert cmd == "bun install @types/bun '@scope/pkg@^1.0.0' 'zod@>=3.0.0'"
        assert shlex.split(cmd) == ["bun", "install", *pkgs]

    def test_shell_injection_payloads_are_quoted(self, template_cls: TemplateCls):
        pkgs = ["foo; touch /tmp/pwned", "a && b | c"]
        cmd, user = _get_run_step(
            template_cls, template_cls().from_base_image().bun_install(pkgs, g=True)
        )
        assert user == "root"
        assert cmd == "bun install -g 'foo; touch /tmp/pwned' 'a && b | c'"
        assert shlex.split(cmd) == ["bun", "install", "-g", *pkgs]


@pytest.mark.parametrize("template_cls", [Template, AsyncTemplate])
class TestAptInstallQuoting:
    def test_simple_packages_and_flags(self, template_cls: TemplateCls):
        cmd, user = _get_run_step(
            template_cls,
            template_cls()
            .from_base_image()
            .apt_install(
                ["git", "curl", "python3=3.11.2-1+b1"],
                no_install_recommends=True,
                fix_missing=True,
            ),
        )
        assert user == "root"
        assert cmd == (
            "apt-get update && "
            "DEBIAN_FRONTEND=noninteractive DEBCONF_NOWARNINGS=yes "
            "apt-get install -y --no-install-recommends --fix-missing "
            "git curl python3=3.11.2-1+b1"
        )

    def test_shell_injection_payloads_are_quoted(self, template_cls: TemplateCls):
        pkgs = ["vim; touch /tmp/pwned", "$(id)", "pkg'bad"]
        cmd, user = _get_run_step(
            template_cls, template_cls().from_base_image().apt_install(pkgs)
        )
        assert user == "root"
        prefix, install_cmd = cmd.split(" && ", 1)
        assert prefix == "apt-get update"
        assert install_cmd == (
            "DEBIAN_FRONTEND=noninteractive DEBCONF_NOWARNINGS=yes "
            "apt-get install -y 'vim; touch /tmp/pwned' '$(id)' 'pkg'\"'\"'bad'"
        )
        assert shlex.split(install_cmd) == [
            "DEBIAN_FRONTEND=noninteractive",
            "DEBCONF_NOWARNINGS=yes",
            "apt-get",
            "install",
            "-y",
            *pkgs,
        ]


@pytest.mark.parametrize("template_cls", [Template, AsyncTemplate])
class TestAddMcpServerQuoting:
    def test_simple_servers_stay_unquoted(self, template_cls: TemplateCls):
        cmd, user = _get_run_step(
            template_cls,
            template_cls()
            .from_template("mcp-gateway")
            .add_mcp_server(["exa", "brave", "duckduckgo"]),
        )
        assert (cmd, user) == ("mcp-gateway pull exa brave duckduckgo", "root")

    def test_shell_injection_payloads_are_quoted(self, template_cls: TemplateCls):
        servers = ["exa; touch /tmp/pwned", "$(whoami)", "srv'name"]
        cmd, user = _get_run_step(
            template_cls,
            template_cls().from_template("mcp-gateway").add_mcp_server(servers),
        )
        assert user == "root"
        assert (
            cmd
            == "mcp-gateway pull 'exa; touch /tmp/pwned' '$(whoami)' 'srv'\"'\"'name'"
        )
        assert shlex.split(cmd) == ["mcp-gateway", "pull", *servers]
