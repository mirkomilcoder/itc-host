# shellcheck shell=bash
# 30 — Private network access with Tailscale (no open ports).
# A new connection gets Tailscale SSH as a second way in; an existing connection
# is never reconfigured (it may be the owner's only way in).
# shellcheck disable=SC2034  # read by installer/main.sh
MODULE_TITLE="Tarmoq: Tailscale"

# Keeps Tailscale alive on its own (no panel/Guardian needed): tailscaled always
# restarts, and a 2-minute timer restarts it (or reboots, max once per 6 h) when
# the tailnet connection is lost.
tailscale_guard() {
  local cfg="$MK_SRC/configs/tailscale"
  install_file "$cfg/tailscaled-50-mirkomil.conf" /etc/systemd/system/tailscaled.service.d/50-mirkomil.conf
  install_file "$cfg/mirkomil-ts-guard.sh" /usr/local/sbin/mirkomil-ts-guard 0755
  install_file "$cfg/mirkomil-ts-guard.service" /etc/systemd/system/mirkomil-ts-guard.service
  install_file "$cfg/mirkomil-ts-guard.timer" /etc/systemd/system/mirkomil-ts-guard.timer
  # daemon-reload only: the new Restart= policy applies without restarting tailscaled
  run systemctl daemon-reload
  run systemctl enable --now mirkomil-ts-guard.timer
  ok "Tailscale qo'riqchisi: uzilsa o'zi qayta ulanadi (har 2 daqiqada tekshiradi)"
}

module_run() {
  if [[ "$MK_TAILSCALE" != yes ]]; then
    ok "Tailscale o'chirilgan (MK_TAILSCALE=no) — o'tkazib yuborildi"
    return 0
  fi

  local codename; codename="$(os_release VERSION_CODENAME)"
  add_apt_repo tailscale \
    "https://pkgs.tailscale.com/stable/ubuntu/${codename}.noarmor.gpg" \
    "deb [signed-by=/usr/share/keyrings/tailscale-archive-keyring.gpg] https://pkgs.tailscale.com/stable/ubuntu ${codename} main"
  apt_update
  apt_install tailscale
  run systemctl enable --now tailscaled
  ok "Tailscale o'rnatilgan ($(tailscale version 2>/dev/null | awk '!d {print; d=1}'))"

  tailscale_guard

  local state; state="$(tailscale status --json 2>/dev/null | jq -r '.BackendState // "Unknown"')"
  if [[ "$state" == Running ]]; then
    # Already connected: this may be the owner's ONLY way in. Never change its
    # settings (hostname, Tailscale SSH would take over port 22 on the tailnet IP).
    ok "Tailscale ulangan: $(tailscale_ip)  (sozlamalariga tegilmadi)"
    return 0
  fi

  if [[ -n "${TS_AUTHKEY:-}" ]]; then
    if run_quiet_secret "tailscale up --auth-key" tailscale up --auth-key="$TS_AUTHKEY" --ssh --hostname="$MK_HOSTNAME" --timeout=120s; then
      # auth keys are usually single-use: don't keep it around
      sed -i '/^TS_AUTHKEY=/d' "$MK_SECRETS"
      changed "Tailscale tarmog'iga ulandi: $(tailscale_ip)"
      return 0
    fi
    warn "Auth key bilan ulanib bo'lmadi (muddati o'tgan bo'lishi mumkin). Brauzer orqali ulaning."
  fi

  if is_interactive; then
    info "Tailscale'ga kirish: quyidagi havolani telefon yoki kompyuterda oching (yoki QR kodni skanerlang)."
    info "10 daqiqa kutiladi..."
    # Output goes to the terminal on purpose: the user needs the link/QR.
    if tailscale up --ssh --hostname="$MK_HOSTNAME" --qr --timeout=600s </dev/tty >/dev/tty 2>&1; then
      changed "Tailscale tarmog'iga ulandi: $(tailscale_ip)"
      return 0
    fi
  fi
  warn "Tailscale hali ulanmagan. Keyinroq bajaring: sudo tailscale up --ssh"
}
