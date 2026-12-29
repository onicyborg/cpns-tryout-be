#!/usr/bin/env bash
# Cadangan harian, disimpan 14 hari. Berkas sementara mencegah cadangan setengah jadi dianggap sah.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
mkdir -p cadangan
file="cadangan/jitu-$(date -u +%Y%m%d-%H%M%S).dump"
./compose.sh run --rm -T pg sh -c 'pg_dump -Fc "$DATABASE_URL"' < /dev/null > "$file.sementara"
mv "$file.sementara" "$file"
find cadangan -name 'jitu-*.dump*' -mtime +14 -delete
echo "$file"
