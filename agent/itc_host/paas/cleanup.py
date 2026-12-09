"""Daily disk cleanup (itc-cleanup.timer, root):  python3 -m itc_host cleanup

What builds up on a hosting server and what is kept:

    build cache        unused for 3 days → removed; never more than CACHE_MAX in total
    service images     the newest KEEP_IMAGES per service (rollback) + anything a container uses;
                       images of deleted services → removed
    other images       base images (node, python ...) unused for BASE_IMAGE_DAYS → removed
                       (the next build pulls them again)
    dangling images    removed
    journal            at most JOURNAL_MAX and 30 days
    apt cache          emptied
    updater downloads  the last KEEP_RELEASES

Never touched: running or stopped containers, volumes (services' disks, databases), the proxy's files.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import time
from pathlib import Path
from typing import Any, Callable

from . import engine
from .engine import DEPLOY_RE, quiet

KEEP_IMAGES = 3
BASE_IMAGE_DAYS = 14
CACHE_MAX = "10GB"
JOURNAL_MAX = "500M"
KEEP_RELEASES = 2
RELEASES = Path("/var/lib/itc-host/releases")
APP_REPO_RE = re.compile(r"^(?:itc-host|mirkomil)/app-([a-z][a-z0-9-]{1,30}[a-z0-9])$")


def _free() -> int:
    return shutil.disk_usage("/").free


def _images() -> list[dict[str, Any]]:
    r = quiet(["docker", "image", "ls", "--no-trunc", "--format", "{{json .}}"], timeout=120)
    out = []
    for line in r.stdout.splitlines():
        try:
            out.append(json.loads(line))
        except ValueError:
            continue
    return out


def _in_use() -> set[str]:
    """Image ids used by any container, running or not (a stopped container may be the rollback)."""
    r = quiet(["docker", "ps", "-a", "--no-trunc", "--format", "{{.ID}}"], timeout=60)
    ids = r.stdout.split()
    if not ids:
        return set()
    r = quiet(["docker", "inspect", "-f", "{{.Image}}", *ids], timeout=120)
    return {x.strip() for x in r.stdout.split() if x.strip()}


def _created_ts(img: dict[str, Any]) -> float:
    # "2026-12-01 10:20:30 +0500 +05"
    try:
        return time.mktime(time.strptime(img.get("CreatedAt", "")[:19], "%Y-%m-%d %H:%M:%S"))
    except ValueError:
        return time.time()


def plan_images(images: list[dict[str, Any]], in_use: set[str], apps: set[str], now: float) -> list[str]:
    """Which image references to remove (pure: tested without Docker)."""
    remove: list[str] = []
    per_app: dict[str, list[tuple[str, str]]] = {}
    for img in images:
        repo, tag, iid = img.get("Repository", ""), img.get("Tag", ""), img.get("ID", "")
        if iid in in_use or repo == "<none>" or tag == "<none>":
            continue  # used, or dangling (docker image prune takes those)
        m = APP_REPO_RE.match(repo)
        if m:
            per_app.setdefault(m.group(1), []).append((tag, f"{repo}:{tag}"))
        elif now - _created_ts(img) > BASE_IMAGE_DAYS * 86400 and repo not in (engine.PROXY_IMAGE.split(":")[0],):
            remove.append(f"{repo}:{tag}")
    for app, refs in per_app.items():
        refs.sort(key=lambda x: x[0] if DEPLOY_RE.match(x[0]) else "")
        if app not in apps:
            remove += [ref for _, ref in refs]  # the service was deleted
        else:
            remove += [ref for _, ref in refs[:-KEEP_IMAGES]]
    return remove


def _sh(argv: list[str], timeout: int = 600) -> bool:
    try:
        return subprocess.run(argv, capture_output=True, text=True, timeout=timeout, check=False).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def run(log: Callable[[str], None] = print) -> dict[str, Any]:
    start = _free()
    report: dict[str, Any] = {}
    # 1) images
    apps = {p.name for p in engine.APPS.iterdir() if p.is_dir()} if engine.APPS.exists() else set()
    doomed = plan_images(_images(), _in_use(), apps, time.time())
    removed = sum(1 for ref in doomed if quiet(["docker", "image", "rm", ref], timeout=120).returncode == 0)
    _sh(["docker", "image", "prune", "-f"])
    report["images_removed"] = removed
    log(f"image: {removed} ta eski image o'chirildi")
    # 2) build cache: unused for 3 days, then a size cap (flag names changed across Docker versions)
    _sh(["docker", "builder", "prune", "-af", "--filter", "until=72h"], timeout=1800)
    if not _sh(["docker", "builder", "prune", "-af", "--max-used-space", CACHE_MAX], timeout=1800):
        _sh(["docker", "builder", "prune", "-af", "--keep-storage", CACHE_MAX], timeout=1800)
    log("build cache: 3 kundan eski qismlar o'chirildi, chegarasi " + CACHE_MAX)
    # 3) system: journal, apt
    _sh(["journalctl", f"--vacuum-size={JOURNAL_MAX}", "--vacuum-time=30d"])
    _sh(["apt-get", "clean"])
    # 4) updater downloads
    if RELEASES.exists():
        olds = sorted((p for p in RELEASES.iterdir() if p.is_dir()), key=lambda p: p.stat().st_mtime)[:-KEEP_RELEASES]
        for p in olds:
            shutil.rmtree(p, ignore_errors=True)
    freed = max(0, _free() - start)
    report["freed_bytes"] = freed
    log(f"bo'shatildi: {freed / 1e9:.1f} GB")
    return report
