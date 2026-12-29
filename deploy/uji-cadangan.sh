#!/usr/bin/env bash
# Memulihkan cadangan terbaru ke database sementara, lalu membandingkan jumlah barisnya. Database asli tidak disentuh.
set -euo pipefail
cd "$(dirname "$0")"
file=$(ls -t cadangan/jitu-*.dump | head -1)
echo "$file"
./compose.sh run --rm -T pg sh -euc '
  salinan="${DATABASE_URL%/*}/jitu_uji_cadangan"
  hapus() { psql "$DATABASE_URL" -qc "drop database if exists jitu_uji_cadangan"; }
  hapus
  trap hapus EXIT
  psql "$DATABASE_URL" -qc "create database jitu_uji_cadangan"
  pg_restore -d "$salinan" --no-owner --exit-on-error
  jumlah="select (select count(*) from users), (select count(*) from questions), (select count(*) from attempts)"
  echo "Asli     : $(psql "$DATABASE_URL" -Atc "$jumlah")"
  echo "Cadangan : $(psql "$salinan" -Atc "$jumlah")"
' < "$file"
