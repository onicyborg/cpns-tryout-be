#!/usr/bin/env bash
# Cadangan harian, disimpan 14 hari. Berkas sementara mencegah cadangan setengah jadi dianggap sah.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
mkdir -p cadangan
file="cadangan/jitu-$(date -u +%Y%m%d-%H%M%S).dump"
docker compose exec -T db pg_dump -U jitu -Fc jitu > "$file.sementara"
mv "$file.sementara" "$file"
find cadangan -name 'jitu-*.dump*' -mtime +14 -delete
echo "$file"
