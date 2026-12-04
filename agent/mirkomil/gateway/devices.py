"""A developer's own computers (Windows, macOS or Linux): they pick the OS, get a one-line install
command with a pairing token, and the device shows as "pending" until its agent calls in.

- One token = one device: the first heartbeat binds the token to that computer's machine id; the
  same token from another computer is refused. A fresh command for the same device keeps the binding.
- At most MAX_PER_USER devices per person; deleting one frees its slot.

The token is shown once, like an MCP token (tokens.py): only its SHA-256 is stored. Losing it
just means asking for a new one — the old one stops working immediately.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import sqlite3
import time
from pathlib import Path

OSES = ("windows", "macos", "linux")
STATUSES = ("pending", "connected")  # pending: no heartbeat yet; connected: bound to one machine
MAX_PER_USER = 5
MAX_LABEL = 60
PREFIX = "itc_device_"
ONLINE_AFTER = 90  # seconds without a heartbeat before a device counts as offline (agent beats every 30s)
MACHINE_ID = re.compile(r"^[A-Za-z0-9-]{8,64}$")
CMDS = ("docker.install", "project.deploy")  # the only verbs the agent will ever run — no free-form commands, ever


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
            " os_name TEXT, metrics TEXT, last_seen INTEGER, connected_at INTEGER);"
            "CREATE INDEX IF NOT EXISTS requests_gh ON requests(gh_id);"
            "CREATE UNIQUE INDEX IF NOT EXISTS requests_token ON requests(token_hash);"
        )
        cols = {r[1] for r in self.db.execute("PRAGMA table_info(requests)")}
        for col in ("machine_id", "cmd"):
            if col not in cols:
                self.db.execute(f"ALTER TABLE requests ADD COLUMN {col} TEXT")
        # rows from the admin-approval version: approved ones become pending/connected, the rest go
        self.db.execute("DELETE FROM requests WHERE status NOT IN ('pending', 'approved', 'connected')")
        self.db.execute("UPDATE requests SET status=CASE WHEN connected_at IS NULL THEN 'pending' ELSE 'connected' END"
                        " WHERE status='approved'")
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass

    # `kind` holds the OS the person picked (windows/macos/linux)
    COLS = ("id", "gh_id", "login", "name", "avatar", "label", "kind", "status", "created_at",
            "hostname", "os_name", "metrics", "last_seen", "connected_at")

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

    def _new_token(self, req_id: int) -> str:
        token = PREFIX + secrets.token_urlsafe(32)
        self.db.execute("UPDATE requests SET token_hash=? WHERE id=?", (_h(token), req_id))
        return token

    def add(self, gh_id: int, login: str, name: str, avatar: str, label: str, os_kind: str) -> tuple[int, str]:
        """A new pending device and its first pairing token. ValueError: label, os or too_many."""
        label = label.strip()
        if not label or len(label) > MAX_LABEL:
            raise ValueError("label")
        if os_kind not in OSES:
            raise ValueError("os")
        if self.db.execute("SELECT COUNT(*) FROM requests WHERE gh_id=?", (gh_id,)).fetchone()[0] >= MAX_PER_USER:
            raise ValueError("too_many")
        cur = self.db.execute(
            "INSERT INTO requests (gh_id, login, name, avatar, label, kind, status, created_at)"
            " VALUES (?,?,?,?,?,?,'pending',?)",
            (gh_id, login, name, avatar, label, os_kind, int(self.now())),
        )
        return cur.lastrowid, self._new_token(cur.lastrowid)

    def get(self, req_id: int) -> dict | None:
        rows = self._select("WHERE id=?", (req_id,))
        return rows[0] if rows else None

    def mine(self, gh_id: int) -> list[dict]:
        return self._select("WHERE gh_id=? ORDER BY created_at DESC", (gh_id,))

    def all(self) -> list[dict]:
        return self._select("ORDER BY created_at DESC", ())

    def issue_token(self, req_id: int, gh_id: int) -> str | None:
        """A fresh token for the device's own owner (lost command). The machine binding stays."""
        if self.db.execute("SELECT 1 FROM requests WHERE id=? AND gh_id=?", (req_id, gh_id)).fetchone() is None:
            return None
        return self._new_token(req_id)

    def delete(self, req_id: int, gh_id: int | None = None) -> bool:
        """The owner removes their device (gh_id given), or staff remove anyone's (gh_id None)."""
        if gh_id is None:
            cur = self.db.execute("DELETE FROM requests WHERE id=?", (req_id,))
        else:
            cur = self.db.execute("DELETE FROM requests WHERE id=? AND gh_id=?", (req_id, gh_id))
        return cur.rowcount > 0

    def by_token(self, token: str) -> dict | None:
        if not token.startswith(PREFIX) or len(token) > 120:
            return None
        rows = self._select("WHERE token_hash=?", (_h(token),))
        return rows[0] if rows else None

    def heartbeat(self, req_id: int, machine_id: str, hostname: str, os_name: str, metrics: dict) -> str | None:
        """None when accepted; "machine" for a bad id, "other_device" when the token belongs to another computer."""
        if not MACHINE_ID.match(machine_id or ""):
            return "machine"
        now = int(self.now())
        payload = json.dumps(metrics)
        if len(payload) > 2000:  # cutting a JSON string in half breaks json.loads() on every later read
            payload = "{}"
        cur = self.db.execute(
            "UPDATE requests SET machine_id=?, status='connected', hostname=?, os_name=?, metrics=?, last_seen=?,"
            " connected_at=COALESCE(connected_at, ?) WHERE id=? AND (machine_id IS NULL OR machine_id=?)",
            (machine_id, hostname[:120], os_name[:40], payload, now, now, req_id, machine_id),
        )
        return None if cur.rowcount else "other_device"

    # ---- a tiny, fixed set of commands the owner can ask their own device to run.
    # Never free-form: CMDS is the whole menu, and only the device's own owner can queue one.

    def queue_command(self, req_id: int, gh_id: int, verb: str, args: dict | None = None) -> bool:
        if verb not in CMDS:
            raise ValueError("verb")
        cmd = {"verb": verb, **({"args": args} if args else {})}
        cur = self.db.execute("UPDATE requests SET cmd=? WHERE id=? AND gh_id=? AND status='connected'",
                              (json.dumps(cmd), req_id, gh_id))
        return cur.rowcount > 0

    def take_command(self, req_id: int) -> dict | None:
        """The agent collects its one pending command (if any) on a heartbeat; it runs at most once."""
        row = self.db.execute("SELECT cmd FROM requests WHERE id=?", (req_id,)).fetchone()
        if row is None or row[0] is None:
            return None
        self.db.execute("UPDATE requests SET cmd=NULL WHERE id=?", (req_id,))
        return json.loads(row[0])
