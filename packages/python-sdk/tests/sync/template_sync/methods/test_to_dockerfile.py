import pytest

from e2b import Template


@pytest.mark.skip_debug()
def test_to_dockerfile():
    template = (
        Template()
        .from_ubuntu_image("24.04")
        .copy("README.md", "/app/README.md")
        .run_cmd('echo "Hello, World!"')
    )

    dockerfile = Template.to_dockerfile(template)

    expected_dockerfile = """FROM ubuntu:24.04
COPY README.md /app/README.md
RUN echo "Hello, World!"
"""
    assert dockerfile == expected_dockerfile


@pytest.mark.skip_debug()
def test_to_dockerfile_with_options():
    template = (
        Template()
        .from_ubuntu_image("24.04")
        .copy("README.md", "/app/README.md", user="1234:2345", mode=0o750)
        .run_cmd('echo "Hello, World!"', user="root")
    )

    dockerfile = Template.to_dockerfile(template)

    expected_dockerfile = """FROM ubuntu:24.04
COPY --chown=1234:2345 --chmod=0750 README.md /app/README.md
RUN echo "Hello, World!"
"""
    assert dockerfile == expected_dockerfile


@pytest.mark.skip_debug()
def test_to_dockerfile_with_env_instructions():
    template = (
        Template()
        .from_ubuntu_image("24.04")
        .set_envs({"NODE_ENV": "production", "PORT": "8080"})
        .set_envs({"DEBUG": "false"})
    )

    dockerfile = Template.to_dockerfile(template)

    expected_dockerfile = """FROM ubuntu:24.04
ENV NODE_ENV=production PORT=8080
ENV DEBUG=false
"""
    assert dockerfile == expected_dockerfile
