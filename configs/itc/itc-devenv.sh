#!/bin/bash
# Managed by mirkomil-server — edits are overwritten by install.sh
# ITC-HOST developer environments. Runs as root through ONE sudoers rule for the
# panel gateway's user; every argument is validated here, nothing is trusted.
#
#   itc-devenv shell <gh_id> <cpu_pct> <mem_mb>   login shell as the developer, inside its own
#                                                  cgroup slice (CPU/RAM/process caps)
#   itc-devenv usage <gh_id>                       bytes used by the developer's home
#   itc-devenv lock  <gh_id>                       stop all its processes and lock the account
#
# Developer N gets Linux user "dev<N>" (N = numeric GitHub id: never reused, unlike logins),
# home /home/itc-dev/dev<N> (0700), no password, no sudo, no docker, no panel groups.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin

die() { echo "itc-devenv: $*" >&2; exit 2; }
num() { [[ "$1" =~ ^[0-9]{1,12}$ ]] || die "bad number"; (( $1 >= $2 && $1 <= $3 )) || die "out of range"; }

cmd="${1:-}"; id="${2:-}"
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
  for g in sudo adm docker lxd mirkomil mirkomil-admin mirkomil-dev mirkomil-viewer; do
    gpasswd -d "$user" "$g" >/dev/null 2>&1 || true
  done
}

case "$cmd" in
  shell)
    cpu="${3:-}"; mem="${4:-}"
    num "$cpu" 10 400; num "$mem" 128 16384
    ensure_user
    systemctl set-property --runtime "$slice" "CPUQuota=${cpu}%" "MemoryMax=${mem}M" "MemorySwapMax=0" "TasksMax=256" >/dev/null 2>&1 || true
    exec systemd-run --quiet --scope --collect --slice="$slice" -p "CPUQuota=${cpu}%" -p "MemoryMax=${mem}M" -p TasksMax=256 -- \
      setpriv --reuid="$user" --regid=itc-devs --init-groups --reset-env --inh-caps=-all \
      bash -c 'cd "$HOME" && export TERM=xterm-256color COLORTERM=truecolor LANG=C.UTF-8 PS1="\[\e[1;35m\]itc\[\e[0m\]:\[\e[1;34m\]\w\[\e[0m\]\$ " && { command -v itc >/dev/null && printf "\n  Servislaringiz: \033[1mitc ls\033[0m · barcha buyruqlar: \033[1mitc help\033[0m\n\n"; true; } && exec bash -i'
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
