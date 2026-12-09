# shellcheck shell=bash
# 75 — ITC-HOST web panel: gateway (GitHub login, API, terminal) + static panel.
#
# Reachable ONLY over Tailscale: it listens on :8443 and ufw lets in nothing but
# SSH, tailscale0 and Tailscale's UDP port. Nothing here touches Tailscale's own
# settings or the firewall. Old Cockpit login stays as the emergency way in.
#
# Settings (config.env / secrets.env):
#   MK_GITHUB_ADMINS="mirkomilcoder,Xusanbek0039"  server owners (both super admins, equal rights; resolved to numeric ids once)
#   MK_GITHUB_ADMIN_IDS="123,456"        filled automatically from MK_GITHUB_ADMINS
#   MK_GITHUB_CLIENT_ID="Ov23li..."      GitHub OAuth App (github.com/settings/developers)
#   MK_GITHUB_CLIENT_SECRET="..."        secrets.env only
#   MK_SIGNUP_URL="https://t.me/..."     where "Ro'yxatdan o'tish" leads
# shellcheck disable=SC2034  # read by installer/main.sh
MODULE_TITLE="ITC-HOST panel: GitHub login va veb-terminal"

GW_ETC=/etc/itc-host
GW_WEB=/usr/share/itc-host/web
GW_PORT=8443

gw_magicdns() {
  tailscale status --json 2>/dev/null | jq -r '.Self.DNSName // empty' | sed 's/\.$//'
}

# GitHub login → numeric id (ids never change; logins can be renamed and re-registered).
gw_resolve_ids() {
  local login id ids=""
  [[ -n "${MK_GITHUB_ADMINS:-}" ]] || return 0
  for login in ${MK_GITHUB_ADMINS//,/ }; do
    [[ "$login" =~ ^[A-Za-z0-9-]{1,39}$ ]] || die "MK_GITHUB_ADMINS: noto'g'ri GitHub login: $login"
    id="$(curl -fsS --max-time 15 -H 'Accept: application/vnd.github+json' "https://api.github.com/users/$login" | jq -r '.id // empty')" \
      || die "GitHub'dan $login ID sini olib bo'lmadi (internet?)"
    [[ "$id" =~ ^[0-9]+$ ]] || die "GitHub foydalanuvchi topilmadi: $login"
    ids="${ids:+$ids,}$id"
  done
  if [[ "$ids" != "${MK_GITHUB_ADMIN_IDS:-}" ]]; then
    MK_GITHUB_ADMIN_IDS="$ids"
    set_env_key "$MK_CONFIG" MK_GITHUB_ADMIN_IDS "$ids"
    changed "GitHub adminlar: $MK_GITHUB_ADMINS → id $ids"
  fi
}

# Tailscale's own certificate when HTTPS certificates are enabled for the tailnet
# (admin console → DNS → HTTPS Certificates), else a self-signed one.
gw_tls() {
  local host="$1" dir="$GW_ETC/tls"
  install -d -m 0750 -o root -g "$MK_ADMIN_USER" "$dir"
  if [[ -n "$host" ]] && timeout -k 5 60 tailscale cert --cert-file "$dir/cert.pem" --key-file "$dir/key.pem" "$host" </dev/null >>"$MK_LOG" 2>&1; then
    ok "TLS: Tailscale sertifikati ($host)"
  elif [[ ! -s "$dir/cert.pem" ]] || ! openssl x509 -checkend 2592000 -noout -in "$dir/cert.pem" >/dev/null 2>&1; then
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 825 \
      -subj "/CN=${host:-itc-host}" -addext "subjectAltName=DNS:${host:-itc-host},IP:$(tailscale_ip || echo 127.0.0.1)" \
      -keyout "$dir/key.pem" -out "$dir/cert.pem" >>"$MK_LOG" 2>&1 || die "TLS sertifikat yaratib bo'lmadi"
    changed "TLS: o'z-o'zidan imzolangan sertifikat (brauzer bir marta ogohlantiradi)"
    info "Haqiqiy sertifikat uchun: login.tailscale.com → DNS → HTTPS Certificates → Enable, keyin: sudo itc-host repair"
  fi
  chown root:"$MK_ADMIN_USER" "$dir"/cert.pem "$dir"/key.pem
  chmod 0640 "$dir"/cert.pem "$dir"/key.pem
}

# Developer environments: one root script, reachable from the gateway's user through exactly one
# sudoers rule (no password, no other command). The script validates every argument itself.
gw_devenv() {
  install -m 0755 -o root -g root "$MK_SRC/configs/itc/itc-devenv.sh" /usr/local/sbin/itc-devenv
  install -m 0755 -o root -g root "$MK_SRC/configs/itc/itc-appshell.sh" /usr/local/sbin/itc-appshell
  install -m 0755 -o root -g root "$MK_SRC/configs/itc/itc-cli.py" /usr/local/bin/itc
  install -m 0755 -o root -g root "$MK_SRC/configs/itc/itc-update.sh" /usr/local/sbin/itc-update
  getent group itc-devs >/dev/null || run groupadd --system itc-devs
  local rule=/etc/sudoers.d/itc-gateway tmp
  tmp="$(mktemp)"
  printf '# %s\n%s ALL=(root) NOPASSWD: /usr/local/sbin/itc-devenv, /usr/local/sbin/itc-appshell\n' "$MK_MANAGED_HEADER" "$MK_ADMIN_USER" >"$tmp"
  chmod 0440 "$tmp"
  if command -v visudo >/dev/null && ! visudo -cf "$tmp" >>"$MK_LOG" 2>&1; then
    rm -f "$tmp"; warn "sudoers qoidasi tekshiruvdan o'tmadi — dasturchi terminali o'chiq"; return 0
  fi
  if ! cmp -s "$tmp" "$rule" 2>/dev/null; then
    install -m 0440 -o root -g root "$tmp" "$rule"; changed "$rule (dasturchi muhitlari)"
  fi
  rm -f "$tmp"
}

module_run() {
  apt_install python3-aiohttp openssl

  local dist="$MK_SRC/web/dist"
  if [[ ! -f "$dist/index.html" ]]; then
    warn "Panel build topilmadi ($dist): cd web && npm ci && npm run build"
    return 0
  fi
  # atomic swap, like the Cockpit panel
  rm -rf "$GW_WEB.new"; install -d -m 0755 "$(dirname "$GW_WEB")"
  cp -a "$dist" "$GW_WEB.new"; chown -R root:root "$GW_WEB.new"
  rm -rf "$GW_WEB.old"; [[ -d "$GW_WEB" ]] && mv "$GW_WEB" "$GW_WEB.old"
  mv "$GW_WEB.new" "$GW_WEB"; rm -rf "$GW_WEB.old"
  ok "Panel fayllari: $GW_WEB"

  gw_devenv
  gw_resolve_ids
  local host; host="$(gw_magicdns)"
  install -d -m 0750 -o root -g "$MK_ADMIN_USER" "$GW_ETC"
  gw_tls "$host"

  local env="$GW_ETC/gateway.env" tmp
  tmp="$(mktemp)"
  {
    printf '# %s\n' "$MK_MANAGED_HEADER"
    printf '# GitHub: MK_GITHUB_* in %s / %s, then: sudo itc-host repair\n' "$MK_CONFIG" "$MK_SECRETS"
    printf 'ITC_PUBLIC_URL="https://%s:%s"\n' "${host:-$(tailscale_ip || echo localhost)}" "$GW_PORT"
    printf 'ITC_LISTEN="0.0.0.0:%s"\n' "$GW_PORT"
    printf 'ITC_TLS_CERT="%s"\nITC_TLS_KEY="%s"\n' "$GW_ETC/tls/cert.pem" "$GW_ETC/tls/key.pem"
    printf 'GITHUB_CLIENT_ID="%s"\n' "${MK_GITHUB_CLIENT_ID:-}"
    printf 'GITHUB_CLIENT_SECRET="%s"\n' "${MK_GITHUB_CLIENT_SECRET:-}"
    printf 'ITC_ALLOWED_GITHUB_IDS="%s"\n' "${MK_GITHUB_ADMIN_IDS:-}"
    printf 'ITC_TELEGRAM_URL="%s"\n' "${MK_SIGNUP_URL:-https://t.me/mirkomilcoder}"
    printf 'ITC_FS_ROOTS="%s:/opt:/srv"\n' "$(getent passwd "$MK_ADMIN_USER" | cut -d: -f6)"
  } >"$tmp"
  local units_changed=0
  if ! cmp -s "$tmp" "$env" 2>/dev/null; then
    install -m 0640 -o root -g "$MK_ADMIN_USER" "$tmp" "$env"; changed "$env"; units_changed=1
  fi
  rm -f "$tmp"

  # owner's web terminal: pam_unix password check for the gateway's own user
  printf '# Managed by ITC-HOST — web terminal password check\nauth    required pam_unix.so\naccount required pam_unix.so\n' >/etc/pam.d/itc-terminal
  chmod 0644 /etc/pam.d/itc-terminal
  local before; before="$(cat /etc/systemd/system/itc-gateway.service 2>/dev/null || true)"
  install_template "$MK_SRC/configs/systemd/itc-gateway.service.tmpl" /etc/systemd/system/itc-gateway.service
  [[ "$before" == "$(cat /etc/systemd/system/itc-gateway.service)" ]] || units_changed=1
  run systemctl daemon-reload
  run systemctl enable itc-gateway.service
  if ((units_changed)) || [[ "$(cat "$MK_STATE/agent.sha256" 2>/dev/null)" != "$(cat "$MK_STATE/gateway.sha256" 2>/dev/null)" ]]; then
    run systemctl restart itc-gateway.service
    cp "$MK_STATE/agent.sha256" "$MK_STATE/gateway.sha256" 2>/dev/null || true
  else
    run systemctl start itc-gateway.service
  fi

  local i
  for i in $(seq 1 20); do
    curl -fsk --max-time 3 "https://127.0.0.1:$GW_PORT/healthz" >/dev/null 2>&1 && break
    sleep 1
  done
  if curl -fsk --max-time 3 "https://127.0.0.1:$GW_PORT/healthz" >/dev/null 2>&1; then
    ok "ITC-HOST panel: https://${host:-<tailscale-ip>}:$GW_PORT (faqat Tailscale orqali)"
  else
    warn "itc-gateway javob bermayapti: journalctl -u itc-gateway -n 50"
  fi
  if [[ -z "${MK_GITHUB_CLIENT_ID:-}" || -z "${MK_GITHUB_CLIENT_SECRET:-}" || -z "${MK_GITHUB_ADMIN_IDS:-}" ]]; then
    warn "GitHub login hali sozlanmagan: GitHub → Settings → Developer settings → OAuth Apps → New."
    warn "  Callback URL: https://${host:-<tailscale-ip>}:$GW_PORT/auth/github/callback"
  fi
}
