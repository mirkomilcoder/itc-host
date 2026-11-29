"""Server-side sessions in SQLite.

The browser only holds a random 256-bit token (cookie __Host-itc_session);
the database stores its SHA-256, so a leaked database copy cannot be replayed.
Sessions end after `idle` seconds without requests or `max_age` seconds in
total, whichever comes first.
"""

from __future__ import annotations

import hashlib
import secrets
import sqlite3
import time
from dataclasses import dataclass
from pathlib import Path

TOUCH_EVERY = 60  # seconds between last_seen writes


@dataclass(frozen=True)
class Session:
    gh_id: int
    login: str
    name: str
    avatar: str
    csrf: str
    created: int
    expires: int


def _h(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class SessionStore:
    def __init__(self, path: Path, idle: int, max_age: int, now=time.time):
        self.idle, self.max_age, self.now = idle, max_age, now
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(str(path), isolation_level=None, check_same_thread=False)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute(
            "CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, gh_id INTEGER, login TEXT, name TEXT,"
            " avatar TEXT, csrf TEXT, created INTEGER, last_seen INTEGER, ip TEXT, ua TEXT)"
        )
        try:
            path.chmod(0o600)
        except OSError:
            pass

    def create(self, gh_id: int, login: str, name: str, avatar: str, ip: str, ua: str) -> str:
        token = secrets.token_urlsafe(32)
        t = int(self.now())
        self.db.execute(
            "INSERT INTO sessions VALUES (?,?,?,?,?,?,?,?,?,?)",
            (_h(token), gh_id, login, name, avatar, secrets.token_urlsafe(24), t, t, ip, ua[:200]),
        )
        self.purge()
        return token

    def get(self, token: str | None) -> Session | None:
        if not token or len(token) > 100:
            return None
        row = self.db.execute(
            "SELECT gh_id, login, name, avatar, csrf, created, last_seen FROM sessions WHERE id=?", (_h(token),)
        ).fetchone()
        if not row:
            return None
        gh_id, login, name, avatar, csrf, created, last_seen = row
        t = int(self.now())
        if t - created > self.max_age or t - last_seen > self.idle:
            self.delete(token)
            return None
        if t - last_seen >= TOUCH_EVERY:
            self.db.execute("UPDATE sessions SET last_seen=? WHERE id=?", (t, _h(token)))
            last_seen = t
        expires = min(created + self.max_age, last_seen + self.idle)
        return Session(gh_id, login, name, avatar, csrf, created, expires)

    def delete(self, token: str) -> None:
        self.db.execute("DELETE FROM sessions WHERE id=?", (_h(token),))

    def delete_user(self, gh_id: int) -> None:
        self.db.execute("DELETE FROM sessions WHERE gh_id=?", (gh_id,))

    def purge(self) -> None:
        t = int(self.now())
        self.db.execute("DELETE FROM sessions WHERE created < ? OR last_seen < ?", (t - self.max_age, t - self.idle))

    def of_user(self, gh_id: int, current_token: str) -> list[dict]:
        self.purge()
        cur = _h(current_token or "")
        rows = self.db.execute("SELECT id, created, last_seen, ip, ua FROM sessions WHERE gh_id=? ORDER BY last_seen DESC",
                               (gh_id,)).fetchall()
        return [{"created": c, "last_seen": ls, "ip": ip, "ua": ua, "current": i == cur} for i, c, ls, ip, ua in rows]

    def end_others(self, gh_id: int, current_token: str) -> int:
        return self.db.execute("DELETE FROM sessions WHERE gh_id=? AND id<>?", (gh_id, _h(current_token or ""))).rowcount

    def active(self) -> list[dict]:
        self.purge()
        rows = self.db.execute("SELECT login, created, last_seen, ip, ua FROM sessions ORDER BY last_seen DESC").fetchall()
        return [dict(zip(("login", "created", "last_seen", "ip", "ua"), r)) for r in rows]
