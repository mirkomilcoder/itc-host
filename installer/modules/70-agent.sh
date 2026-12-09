# shellcheck shell=bash
# 70 — Guardian agent (user "itc-host") + root helper + role groups.
# shellcheck disable=SC2034  # read by installer/main.sh
MODULE_TITLE="Guardian: monitoring va ogohlantirishlar"

ROLE_GROUPS=(itc-host-admin itc-host-dev itc-host-viewer)

module_run() {
  local cfg="$MK_SRC/configs/systemd" g units_changed=0 before

  # System user without login shell or home; owns only Guardian's state.
  if ! id itc-host >/dev/null 2>&1; then
    run useradd --system --user-group --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin itc-host
    changed "tizim foydalanuvchisi: itc-host"
  fi
  for g in "${ROLE_GROUPS[@]}"; do
    if ! getent group "$g" >/dev/null; then run groupadd --system "$g"; changed "guruh: $g"; fi
  done
  if ! id -nG "$MK_ADMIN_USER" | tr ' ' '\n' | grep -qx itc-host-admin; then
    run usermod -aG itc-host-admin "$MK_ADMIN_USER"
    changed "$MK_ADMIN_USER → itc-host-admin"
  fi
  ok "Rollar: itc-host-admin / itc-host-dev / itc-host-viewer"

  # Guardian reads ONLY its own secrets file (Telegram), not secrets.env.
  local gsec="$MK_ETC/guardian.env" tmp
  tmp="$(mktemp)"
  {
    printf '# %s\n' "$MK_MANAGED_HEADER"
    if [[ "$MK_TELEGRAM" == yes && -n "${TELEGRAM_BOT_TOKEN:-}" ]]; then
      printf 'TELEGRAM_BOT_TOKEN="%s"\n' "$TELEGRAM_BOT_TOKEN"
    fi
  } >"$tmp"
  if ! cmp -s "$tmp" "$gsec" 2>/dev/null; then
    install -m 0640 -o root -g itc-host "$tmp" "$gsec"; changed "$gsec"; units_changed=1
  fi
  rm -f "$tmp"
  chown root:itc-host "$gsec"; chmod 0640 "$gsec"

  for f in itc-guardian.service itc-helper.service; do
    before="$(cat "/etc/systemd/system/$f" 2>/dev/null || true)"
    install_file "$cfg/$f" "/etc/systemd/system/$f"
    [[ "$before" == "$(cat "/etc/systemd/system/$f")" ]] || units_changed=1
  done
  install_file "$cfg/itc-host-tmpfiles.conf" /etc/tmpfiles.d/itc-host.conf
  # PaaS data: root-owned, group "itc-host" may read deploy status/logs (never app secrets)
  install -d -m 0750 -o root -g itc-host /var/lib/itc-host/apps
  install -d -m 0755 -o root -g root /var/lib/itc-host/proxy
  install -d -m 0750 -o root -g itc-host /var/lib/itc-host/dbs
  run systemd-tmpfiles --create /etc/tmpfiles.d/itc-host.conf

  # restart when the agent's code changed too (not only its unit files)
  local code_hash
  code_hash="$(cd "$MK_SRC/agent" && find . -name '*.py' -type f -print0 | sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1)"
  if [[ "$(cat "$MK_STATE/agent.sha256" 2>/dev/null)" != "$code_hash" ]]; then
    units_changed=1
    printf '%s
' "$code_hash" >"$MK_STATE/agent.sha256"
    changed "Guardian kodi yangilandi"
  fi

  run systemctl daemon-reload
  run systemctl enable itc-helper.service itc-guardian.service
  if ((units_changed)) || [[ "$MK_DO_UPGRADE" == 1 ]]; then
    run systemctl restart itc-helper.service itc-guardian.service
  else
    run systemctl start itc-helper.service itc-guardian.service
  fi

  local _
  for _ in $(seq 1 20); do [[ -S /run/itc-host/api.sock ]] && break; sleep 1; done
  if curl -fsS --max-time 5 --unix-socket /run/itc-host/api.sock http://localhost/v1/health >>"$MK_LOG" 2>&1; then
    ok "Guardian ishlayapti (/run/itc-host/api.sock)"
  else
    die "Guardian javob bermayapti. Log: journalctl -u itc-guardian"
  fi
  if [[ "$MK_TELEGRAM" == yes ]]; then ok "Telegram ogohlantirishlari yoqilgan"; fi
}
