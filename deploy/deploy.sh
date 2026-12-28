#!/usr/bin/env bash
# Membangun, memigrasi, lalu mengaktifkan versi baru. Kalau tidak sehat, versi sebelumnya dihidupkan lagi.
set -euo pipefail
cd "$(dirname "$0")"

previous=$(cat .versi 2>/dev/null || true)
export TAG="$(git -C .. rev-parse --short HEAD)-$(git -C ../../cpns-tryout-fe rev-parse --short HEAD)"
port=$(sed -n 's/^WEB_PORT=//p' .env)

docker compose --profile alat build
if [ -n "$previous" ]; then ./backup.sh; fi
docker compose run --rm migrate
docker compose up -d

for _ in $(seq 30); do
  # 401 berarti web, API, dan jalur di antara keduanya hidup.
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${port:-3100}/api/v1/me" || true)
  if [ "$code" = 401 ] && docker compose exec -T api node -e "fetch('http://localhost:4000/health/ready').then((r) => process.exit(r.ok ? 0 : 1))"; then
    echo "$TAG" > .versi
    echo "Aktif: $TAG"
    exit 0
  fi
  sleep 2
done

docker compose logs --tail 40 api web
if [ -n "$previous" ]; then
  TAG=$previous docker compose up -d
  echo "Versi baru tidak sehat. Kembali ke $previous." >&2
fi
exit 1
