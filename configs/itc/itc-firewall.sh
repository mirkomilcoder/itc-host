#!/bin/bash
# Managed by ITC-HOST — edits are overwritten by the updater.
# ITC-HOST container firewall: what developers' containers may reach.
#
#   allowed   the internet; their own Docker network (the proxy, their attached databases)
#   blocked   the server itself (SSH, the panel, Samba, local APIs ...), the home/office LAN,
#             the Tailscale network (the owner's own computers), link-local / cloud metadata,
#             and every other private range — before v3 a container could open any of these.
#
# Only packets that come FROM a Docker bridge (docker0, br-*) are looked at: Tailscale, SSH and the
# owner's own traffic never pass these rules. ufw's rules are not touched.
#
#   itc-firewall apply    (re)write the rules — idempotent; run at boot and after Docker starts
#   itc-firewall remove   take them out again
#   itc-firewall status   show them
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin

FWD=ITC-CONTAINERS      # container → anywhere else (hooked into DOCKER-USER)
INP=ITC-CONTAINERS-IN   # container → this server (hooked into INPUT)
V4_PRIVATE=(10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16 198.18.0.0/15 224.0.0.0/4 240.0.0.0/4)
V6_PRIVATE=(fc00::/7 fe80::/10 ff00::/8)   # fc00::/7 includes Tailscale's fd7a:115c:a1e0::/48

have() { command -v "$1" >/dev/null 2>&1; }

chain() { # chain <iptables> <name>: create or empty
  "$1" -w -N "$2" 2>/dev/null || "$1" -w -F "$2"
}

hook() { # hook <iptables> <parent> <iface> <chain>: one jump, first in the parent
  "$1" -w -N "$2" 2>/dev/null || true
  while "$1" -w -D "$2" -i "$3" -j "$4" 2>/dev/null; do :; done
  "$1" -w -I "$2" 1 -i "$3" -j "$4"
}

unhook() {
  while "$1" -w -D "$2" -i "$3" -j "$4" 2>/dev/null; do :; done
}

apply_family() { # apply_family <iptables> <private ranges...>
  local ipt="$1"; shift
  chain "$ipt" "$FWD"
  "$ipt" -w -A "$FWD" -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
  # within Docker (its own network); Docker's own isolation rules still separate networks from each other
  "$ipt" -w -A "$FWD" -o br-+ -j RETURN
  "$ipt" -w -A "$FWD" -o docker0 -j RETURN
  local net
  for net in "$@"; do
    "$ipt" -w -A "$FWD" -d "$net" -j DROP
  done
  "$ipt" -w -A "$FWD" -j RETURN

  chain "$ipt" "$INP"
  # answers to connections the server opened (the tunnel → proxy, health checks) still come back
  "$ipt" -w -A "$INP" -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
  "$ipt" -w -A "$INP" -j DROP

  local ifc
  for ifc in docker0 br-+; do
    hook "$ipt" DOCKER-USER "$ifc" "$FWD"
    hook "$ipt" INPUT "$ifc" "$INP"
  done
}

remove_family() {
  local ipt="$1" ifc
  for ifc in docker0 br-+; do
    unhook "$ipt" DOCKER-USER "$ifc" "$FWD"
    unhook "$ipt" INPUT "$ifc" "$INP"
  done
  if "$ipt" -w -F "$FWD" 2>/dev/null; then "$ipt" -w -X "$FWD" 2>/dev/null || true; fi
  if "$ipt" -w -F "$INP" 2>/dev/null; then "$ipt" -w -X "$INP" 2>/dev/null || true; fi
}

[[ $EUID -eq 0 ]] || { echo "itc-firewall: root kerak" >&2; exit 1; }
have iptables || { echo "itc-firewall: iptables yo'q" >&2; exit 1; }

case "${1:-status}" in
  apply)
    apply_family iptables "${V4_PRIVATE[@]}"
    if have ip6tables && ip6tables -w -L INPUT -n >/dev/null 2>&1; then apply_family ip6tables "${V6_PRIVATE[@]}"; fi
    logger -t itc-firewall "container firewall applied"
    ;;
  remove)
    remove_family iptables
    have ip6tables && remove_family ip6tables
    logger -t itc-firewall "container firewall removed"
    ;;
  status)
    if ! iptables -w -S "$FWD" 2>/dev/null || ! iptables -w -S "$INP" 2>/dev/null; then echo "o'rnatilmagan"; exit 3; fi
    ;;
  *) echo "usage: itc-firewall apply|remove|status" >&2; exit 2 ;;
esac
