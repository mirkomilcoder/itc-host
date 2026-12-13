"""Access to the MCP endpoint (Claude, Claude Code and other MCP clients). Two kinds, one table:

  - personal access tokens ("pat"): made in the panel, shown once, for clients that send a fixed header;
  - OAuth grants ("oauth"): made when someone presses «Ruxsat berish» on the consent page that Claude
    (claude.ai, Desktop, Claude Code) opens. A grant holds a short access token (1 hour) and a refresh
    token that changes on every use; presenting an old refresh token again revokes the whole grant
    (that only happens when it was copied).

Only SHA-256 hashes are stored. Each row has a scope (read < deploy < write < admin), an expiry, and can be
revoked from the panel. A token acts as its owner, never more: the gateway checks the owner's panel role on
every call, so removing or disabling a person ends their tokens too, and "admin" works only while its owner
is still staff.
"""

from __future__ import annotations

import hashlib
import secrets
import sqlite3
import time

PREFIX = "itc_mcp_"
REFRESH_PREFIX = "itc_mrt_"
SCOPES = ("read", "deploy", "write", "admin")  # ordered: each includes the ones before
DAYS = (7, 30, 90)
MAX_PER_USER = 5      # personal tokens
MAX_GRANTS = 10       # connected apps (OAuth): the oldest goes when an 11th connects
ACCESS_TTL = 3600     # an OAuth access token lives an hour; the client refreshes it


def _h(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class TokenError(ValueError):
    """An OAuth refresh that must fail with invalid_grant."""


class Tokens:
    def __init__(self, db: sqlite3.Connection, now=time.time):
        self.db, self.now = db, now
        db.execute(
            "CREATE TABLE IF NOT EXISTS mcp_tokens (id INTEGER PRIMARY KEY AUTOINCREMENT, gh_id INTEGER NOT NULL,"
            " name TEXT, hash TEXT UNIQUE NOT NULL, hint TEXT, scope TEXT NOT NULL, created_at INTEGER,"
            " expires_at INTEGER, last_used INTEGER, last_ip TEXT)"
        )
        have = {r[1] for r in db.execute("PRAGMA table_info(mcp_tokens)")}
        for col, kind in (("last_client", "TEXT"), ("kind", "TEXT NOT NULL DEFAULT 'pat'"), ("client_id", "TEXT"),
                          ("refresh_hash", "TEXT"), ("prev_refresh", "TEXT"), ("access_exp", "INTEGER"),
                          ("redirect_host", "TEXT")):
            if col not in have:  # additive: old rows keep everything and stay personal tokens
                db.execute(f"ALTER TABLE mcp_tokens ADD COLUMN {col} {kind}")
        db.execute("CREATE INDEX IF NOT EXISTS mcp_tokens_refresh ON mcp_tokens(refresh_hash)")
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

    # ---- personal tokens

    def create(self, gh_id: int, name: str, scope: str, days: int) -> tuple[int, str]:
        """New token: (id, the token itself — the only time anyone sees it)."""
        if scope not in SCOPES or days not in DAYS:
            raise ValueError("scope")
        self.purge()
        n = self.db.execute("SELECT COUNT(*) FROM mcp_tokens WHERE gh_id=? AND kind='pat'", (gh_id,)).fetchone()[0]
        if n >= MAX_PER_USER:
            raise ValueError("too_many")
        token = PREFIX + secrets.token_urlsafe(32)
        now = int(self.now())
        cur = self.db.execute(
            "INSERT INTO mcp_tokens (gh_id, name, hash, hint, scope, created_at, expires_at, kind) VALUES (?,?,?,?,?,?,?,'pat')",
            (gh_id, name, _h(token), token[-4:], scope, now, now + days * 86400))
        return int(cur.lastrowid), token

    # ---- OAuth grants

    def grant(self, gh_id: int, client_id: str, name: str, scope: str, days: int, redirect_host: str = "") -> dict:
        """A person approved an OAuth client: a new grant with its first access and refresh tokens."""
        if scope not in SCOPES or days not in DAYS:
            raise ValueError("scope")
        self.purge()
        rows = self.db.execute("SELECT id FROM mcp_tokens WHERE gh_id=? AND kind='oauth' ORDER BY id", (gh_id,)).fetchall()
        for (old,) in rows[:max(0, len(rows) - MAX_GRANTS + 1)]:
            self.db.execute("DELETE FROM mcp_tokens WHERE id=?", (old,))
        access, refresh = PREFIX + secrets.token_urlsafe(32), REFRESH_PREFIX + secrets.token_urlsafe(32)
        now = int(self.now())
        cur = self.db.execute(
            "INSERT INTO mcp_tokens (gh_id, name, hash, hint, scope, created_at, expires_at, kind, client_id, refresh_hash,"
            " access_exp, redirect_host) VALUES (?,?,?,?,?,?,?,'oauth',?,?,?,?)",
            (gh_id, name[:80], _h(access), access[-4:], scope, now, now + days * 86400, client_id, _h(refresh),
             now + ACCESS_TTL, redirect_host[:120]))
        return {"id": int(cur.lastrowid), "access_token": access, "refresh_token": refresh, "scope": scope,
                "expires_in": ACCESS_TTL}

    def refresh(self, refresh_token: str, client_id: str) -> dict:
        """Swap a refresh token for a new pair. An old (already used) refresh token ends the grant: it was copied."""
        if not refresh_token.startswith(REFRESH_PREFIX) or len(refresh_token) > 100:
            raise TokenError("refresh_token")
        h, now = _h(refresh_token), int(self.now())
        row = self.db.execute("SELECT id, client_id, scope, expires_at, gh_id FROM mcp_tokens WHERE kind='oauth'"
                              " AND refresh_hash=?", (h,)).fetchone()
        if row is None:
            stolen = self.db.execute("SELECT id FROM mcp_tokens WHERE kind='oauth' AND prev_refresh=?", (h,)).fetchone()
            if stolen:
                self.db.execute("DELETE FROM mcp_tokens WHERE id=?", (stolen[0],))
                raise TokenError("reused")
            raise TokenError("refresh_token")
        tid, cid, scope, exp, gh_id = row
        if cid != client_id:
            raise TokenError("client")
        if exp <= now:
            self.db.execute("DELETE FROM mcp_tokens WHERE id=?", (tid,))
            raise TokenError("expired")
        access, new_refresh = PREFIX + secrets.token_urlsafe(32), REFRESH_PREFIX + secrets.token_urlsafe(32)
        self.db.execute("UPDATE mcp_tokens SET hash=?, hint=?, refresh_hash=?, prev_refresh=?, access_exp=? WHERE id=?",
                        (_h(access), access[-4:], _h(new_refresh), h, min(exp, now + ACCESS_TTL), tid))
        return {"id": tid, "gh_id": gh_id, "access_token": access, "refresh_token": new_refresh, "scope": scope,
                "expires_in": max(1, min(exp, now + ACCESS_TTL) - now)}

    def revoke_token(self, token: str) -> bool:
        """RFC 7009: an access or refresh token given back by its client ends the grant it belongs to."""
        if len(token) > 100:
            return False
        h = _h(token)
        return self.db.execute("DELETE FROM mcp_tokens WHERE kind='oauth' AND (hash=? OR refresh_hash=?)", (h, h)).rowcount > 0

    # ---- both

    def check(self, token: str, ip: str = "") -> dict | None:
        """The live token's row, or None. Records when and from where it was last used."""
        if not token.startswith(PREFIX) or len(token) > 100:
            return None
        row = self.db.execute("SELECT id, gh_id, name, scope, expires_at, last_used, kind, access_exp FROM mcp_tokens"
                              " WHERE hash=?", (_h(token),)).fetchone()
        now = int(self.now())
        if not row or row[4] <= now or (row[6] == "oauth" and (row[7] or 0) <= now):
            return None
        if not row[5] or now - row[5] >= 60:  # one write a minute is enough for "last used"
            self.db.execute("UPDATE mcp_tokens SET last_used=?, last_ip=? WHERE id=?", (now, ip[:64], row[0]))
        return {"id": row[0], "gh_id": row[1], "name": row[2], "scope": row[3], "kind": row[6]}

    def of(self, gh_id: int) -> list[dict]:
        self.purge()
        cols = ("id", "name", "hint", "scope", "created_at", "expires_at", "last_used", "last_ip", "last_client", "kind",
                "redirect_host")
        rows = self.db.execute(f"SELECT {', '.join(cols)} FROM mcp_tokens WHERE gh_id=? ORDER BY id DESC", (gh_id,))
        return [dict(zip(cols, r)) for r in rows]

    def revoke(self, gh_id: int, tid: int) -> bool:
        return self.db.execute("DELETE FROM mcp_tokens WHERE id=? AND gh_id=?", (tid, gh_id)).rowcount > 0

    def revoke_all(self, gh_id: int) -> int:
        return self.db.execute("DELETE FROM mcp_tokens WHERE gh_id=?", (gh_id,)).rowcount

    def drop_admin(self, gh_id: int) -> int:
        """Someone stopped being staff: their admin-scope tokens go (they would act as a developer otherwise)."""
        return self.db.execute("DELETE FROM mcp_tokens WHERE gh_id=? AND scope='admin'", (gh_id,)).rowcount

    def purge(self) -> None:
        self.db.execute("DELETE FROM mcp_tokens WHERE expires_at <= ?", (int(self.now()),))


def allows(scope: str, need: str) -> bool:
    return SCOPES.index(scope) >= SCOPES.index(need)
