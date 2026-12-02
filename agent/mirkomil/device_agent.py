#!/usr/bin/env python3
"""ITC Host device agent: runs on YOUR OWN computer/laptop (Windows, macOS or Linux) once the
server's owner has approved your device in the panel. Stdlib only — nothing else to install.

    ITC_TOKEN=itc_device_... ITC_SERVER=https://panel.example.com python3 device_agent.py
    python3 device_agent.py --token itc_device_... --server https://panel.example.com

Sends a heartbeat (hostname, OS, rough load) every 30 seconds so the panel shows this device as
online. Runs in the foreground; Ctrl+C to stop. Does not install itself as a startup service —
run it again (or set that up yourself) after a reboot.

shortcut: real CPU/RAM/disk percentages need a third-party dependency (psutil) this script
deliberately skips to stay install-free; add psutil if exact usage numbers are needed later.
"""
from __future__ import annotations

import argparse
import json
import os
import platform
import socket
import sys
import time
import urllib.error
import urllib.request

INTERVAL = 30


def collect_metrics() -> dict:
    metrics: dict = {"cpu_count": os.cpu_count()}
    try:
        metrics["load1"] = os.getloadavg()[0]
    except (AttributeError, OSError):
        pass  # no getloadavg on Windows
    return metrics


def heartbeat(server: str, token: str) -> None:
    body = json.dumps({
        "hostname": socket.gethostname(),
        "os": platform.platform(),
        "metrics": collect_metrics(),
    }).encode()
    req = urllib.request.Request(
        server.rstrip("/") + "/api/device/heartbeat", data=body, method="POST",
        headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        resp.read()


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description="ITC Host device agent")
    p.add_argument("--token", default=os.environ.get("ITC_TOKEN", ""))
    p.add_argument("--server", default=os.environ.get("ITC_SERVER", ""))
    args = p.parse_args(argv)
    if not args.token or not args.server:
        sys.exit("ITC_TOKEN va ITC_SERVER kerak (yoki --token / --server)")
    print(f"ITC Host device agent: {socket.gethostname()} -> {args.server}")
    while True:
        try:
            heartbeat(args.server, args.token)
        except urllib.error.HTTPError as e:
            print(f"server rad etdi ({e.code}) — token bekor qilingan bo'lishi mumkin", file=sys.stderr)
        except (urllib.error.URLError, OSError) as e:
            print(f"ulanib bo'lmadi: {e}", file=sys.stderr)
        time.sleep(INTERVAL)


if __name__ == "__main__":
    main()
