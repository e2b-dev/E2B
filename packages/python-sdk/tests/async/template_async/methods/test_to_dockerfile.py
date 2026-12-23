import pytest

from e2b import AsyncTemplate, InvalidArgumentException


@pytest.mark.skip_debug()
async def test_to_dockerfile():
    template = (
        AsyncTemplate()
        .from_ubuntu_image("24.04")
        .copy("README.md", "/app/README.md")
        .run_cmd('echo "Hello, World!"')
    )

    dockerfile = AsyncTemplate.to_dockerfile(template)

    expected_dockerfile = """FROM ubuntu:24.04
COPY README.md /app/README.md
RUN echo "Hello, World!"
"""
    assert dockerfile == expected_dockerfile


@pytest.mark.skip_debug()
async def test_to_dockerfile_with_options():
    template = (
        AsyncTemplate()
        .from_ubuntu_image("24.04")
        .copy("README.md", "/app/README.md", user="root")
        .run_cmd('echo "Hello, World!"', user="root")
    )

    dockerfile = AsyncTemplate.to_dockerfile(template)

    expected_dockerfile = """FROM ubuntu:24.04
COPY README.md /app/README.md
RUN echo "Hello, World!"
"""
    assert dockerfile == expected_dockerfile


@pytest.mark.skip_debug()
async def test_to_dockerfile_with_env_instructions():
    template = (
        AsyncTemplate()
        .from_ubuntu_image("24.04")
        .set_envs({"NODE_ENV": "production", "PORT": "8080"})
        .set_envs({"DEBUG": "false"})
    )

    dockerfile = AsyncTemplate.to_dockerfile(template)

    expected_dockerfile = """FROM ubuntu:24.04
ENV NODE_ENV=production PORT=8080
ENV DEBUG=false
"""
    assert dockerfile == expected_dockerfile


@pytest.mark.skip_debug()
async def test_to_dockerfile_quotes_env_values():
    template = (
        AsyncTemplate()
        .from_ubuntu_image("24.04")
        .set_envs(
            {
                "GREETING": "hello world",
                "QUOTED": 'a "b" \\c',
                "EMPTY": "",
                "PORT": "8080",
            }
        )
    )

    dockerfile = AsyncTemplate.to_dockerfile(template)

    assert dockerfile == (
        "FROM ubuntu:24.04\n"
        'ENV GREETING="hello world" QUOTED="a \\"b\\" \\\\c" EMPTY="" PORT=8080\n'
    )


@pytest.mark.skip_debug()
async def test_to_dockerfile_preserves_env_variable_references():
    template = (
        AsyncTemplate()
        .from_ubuntu_image("24.04")
        .set_envs({"PATH": "/opt/bin:$PATH", "MSG": "hello $USER"})
    )

    dockerfile = AsyncTemplate.to_dockerfile(template)

    assert dockerfile == 'FROM ubuntu:24.04\nENV PATH=/opt/bin:$PATH MSG="hello $USER"\n'


@pytest.mark.skip_debug()
async def test_to_dockerfile_uses_json_array_for_copy_paths_with_spaces_or_quotes():
    template = (
        AsyncTemplate()
        .from_ubuntu_image("24.04")
        .copy("my file.txt", "/app/my file.txt")
        .copy("Sam's notes.txt", "/app/notes.txt")
    )

    dockerfile = AsyncTemplate.to_dockerfile(template)

    assert dockerfile == (
        "FROM ubuntu:24.04\n"
        'COPY ["my file.txt", "/app/my file.txt"]\n'
        'COPY ["Sam\\\\\'s notes.txt", "/app/notes.txt"]\n'
    )


@pytest.mark.skip_debug()
async def test_to_dockerfile_round_trips_through_from_dockerfile():
    template = (
        AsyncTemplate()
        .from_ubuntu_image("24.04")
        .set_envs({"GREETING": "hello world", "PATH": "/opt/bin:$PATH", "PORT": "8080"})
        .copy("my file.txt", "/app/my file.txt")
        .copy("Sam's notes.txt", "/app/notes.txt")
    )

    dockerfile = AsyncTemplate.to_dockerfile(template)
    round_tripped = AsyncTemplate().from_dockerfile(dockerfile)
    round_tripped_dockerfile = AsyncTemplate.to_dockerfile(round_tripped)

    assert (
        'ENV GREETING="hello world" PATH=/opt/bin:$PATH PORT=8080\n'
        in round_tripped_dockerfile
    )
    assert 'COPY ["my file.txt", "/app/my file.txt"]\n' in round_tripped_dockerfile
    assert (
        'COPY ["Sam\\\\\'s notes.txt", "/app/notes.txt"]\n' in round_tripped_dockerfile
    )


@pytest.mark.skip_debug()
async def test_to_dockerfile_rejects_env_newlines():
    template = (
        AsyncTemplate()
        .from_ubuntu_image("24.04")
        .set_envs({"MULTILINE": "line1\nline2"})
    )

    with pytest.raises(
        InvalidArgumentException,
        match="Dockerfile ENV values cannot contain newline characters",
    ):
        AsyncTemplate.to_dockerfile(template)
