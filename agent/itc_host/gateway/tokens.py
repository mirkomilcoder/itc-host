"""Personal access tokens for the MCP endpoint (Claude Code and other MCP clients).

A token is shown once, at creation; only its SHA-256 is stored. Each one has a
scope (read < deploy < write), an expiry, and can be revoked from the panel.
It acts as its owner, never more: the gateway checks the owner's panel role on
every call, so removing or disabling a person ends their tokens too.
"""

from __future__ import annotations

import hashlib
import secrets
import sqlite3
import time

PREFIX = "itc_mcp_"
SCOPES = ("read", "deploy", "write")  # ordered: each includes the ones before
DAYS = (7, 30, 90)
MAX_PER_USER = 5


def _h(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class Tokens:
    def __init__(self, db: sqlite3.Connection, now=time.time):
        self.db, self.now = db, now
        db.execute(
            "CREATE TABLE IF NOT EXISTS mcp_tokens (id INTEGER PRIMARY KEY AUTOINCREMENT, gh_id INTEGER NOT NULL,"
            " name TEXT, hash TEXT UNIQUE NOT NULL, hint TEXT, scope TEXT NOT NULL, created_at INTEGER,"
            " expires_at INTEGER, last_used INTEGER, last_ip TEXT)"
        )
        if "last_client" not in {r[1] for r in db.execute("PRAGMA table_info(mcp_tokens)")}:
            db.execute("ALTER TABLE mcp_tokens ADD COLUMN last_client TEXT")  # additive: old rows keep everything
        self._told: dict[tuple, float] = {}

    def connected(self, tid: int, ip: str, client: str) -> bool:
        """An MCP client said hello (initialize) with this token. Remembers the client's name; True when this
        token + IP + client is new in the last 12 hours — worth a "signed in with MCP" notice."""
        self.db.execute("UPDATE mcp_tokens SET last_client=? WHERE id=?", (client[:80], tid))
        key, now = (tid, ip, client), self.now()
        fresh = now - self._told.get(key, 0) >= 12 * 3600
        if fresh:
            self._told = {k: t for k, t in self._told.items() if now - t < 12 * 3600}
            self._told[key] = now
        return fresh

    def create(self, gh_id: int, name: str, scope: str, days: int) -> tuple[int, str]:
        """New token: (id, the token itself — the only time anyone sees it)."""
        if scope not in SCOPES or days not in DAYS:
            raise ValueError("scope")
        self.purge()
        if self.db.execute("SELECT COUNT(*) FROM mcp_tokens WHERE gh_id=?", (gh_id,)).fetchone()[0] >= MAX_PER_USER:
            raise ValueError("too_many")
        token = PREFIX + secrets.token_urlsafe(32)
        now = int(self.now())
        cur = self.db.execute(
            "INSERT INTO mcp_tokens (gh_id, name, hash, hint, scope, created_at, expires_at) VALUES (?,?,?,?,?,?,?)",
            (gh_id, name, _h(token), token[-4:], scope, now, now + days * 86400))
        return int(cur.lastrowid), token

    def check(self, token: str, ip: str = "") -> dict | None:
        """The live token's row, or None. Records when and from where it was last used."""
        if not token.startswith(PREFIX) or len(token) > 100:
            return None
        row = self.db.execute("SELECT id, gh_id, name, scope, expires_at, last_used FROM mcp_tokens WHERE hash=?",
                              (_h(token),)).fetchone()
        now = int(self.now())
        if not row or row[4] <= now:
            return None
        if not row[5] or now - row[5] >= 60:  # one write a minute is enough for "last used"
            self.db.execute("UPDATE mcp_tokens SET last_used=?, last_ip=? WHERE id=?", (now, ip[:64], row[0]))
        return {"id": row[0], "gh_id": row[1], "name": row[2], "scope": row[3]}

    def of(self, gh_id: int) -> list[dict]:
        self.purge()
        cols = ("id", "name", "hint", "scope", "created_at", "expires_at", "last_used", "last_ip", "last_client")
        rows = self.db.execute(f"SELECT {', '.join(cols)} FROM mcp_tokens WHERE gh_id=? ORDER BY id DESC", (gh_id,))
        return [dict(zip(cols, r)) for r in rows]

    def revoke(self, gh_id: int, tid: int) -> bool:
        return self.db.execute("DELETE FROM mcp_tokens WHERE id=? AND gh_id=?", (tid, gh_id)).rowcount > 0

    def revoke_all(self, gh_id: int) -> int:
        return self.db.execute("DELETE FROM mcp_tokens WHERE gh_id=?", (gh_id,)).rowcount

    def purge(self) -> None:
        self.db.execute("DELETE FROM mcp_tokens WHERE expires_at <= ?", (int(self.now()),))


def allows(scope: str, need: str) -> bool:
    return SCOPES.index(scope) >= SCOPES.index(need)
