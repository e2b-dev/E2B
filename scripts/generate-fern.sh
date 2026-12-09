#!/usr/bin/env bash
# Generates the Fern control-plane clients declared in fern/generators.yml:
#   group js-sdk     -> packages/js-sdk/src/api/fern
#   group python-sdk -> packages/python-sdk/e2b/api/fern
# from the redocly bundle of spec/openapi.yml. Fern runs its generators in
# Docker, so this runs on the host rather than inside the codegen image.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

FERN_VERSION="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' fern/fern.config.json)"
FERN_GROUPS="$(sed -n '/^groups:/,$ s/^  \([a-z0-9-]*\):$/\1/p' fern/generators.yml)"

if [ -z "$FERN_GROUPS" ]; then
  echo "No generator groups in fern/generators.yml; nothing to generate."
  exit 0
fi

pnpm --dir packages/js-sdk exec redocly bundle fern \
  --config ../../redocly.yaml -o ../../spec/openapi_generated.fern.yml

for group in $FERN_GROUPS; do
  case "$group" in
    js-sdk) out=packages/js-sdk/src/api/fern ;;
    python-sdk) out=packages/python-sdk/e2b/api/fern ;;
    *)
      echo "Unknown generator group: $group" >&2
      exit 1
      ;;
  esac

  # Generate from scratch so endpoints dropped from the filter disappear.
  rm -rf "$out"
  (cd fern && pnpm dlx "fern-api@${FERN_VERSION}" generate --local --force --group "$group")

  # Drop what only makes sense for a standalone package: docs, the
  # generator's own test suite, and generation metadata (it records the
  # current commit, so it would never be stable).
  rm -rf "$out"/{README,CONTRIBUTING,reference}.md "$out/tests" "$out/.fern"

  # `make codegen` formats the Python client in the codegen image afterwards;
  # format it here too when uv is around, for standalone runs.
  if [ "$group" = python-sdk ] && command -v uv >/dev/null 2>&1; then
    (cd packages/python-sdk && uv run ruff format --quiet e2b/api/fern)
  fi
done
