#!/usr/bin/env python3
"""ITC Host device agent for macOS and Linux (Windows has device_agent.ps1): runs on YOUR OWN
computer once you add it in the panel ("Qurilmalarim"). Stdlib only — nothing else to install.

    curl -fsSL https://panel.example.com/device/agent.py -o ~/.itc-device-agent.py
    ITC_TOKEN=itc_device_... ITC_SERVER=https://panel.example.com python3 ~/.itc-device-agent.py

One token = one computer: the first heartbeat binds the token to this machine's id (kept in
~/.itc-device-id, shared with the PowerShell agent); the server refuses it from anywhere else.

Sends a heartbeat (hostname, OS, rough load) every 30 seconds so the panel shows this device as
online. Runs in the foreground; Ctrl+C to stop. Does not install itself as a startup service —
run it again (or set that up yourself) after a reboot.

shortcut: real CPU/RAM/disk percentages need a third-party dependency (psutil) this script
deliberately skips to stay install-free; add psutil if exact usage numbers are needed later.

Also checks for Docker (deploys will need it) and tries to install it on Linux/macOS.
shortcut: Windows has no unattended install path (Docker Desktop needs its own installer and a
reboot), so there we only report the problem and point at the download page.
"""
from __future__ import annotations

import argparse
import json
import os
import platform
import re
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

INTERVAL = 30
DOCKER_DOWNLOAD = "https://www.docker.com/products/docker-desktop"
ID_FILE = Path.home() / ".itc-device-id"
APPS_DIR = Path.home() / ".itc-host" / "apps"


def machine_id(path: Path = ID_FILE) -> str:
    """This computer's id for the server's one-token-one-device rule: made once, then reused."""
    try:
        mid = path.read_text().strip()
        if 8 <= len(mid) <= 64:
            return mid
    except OSError:
        pass
    mid = str(uuid.uuid4())
    path.write_text(mid)
    return mid


def collect_metrics() -> dict:
    metrics: dict = {"cpu_count": os.cpu_count()}
    try:
        metrics["load1"] = os.getloadavg()[0]
    except (AttributeError, OSError):
        pass  # no getloadavg on Windows
    return metrics


def _run(cmd: list[str], timeout: int) -> tuple[int, str]:
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        return r.returncode, (r.stdout + r.stderr).strip()
    except (OSError, subprocess.SubprocessError) as e:
        return 1, str(e)


def docker_status() -> dict:
    """{"installed": bool, "running": bool, "error": str | None}. Never raises."""
    if shutil.which("docker") is None:
        return {"installed": False, "running": False, "error": None}
    code, out = _run(["docker", "info"], timeout=10)
    if code == 0:
        return {"installed": True, "running": True, "error": None}
    return {"installed": True, "running": False, "error": out[-300:] or f"chiqish kodi {code}"}


def install_docker() -> str | None:
    """Tries once to install Docker. Returns a short Uzbek message to show the user, or None if
    nothing needs saying (already installed, or installed cleanly)."""
    system = platform.system()
    if system == "Linux":
        code, out = _run(["sh", "-c", "curl -fsSL https://get.docker.com | sh"], timeout=300)
        if code != 0:
            return f"Docker o'rnatish muvaffaqiyatsiz: {out[-300:]}"
        _run(["sudo", "usermod", "-aG", "docker", os.environ.get("USER", "")], timeout=10)
        _run(["sudo", "systemctl", "enable", "--now", "docker"], timeout=30)
        return "Docker o'rnatildi. Guruh a'zoligi kuchga kirishi uchun bir marta qayta kiring (logout/login)."
    if system == "Darwin":
        if shutil.which("brew") is None:
            return f"Homebrew topilmadi — Docker Desktop'ni qo'lda o'rnating: {DOCKER_DOWNLOAD}"
        code, out = _run(["brew", "install", "--cask", "docker"], timeout=600)
        if code != 0:
            return f"Docker o'rnatish muvaffaqiyatsiz: {out[-300:]}"
        return "Docker Desktop o'rnatildi — uni Launchpad'dan bir marta qo'lda oching, shundan keyin ishga tushadi."
    return f"Bu OS'da ({system}) avtomatik o'rnatib bo'lmaydi — qo'lda o'rnating: {DOCKER_DOWNLOAD}"


def heartbeat(server: str, token: str, mid: str, docker: dict) -> dict:
    """Returns the parsed reply — it may carry one pending command (see devices.CMDS server-side)."""
    body = json.dumps({
        "machine_id": mid,
        "hostname": socket.gethostname(),
        "os": platform.platform(),
        "metrics": {**collect_metrics(), "docker": docker},
    }).encode()
    req = urllib.request.Request(
        server.rstrip("/") + "/api/device/heartbeat", data=body, method="POST",
        headers={"Authorization": "Bearer " + token, "Content-Type": "application/json",
                 # Cloudflare's bot protection blocks urllib's default "Python-urllib/x.y" UA with a 403
                 "User-Agent": "itc-host-device-agent"},
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.loads(resp.read())


def deploy_project(repo: str, branch: str) -> str:
    """Clones/pulls `repo`@`branch` into ~/.itc-host/apps/<name> and runs it with Docker.

    shortcut: only repos with a Dockerfile are supported — the server's engine.py auto-detects
    Django/Node/static/etc. for the shared server, but re-implementing that here isn't worth it
    for a device the owner controls themselves; upgrade this if device deploys need those too.
    shortcut: the app's real listen port isn't known here, so it's published with `-P` (an
    ephemeral host port Docker picks) rather than the port the server would normally map.
    """
    name = re.sub(r"[^a-z0-9-]+", "-", repo.rstrip("/").rsplit("/", 1)[-1].removesuffix(".git").lower()).strip("-")[:40] or "app"
    path = APPS_DIR / name
    APPS_DIR.mkdir(parents=True, exist_ok=True)
    if (path / ".git").exists():
        code, out = _run(["git", "-C", str(path), "fetch", "--depth", "1", "origin", branch], timeout=120)
        if code == 0:
            code, out = _run(["git", "-C", str(path), "reset", "--hard", f"origin/{branch}"], timeout=30)
    else:
        code, out = _run(["git", "clone", "--branch", branch, "--depth", "1", repo, str(path)], timeout=120)
    if code != 0:
        return f"git xatosi: {out[-300:]}"
    if not (path / "Dockerfile").exists():
        return "Bu repoda Dockerfile topilmadi — hozircha faqat Dockerfile bo'lgan loyihalar qurilmada ishga tushadi."
    container = f"itc-device-{name}"
    code, out = _run(["docker", "build", "-t", container, str(path)], timeout=900)
    if code != 0:
        return f"docker build xatosi: {out[-300:]}"
    _run(["docker", "rm", "-f", container], timeout=15)
    code, out = _run(["docker", "run", "-d", "-P", "--restart", "unless-stopped", "--name", container, container], timeout=30)
    if code != 0:
        return f"docker run xatosi: {out[-300:]}"
    _, ports = _run(["docker", "port", container], timeout=10)
    return f"{name} ishga tushdi. Portlar: {ports.strip() or 'aniqlanmadi'}"


def _apply_cmd(cmd: dict | None) -> None:
    """Two commands: have another go at installing Docker, or deploy one of the owner's own repos."""
    if not cmd:
        return
    if cmd.get("verb") == "docker.install":
        print("Server Docker'ni qayta o'rnatishni so'radi…")
        msg = install_docker()
        if msg:
            print(msg)
    elif cmd.get("verb") == "project.deploy":
        a = cmd.get("args") or {}
        print(f"Loyihani deploy qilish so'raldi: {a.get('repo')} ({a.get('branch')})")
        print(deploy_project(a.get("repo", ""), a.get("branch") or "main"))


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description="ITC Host device agent")
    p.add_argument("--token", default=os.environ.get("ITC_TOKEN", ""))
    p.add_argument("--server", default=os.environ.get("ITC_SERVER", ""))
    args = p.parse_args(argv)
    if not args.token or not args.server:
        sys.exit("ITC_TOKEN va ITC_SERVER kerak (yoki --token / --server)")
    print(f"ITC Host device agent: {socket.gethostname()} -> {args.server}")
    mid = machine_id()
    docker = docker_status()
    if not docker["installed"]:
        print("Docker topilmadi, o'rnatishga harakat qilinmoqda…")
        msg = install_docker()
        if msg:
            print(msg)
        docker = docker_status()
    told = False
    while True:
        try:
            reply = heartbeat(args.server, args.token, mid, docker)
            if not told:
                print("Ulandi. Panelda qurilma «Ulangan» bo'ladi. Oynani yopmang (Ctrl+C — to'xtatish).")
                told = True
            _apply_cmd(reply.get("cmd"))
            docker = docker_status()  # pick up "started it manually" / "it crashed", or a command's result
        except urllib.error.HTTPError as e:
            if e.code == 401:
                sys.exit("Token bekor qilingan yoki qurilma o'chirilgan — panelda yangi buyruq oling.")
            if e.code == 409:
                sys.exit("Bu token boshqa qurilmaga ulangan. Bitta token = bitta qurilma: panelda yangi qurilma qo'shing.")
            print(f"server rad etdi ({e.code})", file=sys.stderr)
        except (urllib.error.URLError, OSError) as e:
            print(f"ulanib bo'lmadi: {e}", file=sys.stderr)
        time.sleep(INTERVAL)


if __name__ == "__main__":
    main()
