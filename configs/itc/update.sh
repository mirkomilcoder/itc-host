#!/bin/bash
# ITC-HOST updater. Runs from an unpacked release (or a checkout uploaded from the PC):
#     sudo bash <release>/configs/itc/update.sh            usually via:  sudo itc-host update
#
#   0. tests of the NEW code run first — failing tests change nothing and ask (ITC_FORCE=1: no question)
#   1. waits for running deploys, backs up settings and state
#   2. pre-v3 servers: moves everything to the itc-host names (paths, units, user/group) — once
#   3. installs code, panel, units, scripts; restarts; health checks
#   4. any failed check → everything goes back to how it was (code, units, names, folders)
#   5. after a good start: Docker networks per service (itc_host netsplit), cleanup timer, firewall
#
# Never touches Tailscale's settings, sshd's settings or ufw's rules; never restarts tailscaled or sshd.
set -Eeuo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C.UTF-8
umask 022

src="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
[[ $EUID -eq 0 ]] || { echo "sudo bilan ishga tushiring: sudo bash $0"; exit 1; }
# Run from a private copy: step 2 moves /var/lib/itc-host and /opt, where a release may have been unpacked.
if [[ "${ITC_UPDATE_COPY:-}" != "$src" ]]; then
  run="$(mktemp -d /run/itc-update.XXXXXX)"
  (cd "$src" && tar --exclude='./web/node_modules' --exclude='./.git' -cf - .) | tar -xf - -C "$run"
  ITC_UPDATE_COPY="$run" exec bash "$run/configs/itc/update.sh" "$@"
fi
trap 'rm -rf "$src"' EXIT
VERSION="$(cat "$src/VERSION" 2>/dev/null || echo "dev-$(date +%Y%m%d%H%M)")"
LOG=/var/log/itc-host-update.log
OPT=/opt/itc-host
WEB=/usr/share/itc-host/web
DATA=/var/lib/itc-host
GWSTATE=/var/lib/itc-gateway
ETC=/etc/itc-host
BK=/var/backups/itc-host
SYSD=/etc/systemd/system
STAMP="$(date +%Y%m%d-%H%M%S)"

mkdir -p "$(dirname "$LOG")"; touch "$LOG"; chmod 0600 "$LOG"
B=$'\e[1m'; G=$'\e[32m'; R=$'\e[31m'; Y=$'\e[33m'; X=$'\e[0m'
[[ -t 1 ]] || { B=""; G=""; R=""; Y=""; X=""; }
exec > >(tee -a "$LOG") 2>&1
say()  { printf '%s>>>%s %s\n' "$B" "$X" "$*"; }
ok()   { printf '%s ok %s %s\n' "$G" "$X" "$*"; }
warn() { printf '%s !! %s %s\n' "$Y" "$X" "$*"; }
die()  { printf '%s xx %s %s\n' "$R" "$X" "$*"; exit 1; }
echo; say "ITC-HOST yangilash: $VERSION  ($(date '+%F %T'))"

for f in agent/itc_host/gateway/app.py web/dist/index.html configs/itc/itc-devenv.sh configs/itc/itc-firewall.sh \
         configs/systemd/itc-gateway.service.tmpl bin/itc-host; do
  [[ -f "$src/$f" ]] || die "reliz to'liq emas: $f yo'q ($src)"
done

gwuser="$(systemctl show -p User --value itc-gateway 2>/dev/null || true)"
[[ -n "$gwuser" && "$gwuser" != root ]] || die "itc-gateway topilmadi — yangi serverga o'rnatish: install.sh"
id "$gwuser" >/dev/null 2>&1 || die "gateway foydalanuvchisi yo'q: $gwuser"

# ---------------------------------------------------------------- 0) tests

ask_anyway() {
  local a=""
  [[ "${ITC_FORCE:-0}" == 1 ]] && { warn "ITC_FORCE=1: xatolarga qaramay o'rnatilmoqda"; return 0; }
  if [[ -t 0 ]]; then read -r -p "!!! $1. Serverda hech narsa o'zgarmadi. Baribir o'rnatilsinmi? [y/N] " a; fi
  [[ "$a" =~ ^[yYhH]$ ]] || { say "O'rnatilmadi. Server eski versiyada ishlashda davom etyapti."; exit 2; }
}

say "0/5 Testlar"
# Commands under `timeout` run in a background process group: anything that touches the terminal is
# stopped by the kernel (SIGTTOU/SIGTTIN) and never finishes. Keep stdin off the tty and kill hard on timeout.
if ! python3 -c 'import pytest' 2>/dev/null; then
  say "pytest o'rnatilmoqda (ko'pi bilan 5 daqiqa)"
  DEBIAN_FRONTEND=noninteractive timeout -k 10 300 apt-get install -y -q -o DPkg::Lock::Timeout=120 python3-pytest \
    </dev/null >/dev/null 2>&1 || warn "pytest o'rnatilmadi — oddiy import tekshiruvi ishlatiladi"
fi
tdir="$(mktemp -d)"; trap 'rm -rf "$tdir" "$src"' EXIT
cp -a "$src/agent" "$src/tests" "$src/paas" "$tdir/" 2>/dev/null || cp -a "$src/agent" "$tdir/"
# what the tests read besides the code: the Claude plugin and its marketplace file (optional in older releases)
for d in plugins .claude-plugin; do [[ -d "$src/$d" ]] && cp -a "$src/$d" "$tdir/"; done
chown -R "$gwuser" "$tdir"
bad=0
for f in "$src"/configs/itc/*.sh "$src"/configs/tailscale/*.sh "$src"/bin/itc-host; do bash -n "$f" || bad=1; done
((bad)) && ask_anyway "Skriptlarda sintaksis xatosi bor"
if python3 -c 'import pytest' 2>/dev/null && [[ -d "$tdir/tests/agent" ]]; then
  if (cd "$tdir" && runuser -u "$gwuser" -- env PYTHONPATH="$tdir/agent" PYTHONDONTWRITEBYTECODE=1 \
        timeout -k 10 900 python3 -m pytest -q -p no:cacheprovider tests/agent) </dev/null >"$tdir/log" 2>&1; then
    ok "testlar o'tdi: $(tail -1 "$tdir/log")"
  else
    tail -40 "$tdir/log"; ask_anyway "Testlarda xato bor"
  fi
elif (cd "$tdir" && runuser -u "$gwuser" -- env PYTHONPATH="$tdir/agent" PYTHONDONTWRITEBYTECODE=1 python3 -c \
        'import compileall,sys,itc_host.gateway.app,itc_host.guardian,itc_host.helper; sys.exit(0 if compileall.compile_dir("agent",quiet=1,legacy=False,workers=0) else 1)') \
        >"$tdir/log" 2>&1; then
  ok "pytest yo'q: kod kompilyatsiya va import tekshiruvidan o'tdi"
else
  tail -40 "$tdir/log"; ask_anyway "Kod import bo'lmayapti"
fi

# ---------------------------------------------------------------- 1) quiet moment + backup

say "1/5 Zaxira"
for _ in $(seq 1 60); do
  running="$(systemctl list-units --state=activating,active --no-legend --plain 'itc-deploy-*' 'mk-deploy-*' 2>/dev/null | awk '{print $1}')"
  [[ -z "$running" ]] && break
  ((_ == 1)) && say "deploy tugashini kutyapman: $running"
  sleep 10
done
[[ -z "${running:-}" ]] || ask_anyway "Deploy hali tugamadi ($running)"

install -d -m 0700 "$BK"
bk="$BK/pre-$VERSION-$STAMP.tar.gz"
tar -czf "$bk" --ignore-failed-read --warning=no-file-changed \
    --exclude='*/deploys/*' --exclude='*/repo/*' --exclude='*/build/*' --exclude='*/src/*' --exclude='*.log' \
    /etc/itc-host /etc/mirkomil /var/lib/itc-host /var/lib/mirkomil /var/lib/itc-gateway \
    "$SYSD"/itc-* "$SYSD"/mirkomil-* "$SYSD"/itc-gateway.service.d /etc/sudoers.d/itc-gateway 2>/dev/null || true
chmod 0600 "$bk"
ok "zaxira: $bk ($(du -h "$bk" | cut -f1))"

# ---------------------------------------------------------------- 2) v3 names (once)

LEGACY=0
[[ -e /opt/mirkomil && ! -L /opt/mirkomil ]] && LEGACY=1
[[ -e /var/lib/mirkomil && ! -L /var/lib/mirkomil ]] && LEGACY=1
UNDO="$BK/undo-$STAMP"
# An earlier run that renamed everything but did not finish: keep using its undo records.
for d in $(printf '%s\n' "$BK"/undo-* | sort -r); do
  if [[ -f "$d/migrated" && ! -f "$d/finished" ]]; then
    UNDO="$d"; warn "oldingi tugallanmagan yangilanish davom ettirilmoqda ($(basename "$d"))"; break
  fi
done
install -d -m 0700 "$UNDO"
OLD_UNITS=(mirkomil-guardian.service mirkomil-helper.service mirkomil-tunnel.service mirkomil-ts-guard.service mirkomil-ts-guard.timer)

stop_core() {
  systemctl stop itc-gateway 2>/dev/null || true
  systemctl stop itc-guardian itc-helper mirkomil-guardian mirkomil-helper 2>/dev/null || true
}

migrate_up() {
  say "2/5 Nomlar: mirkomil → itc-host"
  touch "$UNDO/migrated"   # first: a run that stops half way is undone or resumed from these records
  for u in "${OLD_UNITS[@]}"; do [[ -f "$SYSD/$u" ]] && cp -a "$SYSD/$u" "$UNDO/"; done
  [[ -d "$SYSD/itc-gateway.service.d" ]] && cp -a "$SYSD/itc-gateway.service.d" "$UNDO/"
  cp -a "$SYSD/itc-gateway.service" "$UNDO/" 2>/dev/null || true
  stop_core
  systemctl stop mirkomil-ts-guard.timer 2>/dev/null || true
  # gateway state first: /var/lib/itc-host becomes the platform's folder
  if [[ -f /var/lib/itc-host/people.db || -f /var/lib/itc-host/sessions.db ]] && [[ ! -e "$GWSTATE" ]]; then
    mv /var/lib/itc-host "$GWSTATE"; echo gw >"$UNDO/moved-gwstate"
  fi
  if [[ -d /var/lib/mirkomil && ! -L /var/lib/mirkomil && ! -e "$DATA" ]]; then
    mv /var/lib/mirkomil "$DATA"; ln -s "$DATA" /var/lib/mirkomil; echo data >"$UNDO/moved-data"
  fi
  if [[ -d /opt/mirkomil && ! -L /opt/mirkomil && ! -e "$OPT" ]]; then
    mv /opt/mirkomil "$OPT"; ln -s "$OPT" /opt/mirkomil; echo opt >"$UNDO/moved-opt"
  fi
  if [[ -d /etc/mirkomil && ! -L /etc/mirkomil ]]; then
    install -d -m 0751 -o root -g root "$ETC"
    for f in /etc/mirkomil/*; do
      [[ -e "$f" ]] || continue
      [[ -e "$ETC/$(basename "$f")" ]] || { mv "$f" "$ETC/"; basename "$f" >>"$UNDO/moved-etc"; }
    done
    rmdir /etc/mirkomil 2>/dev/null && ln -s "$ETC" /etc/mirkomil
  fi
  # the Guardian's system user and the role groups (same uid/gid: file ownership stays right)
  if id -u mirkomil >/dev/null 2>&1 && ! id -u itc-host >/dev/null 2>&1; then
    usermod -l itc-host mirkomil; echo user >"$UNDO/renamed-user"
  fi
  if getent group mirkomil >/dev/null && ! getent group itc-host >/dev/null; then
    groupmod -n itc-host mirkomil; echo group >"$UNDO/renamed-group"
  fi
  for g in admin dev viewer; do
    if getent group "mirkomil-$g" >/dev/null && ! getent group "itc-host-$g" >/dev/null; then
      groupmod -n "itc-host-$g" "mirkomil-$g"; echo "$g" >>"$UNDO/renamed-roles"
    fi
  done
  # system settings files: same content, new names (each service re-reads them at its own pace)
  local pair from to
  for pair in /etc/sysctl.d/90-mirkomil.conf:/etc/sysctl.d/90-itc-host.conf \
              /etc/systemd/journald.conf.d/50-mirkomil.conf:/etc/systemd/journald.conf.d/50-itc-host.conf \
              /etc/systemd/logind.conf.d/50-mirkomil.conf:/etc/systemd/logind.conf.d/50-itc-host.conf \
              /etc/fail2ban/jail.d/50-mirkomil.local:/etc/fail2ban/jail.d/50-itc-host.local \
              /etc/apt/apt.conf.d/21mirkomil-auto-upgrades:/etc/apt/apt.conf.d/21itc-host-auto-upgrades \
              /etc/apt/apt.conf.d/52mirkomil-unattended-upgrades:/etc/apt/apt.conf.d/52itc-host-unattended-upgrades \
              /etc/tmpfiles.d/mirkomil.conf:/etc/tmpfiles.d/itc-host.conf \
              /etc/systemd/system/tailscaled.service.d/50-mirkomil.conf:/etc/systemd/system/tailscaled.service.d/50-itc-host.conf \
              /var/log/mirkomil-install.log:/var/log/itc-host-install.log; do
    from="${pair%%:*}"; to="${pair##*:}"
    if [[ -e "$from" && ! -e "$to" ]]; then mv "$from" "$to"; echo "$pair" >>"$UNDO/renamed-files"; fi
  done
  # sshd: same file, new name — validated; nothing is reloaded (open sessions and the next login are unaffected)
  if [[ -f /etc/ssh/sshd_config.d/00-mirkomil.conf && ! -e /etc/ssh/sshd_config.d/00-itc-host.conf ]]; then
    mv /etc/ssh/sshd_config.d/00-mirkomil.conf /etc/ssh/sshd_config.d/00-itc-host.conf
    if sshd -t 2>/dev/null; then echo "ssh" >"$UNDO/renamed-ssh"
    else mv /etc/ssh/sshd_config.d/00-itc-host.conf /etc/ssh/sshd_config.d/00-mirkomil.conf; fi
  fi
  [[ -d /var/backups/mirkomil && ! -e "$BK/installer" ]] && mv /var/backups/mirkomil "$BK/installer"
  rm -f /usr/local/bin/mirkomil /usr/local/sbin/mirkomil-ts-guard
  for u in "${OLD_UNITS[@]}"; do systemctl disable "$u" >/dev/null 2>&1 || true; done
  rm -f "${OLD_UNITS[@]/#/$SYSD/}"
  rm -rf "$SYSD/itc-gateway.service.d/50-dev-socket.conf"
  ok "nomlar o'zgartirildi (eski yo'llarda moslik havolalari qoldirildi)"
}

migrate_down() { # exactly the reverse, for a failed first v3 start
  warn "v3 ga o'tish qaytarilmoqda"
  stop_core; systemctl stop itc-tunnel itc-ts-guard.timer 2>/dev/null || true
  systemctl disable itc-guardian itc-helper itc-tunnel itc-ts-guard.timer itc-firewall itc-cleanup.timer >/dev/null 2>&1 || true
  rm -f "$SYSD"/itc-guardian.service "$SYSD"/itc-helper.service "$SYSD"/itc-tunnel.service "$SYSD"/itc-ts-guard.* \
        "$SYSD"/itc-cleanup.* "$SYSD"/itc-firewall.service "$SYSD"/docker.service.d/50-itc-firewall.conf
  /usr/local/sbin/itc-firewall remove >/dev/null 2>&1 || true
  if [[ -f "$UNDO/renamed-files" ]]; then
    while IFS= read -r pair; do mv "${pair##*:}" "${pair%%:*}" 2>/dev/null || true; done <"$UNDO/renamed-files"
  fi
  [[ -f "$UNDO/renamed-ssh" ]] && mv /etc/ssh/sshd_config.d/00-itc-host.conf /etc/ssh/sshd_config.d/00-mirkomil.conf
  if [[ -f "$UNDO/renamed-roles" ]]; then
    while IFS= read -r g; do groupmod -n "mirkomil-$g" "itc-host-$g"; done <"$UNDO/renamed-roles"
  fi
  [[ -f "$UNDO/renamed-group" ]] && groupmod -n mirkomil itc-host
  [[ -f "$UNDO/renamed-user" ]] && usermod -l mirkomil itc-host
  if [[ -f "$UNDO/moved-etc" ]]; then
    rm -f /etc/mirkomil; install -d -m 0755 /etc/mirkomil
    while IFS= read -r f; do mv "$ETC/$f" /etc/mirkomil/; done <"$UNDO/moved-etc"
  fi
  [[ -f "$UNDO/moved-opt" ]] && { rm -f /opt/mirkomil; mv "$OPT" /opt/mirkomil; }
  [[ -f "$UNDO/moved-data" ]] && { rm -f /var/lib/mirkomil; mv "$DATA" /var/lib/mirkomil; }
  [[ -f "$UNDO/moved-gwstate" ]] && mv "$GWSTATE" /var/lib/itc-host
  for u in "${OLD_UNITS[@]}"; do [[ -f "$UNDO/$u" ]] && cp -a "$UNDO/$u" "$SYSD/"; done
  [[ -f "$UNDO/itc-gateway.service" ]] && cp -a "$UNDO/itc-gateway.service" "$SYSD/"
  [[ -d "$UNDO/itc-gateway.service.d" ]] && cp -a "$UNDO/itc-gateway.service.d/." "$SYSD/itc-gateway.service.d/"
  systemctl daemon-reload
  systemctl enable --now mirkomil-helper mirkomil-guardian mirkomil-ts-guard.timer >/dev/null 2>&1 || true
  if [[ -f /var/lib/mirkomil/tunnel/private/tunnel.env ]]; then
    systemctl enable --now mirkomil-tunnel >/dev/null 2>&1 || true
  fi
  systemctl restart itc-gateway || true
}

SWAPPED_SRC=0; SWAPPED_WEB=0
rollback() {
  trap - ERR; set +e
  [[ -e "$UNDO/rolled-back-$STAMP" ]] && return 0; touch "$UNDO/rolled-back-$STAMP"
  warn "hammasi avvalgi holatga qaytarilmoqda"
  if ((SWAPPED_SRC)); then rm -rf "$OPT/src.failed"; mv "$OPT/src" "$OPT/src.failed"; [[ -d "$OPT/src.prev" ]] && mv "$OPT/src.prev" "$OPT/src"; fi
  rm -rf "$OPT/src.new"
  if ((SWAPPED_WEB)); then rm -rf "$WEB"; [[ -d "$WEB.prev" ]] && mv "$WEB.prev" "$WEB"; fi
  rm -rf "$WEB.new"
  if [[ -f "$UNDO/migrated" ]]; then migrate_down; touch "$UNDO/finished"
  else systemctl daemon-reload; systemctl restart itc-helper itc-guardian itc-gateway; fi
}
trap '[[ $BASHPID == "$$" ]] || exit 1; printf "%s xx %s xato (qator %s)\n" "$R" "$X" "$LINENO"; rollback; exit 1' ERR
((LEGACY)) && migrate_up


# downloads that an older updater kept inside state folders (they must not end up owned by the gateway)
rm -rf "$GWSTATE/releases" "$DATA/releases"

# ---------------------------------------------------------------- 3) install

say "3/5 O'rnatish"
cfg="$src/configs"
inst() { install -D -m "${3:-0644}" -o root -g root "$1" "$2"; }

# code: the whole release tree, swapped in one move; the previous one stays for a rollback
install -d -m 0755 "$OPT"
rm -rf "$OPT/src.new"
mkdir -p "$OPT/src.new"
(cd "$src" && tar --exclude='./web/node_modules' --exclude='./.git' --exclude='*/__pycache__' -cf - .) | tar -xf - -C "$OPT/src.new"
printf '%s\n' "$VERSION" >"$OPT/src.new/VERSION"
chown -R root:root "$OPT/src.new"; chmod -R go-w "$OPT/src.new"
rm -rf "$OPT/src.prev"
[[ -d "$OPT/src" ]] && mv "$OPT/src" "$OPT/src.prev"
mv "$OPT/src.new" "$OPT/src"; SWAPPED_SRC=1
# panel
rm -rf "$WEB.new"; install -d -m 0755 "$(dirname "$WEB")"
cp -a "$src/web/dist" "$WEB.new"; chown -R root:root "$WEB.new"
rm -rf "$WEB.prev"; [[ -d "$WEB" ]] && mv "$WEB" "$WEB.prev"; mv "$WEB.new" "$WEB"; SWAPPED_WEB=1

# scripts
inst "$cfg/itc/itc-devenv.sh" /usr/local/sbin/itc-devenv 0755
inst "$cfg/itc/itc-appshell.sh" /usr/local/sbin/itc-appshell 0755
inst "$cfg/itc/itc-firewall.sh" /usr/local/sbin/itc-firewall 0755
inst "$cfg/itc/itc-update.sh" /usr/local/sbin/itc-update 0755
inst "$cfg/itc/itc-cli.py" /usr/local/bin/itc 0755
inst "$cfg/tailscale/itc-ts-guard.sh" /usr/local/sbin/itc-ts-guard 0755
rm -f /usr/local/bin/itc-host; inst "$src/bin/itc-host" /usr/local/bin/itc-host 0755   # a real file: a symlink into the tree breaks if the mode is lost

# units (the gateway's from its template, with the admin user it already runs as)
for u in itc-guardian.service itc-helper.service itc-tunnel.service itc-firewall.service itc-cleanup.service itc-cleanup.timer; do
  inst "$cfg/systemd/$u" "$SYSD/$u"
done
inst "$cfg/tailscale/itc-ts-guard.service" "$SYSD/itc-ts-guard.service"
inst "$cfg/tailscale/itc-ts-guard.timer" "$SYSD/itc-ts-guard.timer"
inst "$cfg/systemd/docker-50-itc-firewall.conf" "$SYSD/docker.service.d/50-itc-firewall.conf"
inst "$cfg/systemd/itc-host-tmpfiles.conf" /etc/tmpfiles.d/itc-host.conf
inst "$cfg/systemd/journald-50-itc-host.conf" /etc/systemd/journald.conf.d/50-itc-host.conf
sed "s/{{MK_ADMIN_USER}}/$gwuser/g" "$cfg/systemd/itc-gateway.service.tmpl" >"$tdir/gw.service"
inst "$tdir/gw.service" "$SYSD/itc-gateway.service"
rm -f "$SYSD/itc-gateway.service.d/50-dev-socket.conf"

# folders and permissions
id -u itc-host >/dev/null 2>&1 || useradd --system --user-group --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin itc-host
install -d -m 0751 -o root -g root "$ETC"
install -d -m 0755 -o root -g root "$DATA"
for d in apps dbs tunnel; do [[ -d "$DATA/$d" ]] && chgrp itc-host "$DATA/$d"; done
[[ -f "$ETC/guardian.env" ]] && { chown root:itc-host "$ETC/guardian.env"; chmod 0640 "$ETC/guardian.env"; }
[[ -f "$ETC/secrets.env" ]] && chmod 0600 "$ETC/secrets.env"
[[ -f "$ETC/gateway.env" ]] && { chown root:"$gwuser" "$ETC/gateway.env"; chmod 0640 "$ETC/gateway.env"; }
[[ -d "$GWSTATE" ]] && chown -R "$gwuser" "$GWSTATE" && chmod 0700 "$GWSTATE"
systemd-tmpfiles --create /etc/tmpfiles.d/itc-host.conf

# one sudoers rule for the gateway's user; PAM for the owner's terminal password
getent group itc-devs >/dev/null || groupadd --system itc-devs
printf '# Managed by ITC-HOST — developer environments\n%s ALL=(root) NOPASSWD: /usr/local/sbin/itc-devenv, /usr/local/sbin/itc-appshell\n' "$gwuser" >"$tdir/sudo"
chmod 0440 "$tdir/sudo"
visudo -cf "$tdir/sudo" >/dev/null && install -m 0440 -o root -g root "$tdir/sudo" /etc/sudoers.d/itc-gateway
printf '# Managed by ITC-HOST — web terminal password check\nauth    required pam_unix.so\naccount required pam_unix.so\n' >/etc/pam.d/itc-terminal
chmod 0644 /etc/pam.d/itc-terminal

# Docker: room for one network per service (takes effect at Docker's next start; nothing restarts now)
dj=/etc/docker/daemon.json
if command -v jq >/dev/null && [[ -f "$dj" ]] && ! jq -e '."default-address-pools"' "$dj" >/dev/null 2>&1; then
  jq '. + {"default-address-pools": [{"base": "10.210.0.0/16", "size": 24}]}' "$dj" >"$tdir/dj" && jq -e . "$tdir/dj" >/dev/null \
    && install -m 0644 "$tdir/dj" "$dj"
fi

# ---------------------------------------------------------------- 4) start + health, or roll back

say "4/5 Ishga tushirish"
systemctl daemon-reload
systemctl enable itc-helper itc-guardian itc-gateway itc-ts-guard.timer >/dev/null 2>&1
systemctl restart itc-helper itc-guardian itc-gateway
if [[ -f "$DATA/tunnel/private/tunnel.env" ]]; then
  systemctl enable itc-tunnel >/dev/null 2>&1; systemctl restart itc-tunnel
fi
systemctl start itc-ts-guard.timer

healthy=0
for _ in $(seq 1 30); do
  if systemctl is-active --quiet itc-helper itc-guardian itc-gateway \
     && curl -fsk --max-time 3 https://127.0.0.1:8443/healthz >/dev/null 2>&1; then healthy=1; break; fi
  sleep 1
done
if ((healthy)) && [[ -f "$DATA/tunnel/private/tunnel.env" ]] && ! systemctl is-active --quiet itc-tunnel; then healthy=0; fi

if ((!healthy)); then
  warn "xizmatlar ishga tushmadi — hammasi avvalgi holatga qaytarilmoqda"
  journalctl -u itc-helper -u itc-guardian -u itc-gateway -u itc-tunnel -n 30 --no-pager || true
  rollback
  die "Yangilanish qaytarildi. Log: $LOG"
fi
ok "panel, Guardian va helper ishlayapti"
trap - ERR
touch "$UNDO/finished"

# ---------------------------------------------------------------- 5) v3 extras (each optional, none can break the above)

say "5/5 Xavfsizlik va tozalik"
if systemctl enable --now itc-firewall >/dev/null 2>&1 && /usr/local/sbin/itc-firewall apply; then
  ok "konteyner firewall: konteynerlar serverga, LAN va Tailscale'ga kira olmaydi"
else warn "konteyner firewall o'rnatilmadi: sudo itc-firewall apply"; fi
if systemctl enable --now itc-cleanup.timer >/dev/null 2>&1; then ok "kundalik tozalash: har kuni 04:30"
else warn "tozalash taymeri yoqilmadi"; fi
systemctl restart systemd-journald 2>/dev/null || true
out="$(cd /tmp && PYTHONPATH="$OPT/src/agent" timeout -k 10 600 python3 -m itc_host netsplit </dev/null 2>&1)"; rc=$?
if [ "$rc" -eq 0 ]; then
  ok "har servis o'z Docker tarmog'ida"
elif [ "$rc" -eq 3 ]; then
  warn "$(tail -1 <<<"$out") — eski konteyner tarmoqsiz qolgan, yangisi o'z tarmog'ida yaratiladi"
else
  warn "Docker tarmoqlarini ajratib bo'lmadi (servislar avvalgidek ishlayapti): $(tail -3 <<<"$out")"
fi
if /usr/local/sbin/itc-devenv selftest >/dev/null 2>&1; then ok "dasturchi terminali: sandbox ishlayapti"
else warn "dasturchi terminali sandbox tekshiruvidan o'tmadi: sudo itc-devenv selftest"; fi
code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 http://127.0.0.1:8088/ || true)"
if [[ "$code" =~ ^[2-4][0-9][0-9]$ ]]; then ok "proxy (itc-proxy) javob beryapti"; else warn "proxy javob bermayapti: docker logs itc-proxy"; fi

# leftovers of the old upload-from-PC flow
home="$(getent passwd "$gwuser" | cut -d: -f6)"
[[ -n "$home" ]] && rm -rf "$home/mk-src" "$home/mk-src.prev" "$home/mk-new" "$home/itc-update"
rm -rf "$OPT/src.prev.old"
find "$BK" -maxdepth 1 -name 'pre-*.tar.gz' -mtime +60 -delete 2>/dev/null || true
find "$BK" -maxdepth 1 -name 'undo-*' -mtime +60 -exec rm -rf {} + 2>/dev/null || true

echo
ok "${B}ITC-HOST $VERSION o'rnatildi.${X}  Holat: itc-host status · tekshiruv: itc-host doctor · log: $LOG"
