#!/bin/bash
# ITC-HOST: one-time cleanup of a bare-metal server.  sudo bash ~/mk-src/configs/itc/cleanup.sh
# Removes Cockpit + PCP (the ITC-HOST panel replaced them), services this machine never uses and
# leftovers of tests/old uploads. Never touches Tailscale, sshd, Docker, the ITC-HOST services,
# automatic security updates, or any ufw rule other than Cockpit's port 9090.
set -u
[[ $EUID -eq 0 ]] || { echo "sudo bilan ishga tushiring"; exit 1; }
home="/home/${SUDO_USER:-server}"
export DEBIAN_FRONTEND=noninteractive
say() { printf '>>> %s\n' "$*"; }

# 1) test folders, old uploads, pip/pytest caches (~/mk-src stays: updates come through it)
rm -rf "$home/mk-test" "$home/itc-update" "$home/mk-src.prev" "$home/mk-new" \
       "$home/.pytest-libs" "$home/.pytest-whl" "$home/.cache/pip" "$home/mk-src/update-gw.sh"
say "test papkalari va keshlar o'chirildi"

# 2) Cockpit + PCP
systemctl disable --now cockpit.socket cockpit.service >/dev/null 2>&1
for u in pmcd pmlogger pmie pmproxy pmlogger_check.timer pmlogger_farm_check.timer pmlogger_daily.timer \
         pmie_check.timer pmie_farm_check.timer pmie_daily.timer pmproxy_check.timer pmproxy_daily.timer; do
  systemctl disable --now "$u" >/dev/null 2>&1
done
apt-get purge -y -q cockpit-ws cockpit-bridge cockpit-system cockpit-storaged cockpit-files pcp pcp-conf python3-pcp >/dev/null 2>&1
while n="$(ufw status numbered 2>/dev/null | grep -m1 ' 9090' | sed -E 's/^\[ *([0-9]+)\].*/\1/')"; [[ -n "$n" ]]; do
  ufw --force delete "$n" >/dev/null
done
say "Cockpit, PCP va 9090-port qoidasi o'chirildi"

# 3) services a bare-metal server without modems, SAN disks or VMware doesn't need
# stopped and masked, not purged: purging apport/modemmanager/... drags the ubuntu-server metapackage
# out, and the next autoremove would take half the system with it
for u in sysstat.service sysstat-collect.timer sysstat-rotate.timer sysstat-summary.timer ModemManager.service \
         apport.service apport-autoreport.path apport-autoreport.timer apport-forward.socket \
         open-vm-tools.service vgauth.service multipathd.service multipathd.socket \
         open-iscsi.service iscsid.service iscsid.socket kdump-tools.service; do
  systemctl disable --now "$u" >/dev/null 2>&1; systemctl mask "$u" >/dev/null 2>&1
done
snap remove --purge hwctl >/dev/null 2>&1
apt-get clean
docker image prune -f >/dev/null 2>&1   # only untagged layers of old deploys; running projects keep theirs
say "keraksiz xizmatlar o'chirildi"

# 4) report
echo
echo "Ishlayotgan ITC-HOST xizmatlari:"
for u in mirkomil-guardian mirkomil-helper mirkomil-tunnel itc-gateway tailscaled docker ufw fail2ban unattended-upgrades; do
  printf '  %-22s %s\n' "$u" "$(systemctl is-active "$u")"
done
failed="$(systemctl --failed --no-legend --plain | awk '{print $1}' | tr '\n' ' ')"
[[ -n "$failed" ]] && echo "Ishlamay qolgan unitlar: $failed"
echo "Tailscale kaliti tugaydi: $(tailscale status --json 2>/dev/null | jq -r '.Self.KeyExpiry // "-"')"
echo "Disk: $(df -h / | awk 'NR==2{print $3" / "$2}')  ·  RAM: $(free -h | awk '/Mem/{print $3" / "$2}')"
