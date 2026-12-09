#!/bin/bash
# Managed by ITC-HOST — edits are overwritten by the updater.
# ITC-HOST: download a release from GitHub, check it, test it, install it.
#
#   sudo itc-host update              the latest release (nothing to do if it is already installed)
#   sudo itc-host update --check      only say whether there is a newer one (exit 10 = there is)
#   sudo itc-host update --force      reinstall even the same version
#   sudo itc-host update v3.0.1       exactly this version (also to go back to an older one)
#
# The release's own configs/itc/update.sh does the rest: tests first (failing tests change nothing and
# ask), backup, install, health checks, automatic rollback.
set -Eeuo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
REPO="${ITC_REPO:-mirkomilcoder/itc-host}"
ASSET=itc-host.tar.gz
DIR=/var/cache/itc-host/releases   # never under a folder the updater renames
cur="$(cat /opt/itc-host/src/VERSION 2>/dev/null || echo none)"

[[ $EUID -eq 0 ]] || exec sudo "$0" "$@"
check=0; force=0; want=""
for a in "$@"; do
  case "$a" in
    --check) check=1 ;;
    --force) force=1 ;;
    v[0-9]*) want="$a" ;;
    *) echo "Foydalanish: itc-host update [--check] [--force] [vX.Y.Z]" >&2; exit 2 ;;
  esac
done

latest_tag() {
  # 1) the web redirect github.com/…/releases/latest → …/releases/tag/vX.Y.Z (no API rate limit)
  local loc
  loc="$(curl -fsSI --max-time 30 -o /dev/null -w '%{redirect_url}' "https://github.com/$REPO/releases/latest" 2>/dev/null)" || loc=""
  if [[ "$loc" =~ /releases/tag/(v[0-9]+\.[0-9]+\.[0-9]+)$ ]]; then echo "${BASH_REMATCH[1]}"; return; fi
  # 2) the API (60 requests an hour per IP without a token; 403 when that is used up)
  curl -fsSL --max-time 30 -H 'Accept: application/vnd.github+json' -H 'User-Agent: itc-host-updater' \
       "https://api.github.com/repos/$REPO/releases/latest" | jq -r '.tag_name // empty'
}
if [[ -z "$want" ]]; then
  want="$(latest_tag)" || true
fi
[[ "$want" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || {
  echo "GitHub'dan so'nggi versiyani aniqlab bo'lmadi (GitHub cheklovi yoki tarmoq)." >&2
  echo "Aniq versiya bilan urinib ko'ring: sudo itc-update vX.Y.Z  (ro'yxat: https://github.com/$REPO/releases)" >&2
  exit 1; }

if ((check)); then
  if [[ "$want" == "$cur" ]]; then echo "Eng so'nggi versiya o'rnatilgan: $cur"; exit 0; fi
  echo "Yangi versiya bor: $want (hozir: $cur). O'rnatish: sudo itc-host update"; exit 10
fi
if [[ "$want" == "$cur" && $force == 0 ]]; then
  echo "Eng so'nggi versiya o'rnatilgan: $cur  (qayta o'rnatish: sudo itc-host update --force)"; exit 0
fi

echo ">>> $cur → $want yuklab olinmoqda"
d="$DIR/$want"
rm -rf "$d"; install -d -m 0700 "$d"
base="https://github.com/$REPO/releases/download/$want"
curl -fL --retry 3 --max-time 600 -o "$d/$ASSET" "$base/$ASSET"
curl -fL --retry 3 --max-time 60 -o "$d/$ASSET.sha256" "$base/$ASSET.sha256"
(cd "$d" && sha256sum -c --status "$ASSET.sha256") || { echo "!!! checksum mos emas — fayl buzilgan, o'rnatilmadi" >&2; rm -rf "$d"; exit 1; }
tar -xzf "$d/$ASSET" --no-same-owner --no-same-permissions -C "$d"
[[ "$(cat "$d/itc-host/VERSION" 2>/dev/null)" == "$want" ]] || { echo "!!! relizdagi versiya mos emas" >&2; exit 1; }
rm -f "$d/$ASSET"
exec bash "$d/itc-host/configs/itc/update.sh"
