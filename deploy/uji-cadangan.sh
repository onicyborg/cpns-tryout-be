#!/usr/bin/env bash
# Memulihkan cadangan terbaru ke database sementara, lalu membandingkan jumlah barisnya. Database asli tidak disentuh.
set -euo pipefail
cd "$(dirname "$0")"
file=$(ls -t cadangan/jitu-*.dump | head -1)
db() { docker compose exec -T db "$@"; }
db dropdb -U jitu --if-exists jitu_uji_cadangan
db createdb -U jitu jitu_uji_cadangan
trap 'db dropdb -U jitu --if-exists jitu_uji_cadangan' EXIT
db pg_restore -U jitu -d jitu_uji_cadangan --no-owner --exit-on-error < "$file"
count='select (select count(*) from users), (select count(*) from questions), (select count(*) from attempts)'
echo "$file"
echo "Asli     : $(db psql -U jitu -d jitu -Atc "$count" < /dev/null)"
echo "Cadangan : $(db psql -U jitu -d jitu_uji_cadangan -Atc "$count" < /dev/null)"
