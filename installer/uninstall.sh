# shellcheck shell=bash
# Removes ITC-HOST's own configuration and tools. Deliberately KEEPS:
#   - installed packages (Docker, Tailscale, ...) — they may be in use;
#   - all data (Docker volumes, apps, databases, home directories);
#   - the firewall enabled (turning it off silently would be unsafe);
#   - the Tailscale guard (itc-ts-guard.timer, tailscaled drop-in): it may
#     protect the owner's only way in. Remove by hand if really unwanted.
# The original files we replaced are restored from /var/backups/itc-host.

MANAGED_FILES=(
  /etc/apt/apt.conf.d/52itc-host-unattended-upgrades
  /etc/apt/apt.conf.d/21itc-host-auto-upgrades
  /etc/systemd/logind.conf.d/50-itc-host.conf
  /etc/systemd/journald.conf.d/50-itc-host.conf
  /etc/sysctl.d/90-itc-host.conf
  /etc/ssh/sshd_config.d/00-itc-host.conf
  /etc/fail2ban/jail.d/50-itc-host.local
  /etc/docker/daemon.json
  /usr/local/bin/itc-host
  /etc/systemd/system/itc-guardian.service
  /etc/systemd/system/itc-helper.service
  /etc/systemd/system/itc-tunnel.service
  /etc/tmpfiles.d/itc-host.conf
)

uninstall_main() {
  section "ITC-HOST komponentlarini olib tashlash"
  info "Paketlar, ma'lumotlar va firewall saqlanadi; faqat ITC-HOST sozlamalari olib tashlanadi."
  if is_interactive && [[ "$MK_NONINTERACTIVE" != 1 ]]; then
    local host ans
    host="$(hostname -s)"
    printf 'Tasdiqlash uchun server nomini yozing (%s): ' "$host" >/dev/tty
    IFS= read -r ans </dev/tty
    [[ "$ans" == "$host" ]] || die "Bekor qilindi."
  fi

  local f bak
  systemctl disable --now itc-guardian.service itc-helper.service itc-tunnel.service >>"$MK_LOG" 2>&1 || true
  for f in "${MANAGED_FILES[@]}"; do
    [[ -e "$f" ]] || continue
    # never delete a file we don't manage (daemon.json has no header: compare content)
    if grep -q "$MK_MANAGED_HEADER" "$f" 2>/dev/null || cmp -s "$f" "$MK_SRC/configs/docker/daemon.json" || [[ "$f" == /usr/local/bin/itc-host ]]; then
      # newest backup by time; names are our own <path>.<timestamp>, so ls output is safe
      # shellcheck disable=SC2012
      bak="$(ls -1t "$MK_BACKUP_DIR$f".* 2>/dev/null | head -n1 || true)"
      if [[ -n "$bak" ]]; then cp -a "$bak" "$f"; info "Tiklandi: $f"; else rm -f "$f"; info "O'chirildi: $f"; fi
    fi
  done

  if sshd -t >>"$MK_LOG" 2>&1 && systemctl is-active -q ssh; then run systemctl reload ssh; fi
  run systemctl kill -s HUP systemd-logind || true
  run systemctl restart systemd-journald || true
  if systemctl is-active -q fail2ban; then run systemctl restart fail2ban || true; fi
  for t in sleep.target suspend.target hibernate.target hybrid-sleep.target suspend-then-hibernate.target; do
    run systemctl unmask "$t" || true
  done

  rm -rf "$MK_OPT"
  # installer state files only: Guardian history (a subdirectory) is kept
  find "$MK_STATE" -maxdepth 1 -type f -delete 2>/dev/null || true
  info "Sozlamalar ($MK_ETC) saqlandi — kerak bo'lmasa: sudo rm -rf $MK_ETC"
  ok "Tayyor. Paketlarni olib tashlash (ixtiyoriy): sudo apt purge tailscale cloudflared"
}
