#!/bin/bash
# ITC-HOST: update agent + panel gateway + web + developer environments.  sudo bash ~/mk-src/configs/itc/update-gw.sh
# Does not touch Tailscale settings, ufw, sshd or any other service.
set -eu
[[ $EUID -eq 0 ]] || { echo "sudo bilan ishga tushiring"; exit 1; }
src="$(cd "$(dirname "$0")/../.." && pwd)"  # ~/mk-src: agent, configs and web/dist uploaded from the PC
pkg=/opt/mirkomil/src/agent/mirkomil
web=/usr/share/itc-host/web
gwuser="$(systemctl show -p User --value itc-gateway)"
[[ -n "$gwuser" && "$gwuser" != root ]] || { echo "gateway foydalanuvchisi topilmadi"; exit 1; }
[[ -f "$src/agent/mirkomil/gateway/bot.py" && -f "$src/web/dist/index.html" && -f "$src/configs/itc/itc-devenv.sh" && -f "$src/configs/itc/itc-appshell.sh" ]] || { echo "manba topilmadi: $src"; exit 1; }

# 0) tests: the new code must pass them before anything on the server changes.
#    Failing tests stop the update and ask; no answer (or no terminal) means "no". ITC_FORCE=1 skips the question.
ask_anyway() {
  local a=""
  [[ "${ITC_FORCE:-0}" == 1 ]] && { echo "!!! ITC_FORCE=1: xatolarga qaramay o'rnatilmoqda"; return 0; }
  if [[ -t 0 ]]; then read -r -p "!!! $1. Hech narsa o'zgartirilmadi. Baribir o'rnatilsinmi? [y/N] " a; fi
  [[ "$a" =~ ^[yYhH]$ ]] || { echo ">>> O'rnatilmadi. Server eski versiyada ishlashda davom etyapti."; exit 2; }
}
if [[ -d "$src/tests/agent" ]]; then
  python3 -c 'import pytest' 2>/dev/null || DEBIAN_FRONTEND=noninteractive timeout 300 apt-get install -y -q python3-pytest >/dev/null 2>&1 || true
  tdir="$(mktemp -d)"; cp -a "$src/agent" "$src/tests" "$tdir/"; chown -R "$gwuser" "$tdir"
  if python3 -c 'import pytest' 2>/dev/null; then
    echo ">>> Testlar ishga tushirilmoqda..."
    if (cd "$tdir" && runuser -u "$gwuser" -- env PYTHONPATH="$tdir/agent" PYTHONDONTWRITEBYTECODE=1 timeout 900 python3 -m pytest -q -p no:cacheprovider tests/agent) >"$tdir/log" 2>&1; then
      echo ">>> Testlar o'tdi: $(tail -1 "$tdir/log")"
    else
      tail -40 "$tdir/log"; rm -rf "$tdir"; ask_anyway "Testlarda xato bor"
    fi
  else
    # no pytest (offline): at least every module must compile and the entry points must import
    if (cd "$tdir" && runuser -u "$gwuser" -- env PYTHONPATH="$tdir/agent" python3 -c 'import compileall,sys; sys.exit(0 if compileall.compile_dir("agent", quiet=1, legacy=False, workers=0) else 1); ' && runuser -u "$gwuser" -- env PYTHONPATH="$tdir/agent" python3 -c 'import mirkomil.gateway.app') >"$tdir/log" 2>&1; then
      echo ">>> pytest yo'q: kod kompilyatsiya va import tekshiruvidan o'tdi"
    else
      tail -40 "$tdir/log"; rm -rf "$tdir"; ask_anyway "Kod import bo'lmayapti"
    fi
  fi
  rm -rf "$tdir"
fi

# 1) developer environments: one root script + exactly one sudoers rule for the gateway user
install -m 0755 -o root -g root "$src/configs/itc/itc-devenv.sh" /usr/local/sbin/itc-devenv
install -m 0755 -o root -g root "$src/configs/itc/itc-appshell.sh" /usr/local/sbin/itc-appshell
# `itc` command in developers' terminals; it talks to the gateway's local socket in /run/itc-host
[[ -f "$src/configs/itc/itc-cli.py" ]] && install -m 0755 -o root -g root "$src/configs/itc/itc-cli.py" /usr/local/bin/itc
dropin=/etc/systemd/system/itc-gateway.service.d
install -d -m 0755 "$dropin"
printf '# Managed by mirkomil-server
[Service]
RuntimeDirectory=itc-host
RuntimeDirectoryMode=0755
' >"$dropin/50-dev-socket.conf"
systemctl daemon-reload
getent group itc-devs >/dev/null || groupadd --system itc-devs
rule="$(mktemp)"
printf '# Managed by mirkomil-server — ITC-HOST developer environments\n%s ALL=(root) NOPASSWD: /usr/local/sbin/itc-devenv, /usr/local/sbin/itc-appshell\n' "$gwuser" >"$rule"
chmod 0440 "$rule"
if visudo -cf "$rule" >/dev/null 2>&1; then install -m 0440 -o root -g root "$rule" /etc/sudoers.d/itc-gateway; fi
rm -f "$rule"

# 1b) PAM service for the owner's web terminal: the gateway checks its own user's Linux password
#     (pam_unix through the setuid unix_chkpwd helper; no root, nothing stored)
printf '# Managed by mirkomil-server — ITC-HOST web terminal password check\nauth    required pam_unix.so\naccount required pam_unix.so\n' >/etc/pam.d/itc-terminal
chmod 0644 /etc/pam.d/itc-terminal

# 2) a real certificate when Tailscale HTTPS certificates are enabled (only fetches a cert, changes no setting)
host="$(tailscale status --json | jq -r '.Self.DNSName // empty' | sed 's/\.$//')"
tls=/etc/itc-host/tls
if [[ -n "$host" ]] && timeout 60 tailscale cert --cert-file "$tls/cert.new" --key-file "$tls/key.new" "$host" >/dev/null 2>&1; then
  mv "$tls/cert.new" "$tls/cert.pem"; mv "$tls/key.new" "$tls/key.pem"
  chown root:"$gwuser" "$tls"/cert.pem "$tls"/key.pem; chmod 0640 "$tls"/cert.pem "$tls"/key.pem
  echo ">>> TLS: haqiqiy Tailscale sertifikati"
else
  rm -f "$tls/cert.new" "$tls/key.new"
fi

# 2b) server owners (bosh super adminlar): every login here is an owner with every right, and owners
# cannot manage one another. Only adds ids, never removes one. GitHub ids never change; logins can.
OWNERS="mirkomilcoder Xusanbek0039"
gwenv=/etc/itc-host/gateway.env
mkconf=/etc/mirkomil/config.env
if [[ -f "$gwenv" ]]; then
  ids="$(sed -n 's/^ITC_ALLOWED_GITHUB_IDS="\{0,1\}\([0-9, ]*\)"\{0,1\}$/\1/p' "$gwenv" | tail -1 | tr -d ' ')"
  added=""
  for login in $OWNERS; do
    id="$(curl -fsS --max-time 15 -H 'Accept: application/vnd.github+json' "https://api.github.com/users/$login" | jq -r 'select(.type=="User") | .id // empty' || true)"
    if [[ ! "$id" =~ ^[0-9]+$ ]]; then echo "!!! GitHub'dan @$login ID sini olib bo'lmadi — egalar ro'yxati o'zgartirilmadi"; continue; fi
    [[ ",$ids," == *",$id,"* ]] || { ids="${ids:+$ids,}$id"; added="$added @$login"; }
  done
  if [[ -n "$added" ]]; then
    tmp="$(mktemp)"; grep -v '^ITC_ALLOWED_GITHUB_IDS=' "$gwenv" >"$tmp" || true
    printf 'ITC_ALLOWED_GITHUB_IDS="%s"\n' "$ids" >>"$tmp"
    cat "$tmp" >"$gwenv"; rm -f "$tmp"   # keeps the file's owner and 0640 mode
    echo ">>> Server egalari qo'shildi:$added (id: $ids)"
  fi
  # the installer rebuilds gateway.env from config.env: keep both owners there too
  if [[ -n "$added" && -f "$mkconf" ]]; then
    tmp="$(mktemp)"; grep -v -e '^MK_GITHUB_ADMINS=' -e '^MK_GITHUB_ADMIN_IDS=' "$mkconf" >"$tmp" || true
    printf 'MK_GITHUB_ADMINS="%s"\nMK_GITHUB_ADMIN_IDS="%s"\n' "${OWNERS// /,}" "$ids" >>"$tmp"
    cat "$tmp" >"$mkconf"; rm -f "$tmp"
  fi
fi

# 3) agent package + web, swapped whole, rolled back if any service does not come up
rm -rf "$pkg.new" "$pkg.bak"
cp -a "$src/agent/mirkomil" "$pkg.new"
find "$pkg.new" -name __pycache__ -prune -exec rm -rf {} +
chown -R root:root "$pkg.new"; chmod -R go-w "$pkg.new"
mv "$pkg" "$pkg.bak"; mv "$pkg.new" "$pkg"
rm -rf "$web.new" "$web.old"; cp -a "$src/web/dist" "$web.new"; chown -R root:root "$web.new"
mv "$web" "$web.old"; mv "$web.new" "$web"
# build templates (Node/frontend/Python Dockerfiles): read by each deploy, nothing to restart
tpl=/opt/mirkomil/src/paas/templates
if [[ -f "$src/paas/templates/node.Dockerfile" ]]; then
  rm -rf "$tpl.new" "$tpl.old"; cp -a "$src/paas/templates" "$tpl.new"; chown -R root:root "$tpl.new"; chmod -R go-w "$tpl.new"
  [[ -d "$tpl" ]] && mv "$tpl" "$tpl.old"; mv "$tpl.new" "$tpl"; rm -rf "$tpl.old"
fi

systemctl restart mirkomil-helper mirkomil-guardian itc-gateway
ok=0
for _ in $(seq 1 25); do
  if systemctl is-active --quiet mirkomil-helper mirkomil-guardian && curl -fsk --max-time 3 https://127.0.0.1:8443/healthz >/dev/null 2>&1; then ok=1; break; fi
  sleep 1
done
if ((ok)) && systemctl is-active --quiet mirkomil-guardian; then
  rm -rf "$pkg.bak" "$web.old"
  echo ">>> Yangilandi: agent, helper, gateway va panel ishlayapti."
else
  echo "!!! Xizmat ishga tushmadi — eski versiya qaytarilmoqda"
  journalctl -u mirkomil-guardian -u mirkomil-helper -u itc-gateway -n 25 --no-pager
  rm -rf "$pkg"; mv "$pkg.bak" "$pkg"; rm -rf "$web"; mv "$web.old" "$web"
  systemctl restart mirkomil-helper mirkomil-guardian itc-gateway
fi
