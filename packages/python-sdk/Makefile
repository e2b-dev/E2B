ROOT_DIR := $(abspath $(dir $(lastword $(MAKEFILE_LIST)))/../..)

# msgspec models plus an httpx2 client package per spec; the SDK wires the
# client to its pyqwest transports in e2b/api/http.py.
DATAMODEL_CODEGEN := datamodel-codegen \
	--input-file-type openapi \
	--output-model-type msgspec.Struct \
	--target-python-version 3.11 \
	--snake-case-field \
	--strict-nullable \
	--use-msgspec-tagged-unions \
	--capitalise-enum-members \
	--use-type-alias \
	--naming-strategy parent-prefixed \
	--output-datetime-class datetime \
	--use-msgspec-nullable-enum-alias \
	--openapi-scopes schemas paths api \
	--disable-timestamp \
	--formatters ruff-format \
	--generate-client httpx2

generate-api:
	redocly bundle python-sdk --config $(ROOT_DIR)/redocly.yaml -o $(ROOT_DIR)/spec/openapi_generated.python-sdk.yml
	rm -rf e2b/api/client
	$(DATAMODEL_CODEGEN) --input $(ROOT_DIR)/spec/openapi_generated.python-sdk.yml --output e2b/api/models.py \
		--client-output e2b/api/client --client-package e2b.api.client --client-model-package e2b.api.models
	python scripts/postprocess_models.py e2b/api/models.py && ruff format e2b/api/models.py e2b/api/client

generate-volume-api:
	redocly bundle volume --config $(ROOT_DIR)/redocly.yaml -o $(ROOT_DIR)/spec/openapi_generated.volume.yml
	rm -rf e2b/volume/client
	$(DATAMODEL_CODEGEN) --input $(ROOT_DIR)/spec/openapi_generated.volume.yml --output e2b/volume/models.py \
		--client-output e2b/volume/client --client-package e2b.volume.client --client-model-package e2b.volume.models \
		--client-server-base-url https://api.e2b.app
	python scripts/postprocess_models.py e2b/volume/models.py && ruff format e2b/volume/models.py e2b/volume/client

# Requires `buf` and the codegen dependency group (`make init`), which
# provides the `protoc-gen-connectrpc` plugin.
generate-envd:
	cd $(ROOT_DIR)/spec/envd && pwd && buf generate --template buf-python.gen.yaml
	./scripts/fix-python-pb.sh

	ruff format .

generate: generate-api generate-envd generate-mcp generate-volume-api

# Install the code-generation toolchain into the uv env. After this, run the
# generators locally with e.g. `uv run make generate-api`.
init:
	uv sync --group codegen

typecheck:
	ty check

lint:
	ruff check .
	ruff format --check .

format:
	ruff format .

generate-mcp:
	datamodel-codegen \
			--input ../../spec/mcp-server.json \
			--input-file-type jsonschema \
			--output e2b/sandbox/mcp.py \
			--output-model-type typing.TypedDict \
			--target-python-version 3.11 \
			--class-name McpServer \
			--use-field-description \
			--output-datetime-class datetime \
	--openapi-scopes schemas paths \
	--disable-timestamp \
			--formatters builtin \
			--extra-fields forbid

.PHONY: test
test:
	uv run pytest --verbose --numprocesses=4
