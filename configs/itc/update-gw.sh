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
