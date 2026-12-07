# Specs are fetched from their source-of-truth repositories (e2b-dev/runtime
# and e2b-dev/belt) at the commits pinned in spec/runtime-ref and spec/belt-ref.
# To update the specs, bump the pins and re-run `make codegen`.
# When a fetch fails (no GitHub token, no access to the private belt repo),
# fall back to the tracked copy in spec/ with a warning.
.PHONY: fetch-specs
fetch-specs:
	@for spec in api-spec envd-spec volume-api-spec workspace-api-spec; do \
		./scripts/fetch-spec.sh $$spec || \
			echo "WARNING: could not fetch $$spec; using the tracked copy in spec/"; \
	done

# Set CODEGEN_IMAGE to skip the image build and use a prebuilt image instead
# (CI builds it separately with a warm buildkit cache).
.PHONY: codegen
codegen: fetch-specs
ifeq ($(CODEGEN_IMAGE),)
	@echo "Building codegen image"
	docker build -q -t codegen-env . -f codegen.Dockerfile
endif
	$(MAKE) generate-fern
	@echo "Generating code"
	docker run -v $$PWD:/workspace $(or $(CODEGEN_IMAGE),codegen-env) make generate

# The Fern control-plane clients (fern/generators.yml). Fern runs its
# generators in Docker itself, so this runs on the host, not in the codegen
# image — and before it, so the image's `ruff format` covers the Python client.
.PHONY: generate-fern
generate-fern:
	./scripts/generate-fern.sh

generate: generate-js generate-cli generate-python

generate-js:
	cd packages/js-sdk && pnpm generate

generate-cli:
	cd packages/cli && pnpm generate

generate-python:
	cd packages/python-sdk && make generate

.PHONY: init-styles
init-styles:
	vale sync

