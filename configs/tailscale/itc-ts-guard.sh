#!/bin/bash
# Managed by ITC-HOST — edits are overwritten by the installer and the updater.
#
# Tailscale guard: Tailscale may be the owner's ONLY way into this server, so
# keep it alive independently of the panel/Guardian. Run every 2 minutes by
# itc-ts-guard.timer.
#   1st failed check        → nothing (short blips are normal)
#   every 2nd failed check  → restart tailscaled (bring it up if it was stopped)
#   30+ min of failures     → reboot, at most once per 6 hours — but only when the internet itself
#                             works (an ISP outage is not fixed by a reboot; it would only stop every site)
# Never changes Tailscale settings and never logs out.
set -u

STATE_DIR=/var/lib/itc-host
FAILS_FILE=$STATE_DIR/ts-guard.fails
REBOOT_FILE=$STATE_DIR/ts-guard.last-reboot
REBOOT_AFTER=15            # failed checks (x 2 min = 30 min)
REBOOT_EVERY=$((6 * 3600)) # seconds between guard reboots
MIN_UPTIME=1800            # don't reboot a server that has just booted

log() { logger -t itc-ts-guard -- "$*"; }

command -v tailscale >/dev/null 2>&1 || exit 0
mkdir -p "$STATE_DIR"

# "Running|true" when connected to the tailnet and to the control server.
ts_health() {
  timeout 20 tailscale status --json 2>/dev/null | python3 -c '
import json, sys
try:
    s = json.load(sys.stdin)
except Exception:
    print("Unknown|false"); sys.exit()
print("%s|%s" % (s.get("BackendState", "Unknown"), str(bool((s.get("Self") or {}).get("Online"))).lower()))
' 2>/dev/null || echo "Unknown|false"
}

# any HTTPS answer from Tailscale's control server or Cloudflare = the internet works
internet_ok() {
  local u
  for u in https://controlplane.tailscale.com/ https://1.1.1.1/; do
    timeout 15 curl -sS -o /dev/null --max-time 10 "$u" 2>/dev/null && return 0
  done
  return 1
}

health="$(ts_health)"
state="${health%%|*}"
online="${health##*|}"
fails="$(cat "$FAILS_FILE" 2>/dev/null || echo 0)"
[[ "$fails" =~ ^[0-9]+$ ]] || fails=0

if [[ "$state" == Running && "$online" == true ]]; then
  if ((fails > 0)); then log "tailscale is healthy again after $fails failed check(s)"; fi
  echo 0 >"$FAILS_FILE"
  exit 0
fi

fails=$((fails + 1))
echo "$fails" >"$FAILS_FILE"
log "tailscale unhealthy (state=$state online=$online), failed checks: $fails"

if [[ "$state" == NeedsLogin || "$state" == NeedsMachineAuth ]]; then
  # Logged out / key expired: only the owner can fix this in the admin console.
  log "tailscale needs login — cannot fix automatically (check key expiry in the admin console)"
  exit 0
fi

if ((fails >= REBOOT_AFTER)); then
  now="$(date +%s)"
  last="$(cat "$REBOOT_FILE" 2>/dev/null || echo 0)"
  [[ "$last" =~ ^[0-9]+$ ]] || last=0
  uptime_s="$(cut -d. -f1 /proc/uptime)"
  if ! internet_ok; then
    log "tailscale down, but so is the internet — not rebooting (it would not help)"
  elif ((now - last >= REBOOT_EVERY && uptime_s >= MIN_UPTIME)); then
    echo "$now" >"$REBOOT_FILE"
    echo 0 >"$FAILS_FILE"
    log "tailscale down for 30+ min — rebooting the server"
    systemctl reboot
    exit 0
  fi
fi

if ((fails % 2 == 0)); then
  if ! systemctl is-active -q tailscaled; then
    log "tailscaled is not running — starting it"
    systemctl start tailscaled
  else
    log "restarting tailscaled"
    systemctl restart tailscaled
  fi
  sleep 15
  if [[ "$(ts_health)" == Stopped* ]]; then
    # someone ran "tailscale down": bring the connection back with the same settings
    log "tailscale was stopped — running tailscale up"
    timeout 90 tailscale up --timeout=60s >/dev/null 2>&1 || log "tailscale up failed"
  fi
fi
exit 0
