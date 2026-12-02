"""Phase 1 of "add your own computer": a developer asks to register a device, the owner/admin
approves or rejects it. No agent connects yet — approved rows just sit there for phase 2 to use.
"""

from __future__ import annotations

import os
import sqlite3
import time
from pathlib import Path

KINDS = ("computer", "laptop")
STATUSES = ("pending", "approved", "rejected")
MAX_LABEL = 60


class Devices:
    def __init__(self, path: Path, now=time.time):
        self.now = now
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(str(path), isolation_level=None, check_same_thread=False)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.executescript(
            "CREATE TABLE IF NOT EXISTS requests (id INTEGER PRIMARY KEY AUTOINCREMENT, gh_id INTEGER,"
            " login TEXT, name TEXT, avatar TEXT, label TEXT, kind TEXT, status TEXT DEFAULT 'pending',"
            " created_at INTEGER, decided_by TEXT, decided_at INTEGER);"
            "CREATE INDEX IF NOT EXISTS requests_gh ON requests(gh_id);"
        )
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass

    COLS = ("id", "gh_id", "login", "name", "avatar", "label", "kind", "status", "created_at", "decided_by", "decided_at")

    def _row(self, r) -> dict:
        return dict(zip(self.COLS, r))

    def request(self, gh_id: int, login: str, name: str, avatar: str, label: str, kind: str) -> int:
        label = label.strip()
        if not label or len(label) > MAX_LABEL:
            raise ValueError("label")
        if kind not in KINDS:
            raise ValueError("kind")
        cur = self.db.execute(
            "INSERT INTO requests (gh_id, login, name, avatar, label, kind, status, created_at)"
            " VALUES (?,?,?,?,?,?,'pending',?)",
            (gh_id, login, name, avatar, label, kind, int(self.now())),
        )
        return cur.lastrowid

    def get(self, req_id: int) -> dict | None:
        r = self.db.execute(f"SELECT {', '.join(self.COLS)} FROM requests WHERE id=?", (req_id,)).fetchone()
        return self._row(r) if r else None

    def mine(self, gh_id: int) -> list[dict]:
        rows = self.db.execute(f"SELECT {', '.join(self.COLS)} FROM requests WHERE gh_id=? ORDER BY created_at DESC",
                               (gh_id,)).fetchall()
        return [self._row(r) for r in rows]

    def all(self) -> list[dict]:
        rows = self.db.execute(f"SELECT {', '.join(self.COLS)} FROM requests ORDER BY created_at DESC").fetchall()
        return [self._row(r) for r in rows]

    def decide(self, req_id: int, status: str, by: str) -> bool:
        if status not in ("approved", "rejected"):
            raise ValueError("status")
        cur = self.db.execute("UPDATE requests SET status=?, decided_by=?, decided_at=? WHERE id=? AND status='pending'",
                              (status, by, int(self.now()), req_id))
        return cur.rowcount > 0
