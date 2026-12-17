from contextlib import contextmanager
from uuid import uuid4

import pytest
from e2b import CommandExitException, Sandbox as CoreSandbox, SandboxQuery
from e2b_desktop import Sandbox


@contextmanager
def helper_snapshot(source: CoreSandbox, script: str):
    """Exercise the template protocol without requiring a particular published template."""
    source.commands.run(
        f"""mkdir -p /opt/desktop
cat > /opt/desktop/prepare.sh <<'SH'
#!/bin/sh
set -eu
{script}
SH
chmod +x /opt/desktop/prepare.sh""",
        user="root",
    )
    snapshot = source.create_snapshot()
    try:
        yield snapshot.snapshot_id
    finally:
        CoreSandbox.delete_snapshot(snapshot.snapshot_id)


def test_reuses_a_ready_session_without_starting_another_desktop(sandbox):
    with helper_snapshot(sandbox, 'test "$3" = reuse; echo ready') as template:
        with Sandbox.create(template) as desktop:
            assert desktop.commands.run("pgrep -cx xfce4-session").stdout.strip() == "1"
            assert desktop.get_screen_size() == (1024, 768)


def test_starts_a_fresh_desktop_for_caller_environment_variables():
    with CoreSandbox.create("desktop") as source:
        with helper_snapshot(
            source, 'echo "$*" > /tmp/request; echo start'
        ) as template:
            with Sandbox.create(
                template, envs={"STATE": "customer"}, resolution=(1280, 800), dpi=120
            ) as desktop:
                assert (
                    desktop.files.read("/tmp/request").strip() == "1280x800 120 restart"
                )
                assert desktop.get_screen_size() == (1280, 800)


def test_a_failed_helper_aborts_creation_and_cleans_up_the_sandbox():
    with CoreSandbox.create("desktop") as source:
        with helper_snapshot(source, "exit 42") as template:
            metadata = {"startupTest": str(uuid4())}
            with pytest.raises(CommandExitException):
                Sandbox.create(template, metadata=metadata)
            assert not Sandbox.list(query=SandboxQuery(metadata=metadata)).next_items()


def test_a_tagged_template_without_a_helper_starts_normally():
    with Sandbox.create("desktop:latest") as desktop:
        assert desktop.get_screen_size() == (1024, 768)
