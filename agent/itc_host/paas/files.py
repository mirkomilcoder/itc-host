"""Read and edit a project's checked-out code (runs as root inside the helper).

Everything stays inside /var/lib/itc-host/apps/<app>/src: no "..", no
symlinks anywhere on the path, nothing under .git, text files only and of a
bounded size. A deploy with `local` builds from this tree instead of cloning.
"""

from __future__ import annotations

import os
import stat
from pathlib import Path
from typing import Any

from .engine import app_dir

MAX_FILE = 192 * 1024
MAX_ENTRIES = 500
NAME_OK = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-@+ ")


class FileError(Exception):
    pass


def src_dir(app: str) -> Path:
    return app_dir(app) / "src"


def resolve(app: str, rel: str, want_parent: bool = False) -> Path:
    """Path inside src for `rel` ("" = src itself); every existing component must be a real file or dir."""
    rel = (rel or "").strip().strip("/")
    parts = [p for p in rel.split("/") if p] if rel else []
    if len(parts) > 32 or any(p in (".", "..", ".git") or not set(p) <= NAME_OK or len(p) > 128 for p in parts):
        raise FileError("fayl yo'li noto'g'ri")
    root = src_dir(app)
    try:
        st = os.lstat(root)
    except FileNotFoundError:
        raise FileError("kod hali yuklanmagan — avval bir marta deploy qiling")
    if not stat.S_ISDIR(st.st_mode):
        raise FileError("kod papkasi topilmadi")
    p = root
    for i, part in enumerate(parts):
        p = p / part
        try:
            st = os.lstat(p)
        except FileNotFoundError:
            if want_parent and i == len(parts) - 1:
                return p  # a new file in an existing folder
            raise FileError("fayl topilmadi")
        if stat.S_ISLNK(st.st_mode):
            raise FileError("havola (symlink) fayllarni tahrirlab bo'lmaydi")
    return p


def list_dir(app: str, rel: str) -> dict[str, Any]:
    p = resolve(app, rel)
    if not p.is_dir():
        raise FileError("bu papka emas")
    items = []
    for e in sorted(os.scandir(p), key=lambda e: (not e.is_dir(follow_symlinks=False), e.name.lower())):
        if e.name == ".git":
            continue
        st = e.stat(follow_symlinks=False)
        items.append({"name": e.name, "dir": stat.S_ISDIR(st.st_mode), "link": stat.S_ISLNK(st.st_mode),
                      "size": st.st_size, "mtime": int(st.st_mtime)})
        if len(items) >= MAX_ENTRIES:
            break
    return {"path": rel.strip("/"), "items": items}


def read_file(app: str, rel: str) -> dict[str, Any]:
    p = resolve(app, rel)
    st = os.lstat(p)
    if not stat.S_ISREG(st.st_mode):
        raise FileError("bu fayl emas")
    if st.st_size > MAX_FILE:
        raise FileError("fayl juda katta (192 KB dan ko'p) — uni GitHub'da tahrirlang")
    data = p.read_bytes()
    if b"\0" in data:
        raise FileError("bu matn fayl emas (rasm yoki binar)")
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        raise FileError("fayl UTF-8 matn emas")
    return {"path": rel.strip("/"), "content": text, "size": st.st_size, "mtime": int(st.st_mtime)}


def write_file(app: str, rel: str, content: str) -> dict[str, Any]:
    if not rel or not rel.strip("/"):
        raise FileError("fayl nomi kerak")
    data = content.encode("utf-8")
    if len(data) > MAX_FILE:
        raise FileError("fayl juda katta (192 KB dan ko'p)")
    p = resolve(app, rel, want_parent=True)
    if not p.parent.is_dir():
        raise FileError("papka topilmadi")
    if p.exists() and not stat.S_ISREG(os.lstat(p).st_mode):
        raise FileError("bu fayl emas")
    # always readable by the app's own user (git keeps only 644 / 755 anyway); an executable stays executable.
    # | 0o644 also repairs a file an older version left 0600
    mode = (stat.S_IMODE(os.lstat(p).st_mode) | 0o644) if p.exists() else 0o644
    tmp = p.with_name("." + p.name + ".mk-tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, mode)
    # the helper runs with a strict umask: without this a new or edited file is 0600 (root only), and an app
    # whose image runs as another user (the static Caddy image: uid 10001) cannot read it and answers 404
    os.fchmod(fd, mode)
    with os.fdopen(fd, "wb") as f:
        f.write(data)
    os.replace(tmp, p)
    (app_dir(app) / "local-edits").touch()  # the tree now differs from the repo
    return {"path": rel.strip("/"), "size": len(data)}


def has_local_edits(app: str) -> bool:
    return (app_dir(app) / "local-edits").exists()
