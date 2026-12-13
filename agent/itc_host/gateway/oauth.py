"""OAuth 2.1 for the MCP endpoint, the way Claude connects to a remote MCP server.

claude.ai (web, Desktop, mobile, Cowork) and Claude Code find this through the protected resource
metadata, register themselves (Dynamic Client Registration, RFC 7591), send the person to the consent
page, and swap the code for tokens with PKCE (S256 only). What keeps it tight:

  - redirect URIs are an allowlist, not whatever a client registers: Claude's hosted callback
    (claude.ai / claude.com) and loopback addresses on any port (Claude Code, RFC 8252). A code can
    never be sent anywhere else, so a client that registers itself under any name gains nothing;
  - public clients only (no client secrets to leak); PKCE S256 is required on every request;
  - codes are single use and live 60 seconds; the consent page shows where the code goes;
  - access tokens live an hour, refresh tokens rotate and a reused one ends the grant;
  - registrations that never finish a sign-in are dropped after a day, and the table is capped.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import time
from urllib.parse import urlsplit

HOSTED_CALLBACKS = ("https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback")
LOOPBACK_HOSTS = ("localhost", "127.0.0.1", "[::1]", "::1")
CODE_TTL = 60
PENDING_TTL = 600
MAX_CLIENTS = 500
UNUSED_CLIENT_TTL = 86400
VERIFIER = re.compile(r"^[A-Za-z0-9._~-]{43,128}$")
CHALLENGE = re.compile(r"^[A-Za-z0-9_-]{43}$")
CLIENT_ID = re.compile(r"^itc_c_[A-Za-z0-9_-]{16,64}$")
REQ_ID = re.compile(r"^[A-Za-z0-9_-]{20,64}$")


def redirect_ok(uri: str) -> bool:
    """Claude's hosted callback exactly, or a loopback address on any port (http, no user info/fragment)."""
    if not isinstance(uri, str) or len(uri) > 300 or any(c in uri for c in "\x00\r\n\t #\\"):
        return False
    if uri in HOSTED_CALLBACKS:
        return True
    try:
        u = urlsplit(uri)
        u.port  # noqa: B018 — raises on a bad port
    except ValueError:
        return False
    return u.scheme == "http" and not u.username and not u.password and (u.hostname or "") in LOOPBACK_HOSTS


def redirect_host(uri: str) -> str:
    u = urlsplit(uri)
    return "localhost (shu kompyuter)" if u.scheme == "http" else (u.hostname or "")


def pkce_ok(verifier: str, challenge: str) -> bool:
    if not VERIFIER.match(verifier or "") or not CHALLENGE.match(challenge or ""):
        return False
    want = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return hmac.compare_digest(want, challenge)


def clean_client_name(raw: object) -> str:
    name = re.sub(r"[^\w .,()@/+:-]", "", str(raw or ""))[:60].strip()
    return name or "MCP client"


class Clients:
    """Registered OAuth clients (DCR). Public clients only; redirect URIs from the allowlist."""

    def __init__(self, db: sqlite3.Connection, now=time.time):
        self.db, self.now = db, now
        db.execute("CREATE TABLE IF NOT EXISTS mcp_clients (client_id TEXT PRIMARY KEY, name TEXT, redirect_uris TEXT,"
                   " created_at INTEGER, used_at INTEGER)")

    def register(self, doc: dict) -> dict:
        uris = doc.get("redirect_uris")
        if not isinstance(uris, list) or not 1 <= len(uris) <= 10 or not all(redirect_ok(u) for u in uris):
            raise ValueError("invalid_redirect_uri")
        grants = doc.get("grant_types") or ["authorization_code", "refresh_token"]
        if not isinstance(grants, list) or not set(grants) <= {"authorization_code", "refresh_token"}:
            raise ValueError("invalid_client_metadata")
        rtypes = doc.get("response_types") or ["code"]
        if rtypes != ["code"]:
            raise ValueError("invalid_client_metadata")
        self.purge()
        cid = "itc_c_" + secrets.token_urlsafe(24)
        name, now = clean_client_name(doc.get("client_name")), int(self.now())
        self.db.execute("INSERT INTO mcp_clients VALUES (?,?,?,?,NULL)", (cid, name, json.dumps(uris), now))
        return {"client_id": cid, "client_id_issued_at": now, "client_name": name, "redirect_uris": uris,
                "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"],
                "token_endpoint_auth_method": "none"}

    def get(self, client_id: str) -> dict | None:
        if not CLIENT_ID.match(client_id or ""):
            return None
        row = self.db.execute("SELECT client_id, name, redirect_uris FROM mcp_clients WHERE client_id=?", (client_id,)).fetchone()
        return {"client_id": row[0], "name": row[1], "redirect_uris": json.loads(row[2])} if row else None

    def used(self, client_id: str) -> None:
        self.db.execute("UPDATE mcp_clients SET used_at=? WHERE client_id=?", (int(self.now()), client_id))

    def purge(self) -> None:
        now = int(self.now())
        self.db.execute("DELETE FROM mcp_clients WHERE used_at IS NULL AND created_at < ?", (now - UNUSED_CLIENT_TTL,))
        n = self.db.execute("SELECT COUNT(*) FROM mcp_clients").fetchone()[0]
        if n >= MAX_CLIENTS:  # never-used first, then the longest unused
            self.db.execute("DELETE FROM mcp_clients WHERE client_id IN (SELECT client_id FROM mcp_clients"
                            " ORDER BY used_at IS NOT NULL, COALESCE(used_at, created_at) LIMIT ?)", (n - MAX_CLIENTS + 1,))


class Ephemeral:
    """Short-lived one-time values in memory (pending consent requests, authorization codes)."""

    def __init__(self, ttl: float, cap: int = 500, now=time.monotonic):
        self.ttl, self.cap, self.now = ttl, cap, now
        self.items: dict[str, tuple[float, dict]] = {}

    def put(self, value: dict) -> str:
        t = self.now()
        self.items = {k: v for k, v in self.items.items() if t - v[0] < self.ttl}
        while len(self.items) >= self.cap:
            del self.items[min(self.items, key=lambda k: self.items[k][0])]
        key = secrets.token_urlsafe(32)
        self.items[key] = (t, value)
        return key

    def peek(self, key: str) -> dict | None:
        got = self.items.get(key or "")
        return got[1] if got and self.now() - got[0] < self.ttl else None

    def take(self, key: str) -> dict | None:
        got = self.items.pop(key or "", None)
        return got[1] if got and self.now() - got[0] < self.ttl else None
