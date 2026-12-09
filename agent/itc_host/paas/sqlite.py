"""SQLite files an app keeps inside its own container (runs as root via the helper).

Many projects store data in a file (db.sqlite3, data.db …) instead of a managed
database. The file lives in the container, so a new deploy would start empty:

    find      every SQLite file in the live container (by its 16-byte header)
    carry     on deploy, the files move from the old container into the new one
              before it starts — the data survives every deploy and rollback
    inspect   tables and row counts, read from a private copy
    query     SELECT on a read-only private copy; the live file is never touched
"""

from __future__ import annotations

import json
import os
import shlex
import sqlite3
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

from .engine import DeployError, app_dir, quiet

TMP = Path(os.environ.get("MK_SQLITE_TMP", "/var/lib/itc-host/tmp"))
MAX_FILES = 30
INSPECT_MAX = 512 * 1024 * 1024  # bigger files are listed, not opened
ROWS_MAX = 500

# system folders and package trees never hold the app's own data
_SKIP = ("/proc/*", "/sys/*", "/dev/*", "/usr/*", "/lib/*", "/lib64/*", "/bin/*", "/sbin/*", "/etc/*",
         "/var/lib/apt/*", "/var/lib/dpkg/*", "/var/cache/*", "/root/.cache/*", "*/node_modules/*",
         "*/site-packages/*", "*/dist-packages/*", "*/.git/*", "/tmp/*")
_FIND = ("find / -xdev -type f \\( -name '*.sqlite' -o -name '*.sqlite3' -o -name '*.db' -o -name '*.db3' \\) "
         + " ".join(f"-not -path {shlex.quote(p)}" for p in _SKIP)
         + f" 2>/dev/null | head -n {MAX_FILES * 4} | while IFS= read -r f; do "
         "[ \"$(head -c 15 \"$f\" 2>/dev/null)\" = 'SQLite format 3' ] && echo \"$(wc -c < \"$f\") $f\"; done")


def live_container(app: str) -> str | None:
    try:
        name = json.loads((app_dir(app) / "current.json").read_text()).get("container")
    except (OSError, ValueError):
        return None
    st = quiet(["docker", "inspect", "-f", "{{.State.Running}}", name]).stdout.strip() if name else ""
    return name if st == "true" else None


def find(container: str) -> list[dict[str, Any]]:
    """[{path, size}] — empty when the image has no shell (distroless) or no SQLite files."""
    r = quiet(["docker", "exec", "-u", "0", container, "sh", "-c", _FIND], timeout=60)
    out = []
    for line in r.stdout.splitlines():
        size, _, path = line.strip().partition(" ")
        if size.isdigit() and path.startswith("/") and "\n" not in path:
            out.append({"path": path, "size": int(size)})
    return out[:MAX_FILES]


def carry(log, old: str, new: str, skip: str = "") -> int:
    """Copy the old container's SQLite files (plus -wal / -journal) into the new, not yet started container.
    A tar stream keeps owner and mode, so a non-root app can still write its file. Files on the service's
    disk (`skip`, its mount folder) are already shared by both and stay where they are."""
    moved = 0
    for f in find(old):
        path = f["path"]
        if skip and (path == skip or path.startswith(skip.rstrip("/") + "/")):
            continue
        parent = path.rsplit("/", 1)[0] or "/"
        for p in (path, path + "-wal", path + "-journal"):
            if p != path and quiet(["docker", "exec", "-u", "0", old, "test", "-f", p]).returncode != 0:
                continue
            src = subprocess.Popen(["docker", "cp", f"{old}:{p}", "-"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
            try:
                dst = subprocess.run(["docker", "cp", "-a", "-", f"{new}:{parent}"], stdin=src.stdout,
                                     capture_output=True, text=True, timeout=900, check=False)
            finally:
                if src.stdout:
                    src.stdout.close()
                src.wait(timeout=60)
            if p == path:
                if dst.returncode == 0:
                    moved += 1
                    log(f"SQLite saqlandi: {path} ({f['size'] // 1024} KB)")
                else:
                    log(f"SQLite ko'chmadi: {path} — {dst.stderr.strip()[-200:]}")
    return moved


def _copy_out(container: str, path: str, dest: Path) -> None:
    with open(dest, "wb") as out:
        r = subprocess.run(["docker", "exec", "-u", "0", container, "cat", path], stdout=out,
                           stderr=subprocess.PIPE, timeout=300, check=False)
    if r.returncode != 0:
        raise DeployError("faylni o'qib bo'lmadi")
    for ext in ("-wal",):  # recent writes still in the WAL belong to the picture
        with open(str(dest) + ext, "wb") as out:
            subprocess.run(["docker", "exec", "-u", "0", container, "cat", path + ext], stdout=out,
                           stderr=subprocess.DEVNULL, timeout=300, check=False)


def _open_copy(app: str, path: str):
    """(container, tempdir, read-only connection) on a private copy of one listed file."""
    c = live_container(app)
    if not c:
        raise DeployError("servis ishlamayapti — SQLite fayllarini faqat ishlayotgan servisdan o'qish mumkin")
    files = {f["path"]: f for f in find(c)}
    if path not in files:
        raise DeployError("bunday SQLite fayl topilmadi")
    if files[path]["size"] > INSPECT_MAX:
        raise DeployError("fayl juda katta (512 MB dan ortiq) — panelda ochilmaydi")
    TMP.mkdir(parents=True, exist_ok=True)
    os.chmod(TMP, 0o700)
    d = Path(tempfile.mkdtemp(dir=TMP))
    f = d / "db.sqlite"
    _copy_out(c, path, f)
    conn = sqlite3.connect(f"file:{f}?mode=ro", uri=True, timeout=5)
    return d, conn


def _cleanup(d: Path) -> None:
    for p in d.iterdir():
        p.unlink(missing_ok=True)
    d.rmdir()


def _tables(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    out = []
    for (name,) in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"):
        try:
            n = conn.execute(f'SELECT COUNT(*) FROM "{name.replace(chr(34), chr(34) * 2)}"').fetchone()[0]
        except sqlite3.Error:
            n = None
        out.append({"name": name, "rows": n})
    return out


def inspect(app: str, tables: bool = True) -> dict[str, Any]:
    """Every SQLite file of the running service, with its tables (tables=False: only the files, quick)."""
    c = live_container(app)
    if not c:
        return {"running": False, "files": []}
    files = find(c)
    for f in files:
        if not tables or f["size"] > INSPECT_MAX:
            f["tables"] = None
            continue
        try:
            d, conn = _open_copy(app, f["path"])
        except DeployError:
            f["tables"] = None
            continue
        try:
            f["tables"] = _tables(conn)
        except sqlite3.Error:
            f["tables"] = None
        finally:
            conn.close()
            _cleanup(d)
    return {"running": True, "files": files}


def query(app: str, path: str, sql: str) -> dict[str, Any]:
    """Read-only SQL on a copy: up to 500 rows, 10 seconds."""
    if not sql.strip() or len(sql) > 20_000:
        raise DeployError("so'rov bo'sh yoki juda uzun")
    d, conn = _open_copy(app, path)
    t0 = time.monotonic()
    conn.set_progress_handler(lambda: 1 if time.monotonic() - t0 > 10 else 0, 10_000)
    try:
        cur = conn.execute(sql)
        cols = [c[0] for c in cur.description or []]
        rows = cur.fetchmany(ROWS_MAX + 1)
        return {"columns": cols, "rows": [[_cell(v) for v in r] for r in rows[:ROWS_MAX]],
                "truncated": len(rows) > ROWS_MAX, "ms": int((time.monotonic() - t0) * 1000)}
    except sqlite3.OperationalError as e:
        msg = str(e)
        raise DeployError("10 soniyadan oshdi" if "interrupted" in msg else
                          "faqat o'qish mumkin (SELECT)" if "readonly" in msg else f"SQL xato: {msg}")
    except sqlite3.Error as e:
        raise DeployError(f"SQL xato: {e}")
    finally:
        conn.close()
        _cleanup(d)


def _cell(v: Any) -> Any:
    if isinstance(v, bytes):
        return f"<{len(v)} bayt>"
    if isinstance(v, str) and len(v) > 2000:
        return v[:2000] + "…"
    return v
