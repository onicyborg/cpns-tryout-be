#!/usr/bin/env bash
# docker compose untuk rilis yang sedang aktif. Contoh: ./compose.sh logs -f api
set -euo pipefail
cd "$(dirname "$0")"
exec docker compose -f compose.release.yaml --env-file api.env --env-file release.env "$@"
