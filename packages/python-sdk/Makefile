ROOT_DIR := $(abspath $(dir $(lastword $(MAKEFILE_LIST)))/../..)

# Models only: the requests themselves go through the small client in
# e2b/api/http.py, with endpoints declared in e2b/api/endpoints.py.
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
	--openapi-scopes schemas paths \
	--disable-timestamp \
	--formatters ruff-format

generate-api:
	redocly bundle python-sdk --config $(ROOT_DIR)/redocly.yaml -o $(ROOT_DIR)/spec/openapi_generated.python-sdk.yml
	$(DATAMODEL_CODEGEN) --input $(ROOT_DIR)/spec/openapi_generated.python-sdk.yml --output e2b/api/models.py
	python scripts/unset_model_defaults.py e2b/api/models.py && ruff format e2b/api/models.py

generate-volume-api:
	redocly bundle volume --config $(ROOT_DIR)/redocly.yaml -o $(ROOT_DIR)/spec/openapi_generated.volume.yml
	$(DATAMODEL_CODEGEN) --input $(ROOT_DIR)/spec/openapi_generated.volume.yml --output e2b/volume/models.py
	python scripts/unset_model_defaults.py e2b/volume/models.py && ruff format e2b/volume/models.py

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
