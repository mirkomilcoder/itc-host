"""Phase 1 + 2 of "add your own computer": a developer asks to register a device, the owner/admin approves or
rejects it (phase 1). Once approved, the developer gets a one-time pairing token for the small
agent script to run on their own computer/laptop; the agent calls back with a heartbeat (phase 2).

The token is shown once, like an MCP token (tokens.py): only its SHA-256 is stored. Losing it
just means asking for a new one — the old one stops working immediately.
"""

from __future__ import annotations

import hashlib
import json
import os
import secrets
import sqlite3
import time
from pathlib import Path

KINDS = ("computer", "laptop")
STATUSES = ("pending", "approved", "rejected")
MAX_LABEL = 60
PREFIX = "itc_device_"
ONLINE_AFTER = 90  # seconds without a heartbeat before a device counts as offline (agent beats every 30s)
CMDS = ("docker.install",)  # the only verbs the agent will ever run — no free-form commands, ever


def _h(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class Devices:
    def __init__(self, path: Path, now=time.time):
        self.now = now
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(str(path), isolation_level=None, check_same_thread=False)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.executescript(
            "CREATE TABLE IF NOT EXISTS requests (id INTEGER PRIMARY KEY AUTOINCREMENT, gh_id INTEGER,"
            " login TEXT, name TEXT, avatar TEXT, label TEXT, kind TEXT, status TEXT DEFAULT 'pending',"
            " created_at INTEGER, decided_by TEXT, decided_at INTEGER, token_hash TEXT, hostname TEXT,"
            " os_name TEXT, metrics TEXT, last_seen INTEGER, connected_at INTEGER, cmd TEXT);"
            "CREATE INDEX IF NOT EXISTS requests_gh ON requests(gh_id);"
            "CREATE UNIQUE INDEX IF NOT EXISTS requests_token ON requests(token_hash);"
        )
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass

    COLS = ("id", "gh_id", "login", "name", "avatar", "label", "kind", "status", "created_at", "decided_by",
            "decided_at", "hostname", "os_name", "metrics", "last_seen", "connected_at")

    def _row(self, r) -> dict:
        d = dict(zip(self.COLS, r))
        metrics = d.get("metrics")
        d["metrics"] = json.loads(metrics) if metrics else None
        last_seen = d.get("last_seen")
        d["online"] = bool(last_seen and self.now() - last_seen < ONLINE_AFTER)
        return d

    def _select(self, where: str, args: tuple) -> list[dict]:
        rows = self.db.execute(f"SELECT {', '.join(self.COLS)} FROM requests {where}", args).fetchall()
        return [self._row(r) for r in rows]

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
        rows = self._select("WHERE id=?", (req_id,))
        return rows[0] if rows else None

    def mine(self, gh_id: int) -> list[dict]:
        return self._select("WHERE gh_id=? ORDER BY created_at DESC", (gh_id,))

    def all(self) -> list[dict]:
        return self._select("ORDER BY created_at DESC", ())

    def decide(self, req_id: int, status: str, by: str) -> bool:
        if status not in ("approved", "rejected"):
            raise ValueError("status")
        cur = self.db.execute("UPDATE requests SET status=?, decided_by=?, decided_at=? WHERE id=? AND status='pending'",
                              (status, by, int(self.now()), req_id))
        return cur.rowcount > 0

    def delete(self, req_id: int, gh_id: int) -> bool:
        """The device's own owner can remove it (any status) — the old token stops working at once."""
        cur = self.db.execute("DELETE FROM requests WHERE id=? AND gh_id=?", (req_id, gh_id))
        return cur.rowcount > 0

    # ---- phase 2: pairing token + agent heartbeat

    def issue_token(self, req_id: int, gh_id: int) -> str | None:
        """A fresh pairing token for the device's own owner, once it is approved. Replaces any old one."""
        row = self.db.execute("SELECT status FROM requests WHERE id=? AND gh_id=?", (req_id, gh_id)).fetchone()
        if row is None or row[0] != "approved":
            return None
        token = PREFIX + secrets.token_urlsafe(32)
        self.db.execute("UPDATE requests SET token_hash=? WHERE id=?", (_h(token), req_id))
        return token

    def by_token(self, token: str) -> dict | None:
        if not token.startswith(PREFIX) or len(token) > 120:
            return None
        rows = self._select("WHERE token_hash=? AND status='approved'", (_h(token),))
        return rows[0] if rows else None

    def heartbeat(self, req_id: int, hostname: str, os_name: str, metrics: dict) -> None:
        now = int(self.now())
        payload = json.dumps(metrics)
        if len(payload) > 2000:  # cutting a JSON string in half breaks json.loads() on every later read
            payload = "{}"
        self.db.execute(
            "UPDATE requests SET hostname=?, os_name=?, metrics=?, last_seen=?,"
            " connected_at=COALESCE(connected_at, ?) WHERE id=?",
            (hostname[:120], os_name[:40], payload, now, now, req_id),
        )

    # ---- phase 3.2: a tiny, fixed set of commands the owner can ask their own device to run.
    # Never free-form: CMDS is the whole menu, and only the device's own owner can queue one.

    def queue_command(self, req_id: int, gh_id: int, verb: str) -> bool:
        if verb not in CMDS:
            raise ValueError("verb")
        cur = self.db.execute("UPDATE requests SET cmd=? WHERE id=? AND gh_id=? AND status='approved'",
                              (json.dumps({"verb": verb}), req_id, gh_id))
        return cur.rowcount > 0

    def take_command(self, req_id: int) -> dict | None:
        """The agent collects its one pending command (if any) on a heartbeat; it runs at most once."""
        row = self.db.execute("SELECT cmd FROM requests WHERE id=?", (req_id,)).fetchone()
        if row is None or row[0] is None:
            return None
        self.db.execute("UPDATE requests SET cmd=NULL WHERE id=?", (req_id,))
        return json.loads(row[0])
