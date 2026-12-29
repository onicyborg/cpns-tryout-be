#!/usr/bin/env bash
# Dipanggil lewat kunci SSH khusus dari workflow GitHub: `receive-release.sh api` atau `web`.
# Menjalankan image baru setelah migrasi, lalu kembali ke rilis sebelumnya kalau tidak sehat.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
case "${1:-}" in
  api) image=ghcr.io/onicyborg/cpns-tryout-be ;;
  web) image=ghcr.io/onicyborg/cpns-tryout-fe ;;
  *) exit 2 ;;
esac
is_digest() { [[ $1 =~ ^sha256:[a-f0-9]{64}$ ]]; }
read -r digest
read -r registry_user
read -r registry_token
is_digest "$digest" && [[ $registry_user =~ ^[a-zA-Z0-9_-]+$ ]] || { echo 'Data rilis tidak sah.' >&2; exit 1; }
if [[ $1 == api ]]; then
  read -r migrate_digest
  is_digest "$migrate_digest" || { echo 'Digest migrasi tidak sah.' >&2; exit 1; }
  if ! IFS= read -r -d '' runtime_env || [[ ! $runtime_env =~ [^[:space:]] ]]; then
    echo 'VPS_ENV kosong atau terpotong.' >&2
    exit 1
  fi
fi

exec 9>release.lock
flock 9
export DOCKER_CONFIG
DOCKER_CONFIG=$(mktemp -d)
trap 'rm -rf "$DOCKER_CONFIG"' EXIT
printf '%s' "$registry_token" | docker login ghcr.io -u "$registry_user" --password-stdin >/dev/null
unset registry_token
docker pull --quiet "$image@$digest"
if [[ $1 == api ]]; then
  docker pull --quiet "$image@$migrate_digest"
  printf '%s\n' "$runtime_env" > api.env.next
  unset runtime_env
  printf '%s\n' "$image@$migrate_digest" > migrate.image
fi
printf '%s\n' "$image@$digest" > "$1.image"
if [[ ! -s api.image || ! -s web.image ]]; then
  echo 'Image siap. Menunggu repo yang satu lagi mengirim image-nya.'
  exit 0
fi

runtime_file=api.env
if [[ -s api.env.next ]]; then runtime_file=api.env.next; fi
printf 'API_IMAGE=%s\nMIGRATE_IMAGE=%s\nWEB_IMAGE=%s\n' "$(<api.image)" "$(<migrate.image)" "$(<web.image)" > release.next

compose() {
  local env=$1 release=$2
  shift 2
  # stdin ditutup supaya perintah di dalam container tidak menunggu masukan dari SSH.
  docker compose -f compose.release.yaml --env-file "$env" --env-file "$release" "$@" < /dev/null
}
next() { compose "$runtime_file" release.next "$@"; }
release() {
  next pull --quiet db &&
    next up -d --wait --wait-timeout 120 db &&
    { [[ ! -s release.env ]] || ./backup.sh; } &&
    next run --rm migrate &&
    next up -d --pull never --wait --wait-timeout 240 &&
    # 401 berarti web, API, dan jalur di antara keduanya hidup.
    [[ $(curl -s --max-time 10 -o /dev/null -w '%{http_code}' http://127.0.0.1:18090/api/v1/me) == 401 ]]
}

if release; then
  if [[ $runtime_file == api.env.next ]]; then mv api.env.next api.env; fi
  mv release.next release.env
  echo 'Rilis aktif.'
  exit 0
fi
echo 'Rilis baru tidak sehat.' >&2
next logs --tail 40 api web >&2 || true
if [[ -s release.env ]]; then
  # Image yang gagal dilupakan, supaya tidak ikut terbawa saat repo yang satu lagi dirilis.
  for name in api migrate web; do sed -n "s/^${name^^}_IMAGE=//p" release.env > "$name.image"; done
  rm -f api.env.next release.next
  compose api.env release.env up -d --pull never --wait --wait-timeout 240
  echo 'Kembali ke rilis sebelumnya.' >&2
else
  next down
fi
exit 1
