#!/bin/bash
# Managed by ITC-HOST — edits are overwritten by the installer and the updater.
# ITC-HOST project terminal: a shell INSIDE the project's running container (like Railway/Render
# "Shell"): migrations, npm/pip, reading files — the project's own environment, nothing of the host.
# Runs as root through one sudoers rule for the panel gateway's user; the gateway decides WHO may
# open which project, this script only validates the name and finds the container.
#
#   itc-appshell <app>              interactive shell
#   itc-appshell <app> --run <cmd>  one command, no tty, 10 minute limit (scheduled jobs)
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin

die() { echo "itc-appshell: $*" >&2; exit 2; }
app="${1:-}"
[[ "$app" =~ ^[a-z][a-z0-9-]{2,31}$ ]] || die "bad app name"
cur="/var/lib/itc-host/apps/$app/current.json"
if [[ ! -f "$cur" ]]; then
  printf '\r\n  Loyiha hali ishga tushmagan — avval muvaffaqiyatli Deploy qiling.\r\n\r\n'
  sleep 2; exit 3
fi
name="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["container"])' "$cur")"
[[ "$name" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$ ]] || die "bad container"
if [[ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null)" != "true" ]]; then
  printf '\r\n  Konteyner ishlamayapti — loyihani ishga tushiring yoki qayta Deploy qiling.\r\n\r\n'
  sleep 2; exit 3
fi
if [[ "${2:-}" == "--run" ]]; then  # one command for a scheduled job: no tty, 10 minute limit
  cmd="${3:-}"
  [[ -n "$cmd" && ${#cmd} -le 500 ]] || die "bad command"
  exec timeout 600 docker exec -i "$name" sh -c "$cmd" </dev/null
fi
printf '\r\n  ITC-HOST · \033[1;35m%s\033[0m konteyneri ichidasiz. Chiqish: exit\r\n\r\n' "$app"
exec docker exec -it -e TERM=xterm-256color -e COLORTERM=truecolor "$name" \
  sh -c 'if command -v bash >/dev/null 2>&1; then exec bash -l; else exec sh -l; fi'
