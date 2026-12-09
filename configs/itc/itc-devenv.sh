#!/bin/bash
# Managed by ITC-HOST — edits are overwritten by the updater.
# ITC-HOST developer environments. Runs as root through ONE sudoers rule for the
# panel gateway's user; every argument is validated here, nothing is trusted.
#
#   itc-devenv shell <gh_id> <cpu_pct> <mem_mb>   login shell as the developer, inside its own
#                                                  cgroup slice (CPU/RAM/process caps)
#   itc-devenv usage <gh_id>                       bytes used by the developer's home
#   itc-devenv lock  <gh_id>                       stop all its processes and lock the account
#   itc-devenv selftest                           check the sandbox works on this system (updater)
#
# The shell is a sandboxed systemd service (v3): the developer's own home and the internet, nothing else.
#   files     read-only system; writable: own home, private /tmp. Hidden: other homes, /etc/itc-host,
#             the platform's data, Docker, Tailscale, logs, /opt, /srv
#   network   the internet only: no localhost services (panel, Docker proxy, local APIs), no LAN,
#             no Tailscale (the owner's computers), no container networks. DNS: public resolvers.
#             The `itc` command still works: it uses the gateway's Unix socket.
#   processes only their own (ProtectProc=invisible); no setuid/sudo, no capabilities, no namespaces
#
# Developer N gets Linux user "dev<N>" (N = numeric GitHub id: never reused, unlike logins),
# home /home/itc-dev/dev<N> (0700), no password, no sudo, no docker, no panel groups.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin

die() { echo "itc-devenv: $*" >&2; exit 2; }
num() { [[ "$1" =~ ^[0-9]{1,12}$ ]] || die "bad number"; (( $1 >= $2 && $1 <= $3 )) || die "out of range"; }

cmd="${1:-}"; id="${2:-}"
RESOLV=/etc/itc-dev-resolv.conf
sandbox() { # sandbox <user> <home>: the systemd properties of a developer shell
  [[ -s "$RESOLV" ]] || printf 'nameserver 1.1.1.1\nnameserver 9.9.9.9\noptions edns0 trust-ad\n' >"$RESOLV"
  SANDBOX=(
    -p "User=$1" -p Group=itc-devs -p "WorkingDirectory=$2" -p UMask=0077
    -p NoNewPrivileges=yes -p "CapabilityBoundingSet=" -p "AmbientCapabilities="
    -p ProtectSystem=strict -p ProtectHome=tmpfs -p "BindPaths=$2" -p PrivateTmp=yes -p PrivateDevices=yes
    -p ProtectKernelTunables=yes -p ProtectKernelModules=yes -p ProtectKernelLogs=yes -p ProtectControlGroups=yes
    -p ProtectClock=yes -p ProtectHostname=yes -p ProtectProc=invisible -p ProcSubset=pid
    -p RestrictSUIDSGID=yes -p RestrictNamespaces=yes -p RestrictRealtime=yes -p LockPersonality=yes
    -p "RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6" -p SystemCallArchitectures=native
    # explicit prefixes: systemd-run (transient units) does not accept the unit-file names localhost/link-local/multicast
    -p "IPAddressDeny=127.0.0.0/8 ::1/128 169.254.0.0/16 fe80::/10 224.0.0.0/4 ff00::/8 0.0.0.0/8 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 fc00::/7"
    -p "InaccessiblePaths=-/etc/itc-host -/etc/mirkomil -/etc/ssh -/etc/sudoers.d -/var/lib/itc-host -/var/lib/itc-gateway -/var/lib/mirkomil -/var/lib/docker -/var/lib/tailscale -/run/docker.sock -/run/tailscale -/var/log -/var/backups -/opt -/srv -/root"
    -p "BindReadOnlyPaths=$RESOLV:/etc/resolv.conf"
  )
}

if [[ "$cmd" == selftest ]]; then
  # the same sandbox for user "nobody": secrets hidden, localhost closed, a shell still starts
  getent group itc-devs >/dev/null || groupadd --system itc-devs
  d="$(mktemp -d /var/tmp/itc-selftest.XXXXXX)"; chown nobody "$d"; trap 'rm -rf "$d"' EXIT
  probe='! test -r /etc/itc-host/config.env && ! ls /var/lib/itc-host >/dev/null 2>&1 && ! (exec 3<>/dev/tcp/127.0.0.1/22) 2>/dev/null && echo sandbox-ok'
  sandbox nobody "$d"
  out="$(timeout 60 systemd-run --quiet --wait --pipe --collect --service-type=exec -p TasksMax=32 -p MemoryMax=256M \
    "${SANDBOX[@]}" -- /bin/bash -c "$probe" 2>&1 || true)"
  [[ "$out" == *sandbox-ok* ]] && { echo "sandbox-ok"; exit 0; }
  echo "itc-devenv: sandbox ishlamadi: ${out:0:400}" >&2; exit 1
fi
num "$id" 1 999999999999
user="dev$id"
base=/home/itc-dev
home="$base/$user"
slice="itc-dev$id.slice"

ensure_user() {
  getent group itc-devs >/dev/null || groupadd --system itc-devs
  install -d -m 0711 -o root -g root "$base"
  if ! id -u "$user" >/dev/null 2>&1; then
    useradd --create-home --home-dir "$home" --shell /bin/bash --gid itc-devs --comment "ITC-HOST developer $id" "$user"
    passwd -l "$user" >/dev/null
  fi
  chmod 0700 "$home"
  usermod -U "$user" >/dev/null 2>&1 || true; usermod -e "" "$user" >/dev/null 2>&1 || true; passwd -l "$user" >/dev/null 2>&1
  # never in a privileged group, whatever happened before
  for g in sudo adm docker lxd itc-host mirkomil itc-host-admin itc-host-dev itc-host-viewer; do
    gpasswd -d "$user" "$g" >/dev/null 2>&1 || true
  done
}

case "$cmd" in
  shell)
    cpu="${3:-}"; mem="${4:-}"
    num "$cpu" 10 400; num "$mem" 128 16384
    ensure_user
    systemctl set-property --runtime "$slice" "CPUQuota=${cpu}%" "MemoryMax=${mem}M" "MemorySwapMax=0" "TasksMax=256" >/dev/null 2>&1 || true
    sandbox "$user" "$home"
    # shellcheck disable=SC2016  # $HOME etc. expand inside the developer's shell, not here
    exec systemd-run --quiet --pty --collect --service-type=exec --slice="$slice" \
      -p "CPUQuota=${cpu}%" -p "MemoryMax=${mem}M" -p MemorySwapMax=0 -p TasksMax=256 "${SANDBOX[@]}" \
      -E TERM=xterm-256color -E COLORTERM=truecolor -E LANG=C.UTF-8 -E "HOME=$home" -E "USER=$user" \
      -E SHELL=/bin/bash -E PATH=/usr/local/bin:/usr/bin:/bin \
      -- /bin/bash -c 'cd "$HOME" && export PS1="\[\e[1;35m\]itc\[\e[0m\]:\[\e[1;34m\]\w\[\e[0m\]\$ " && { command -v itc >/dev/null && printf "\n  Servislaringiz: \033[1mitc ls\033[0m · barcha buyruqlar: \033[1mitc help\033[0m\n\n"; true; } && exec bash -i'
    ;;
  usage)
    [[ -d "$home" ]] || { echo 0; exit 0; }
    du -sb --one-file-system "$home" 2>/dev/null | cut -f1
    ;;
  lock)
    id -u "$user" >/dev/null 2>&1 || exit 0
    usermod -L -e 1 "$user" >/dev/null 2>&1 || true
    systemctl stop "$slice" >/dev/null 2>&1 || true
    pkill -KILL -u "$user" 2>/dev/null || true
    ;;
  *) die "usage: itc-devenv shell|usage|lock <gh_id> ..." ;;
esac
