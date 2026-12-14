"""OAuth 2.1 for the MCP endpoint, so Claude (claude.ai, Claude Desktop, Claude Code) connects with one click.

How a client finds and uses it (MCP authorization spec):
  1. POST /mcp without a token -> 401 with WWW-Authenticate naming the protected-resource metadata;
  2. /.well-known/oauth-protected-resource -> this server is its own authorization server;
  3. /.well-known/oauth-authorization-server -> the endpoints below;
  4. the client identifies itself with a Client ID Metadata Document (an https URL as client_id, e.g.
     Claude's published identity) or registers itself (POST /oauth/register, dynamic client registration);
  5. /oauth/authorize: the person signs in with the panel's own login and presses Allow on a consent page;
  6. /oauth/token: the code (PKCE S256, always) becomes an access token (1 hour) and a refresh token
     (30 days, rotated on every use).

An access token acts exactly like a personal access token (tokens.py) with the scope chosen on the
consent page: its owner's role is checked on every call, and revoking the connection in the panel,
removing the person, or "end all sessions" ends it at once. Only SHA-256 hashes of codes and tokens
are stored. Nothing here talks to the network: fetching a metadata document is the gateway's job.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import ipaddress
import json
import re
import secrets
import sqlite3
import time
from urllib.parse import urlencode, urlsplit

from .tokens import SCOPES

ACCESS_PREFIX = "itc_oat_"
REFRESH_PREFIX = "itc_ort_"
CLIENT_PREFIX = "itc_cl_"
ACCESS_TTL = 3600
REFRESH_TTL = 30 * 86400
CODE_TTL = 300
PENDING_TTL = 900
MAX_GRANTS_PER_USER = 20
MAX_CLIENTS = 2000
MAX_REDIRECTS = 10
DEFAULT_SCOPE = "deploy"
AUTH_METHODS = ("none", "client_secret_post", "client_secret_basic")
RID = re.compile(r"^[A-Za-z0-9_-]{20,64}$")


class OAuthError(Exception):
    """An OAuth error: `code` is the RFC 6749 error, `status` the HTTP status for JSON endpoints."""

    def __init__(self, code: str, desc: str = "", status: int = 400):
        super().__init__(desc or code)
        self.code, self.desc, self.status = code, desc, status

    def doc(self) -> dict:
        return {"error": self.code, **({"error_description": self.desc} if self.desc else {})}


def _h(v: str) -> str:
    return hashlib.sha256(v.encode()).hexdigest()


def pkce_ok(verifier: str, challenge: str) -> bool:
    if not verifier or not 43 <= len(verifier) <= 128 or not re.fullmatch(r"[A-Za-z0-9._~-]+", verifier):
        return False
    calc = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return hmac.compare_digest(calc, challenge)


def _loopback(host: str) -> bool:
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host.strip("[]")).is_loopback
    except ValueError:
        return False


def redirect_ok(uri: str) -> bool:
    """https anywhere, or http only back to this computer (desktop apps and CLIs listen on loopback)."""
    if not isinstance(uri, str) or len(uri) > 500 or any(c.isspace() for c in uri):
        return False
    try:
        u = urlsplit(uri)
        u.port  # noqa: B018 — raises on a bad port
    except ValueError:
        return False
    if u.fragment or not u.hostname or u.username or u.password:
        return False
    return u.scheme == "https" or (u.scheme == "http" and _loopback(u.hostname))


def redirect_origin(uri: str) -> str:
    u = urlsplit(uri)
    return f"{u.scheme}://{u.netloc}"


def is_cimd(client_id: str) -> bool:
    """A Client ID Metadata Document: the client_id is an https URL with a path, and the document lives there."""
    if not isinstance(client_id, str) or len(client_id) > 500 or not client_id.startswith("https://"):
        return False
    try:
        u = urlsplit(client_id)
        u.port  # noqa: B018
    except ValueError:
        return False
    return bool(u.hostname) and u.path not in ("", "/") and not u.fragment and not u.username and not u.password \
        and "." in u.hostname and not _loopback(u.hostname)


def clean_name(v: object, fallback: str) -> str:
    s = re.sub(r"[\x00-\x1f\x7f<>]", "", str(v or "")).strip()[:80]
    return s or fallback


def client_from_metadata(client_id: str, doc: object) -> dict:
    """Check a fetched Client ID Metadata Document; the client it describes is a public one (PKCE)."""
    if not isinstance(doc, dict) or doc.get("client_id") != client_id:
        raise OAuthError("invalid_client", "the client metadata document does not name this client_id")
    uris = doc.get("redirect_uris")
    if not isinstance(uris, list) or not 1 <= len(uris) <= MAX_REDIRECTS or not all(redirect_ok(x) for x in uris):
        raise OAuthError("invalid_client", "the client metadata document has no valid redirect_uris")
    host = urlsplit(client_id).hostname or "client"
    return {"client_id": client_id, "name": clean_name(doc.get("client_name"), host), "redirect_uris": list(uris),
            "auth_method": "none", "secret_hash": None, "cimd": True}


def parse_scope(raw: object) -> str | None:
    """The widest known scope asked for (read < deploy < write), or None if none was asked for."""
    asked = [s for s in str(raw or "").split() if s in SCOPES]
    return max(asked, key=SCOPES.index) if asked else None


class OAuth:
    def __init__(self, db: sqlite3.Connection, now=time.time):
        self.db, self.now = db, now
        db.execute(
            "CREATE TABLE IF NOT EXISTS oauth_clients (client_id TEXT PRIMARY KEY, secret_hash TEXT, name TEXT,"
            " redirect_uris TEXT NOT NULL, auth_method TEXT NOT NULL, created_at INTEGER, last_used INTEGER)"
        )
        db.execute(
            "CREATE TABLE IF NOT EXISTS oauth_grants (id INTEGER PRIMARY KEY AUTOINCREMENT, gh_id INTEGER NOT NULL,"
            " client_id TEXT NOT NULL, client_name TEXT, scope TEXT NOT NULL, access_hash TEXT UNIQUE,"
            " access_exp INTEGER, refresh_hash TEXT UNIQUE, refresh_exp INTEGER, created_at INTEGER,"
            " last_used INTEGER, last_ip TEXT, last_client TEXT)"
        )
        self.codes: dict[str, dict] = {}
        self.pending: dict[str, dict] = {}
        self._told: dict[tuple, float] = {}

    # ---- clients

    def register(self, doc: object) -> dict:
        """Dynamic client registration (RFC 7591). Returns the registration response."""
        if not isinstance(doc, dict):
            raise OAuthError("invalid_client_metadata", "send a JSON object")
        uris = doc.get("redirect_uris")
        if not isinstance(uris, list) or not 1 <= len(uris) <= MAX_REDIRECTS:
            raise OAuthError("invalid_redirect_uri", "redirect_uris: 1 to 10 URLs")
        if not all(redirect_ok(u) for u in uris):
            raise OAuthError("invalid_redirect_uri", "redirect_uris must be https, or http on localhost")
        method = str(doc.get("token_endpoint_auth_method") or "client_secret_basic")
        if method not in AUTH_METHODS:
            raise OAuthError("invalid_client_metadata", "token_endpoint_auth_method: " + ", ".join(AUTH_METHODS))
        grants = doc.get("grant_types") or ["authorization_code"]
        if not isinstance(grants, list) or not set(grants) <= {"authorization_code", "refresh_token"}:
            raise OAuthError("invalid_client_metadata", "grant_types: authorization_code, refresh_token")
        if not isinstance(doc.get("response_types") or ["code"], list) or set(doc.get("response_types") or ["code"]) != {"code"}:
            raise OAuthError("invalid_client_metadata", "response_types: code")
        self._make_room()
        now = int(self.now())
        client_id = CLIENT_PREFIX + secrets.token_urlsafe(24)
        secret = secrets.token_urlsafe(32) if method != "none" else None
        name = clean_name(doc.get("client_name"), "MCP client")
        self.db.execute("INSERT INTO oauth_clients VALUES (?,?,?,?,?,?,NULL)",
                        (client_id, _h(secret) if secret else None, name, json.dumps(uris), method, now))
        out = {"client_id": client_id, "client_id_issued_at": now, "client_name": name, "redirect_uris": uris,
               "token_endpoint_auth_method": method, "grant_types": ["authorization_code", "refresh_token"],
               "response_types": ["code"]}
        if secret:
            out.update(client_secret=secret, client_secret_expires_at=0)
        return out

    def _make_room(self) -> None:
        n = self.db.execute("SELECT COUNT(*) FROM oauth_clients").fetchone()[0]
        if n < MAX_CLIENTS:
            return
        # registrations nobody ever finished with are the first to go
        self.db.execute("DELETE FROM oauth_clients WHERE last_used IS NULL AND created_at < ?", (int(self.now()) - 86400,))
        if self.db.execute("SELECT COUNT(*) FROM oauth_clients").fetchone()[0] >= MAX_CLIENTS:
            raise OAuthError("temporarily_unavailable", "too many registered clients", 503)

    def client(self, client_id: str) -> dict | None:
        """A registered (dynamic) client; metadata-document clients are looked up by the gateway."""
        if not isinstance(client_id, str) or not client_id.startswith(CLIENT_PREFIX) or len(client_id) > 100:
            return None
        row = self.db.execute("SELECT client_id, secret_hash, name, redirect_uris, auth_method FROM oauth_clients"
                              " WHERE client_id=?", (client_id,)).fetchone()
        if not row:
            return None
        return {"client_id": row[0], "secret_hash": row[1], "name": row[2], "redirect_uris": json.loads(row[3]),
                "auth_method": row[4], "cimd": False}

    @staticmethod
    def client_secret_ok(client: dict, secret: str | None) -> bool:
        if client.get("auth_method", "none") == "none":
            return True
        return bool(secret) and bool(client.get("secret_hash")) and hmac.compare_digest(_h(secret), client["secret_hash"])

    # ---- authorize

    def start(self, q: dict, client: dict, resources: tuple[str, ...]) -> dict:
        """Check an authorization request. Raises OAuthError; `redirect` in its args is set once
        the redirect_uri is known to be the client's, so the caller may send the error back there."""
        uri = q.get("redirect_uri") or ""
        if uri:
            if uri not in client["redirect_uris"]:
                raise OAuthError("invalid_request", "redirect_uri is not registered for this client")
        elif len(client["redirect_uris"]) == 1:
            uri = client["redirect_uris"][0]
        else:
            raise OAuthError("invalid_request", "redirect_uri is required")
        state = q.get("state") or ""
        try:
            if q.get("response_type") != "code":
                raise OAuthError("unsupported_response_type", "response_type must be code")
            challenge = q.get("code_challenge") or ""
            if q.get("code_challenge_method") != "S256" or not re.fullmatch(r"[A-Za-z0-9_-]{43}", challenge):
                raise OAuthError("invalid_request", "PKCE with code_challenge_method=S256 is required")
            resource = (q.get("resource") or "").rstrip("/")
            if resource and resource not in resources:
                raise OAuthError("invalid_target", "unknown resource")
            if len(state) > 1000:
                raise OAuthError("invalid_request", "state is too long")
        except OAuthError as e:
            e.redirect, e.state = uri, state  # type: ignore[attr-defined]
            raise
        now = self.now()
        self.pending = {k: v for k, v in self.pending.items() if v["exp"] > now}
        if len(self.pending) >= 500:
            raise OAuthError("temporarily_unavailable", "too many sign-ins in progress", 503)
        rid = secrets.token_urlsafe(24)
        self.pending[rid] = {"client_id": client["client_id"], "client_name": client["name"], "redirect_uri": uri,
                             "state": state, "challenge": challenge, "scope": parse_scope(q.get("scope")) or DEFAULT_SCOPE,
                             "resource": resource or resources[0], "exp": now + PENDING_TTL}
        return {"rid": rid, **self.pending[rid]}

    def peek(self, rid: str) -> dict | None:
        p = self.pending.get(rid) if isinstance(rid, str) and RID.match(rid) else None
        return p if p and p["exp"] > self.now() else None

    def take(self, rid: str) -> dict | None:
        p = self.peek(rid)
        if p:
            del self.pending[rid]
        return p

    def issue_code(self, p: dict, gh_id: int, scope: str) -> str:
        if scope not in SCOPES:
            raise OAuthError("invalid_scope")
        now = self.now()
        self.codes = {k: v for k, v in self.codes.items() if v["exp"] > now}
        code = secrets.token_urlsafe(32)
        self.codes[_h(code)] = {"client_id": p["client_id"], "client_name": p["client_name"],
                                "redirect_uri": p["redirect_uri"], "challenge": p["challenge"], "gh_id": gh_id,
                                "scope": scope, "exp": now + CODE_TTL}
        return code

    @staticmethod
    def redirect_with(uri: str, params: dict) -> str:
        return uri + ("&" if "?" in uri else "?") + urlencode({k: v for k, v in params.items() if v})

    # ---- tokens

    def exchange(self, code: str, client_id: str, redirect_uri: str, verifier: str) -> tuple[dict, dict]:
        """authorization_code -> (token response, the code's facts). The code works once."""
        item = self.codes.pop(_h(code or ""), None)
        if not item or item["exp"] <= self.now():
            raise OAuthError("invalid_grant", "the code is wrong, used or expired")
        if item["client_id"] != client_id:
            raise OAuthError("invalid_grant", "the code was issued to another client")
        if redirect_uri and redirect_uri != item["redirect_uri"]:
            raise OAuthError("invalid_grant", "redirect_uri does not match")
        if not pkce_ok(verifier, item["challenge"]):
            raise OAuthError("invalid_grant", "code_verifier does not match")
        return self._grant(item["gh_id"], client_id, item["client_name"], item["scope"]), item

    def _grant(self, gh_id: int, client_id: str, client_name: str, scope: str) -> dict:
        self.purge()
        rows = self.db.execute("SELECT id FROM oauth_grants WHERE gh_id=? ORDER BY COALESCE(last_used, created_at)",
                               (gh_id,)).fetchall()
        for (gid,) in rows[:max(0, len(rows) - MAX_GRANTS_PER_USER + 1)]:  # the oldest connections make room
            self.db.execute("DELETE FROM oauth_grants WHERE id=?", (gid,))
        access, refresh = ACCESS_PREFIX + secrets.token_urlsafe(32), REFRESH_PREFIX + secrets.token_urlsafe(32)
        now = int(self.now())
        self.db.execute(
            "INSERT INTO oauth_grants (gh_id, client_id, client_name, scope, access_hash, access_exp, refresh_hash,"
            " refresh_exp, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
            (gh_id, client_id, client_name, scope, _h(access), now + ACCESS_TTL, _h(refresh), now + REFRESH_TTL, now))
        self.db.execute("UPDATE oauth_clients SET last_used=? WHERE client_id=?", (now, client_id))
        return {"access_token": access, "token_type": "Bearer", "expires_in": ACCESS_TTL, "refresh_token": refresh,
                "scope": scope}

    def refresh(self, token: str, client_id: str, scope: str | None = None) -> tuple[dict, int]:
        """refresh_token -> (token response, owner's gh_id). Rotates both tokens; the old refresh token dies."""
        if not isinstance(token, str) or not token.startswith(REFRESH_PREFIX) or len(token) > 100:
            raise OAuthError("invalid_grant", "unknown refresh token")
        row = self.db.execute("SELECT id, gh_id, client_id, scope, refresh_exp FROM oauth_grants WHERE refresh_hash=?",
                              (_h(token),)).fetchone()
        now = int(self.now())
        if not row or row[4] <= now:
            raise OAuthError("invalid_grant", "the refresh token is wrong, used or expired")
        gid, gh_id, cid, have = row[0], row[1], row[2], row[3]
        if cid != client_id:
            raise OAuthError("invalid_grant", "the refresh token belongs to another client")
        want = parse_scope(scope) if scope else have
        if want is None or SCOPES.index(want) > SCOPES.index(have):
            raise OAuthError("invalid_scope", "a refresh cannot widen the scope")
        access, new_refresh = ACCESS_PREFIX + secrets.token_urlsafe(32), REFRESH_PREFIX + secrets.token_urlsafe(32)
        self.db.execute("UPDATE oauth_grants SET access_hash=?, access_exp=?, refresh_hash=?, refresh_exp=?, scope=?"
                        " WHERE id=?", (_h(access), now + ACCESS_TTL, _h(new_refresh), now + REFRESH_TTL, want, gid))
        return {"access_token": access, "token_type": "Bearer", "expires_in": ACCESS_TTL,
                "refresh_token": new_refresh, "scope": want}, gh_id

    def check(self, token: str, ip: str = "") -> dict | None:
        """The live access token's grant, shaped like tokens.Tokens.check, or None."""
        if not isinstance(token, str) or not token.startswith(ACCESS_PREFIX) or len(token) > 100:
            return None
        row = self.db.execute("SELECT id, gh_id, client_name, scope, access_exp, last_used FROM oauth_grants"
                              " WHERE access_hash=?", (_h(token),)).fetchone()
        now = int(self.now())
        if not row or row[4] <= now:
            return None
        if not row[5] or now - row[5] >= 60:
            self.db.execute("UPDATE oauth_grants SET last_used=?, last_ip=? WHERE id=?", (now, ip[:64], row[0]))
        return {"id": row[0], "kind": "oauth", "gh_id": row[1], "name": row[2] or "OAuth", "scope": row[3]}

    def revoke_token(self, token: str) -> None:
        """RFC 7009: either token of a grant ends the whole grant."""
        if isinstance(token, str) and len(token) <= 100:
            h = _h(token)
            self.db.execute("DELETE FROM oauth_grants WHERE access_hash=? OR refresh_hash=?", (h, h))

    def connected(self, gid: int, ip: str, client: str) -> bool:
        self.db.execute("UPDATE oauth_grants SET last_client=? WHERE id=?", (client[:80], gid))
        key, now = (gid, ip, client), self.now()
        fresh = now - self._told.get(key, 0) >= 12 * 3600
        if fresh:
            self._told = {k: t for k, t in self._told.items() if now - t < 12 * 3600}
            self._told[key] = now
        return fresh

    # ---- the panel's list

    def of(self, gh_id: int) -> list[dict]:
        self.purge()
        cols = ("id", "client_name", "scope", "created_at", "last_used", "last_ip", "last_client", "refresh_exp")
        rows = self.db.execute(f"SELECT {', '.join(cols)} FROM oauth_grants WHERE gh_id=? ORDER BY id DESC", (gh_id,))
        return [dict(zip(cols, r)) for r in rows]

    def revoke(self, gh_id: int, gid: int) -> bool:
        return self.db.execute("DELETE FROM oauth_grants WHERE id=? AND gh_id=?", (gid, gh_id)).rowcount > 0

    def revoke_all_except(self, keep: list[int]) -> int:
        q = "DELETE FROM oauth_grants" + (f" WHERE gh_id NOT IN ({','.join('?' * len(keep))})" if keep else "")
        return self.db.execute(q, keep).rowcount

    def purge(self) -> None:
        self.db.execute("DELETE FROM oauth_grants WHERE refresh_exp <= ?", (int(self.now()),))
