"""aiohttp application: GitHub login, sessions, API proxy, logs, files, terminal, static panel."""

from __future__ import annotations

import asyncio
import hashlib
import ipaddress
import json
import secrets
import logging
import mimetypes
import os
import re
import signal
import socket
import ssl
import stat
import struct
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

from aiohttp import BasicAuth, ClientSession, ClientTimeout, UnixConnector, web

from . import config as cfgmod
from . import devices as devmod
from .guard import OAuthStates, RateLimiter, resolve_inside, safe_equal
from .devices import Devices
from .ghlink import GitHubLinks
from .groups import DEV_MAX_GROUPS, Groups, clean_name
from .people import LEVELS, MEMBER_ROLES, PERMS, People, clean_perms
from .bot import Bot, Links
from . import cron as cronmod
from .cron import Cron
from .presence import Presence
from .sites import Site, Sites
from .sessions import Session, SessionStore
from .terminal import run_terminal
from . import tokens as tokmod
from .tokens import Tokens

log = logging.getLogger("itc.gateway")

COOKIE = "__Host-itc_session"
CSRF_HEADER = "X-ITC-CSRF"
MAX_BODY = 1024 * 1024
MAX_READ = 1024 * 1024
GH_TIMEOUT = ClientTimeout(total=15)

CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: https://avatars.githubusercontent.com; font-src 'self'; "
    "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://github.com"
)

K_CFG = web.AppKey("cfg", cfgmod.Config)
K_SESSIONS = web.AppKey("sessions", SessionStore)
K_PEOPLE = web.AppKey("people", People)
K_DEVICES = web.AppKey("devices", Devices)
K_GROUPS = web.AppKey("groups", Groups)
K_PRESENCE = web.AppKey("presence", Presence)
K_SITES = web.AppKey("sites", Sites)
K_HANDOFF = web.AppKey("handoff", dict)
K_TASKS = web.AppKey("tasks", list)
K_BOT = web.AppKey("bot", Bot)
K_CRON = web.AppKey("cron", Cron)
K_GH = web.AppKey("github", GitHubLinks)
K_STATES = web.AppKey("states", OAuthStates)
K_LIMIT = web.AppKey("limit", RateLimiter)
K_MCP_LIMIT = web.AppKey("mcp_limit", RateLimiter)
K_TOKENS = web.AppKey("tokens", Tokens)
K_AGENT = web.AppKey("agent", ClientSession)
K_HTTP = web.AppKey("http", ClientSession)
# per-request session (RequestKey exists in aiohttp >= 3.12; plain str key before that)
K_SESS = web.RequestKey("session", Session) if hasattr(web, "RequestKey") else "session"
K_ROLE = web.RequestKey("role", str) if hasattr(web, "RequestKey") else "role"
K_LEVEL = web.RequestKey("level", str) if hasattr(web, "RequestKey") else "level"
K_SITE = web.RequestKey("site", Site) if hasattr(web, "RequestKey") else "site"
K_DEVICE = web.RequestKey("device", dict) if hasattr(web, "RequestKey") else "device"
PRE_COOKIE = "__Host-itc_pre"
GHC_COOKIE = "__Host-itc_ghc"  # binds a GitHub connect to the browser that started it
HANDOFF_TTL = 60
HEX64 = re.compile(r"^[0-9a-f]{64}$")
# owner-level tools: only over Tailscale, never through a public (Cloudflare) domain
TAILNET_ONLY = ("/api/fs/", "/api/logs")

GH_LOGIN = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$")
APP_NAME = re.compile(r"^[a-z0-9][a-z0-9-]{0,40}$")
# what a developer may do inside a project shared with them: (method, sub-path) -> minimum member role
DEV_APP_ACTIONS = {
    ("GET", ""): "view", ("GET", "logs"): "view", ("GET", "deploys/*"): "view",
    ("GET", "files"): "deploy", ("GET", "file"): "deploy", ("POST", "files"): "owner",
    ("GET", "sqlite"): "deploy", ("POST", "sqlite/query"): "owner",
    ("POST", "deploy"): "deploy", ("POST", "control"): "deploy", ("POST", "rollback"): "deploy",
    # their own projects: everything, like a GitHub repo owner
    ("POST", "settings"): "owner", ("POST", "env"): "owner", ("POST", "env/reveal"): "owner",
    ("GET", "webhook"): "owner", ("POST", "webhook"): "owner", ("POST", "webhook/reveal"): "owner",
    ("POST", "deploykey"): "owner", ("POST", "delete"): "owner",
}
DEV_MAX_APPS = 10
# Service sizes a developer chooses from (RAM MB, CPU cores) — same list as web/src/plans.ts.
# Mikro: static sites · Kichik: bots, small APIs · Standart: most web apps · O'rta/Katta: heavy apps.
PLANS = {"mikro": (128, 0.1), "kichik": (256, 0.25), "standart": (512, 0.5), "orta": (1024, 1.0), "katta": (2048, 2.0)}
DEVENV = "/usr/local/sbin/itc-devenv"
APPSHELL = "/usr/local/sbin/itc-appshell"
# the only paths a developer reaches outside /api/v1/apps; everything else is the owner's
DEV_PATHS = ("/api/session", "/auth/logout", "/api/terminal", "/api/presence")
DEV_PREFIXES = ("/api/v1/apps", "/api/me/", "/api/apps/", "/api/projects")


def client_ip(req: web.Request) -> str:
    """Real client address; behind the tunnel (cloudflared on localhost) Cloudflare passes it on."""
    ip = req.remote or "?"
    if ip in ("127.0.0.1", "::1"):
        cf = req.headers.get("CF-Connecting-IP", "")
        try:
            return str(ipaddress.ip_address(cf))
        except ValueError:
            pass
    return ip


def html_redirect(to: str) -> web.Response:
    """Navigate with a same-site meta refresh so the SameSite=Strict cookie is sent on the next request."""
    body = (
        '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=' + to + '">'
        '<title>ITC-HOST</title><body style="background:#0B0916"></body>'
    )
    return web.Response(text=body, content_type="text/html", headers={"Cache-Control": "no-store"})


def current(req: web.Request) -> Session | None:
    return req.app[K_SESSIONS].get(req.cookies.get(COOKIE))


def role_of(app: web.Application, gh_id: int) -> str | None:
    """admin = panel staff (the owner, a super admin or an admin), developer = added by staff, else nobody."""
    if gh_id in app[K_CFG].allowed_ids or app[K_PEOPLE].is_admin(gh_id):
        return "admin"
    if app[K_PEOPLE].is_developer(gh_id):
        return "developer"
    return None


def staff_of(app: web.Application, gh_id: int) -> tuple[str, frozenset[str]] | None:
    """(level, perms): owner and super admins hold every perm; an admin only the ones it was given."""
    if gh_id in app[K_CFG].allowed_ids:
        return "owner", frozenset(PERMS)
    return app[K_PEOPLE].staff(gh_id)


def bot_role(app: web.Application, gh_id: int) -> str | None:
    """The bot shows server-wide info, so an admin counts as staff there only with projects + monitoring."""
    role = role_of(app, gh_id)
    if role == "admin":
        st = staff_of(app, gh_id)
        if st is None or not {"projects", "monitoring"} <= st[1]:
            return None
    return role


# what a limited admin needs for a path: a perm, "" = any staff, None = owner / super admins only
STAFF_ANY = ("/api/session", "/auth/logout", "/api/presence", "/api/me/")
PERM_PATHS = (
    ("/api/v1/apps", "projects"), ("/api/v1/databases", "projects"), ("/api/apps/", "projects"), ("/api/projects", "projects"),
    ("/api/v1/history", "monitoring"), ("/api/v1/events", "monitoring"), ("/api/logs", "monitoring"),
    ("/api/v1/tunnel", "domains"), ("/api/terminal", "terminal"), ("/api/fs/", "files"),
    ("/api/admin/users", "developers"), ("/api/admin/share", "developers"), ("/api/admin/members", "developers"),
    ("/api/admin/bot", "bot"), ("/api/admin/audit", "audit"), ("/api/sessions", "sessions"), ("/api/admin/security", "sessions"),
    ("/api/v1/users", "sessions"), ("/api/admin/devices", "devices"),
)


def admin_may(method: str, path: str, perms: frozenset[str]) -> bool:
    if path in STAFF_ANY or path.startswith("/api/me/") or (method == "GET" and path == "/api/v1/status"):
        return True
    if method == "GET" and path == "/api/v1/apps" and "developers" in perms:
        return True  # the developers page lists projects to share
    for prefix, perm in PERM_PATHS:
        if path == prefix or path.startswith(prefix if prefix.endswith("/") else prefix + "/"):
            return perm in perms
    return False


def audit(req: web.Request, action: str, target: str = "", detail: str = "", ok: bool = True) -> None:
    s: Session = req[K_SESS]
    req.app[K_PEOPLE].log(s.gh_id, s.login, action, target, detail, client_ip(req), ok)


def jerr(cls, code: str):
    return cls(text=json.dumps({"error": code}), content_type="application/json")


# ---------------------------------------------------------------- middleware

def peer_uid(req: web.Request) -> int | None:
    """Linux uid of the process on the other end of the local dev socket; None for TCP (browsers)."""
    sock = req.transport.get_extra_info("socket") if req.transport else None
    unix, cred = getattr(socket, "AF_UNIX", None), getattr(socket, "SO_PEERCRED", None)
    if sock is None or unix is None or cred is None or sock.family != unix:
        return None
    return struct.unpack("3i", sock.getsockopt(socket.SOL_SOCKET, cred, struct.calcsize("3i")))[1]


def dev_of_user(name: str) -> int | None:
    """Linux user "dev<N>" (made by itc-devenv) is the developer with GitHub id N."""
    m = re.fullmatch(r"dev([0-9]{1,12})", name)
    return int(m[1]) if m else None


# what the `itc` command may reach: the developer's own services and numbers, nothing else
DEV_SOCKET_PATHS = ("/api/v1/apps", "/api/me/usage", "/api/me/server", "/api/me/databases", "/api/me/members", "/api/projects")


async def via_dev_socket(req: web.Request, handler, uid: int):
    """`itc` in a developer's terminal: the kernel says which Linux user called; that user's developer
    gets exactly the panel's developer rights (same project checks, same CPU/RAM share)."""
    import pwd
    try:
        gh_id = dev_of_user(pwd.getpwuid(uid).pw_name)
    except KeyError:
        gh_id = None
    people = req.app[K_PEOPLE]
    if gh_id is None or not people.is_developer(gh_id):
        raise jerr(web.HTTPForbidden, "not_developer")
    if not req.path.startswith(DEV_SOCKET_PATHS) or req.headers.get("Upgrade"):
        raise jerr(web.HTTPForbidden, "path")
    me = people.get(gh_id) or {}
    req[K_SESS] = Session(gh_id, me.get("login", ""), me.get("name", ""), me.get("avatar", ""), "", 0, 0)
    req[K_ROLE] = "developer"
    req[K_LEVEL] = ""
    resp = await handler(req)
    resp.headers["Cache-Control"] = "no-store"
    return resp


@web.middleware
async def security(req: web.Request, handler):
    path = req.path
    uid = peer_uid(req)
    if uid is not None:
        return await via_dev_socket(req, handler, uid)
    site = req.app[K_SITES].of(req.host)
    if site is None and path != "/healthz":  # unknown Host: never let a request pick its own origin
        raise web.HTTPMisdirectedRequest(text="ITC-HOST: noma'lum domen")
    if site is not None:
        req[K_SITE] = site
    if path.startswith("/api/device/"):
        # the agent on someone's own computer: a long-lived bearer token, never a browser session/cookie
        auth = req.headers.get("Authorization", "")
        token = auth[7:] if auth.startswith("Bearer ") else ""
        dev = req.app[K_DEVICES].by_token(token) if token else None
        if dev is None:
            raise web.HTTPUnauthorized(text='{"error":"token"}', content_type="application/json")
        req[K_DEVICE] = dev
        resp = await handler(req)
        resp.headers["Cache-Control"] = "no-store"
        resp.headers["Server"] = "ITC-HOST"
        return resp
    if path.startswith("/api/") or path == "/auth/logout":
        sess = current(req)
        if sess is None:
            raise web.HTTPUnauthorized(text='{"error":"login"}', content_type="application/json")
        role = role_of(req.app, sess.gh_id)
        if role is None:  # removed or disabled: end it now
            req.app[K_SESSIONS].delete_user(sess.gh_id)
            raise web.HTTPUnauthorized(text='{"error":"login"}', content_type="application/json")
        if role != "admin" and path not in DEV_PATHS and not path.startswith(DEV_PREFIXES):
            raise web.HTTPForbidden(text='{"error":"admin"}', content_type="application/json")
        level = ""
        if role == "admin":
            st = staff_of(req.app, sess.gh_id)
            level = st[0] if st else "admin"
            if level == "admin" and not admin_may(req.method, path, st[1] if st else frozenset()):
                raise web.HTTPForbidden(text='{"error":"perm"}', content_type="application/json")
        req[K_LEVEL] = level
        if path not in ("/api/session", "/auth/logout", "/api/presence"):
            if role == "admin" and site.page == "developer":
                raise web.HTTPForbidden(text='{"error":"developer_portal"}', content_type="application/json")
            if role == "developer" and site.page == "admin":
                raise web.HTTPForbidden(text='{"error":"admin_portal"}', content_type="application/json")
        if role == "admin" and level != "owner" and (path.startswith("/api/fs/") or path == "/api/terminal"):
            # a root shell or the server's files would open every service's env file: the server owner only
            raise web.HTTPForbidden(text='{"error":"owner_only"}', content_type="application/json")
        if site.public and (path.startswith(TAILNET_ONLY) or (path == "/api/terminal" and role == "admin")):
            raise web.HTTPForbidden(text='{"error":"tailscale_only"}', content_type="application/json")
        req[K_SESS] = sess
        req[K_ROLE] = role
        is_ws = req.headers.get("Upgrade", "").lower() == "websocket"
        if req.method not in ("GET", "HEAD") or is_ws:
            # Origin must be our own panel (blocks cross-site requests and WebSocket hijacking)
            if req.headers.get("Origin") != site.origin:
                raise web.HTTPForbidden(text='{"error":"origin"}', content_type="application/json")
        if req.method not in ("GET", "HEAD") and not safe_equal(req.headers.get(CSRF_HEADER), sess.csrf):
            raise web.HTTPForbidden(text='{"error":"csrf"}', content_type="application/json")
    resp = await handler(req)
    h = resp.headers
    h.setdefault("Content-Security-Policy", CSP)
    h.setdefault("Strict-Transport-Security", "max-age=31536000")
    h.setdefault("X-Content-Type-Options", "nosniff")
    h.setdefault("Referrer-Policy", "same-origin")
    h.setdefault("X-Frame-Options", "DENY")
    h.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    h["Server"] = "ITC-HOST"  # no software/version fingerprint
    h.setdefault("Cross-Origin-Opener-Policy", "same-origin")
    h.setdefault("Cross-Origin-Resource-Policy", "same-origin")
    if path.startswith(("/api/", "/auth/")):
        h["Cache-Control"] = "no-store"
    return resp


# ---------------------------------------------------------------- auth

async def auth_config(req: web.Request) -> web.Response:
    cfg = req.app[K_CFG]
    site: Site = req[K_SITE]
    return web.json_response({"configured": cfg.oauth_ready, "telegram_url": cfg.telegram_url,
                              "page": site.page, "public": site.public})


def _hash(v: str) -> str:
    return hashlib.sha256(v.encode()).hexdigest()


async def auth_github(req: web.Request) -> web.StreamResponse:
    """Start GitHub login. One OAuth App serves every domain: a domain other than the login domain
    sends the browser there with a nonce whose hash comes back with the one-time hand-off code."""
    cfg, sites = req.app[K_CFG], req.app[K_SITES]
    site: Site = req[K_SITE]
    if not req.app[K_LIMIT].allow(client_ip(req)):
        return html_redirect("/?login_error=rate")
    if not cfg.oauth_ready:
        return html_redirect("/?login_error=setup")
    login_origin = sites.login_origin
    if site.origin != login_origin:
        nonce = secrets.token_urlsafe(32)
        resp = web.Response(status=302, headers={
            "Location": login_origin + "/auth/github?" + urlencode({"to": site.origin, "n": _hash(nonce)})})
        resp.set_cookie(PRE_COOKIE, nonce, path="/", secure=True, httponly=True, samesite="Lax", max_age=600)
        return resp
    to, n = req.query.get("to", ""), req.query.get("n", "")
    if to:
        if sites.page_of_origin(to) is None or not HEX64.match(n):
            return html_redirect("/?login_error=state")
        meta = {"to": to, "n": n}
    else:
        meta = {"to": site.origin}
    state, _verifier, challenge = req.app[K_STATES].new(meta)
    q = urlencode({
        # repo too: signing in with GitHub also connects it, so the repo list works right away
        "client_id": cfg.github_client_id, "redirect_uri": login_origin + "/auth/github/callback", "scope": "read:user repo",
        "state": state, "allow_signup": "false", "code_challenge": challenge, "code_challenge_method": "S256",
    })
    raise web.HTTPFound("https://github.com/login/oauth/authorize?" + q)


async def auth_callback(req: web.Request) -> web.Response:
    cfg = req.app[K_CFG]
    ip = client_ip(req)
    if not req.app[K_LIMIT].allow(ip):
        return html_redirect("/?login_error=rate")
    got = req.app[K_STATES].take_meta(req.query.get("state"))
    verifier, meta = got if got else (None, {})
    code = req.query.get("code", "")
    site: Site = req[K_SITE]
    if site.origin != req.app[K_SITES].login_origin:
        verifier = None  # GitHub only ever returns to the login domain
    if not verifier or not code or len(code) > 200:
        log.warning("login refused: bad or expired state from %s", ip)
        return html_redirect("/?login_error=state")
    http = req.app[K_HTTP]
    try:
        async with http.post(
            "https://github.com/login/oauth/access_token",
            data={"client_id": cfg.github_client_id, "client_secret": cfg.github_client_secret, "code": code,
                  "redirect_uri": site.origin + "/auth/github/callback", "code_verifier": verifier},
            headers={"Accept": "application/json"},
        ) as r:
            tok = (await r.json()).get("access_token")
        if not tok:
            raise ValueError("no token")
        async with http.get(
            "https://api.github.com/user",
            headers={"Authorization": "Bearer " + tok, "Accept": "application/vnd.github+json"},
        ) as r:
            user = await r.json()
            scopes = r.headers.get("X-OAuth-Scopes", "")
    except Exception as e:  # noqa: BLE001
        log.warning("login failed talking to GitHub from %s: %s", ip, type(e).__name__)
        return html_redirect("/?login_error=github")
    if "connect" in meta:
        return connect_done(req, meta, tok, user, scopes)
    gh_id = user.get("id")
    login = str(user.get("login", ""))[:64]
    people = req.app[K_PEOPLE]
    role = role_of(req.app, gh_id) if isinstance(gh_id, int) else None
    if role is None:
        log.warning("login DENIED for GitHub user %r (id %r) from %s", login, gh_id, ip)
        people.log(gh_id if isinstance(gh_id, int) else 0, login, "login.denied", ip=ip, ok=False)
        return html_redirect("/?login_error=denied")
    if "repo" in [x.strip() for x in scopes.split(",")]:
        # the login token can read the user's repos: keep it as their GitHub connection (server-side, 0600)
        req.app[K_GH].set(gh_id, tok, login, scopes)
    to = meta.get("to", site.origin)
    page = req.app[K_SITES].page_of_origin(to)
    if role == "admin" and page == "developer":
        return html_redirect(to + "/?login_error=portal")  # owners use the panel domain, not the dev portal
    if role == "developer" and page == "admin":
        return html_redirect(to + "/?login_error=admin_only")
    name, avatar = str(user.get("name") or login)[:80], str(user.get("avatar_url", ""))[:300]
    if to != site.origin:  # another domain: hand the login over with a one-time code bound to its nonce
        handoff = req.app[K_HANDOFF]
        now = time.monotonic()
        for k in [k for k, v in handoff.items() if v["exp"] < now]:
            del handoff[k]
        code_ = secrets.token_urlsafe(32)
        handoff[code_] = {"gh_id": gh_id, "login": login, "name": name, "avatar": avatar, "to": to,
                          "n": meta.get("n", ""), "exp": now + HANDOFF_TTL}
        log.info("login OK: %s (id %s, %s) from %s, handed to %s", login, gh_id, role, ip, to)
        return html_redirect(to + "/auth/handoff?" + urlencode({"code": code_}))
    if role == "developer":
        people.seen(gh_id, login, name, avatar)
    elif people.is_admin(gh_id):
        people.admin_seen(gh_id, login, name, avatar)
    token = req.app[K_SESSIONS].create(gh_id, login, name, avatar, ip, req.headers.get("User-Agent", ""))
    people.log(gh_id, login, "login", role, ip=ip)
    notify_login(req, gh_id, ip)
    log.info("login OK: %s (id %s, %s) from %s", login, gh_id, role, ip)
    resp = html_redirect("/")
    resp.set_cookie(COOKIE, token, path="/", secure=True, httponly=True, samesite="Strict", max_age=cfg.max_age)
    return resp


async def auth_handoff(req: web.Request) -> web.Response:
    """Finish a login that happened on the login domain: single use, 60 s, and only in the browser
    that started it (its nonce cookie must hash to what the login domain was given)."""
    ip = client_ip(req)
    if not req.app[K_LIMIT].allow(ip):
        return html_redirect("/?login_error=rate")
    item = req.app[K_HANDOFF].pop(req.query.get("code", "")[:100], None)
    site: Site = req[K_SITE]
    pre = req.cookies.get(PRE_COOKIE, "")
    if (not item or item["exp"] < time.monotonic() or item["to"] != site.origin or not pre
            or not safe_equal(_hash(pre), item["n"])):
        log.warning("login hand-off refused on %s from %s", site.origin, ip)
        return html_redirect("/?login_error=state")
    gh_id = item["gh_id"]
    role = role_of(req.app, gh_id)
    if role is None:
        return html_redirect("/?login_error=denied")
    people = req.app[K_PEOPLE]
    if role == "developer":
        people.seen(gh_id, item["login"], item["name"], item["avatar"])
    elif people.is_admin(gh_id):
        people.admin_seen(gh_id, item["login"], item["name"], item["avatar"])
    token = req.app[K_SESSIONS].create(gh_id, item["login"], item["name"], item["avatar"], ip,
                                       req.headers.get("User-Agent", ""))
    people.log(gh_id, item["login"], "login", f"{role} @ {site.origin}", ip=ip)
    notify_login(req, gh_id, ip)
    resp = html_redirect("/")
    resp.set_cookie(COOKIE, token, path="/", secure=True, httponly=True, samesite="Strict",
                    max_age=req.app[K_CFG].max_age)
    resp.del_cookie(PRE_COOKIE, path="/")
    return resp


# ---------------------------------------------------------------- GitHub connection (repo list, private repos)

GH_API = "https://api.github.com"
GH_REPO = re.compile(r"^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$")
BACK_PATH = re.compile(r"^/[a-z0-9/_-]{0,80}$")


async def auth_github_connect(req: web.Request) -> web.StreamResponse:
    """Opt-in: ask GitHub for `repo` scope for the logged-in user. Only on the login domain, the one
    GitHub calls back to; the state carries who asked, and the callback checks it is still them."""
    cfg, sites = req.app[K_CFG], req.app[K_SITES]
    s = current(req)
    back = req.query.get("back", "/profile")
    back = back if BACK_PATH.match(back) else "/profile"
    if s is None:
        return html_redirect("/")
    if not cfg.oauth_ready or req[K_SITE].origin != sites.login_origin:
        return html_redirect(back + "?github=setup")
    if not req.app[K_LIMIT].allow(client_ip(req)):
        return html_redirect(back + "?github=rate")
    nonce = secrets.token_urlsafe(32)
    state, _verifier, challenge = req.app[K_STATES].new({"connect": s.gh_id, "back": back, "n": _hash(nonce)})
    q = urlencode({
        "client_id": cfg.github_client_id, "redirect_uri": sites.login_origin + "/auth/github/callback",
        "scope": "repo read:user", "state": state, "allow_signup": "false", "login": s.login,
        "code_challenge": challenge, "code_challenge_method": "S256",
    })
    resp = web.HTTPFound("https://github.com/login/oauth/authorize?" + q)
    # Lax, unlike the session cookie: it must come back on GitHub's cross-site redirect to the callback
    resp.set_cookie(GHC_COOKIE, nonce, path="/", secure=True, httponly=True, samesite="Lax", max_age=600)
    raise resp


def connect_done(req: web.Request, meta: dict, tok: str, user: dict, scopes: str) -> web.Response:
    """GitHub returns cross-site, so the Strict session cookie is not here: the state says who asked,
    the Lax nonce cookie proves it is the same browser, and GitHub's answer must be that same account."""
    back = meta.get("back", "/profile")
    gh_id, pre = meta["connect"], req.cookies.get(GHC_COOKIE, "")
    if not pre or not safe_equal(_hash(pre), meta.get("n", "")) or role_of(req.app, gh_id) is None:
        return html_redirect(back + "?github=session")
    if user.get("id") != gh_id:  # another GitHub account is signed in on github.com
        return html_redirect(back + "?github=other")
    if "repo" not in [x.strip() for x in scopes.split(",")]:
        return html_redirect(back + "?github=scope")
    login = str(user.get("login", ""))[:64]
    req.app[K_GH].set(gh_id, tok, login, scopes)
    req.app[K_PEOPLE].log(gh_id, login, "github.connect", ip=client_ip(req))
    log.info("GitHub connected for %s", login)
    resp = html_redirect(back + "?github=ok")
    resp.del_cookie(GHC_COOKIE, path="/")
    return resp


async def gh_call(req: web.Request, method: str, path: str, body: dict | None = None) -> tuple[int, Any]:
    tok = req.app[K_GH].token(req[K_SESS].gh_id)
    if not tok:
        raise jerr(web.HTTPConflict, "github_not_connected")
    try:
        async with req.app[K_HTTP].request(method, GH_API + path, json=body, headers={
                "Authorization": "Bearer " + tok, "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28"}) as r:
            status = r.status
            raw = await r.read()
        doc = json.loads(raw) if raw else None
    except Exception:  # noqa: BLE001
        raise jerr(web.HTTPBadGateway, "github")
    if status == 401:  # revoked on github.com: forget it so the panel offers to connect again
        req.app[K_GH].drop(req[K_SESS].gh_id)
        raise jerr(web.HTTPConflict, "github_not_connected")
    return status, doc


async def api_me_github(req: web.Request) -> web.Response:
    return web.json_response({"ready": req.app[K_CFG].oauth_ready, "linked": req.app[K_GH].public(req[K_SESS].gh_id)})


async def api_me_github_repos(req: web.Request) -> web.Response:
    out: list[dict] = []
    for page in (1, 2, 3):
        status, doc = await gh_call(req, "GET", f"/user/repos?per_page=100&sort=pushed&page={page}"
                                               "&affiliation=owner,collaborator,organization_member")
        if status != 200 or not isinstance(doc, list):
            raise jerr(web.HTTPBadGateway, "github")
        out += [{"full_name": r["full_name"], "private": bool(r.get("private")), "branch": r.get("default_branch") or "main",
                 "pushed_at": r.get("pushed_at"), "language": r.get("language"),
                 "description": (r.get("description") or "")[:200],
                 "admin": bool((r.get("permissions") or {}).get("admin"))}
                for r in doc if isinstance(r, dict) and r.get("full_name")]
        if len(doc) < 100:
            break
    return web.json_response({"repos": out})


async def api_me_github_deploykey(req: web.Request) -> web.Response:
    """Add the service's read-only deploy key to the user's private repo, with their own token."""
    doc = await _json(req)
    app_name, repo = str(doc.get("app", "")), str(doc.get("repo", ""))
    if not APP_NAME.match(app_name) or not GH_REPO.match(repo) or ".." in repo:
        raise jerr(web.HTTPBadRequest, "bad_request")
    if req[K_ROLE] != "admin":
        dev_check(req, f"apps/{app_name}/deploykey")
    if env_blocked(req, app_name):
        raise jerr(web.HTTPForbidden, "env_private")
    async with req.app[K_AGENT].post(f"http://agent/v1/apps/{app_name}/deploykey") as r:
        if r.status != 200:
            raise jerr(web.HTTPNotFound, "app")
        key = (await r.json()).get("public_key", "")
    status, res = await gh_call(req, "POST", f"/repos/{repo}/keys",
                                {"title": f"ITC-HOST {app_name}", "key": key, "read_only": True})
    already = status == 422 and "already in use" in json.dumps(res or {})
    if status not in (200, 201) and not already:
        audit(req, "github.deploykey", repo, app_name, ok=False)
        raise jerr(web.HTTPBadGateway, "github_repo_admin" if status == 404 else "github_key")
    audit(req, "github.deploykey", repo, app_name)
    return web.json_response({"ok": True})


async def api_me_github_disconnect(req: web.Request) -> web.Response:
    cfg = req.app[K_CFG]
    s: Session = req[K_SESS]
    tok = req.app[K_GH].drop(s.gh_id)
    if tok:  # also revoke the grant on GitHub; best effort
        try:
            async with req.app[K_HTTP].delete(
                    f"{GH_API}/applications/{cfg.github_client_id}/grant", json={"access_token": tok},
                    auth=BasicAuth(cfg.github_client_id, cfg.github_client_secret),
                    headers={"Accept": "application/vnd.github+json"}):
                pass
        except Exception:  # noqa: BLE001
            log.warning("could not revoke a GitHub grant; it can be revoked on github.com")
        req.app[K_PEOPLE].log(s.gh_id, s.login, "github.disconnect", ip=client_ip(req))
    return web.json_response({"ok": True})


def notify_login(req: web.Request, gh_id: int, ip: str) -> None:
    ua = req.headers.get("User-Agent", "")
    dev = "telefon" if any(k in ua for k in ("iPhone", "Android", "Mobile")) else "kompyuter"
    asyncio.create_task(req.app[K_BOT].notify_login(gh_id, f"{dev}, IP {ip}, {req[K_SITE].origin}"))


async def auth_telegram_webapp(req: web.Request) -> web.Response:
    """Telegram Mini App sign-in: Telegram's signed launch data names the Telegram user; it signs in the
    panel account that user linked (Profil → Telegram). Nothing else is trusted: no link, no session."""
    ip = client_ip(req)
    site: Site = req[K_SITE]
    if not req.app[K_LIMIT].allow(ip):
        raise jerr(web.HTTPTooManyRequests, "rate")
    if req.headers.get("Origin") != site.origin:
        raise jerr(web.HTTPForbidden, "origin")
    try:
        doc = await req.json()
        init_data = str(doc.get("init_data", "")) if isinstance(doc, dict) else ""
    except ValueError:
        init_data = ""
    bot = req.app[K_BOT]
    try:
        tg = bot.verify_webapp(init_data)
    except ValueError as e:
        log.warning("mini app sign-in refused (%s) from %s", e, ip)
        raise jerr(web.HTTPForbidden, "tg_" + str(e))
    gh_id = bot.links.user_of(tg["id"])  # a private chat's id is the user's id
    role = role_of(req.app, gh_id) if gh_id is not None else None
    if gh_id is None or role is None:
        raise jerr(web.HTTPForbidden, "tg_not_linked")
    if (role == "admin" and site.page == "developer") or (role == "developer" and site.page == "admin"):
        raise jerr(web.HTTPForbidden, "tg_wrong_portal")
    people = req.app[K_PEOPLE]
    # name and picture as the last GitHub sign-in left them
    me = (people.get(gh_id) if role == "developer" else next((d for d in people.admins() if d["gh_id"] == gh_id), None)) or {}
    login, name = bot.links.who(gh_id)
    login = me.get("login") or login or str(gh_id)
    name, avatar = me.get("name") or name or login, me.get("avatar", "")
    token = req.app[K_SESSIONS].create(gh_id, login, name, avatar, ip, "Telegram Mini App · " + req.headers.get("User-Agent", "")[:200])
    people.log(gh_id, login, "login", f"{role} · Telegram Mini App", ip=ip)
    notify_login(req, gh_id, ip)
    log.info("login OK via Telegram Mini App: %s (id %s, %s) from %s", login, gh_id, role, ip)
    resp = web.json_response({"ok": True})
    resp.set_cookie(COOKIE, token, path="/", secure=True, httponly=True, samesite="Strict", max_age=req.app[K_CFG].max_age)
    return resp


async def auth_logout(req: web.Request) -> web.Response:
    req.app[K_SESSIONS].delete(req.cookies.get(COOKIE, ""))
    log.info("logout: %s", req[K_SESS].login)
    resp = web.json_response({"ok": True})
    resp.del_cookie(COOKIE, path="/")
    return resp


async def api_session(req: web.Request) -> web.Response:
    s: Session = req[K_SESS]
    site: Site = req[K_SITE]
    me: dict = {"role": req[K_ROLE], "owner": s.gh_id in req.app[K_CFG].allowed_ids,
                "site": {"page": site.page, "public": site.public}}
    if me["role"] == "admin":
        st = staff_of(req.app, s.gh_id)
        lvl = st[0] if st else "admin"
        # the root shell and the server's files open every service's env file: the server owner only
        me.update(level=lvl, perms=sorted(x for x in (st[1] if st else ()) if lvl == "owner" or x not in ("terminal", "files")))
    if me["role"] == "developer":
        d = next((d for d in req.app[K_PEOPLE].developers() if d["gh_id"] == s.gh_id), {})
        me.update(limits={k: d.get(k) for k in ("cpu_pct", "mem_mb", "disk_gb")}, projects=d.get("projects", {}))
    return web.json_response({
        "user": {"id": s.gh_id, "login": s.login, "name": s.name, "avatar": s.avatar, **me},
        "csrf": s.csrf, "expires": s.expires, "telegram_url": req.app[K_CFG].telegram_url,
    })


# ---------------------------------------------------------------- profile (everyone, about themselves)

async def api_presence(req: web.Request) -> web.WebSocketResponse:
    """One socket per open panel tab: online while connected. Admins also get the live list."""
    s: Session = req[K_SESS]
    pr = req.app[K_PRESENCE]
    ws = web.WebSocketResponse(heartbeat=15, max_msg_size=1024)
    await ws.prepare(req)
    admin = req[K_ROLE] == "admin"
    if admin:
        pr.watchers.add(ws)
    if pr.join(s.gh_id) or admin:
        await pr.broadcast()
    try:
        async for msg in ws:  # the client says nothing; we only wait for the close
            if msg.type != 1:
                break
            if current(req) is None:  # logged out or expired meanwhile
                break
    finally:
        pr.watchers.discard(ws)
        if pr.leave(s.gh_id):
            await pr.broadcast()
    return ws


# ---------------------------------------------------------------- Telegram (own link; bot settings for admins)

async def api_me_telegram(req: web.Request) -> web.Response:
    bot = req.app[K_BOT]
    link = bot.links.of_user(req[K_SESS].gh_id)
    pub = bot.public()
    return web.json_response({"linked": {"username": link["username"], "linked_at": link["linked_at"]} if link else None,
                              "bot": {"ready": pub["enabled"], "username": pub["username"]}})


async def api_me_telegram_link(req: web.Request) -> web.Response:
    s: Session = req[K_SESS]
    try:
        url = req.app[K_BOT].link_url(s.gh_id, s.login, s.name)
    except ValueError:
        raise jerr(web.HTTPConflict, "bot_not_configured")
    return web.json_response({"url": url, "expires_in": 900})


async def api_me_telegram_unlink(req: web.Request) -> web.Response:
    bot = req.app[K_BOT]
    link = bot.links.of_user(req[K_SESS].gh_id)
    if link:
        bot.links.unlink(gh_id=req[K_SESS].gh_id)
        bot.admins_changed()
        audit(req, "telegram.unlink", "@" + (link["username"] or str(link["chat_id"])))
        await bot.send(link["chat_id"], "🔌 Telegram paneldan uzildi. Qayta ulash: <b>Profil → Telegramni ulash</b>.")
    return web.json_response({"ok": True})


async def admin_bot(req: web.Request) -> web.Response:
    return web.json_response(req.app[K_BOT].public())


async def admin_bot_token(req: web.Request) -> web.Response:
    token = str((await _json(req)).get("token", ""))
    try:
        pub = await req.app[K_BOT].set_token(token)
    except ValueError as ex:
        raise jerr(web.HTTPBadRequest, str(ex))
    audit(req, "bot.token", "@" + pub["username"])
    req.app[K_BOT].admins_changed()
    return web.json_response(pub)


async def admin_bot_settings(req: web.Request) -> web.Response:
    doc = await _json(req)
    pub = req.app[K_BOT].update_settings(doc.get("enabled"), doc.get("notify"))
    audit(req, "bot.settings", "", json.dumps({k: doc.get(k) for k in ("enabled", "notify")})[:300])
    return web.json_response(pub)


async def push_watch(app: web.Application, on: bool) -> tuple[int, Any]:
    """Outage alert Worker on Cloudflare: the gateway adds the bot token and the admins' chats."""
    bot = app[K_BOT]
    body: dict[str, Any] = {"enabled": on}
    if on:
        body.update(bot_token=bot.conf.get("token", ""), chats=bot._admin_chats(), name="ITC-HOST")
    async with app[K_AGENT].post("http://agent/v1/tunnel/watch", json=body, timeout=ClientTimeout(total=150)) as r:
        return r.status, await r.json(content_type=None)


async def rewatch(app: web.Application) -> None:
    """An admin linked/unlinked Telegram or the bot token changed: keep the Worker's chat list current."""
    try:
        async with app[K_AGENT].get("http://agent/v1/tunnel/watch") as r:
            st = await r.json(content_type=None) if r.status == 200 else {}
        if st.get("enabled"):
            code, res = await push_watch(app, True)
            if code != 200:
                log.warning("outage alert refresh failed: %s", str(res)[:200])
    except Exception as e:  # noqa: BLE001 — best effort; the owner can re-save on the bot page
        log.warning("outage alert refresh failed: %s", type(e).__name__)


async def admin_watch(req: web.Request) -> web.Response:
    async with req.app[K_AGENT].get("http://agent/v1/tunnel/watch") as r:
        return web.json_response(await r.json(content_type=None), status=r.status)


async def admin_watch_set(req: web.Request) -> web.Response:
    on = bool((await _json(req)).get("enabled"))
    code, res = await push_watch(req.app, on)
    if code == 200:
        audit(req, "bot.watch", "on" if on else "off")
    return web.json_response(res, status=code)


async def admin_bot_delete(req: web.Request) -> web.Response:
    pub = req.app[K_BOT].remove_token()
    audit(req, "bot.remove")
    return web.json_response(pub)


async def api_me_sessions(req: web.Request) -> web.Response:
    s: Session = req[K_SESS]
    return web.json_response({"sessions": req.app[K_SESSIONS].of_user(s.gh_id, req.cookies.get(COOKIE, ""))})


async def api_me_end_others(req: web.Request) -> web.Response:
    n = req.app[K_SESSIONS].end_others(req[K_SESS].gh_id, req.cookies.get(COOKIE, ""))
    audit(req, "profile.logout_others", "", str(n))
    return web.json_response({"ended": n})


async def api_me_activity(req: web.Request) -> web.Response:
    try:
        n = min(300, max(1, int(req.query.get("limit", "50"))))
    except ValueError:
        n = 50
    return web.json_response({"audit": req.app[K_PEOPLE].audit(n, gh_id=req[K_SESS].gh_id)})


# ---------------------------------------------------------------- scheduled jobs (cron)

def _cron_apps(req: web.Request) -> set[str] | None:
    """Services whose jobs this user may see (None = all, for staff)."""
    if req[K_ROLE] == "admin":
        return None
    return set(req.app[K_PEOPLE].projects_of(req[K_SESS].gh_id))


def _cron_can_edit(req: web.Request, app_name: str) -> bool:
    if env_blocked(req, app_name):  # a scheduled `env` would print the private variables
        return False
    return req[K_ROLE] == "admin" or req.app[K_PEOPLE].role_in(app_name, req[K_SESS].gh_id) in ("owner", "deploy")


def _cron_job(req: web.Request) -> dict:
    job = req.app[K_CRON].get(int(req.match_info["jid"]))
    if not job or not _cron_can_edit(req, job["app"]):
        raise jerr(web.HTTPNotFound, "job")
    return job


def _cron_fields(doc: dict, partial: bool) -> dict:
    out: dict = {}
    if "name" in doc or not partial:
        name = clean_name(doc.get("name"))
        if not name:
            raise jerr(web.HTTPBadRequest, "name")
        out["name"] = name
    if "cmd" in doc or not partial:
        cmd = str(doc.get("cmd") or "").strip()
        if not cmd or len(cmd) > cronmod.CMD_MAX or "\n" in cmd or "\x00" in cmd:
            raise jerr(web.HTTPBadRequest, "cmd")
        out["cmd"] = cmd
    if "schedule" in doc or not partial:
        sched = " ".join(str(doc.get("schedule") or "").split())
        if not cronmod.parse(sched):
            raise jerr(web.HTTPBadRequest, "schedule")
        out["schedule"] = sched
    if "enabled" in doc:
        out["enabled"] = bool(doc["enabled"])
    return out


async def cron_runner(app_name: str, cmd: str) -> tuple[int, str]:
    if not Path(APPSHELL).exists():
        return 1, "itc-appshell o'rnatilmagan"
    proc = await asyncio.create_subprocess_exec("sudo", "-n", APPSHELL, app_name, "--run", cmd,
                                                stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
    try:
        out, _ = await asyncio.wait_for(proc.communicate(), cronmod.RUN_TIMEOUT + 30)
    except asyncio.TimeoutError:
        proc.kill()
        return 124, "vaqt tugadi (10 daqiqa)"
    return proc.returncode or 0, out.decode("utf-8", "replace")


async def api_cron_list(req: web.Request) -> web.Response:
    jobs = req.app[K_CRON].list(_cron_apps(req))
    for j in jobs:
        if env_blocked(req, j["app"]):  # its output could hold the private variables
            j["last_out"], j["cmd"], j["locked"] = None, "", True  # the command may carry a token too
    return web.json_response({"jobs": jobs})


async def api_cron_add(req: web.Request) -> web.Response:
    doc = await _json(req)
    app_name = str(doc.get("app", ""))
    if not APP_NAME.match(app_name) or not _cron_can_edit(req, app_name):
        raise jerr(web.HTTPForbidden, "project")
    f = _cron_fields(doc, partial=False)
    s: Session = req[K_SESS]
    try:
        jid = req.app[K_CRON].add(app_name, f["name"], f["cmd"], f["schedule"], s.gh_id, s.login)
    except ValueError:
        raise jerr(web.HTTPConflict, "too_many")
    audit(req, "cron.add", app_name, f"{f['schedule']} · {f['cmd'][:80]}")
    return web.json_response({"job": req.app[K_CRON].get(jid)})


async def api_cron_update(req: web.Request) -> web.Response:
    job = _cron_job(req)
    f = _cron_fields(await _json(req), partial=True)
    req.app[K_CRON].update(job["id"], **f)
    audit(req, "cron.update", job["app"], job["name"])
    return web.json_response({"job": req.app[K_CRON].get(job["id"])})


async def api_cron_delete(req: web.Request) -> web.Response:
    job = _cron_job(req)
    req.app[K_CRON].delete(job["id"])
    audit(req, "cron.delete", job["app"], job["name"])
    return web.json_response({"ok": True})


async def api_cron_run(req: web.Request) -> web.Response:
    job = _cron_job(req)
    if job["running"]:
        raise jerr(web.HTTPConflict, "running")
    audit(req, "cron.run", job["app"], job["name"])
    t = asyncio.create_task(req.app[K_CRON].run(job["id"], cron_runner, req.app[K_BOT].notify_cron))
    req.app[K_TASKS].append(t)
    await asyncio.sleep(0.2)
    return web.json_response({"job": req.app[K_CRON].get(job["id"])})


async def api_me_notify(req: web.Request) -> web.Response:
    links = req.app[K_BOT].links
    gh = req[K_SESS].gh_id
    if req.method == "POST":
        doc = await _json(req)
        links.set_prefs(gh, {k: bool(v) for k, v in doc.items() if k in Links.PREFS})
        audit(req, "notify.prefs")
    return web.json_response({"prefs": links.prefs(gh), "global": req.app[K_BOT].notify_conf()})


async def api_sessions(req: web.Request) -> web.Response:
    return web.json_response({"sessions": req.app[K_SESSIONS].active(req.cookies.get(COOKIE, "")),
                              "can_end": req[K_LEVEL] in ("owner", "super")})


def _boss(req: web.Request) -> None:
    """Ending other people's sessions: the server owner and super admins only."""
    if req[K_LEVEL] not in ("owner", "super"):
        raise jerr(web.HTTPForbidden, "super")


async def api_session_revoke(req: web.Request) -> web.Response:
    _boss(req)
    sid = str((await _json(req)).get("sid", ""))[:32]
    store = req.app[K_SESSIONS]
    who = store.owner_of(sid)
    if who is not None and who in req.app[K_CFG].allowed_ids and req[K_LEVEL] != "owner":
        raise jerr(web.HTTPForbidden, "owner")  # nobody but the owner ends the owner's sessions
    if not store.revoke(sid, req.cookies.get(COOKIE, "")):
        raise jerr(web.HTTPNotFound, "session")
    audit(req, "security.session_end", str(who), sid)
    return web.json_response({"ok": True})


async def api_sessions_end_all(req: web.Request) -> web.Response:
    """Emergency button: everyone is signed out except the caller (a stolen session dies with it)."""
    _boss(req)
    n = req.app[K_SESSIONS].end_all(req.cookies.get(COOKIE, ""))
    req.app[K_TOKENS].db.execute("DELETE FROM mcp_tokens")  # stolen MCP tokens die with the sessions
    audit(req, "security.end_all", "", str(n))
    log.warning("all sessions ended by %s (%d)", req[K_SESS].login, n)
    return web.json_response({"ended": n})


async def api_security(req: web.Request) -> web.Response:
    """What the security page needs from the gateway itself: refused sign-ins, failed actions,
    sessions, and which admins would not hear about a sign-in (no Telegram)."""
    people, now = req.app[K_PEOPLE], int(time.time())
    day = now - 86400
    denied = people.audit_since(day, ("login.denied",), n=50)
    failed = people.audit_since(day, failed=True, n=200)
    sessions = req.app[K_SESSIONS].active()
    linked = set(req.app[K_BOT].links.all())
    admins = people.admins()
    owners = list(req.app[K_CFG].allowed_ids)
    staff = [{"gh_id": a["gh_id"], "login": a["login"], "level": a["level"]} for a in admins] + \
        [{"gh_id": o, "login": "", "level": "owner"} for o in owners if o not in {a["gh_id"] for a in admins}]
    return web.json_response({
        "denied": denied[:20], "denied_24h": len(denied),
        "failed_24h": len(failed), "failed_ips": len({r["ip"] for r in failed if r["ip"]}),
        "sessions": len(sessions), "session_ips": len({s["ip"] for s in sessions}),
        "supers": sum(1 for a in admins if a["level"] == "super"),
        "admins": len(admins),
        "no_telegram": [a["login"] or str(a["gh_id"]) for a in staff if a["gh_id"] not in linked],
        "bot": req.app[K_BOT].public()["enabled"],
    })


# ---------------------------------------------------------------- MCP (Claude Code and other MCP clients)
#
# POST /mcp, JSON-RPC 2.0 over MCP's Streamable HTTP transport (plain JSON replies, no stream).
# A personal access token (Authorization: Bearer itc_mcp_…) acts as its owner, never more:
#  - only services that person created or was added to (staff included: no "every service" via MCP);
#  - the token's scope caps it further: read < deploy < write;
#  - variable values never leave the server: keys only, and every log comes with values as ••••••;
#  - the owner's "who sees the secrets" switches apply here too;
#  - every call is rate limited and written to the audit log.

MCP_VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")
MCP_BODY = 1_200_000
MCP_FILE_MAX = 1_000_000


def _mcp_tool(name: str, title: str, about: str, scope: str, role: str, props: dict, required: tuple = ("service",),
              read_only: bool = True) -> dict:
    return {"name": name, "title": title, "description": about, "scope": scope, "role": role,
            "inputSchema": {"type": "object", "properties": props, "required": list(required), "additionalProperties": False},
            "annotations": {"readOnlyHint": read_only, "destructiveHint": False, "openWorldHint": False}}


_SVC = {"service": {"type": "string", "description": "Service name, e.g. my-shop (see list_services)"}}
MCP_TOOLS = [
    _mcp_tool("list_services", "List services", "Services you own or were added to: state, URL, your role, project.",
              "read", "view", {}, required=()),
    _mcp_tool("service_status", "Service status", "One service: settings, current state, recent deploys, variable "
              "names (never values).", "read", "view", _SVC),
    _mcp_tool("service_logs", "Service logs", "Recent runtime logs. Variable values are shown as ••••••.", "read", "view",
              {**_SVC, "lines": {"type": "integer", "minimum": 10, "maximum": 1000, "default": 200}}),
    _mcp_tool("deploy_log", "Deploy log", "Build/deploy log and status of one deploy (ids come from service_status).",
              "read", "view", {**_SVC, "deploy_id": {"type": "string"}}, required=("service", "deploy_id")),
    _mcp_tool("list_files", "List code files", "Folder listing of the service's deployed code.", "read", "deploy",
              {**_SVC, "path": {"type": "string", "default": ""}}),
    _mcp_tool("read_file", "Read a code file", "One file of the service's code (.env, .key and .pem files are refused).",
              "read", "deploy", {**_SVC, "path": {"type": "string"}}, required=("service", "path")),
    _mcp_tool("deploy", "Deploy", "Pull the repository again and deploy. With local=true, deploy the code as edited "
              "with write_file (only while auto-deploy from GitHub is off).", "deploy", "deploy",
              {**_SVC, "local": {"type": "boolean", "default": False}}, read_only=False),
    _mcp_tool("control", "Start / stop / restart", "Start, stop or restart the running container.", "deploy", "deploy",
              {**_SVC, "op": {"type": "string", "enum": ["start", "stop", "restart"]}}, required=("service", "op"),
              read_only=False),
    _mcp_tool("rollback", "Roll back", "Run an earlier successful deploy's image again.", "deploy", "deploy",
              {**_SVC, "deploy_id": {"type": "string"}}, required=("service", "deploy_id"), read_only=False),
    _mcp_tool("write_file", "Write a code file", "Create or replace a file in the service's code; deploy with "
              "deploy(local=true) afterwards. Only while auto-deploy from GitHub is off; secret files are refused.",
              "write", "owner", {**_SVC, "path": {"type": "string"}, "content": {"type": "string"}},
              required=("service", "path", "content"), read_only=False),
    _mcp_tool("set_variables", "Set variables", "Add or change environment variables, or remove some. Values are "
              "write-only: nothing ever reads them back. Takes effect on the next deploy.", "write", "owner",
              {**_SVC, "set": {"type": "object", "additionalProperties": {"type": "string"}, "default": {}},
               "remove": {"type": "array", "items": {"type": "string"}, "default": []}}, read_only=False),
    _mcp_tool("update_settings", "Change service settings", "Change only the settings you pass; the rest stay. "
              "autodeploy: follow the branch on every push. volume: a persistent disk folder such as /data that "
              "survives every deploy (\"\" detaches it, the data is kept); with a disk the old container stops just "
              "before the new one starts. watch_paths: deploy only when a push changes these paths "
              "(e.g. [\"backend/\"], \"!docs/**\" excludes; [] = every push). health_path: the new version must "
              "answer 2xx/3xx here before traffic moves (\"\" = any answer on /). Takes effect on the next deploy.",
              "write", "owner",
              {**_SVC, "autodeploy": {"type": "boolean"}, "branch": {"type": "string"},
               "root_dir": {"type": "string", "description": "project folder inside the repo, e.g. backend; \"\" = repo root"},
               "node_version": {"type": "string", "enum": ["", "18", "20", "22", "24"], "description": "\"\" = from the project"},
               "volume": {"type": "string", "description": "disk mount folder, e.g. /data; \"\" = no disk"},
               "watch_paths": {"type": "array", "items": {"type": "string"}, "maxItems": 20},
               "health_path": {"type": "string", "description": "e.g. /health"},
               "public": {"type": ["boolean", "null"], "description": "serve as a site; null = by type"},
               "port": {"type": "integer", "minimum": 0, "maximum": 65535, "description": "0 = automatic"}},
              read_only=False),
]
MCP_SETTINGS = ("autodeploy", "branch", "root_dir", "node_version", "volume", "watch_paths", "health_path", "public", "port")
MCP_BY_NAME = {t["name"]: t for t in MCP_TOOLS}


class McpError(Exception):
    """A refusal the model should read (tool result with isError), not a protocol failure."""


def mcp_role(req: web.Request, app_name: str) -> str | None:
    """Through MCP a person reaches only services they made or were added to — staff too."""
    me = req[K_SESS].gh_id
    who = req.app[K_GROUPS].creators().get(app_name)
    if who and who[0] == me:
        return "owner"
    return req.app[K_PEOPLE].role_in(app_name, me)


async def _mcp_agent(req: web.Request, method: str, path: str, doc: dict | None = None, timeout: float = 120) -> Any:
    try:
        status, data = await _agent_call(req, method, "/v1/" + path, doc, timeout=timeout)
    except Exception:  # noqa: BLE001 — the agent may be restarting
        raise McpError("the server agent is not answering; try again in a minute")
    try:
        body = json.loads(data) if data else {}
    except ValueError:
        body = {}
    if status >= 400:
        raise McpError(str(body.get("error") or body.get("detail") or f"agent error {status}") if isinstance(body, dict)
                       else f"agent error {status}")
    return body


async def mcp_call(req: web.Request, scope: str, tool: dict, args: dict) -> Any:
    name = tool["name"]
    if not tokmod.allows(scope, tool["scope"]):
        raise McpError(f"this token's scope is '{scope}'; {name} needs '{tool['scope']}' (make a new token in Profil → MCP)")
    if name == "list_services":
        apps = (await _mcp_agent(req, "GET", "apps")).get("apps", [])
        places = {}
        for p in req.app[K_GROUPS].all():
            for e in p["envs"]:
                for a in e["apps"]:
                    places[a] = f"{p['name']} / {e['name']}"
        out = []
        for a in apps:
            role = mcp_role(req, a.get("name", ""))
            if role:
                out.append({"service": a["name"], "role": role, "state": (a.get("current") or {}).get("state") or a.get("state"),
                            "url": a.get("url"), "repo": a.get("repo"), "branch": a.get("branch"), "type": a.get("type"),
                            "project": places.get(a["name"])})
        return {"services": out}
    svc = str(args.get("service", ""))
    role = mcp_role(req, svc) if APP_NAME.match(svc) else None
    if role is None:
        raise McpError(f"no service '{svc}' that you own or were added to (see list_services)")
    if MEMBER_ROLES.index(role) < MEMBER_ROLES.index(tool["role"]):
        raise McpError(f"your role in '{svc}' is '{role}'; {name} needs '{tool['role']}'")
    hidden = env_blocked(req, svc)
    if name == "service_status":
        d = await _mcp_agent(req, "GET", f"apps/{svc}")
        keep = ("name", "repo", "branch", "type", "port", "mem_mb", "cpus", "public", "root_dir", "autodeploy", "url",
                "domains", "current", "local_edits", "site_mode", "node_version", "volume", "disk", "health_path",
                "watch_paths", "watch_skip")
        out = {k: d.get(k) for k in keep if k in d}
        out["deploys"] = [{k: x.get(k) for k in ("id", "state", "by", "started", "finished", "commit", "message", "error")
                           if k in x} for x in (d.get("deploys") or [])[:10]]
        out["variables"] = [] if hidden else [e.get("key") for e in d.get("env") or []]
        out["your_role"] = role
        return out
    if name == "service_logs":
        lines = max(10, min(1000, int(args.get("lines") or 200)))
        return await _mcp_agent(req, "GET", f"apps/{svc}/logs?{urlencode({'lines': lines, 'redact': '1'})}")
    if name == "deploy_log":
        did = str(args.get("deploy_id", ""))
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", did):
            raise McpError("deploy_id is not valid")
        d = await _mcp_agent(req, "GET", f"apps/{svc}/deploys/{did}?redact=1")
        return {"status": d.get("status"), "log": (d.get("text") or "")[-200_000:]}
    path = str(args.get("path", ""))
    if len(path) > 400 or "\x00" in path:
        raise McpError("path is not valid")
    if name == "list_files":
        return await _mcp_agent(req, "GET", f"apps/{svc}/files?{urlencode({'path': path})}")
    if name in ("read_file", "write_file") and SECRET_FILE.search(path):
        raise McpError("secret files (.env, .key, .pem) are not available over MCP")
    if name == "read_file":
        return await _mcp_agent(req, "GET", f"apps/{svc}/file?{urlencode({'path': path})}")
    if name == "write_file":
        content = args.get("content")
        if hidden or not isinstance(content, str) or len(content.encode()) > MCP_FILE_MAX:
            raise McpError("the owner keeps this service's secrets private" if hidden else "content: a string up to 1 MB")
        return await _mcp_agent(req, "POST", f"apps/{svc}/files", {"path": path, "content": content})
    if name == "deploy":
        return await _mcp_agent(req, "POST", f"apps/{svc}/deploy", {"local": bool(args.get("local"))}, timeout=300)
    if name == "control":
        op = str(args.get("op", ""))
        if op not in ("start", "stop", "restart"):
            raise McpError("op: start | stop | restart")
        return await _mcp_agent(req, "POST", f"apps/{svc}/control", {"op": op}, timeout=120)
    if name == "rollback":
        return await _mcp_agent(req, "POST", f"apps/{svc}/rollback", {"deploy_id": str(args.get("deploy_id", ""))}, timeout=300)
    if name == "set_variables":
        if hidden:
            raise McpError("the owner keeps this service's secrets private")
        new, drop = args.get("set") or {}, args.get("remove") or []
        if not isinstance(new, dict) or not isinstance(drop, list) or not (new or drop):
            raise McpError("give set (object) and/or remove (list of names)")
        keys = [e.get("key") for e in (await _mcp_agent(req, "GET", f"apps/{svc}")).get("env") or []]
        keep = [k for k in keys if k not in new and k not in drop]
        res = await _mcp_agent(req, "POST", f"apps/{svc}/env", {"env": {str(k): str(v) for k, v in new.items()}, "keep": keep})
        return {"variables": [e.get("key") for e in res.get("env") or []], "note": "takes effect on the next deploy"}
    if name == "update_settings":
        doc = {k: args[k] for k in MCP_SETTINGS if k in args}  # never resources: plans and quotas stay in the panel
        if not doc:
            raise McpError("give at least one setting: " + ", ".join(MCP_SETTINGS))
        if hidden and set(doc) & HIDDEN_SETTINGS:  # another branch or folder could print the variables at start
            raise McpError("the owner keeps this service's secrets private: branch and folder stay as they are")
        res = await _mcp_agent(req, "POST", f"apps/{svc}/settings", doc)
        return {"settings": {k: res.get(k) for k in MCP_SETTINGS}, "note": "takes effect on the next deploy (use deploy)"}
    raise McpError("unknown tool")


def _rpc(mid: Any, result: Any = None, error: tuple[int, str] | None = None) -> web.Response:
    doc: dict = {"jsonrpc": "2.0", "id": mid}
    if error:
        doc["error"] = {"code": error[0], "message": error[1]}
    else:
        doc["result"] = result
    return web.json_response(doc, headers={"Cache-Control": "no-store"})


def _mcp_unauthorized(code: str) -> web.Response:
    return web.json_response({"error": code}, status=401, headers={"WWW-Authenticate": 'Bearer realm="itc-host"'})


async def api_mcp(req: web.Request) -> web.StreamResponse:
    site: Site | None = req.get(K_SITE)
    origin = req.headers.get("Origin")
    if origin and (site is None or origin != site.origin):  # a web page must not drive it (DNS rebinding)
        return web.json_response({"error": "origin"}, status=403)
    if req.method != "POST":
        return web.Response(status=405, headers={"Allow": "POST"})
    ip = client_ip(req)
    auth = req.headers.get("Authorization", "")
    if not auth.startswith("Bearer "):
        return _mcp_unauthorized("token")
    tok = req.app[K_TOKENS].check(auth[7:].strip(), ip)
    role = role_of(req.app, tok["gh_id"]) if tok else None
    if not tok or role is None:
        if not req.app[K_LIMIT].allow("mcp-bad:" + ip):
            return web.json_response({"error": "rate"}, status=429)
        return _mcp_unauthorized("token")
    if not req.app[K_MCP_LIMIT].allow(f"mcp:{tok['id']}"):
        return web.json_response({"error": "rate"}, status=429, headers={"Retry-After": "30"})
    if (req.content_length or 0) > MCP_BODY:
        return web.json_response({"error": "too_big"}, status=413)
    person = req.app[K_PEOPLE].get(tok["gh_id"]) if role == "developer" else None
    staff = staff_of(req.app, tok["gh_id"]) if role == "admin" else None
    login = (person or {}).get("login") or next((a["login"] for a in req.app[K_PEOPLE].admins() if a["gh_id"] == tok["gh_id"]), "")
    req[K_SESS] = Session(tok["gh_id"], login or str(tok["gh_id"]), "", "", "", 0, 0)
    req[K_ROLE], req[K_LEVEL] = role, (staff[0] if staff else "")
    try:
        msg = json.loads(await req.read())
    except ValueError:
        return _rpc(None, error=(-32700, "parse error"))
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0" or not isinstance(msg.get("method"), str):
        return _rpc(None, error=(-32600, "invalid request"))
    method, mid, params = msg["method"], msg.get("id"), msg.get("params") or {}
    if "id" not in msg:  # a notification (initialized, cancelled …): nothing to answer
        return web.Response(status=202)
    if method == "initialize":
        want = str(params.get("protocolVersion", ""))
        return _rpc(mid, {
            "protocolVersion": want if want in MCP_VERSIONS else MCP_VERSIONS[0],
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": "itc-host", "title": "ITC-HOST", "version": "1.0"},
            "instructions": "ITC-HOST hosting panel. Start with list_services. Variable values are never readable; "
                            "logs show them as ••••••. Your token scope: " + tok["scope"] + ".",
        })
    if method == "ping":
        return _rpc(mid, {})
    if method == "tools/list":
        shown = [{k: v for k, v in t.items() if k not in ("scope", "role")} for t in MCP_TOOLS
                 if tokmod.allows(tok["scope"], t["scope"])]
        return _rpc(mid, {"tools": shown})
    if method == "tools/call":
        tool = MCP_BY_NAME.get(str(params.get("name", "")))
        args = params.get("arguments") or {}
        if tool is None or not isinstance(args, dict):
            return _rpc(mid, error=(-32602, "unknown tool"))
        target = str(args.get("service", ""))[:40]
        try:
            out = await mcp_call(req, tok["scope"], tool, args)
        except McpError as e:
            audit(req, "mcp." + tool["name"], target, f"{tok['name']}: {e}"[:300], ok=False)
            return _rpc(mid, {"content": [{"type": "text", "text": f"Error: {e}"}], "isError": True})
        if not tool["annotations"]["readOnlyHint"]:
            audit(req, "mcp." + tool["name"], target, tok["name"][:80])
        text = json.dumps(out, ensure_ascii=False, indent=1)
        return _rpc(mid, {"content": [{"type": "text", "text": text}], "structuredContent": out if isinstance(out, dict) else {"result": out},
                          "isError": False})
    return _rpc(mid, error=(-32601, "method not found"))


# ---- the panel side: make, list and revoke one's own tokens

async def api_mcp_tokens(req: web.Request) -> web.Response:
    return web.json_response({"tokens": req.app[K_TOKENS].of(req[K_SESS].gh_id), "scopes": list(tokmod.SCOPES),
                              "days": list(tokmod.DAYS), "url": req[K_SITE].origin + "/mcp"})


async def api_mcp_token_create(req: web.Request) -> web.Response:
    doc = await _json(req)
    name = clean_name(doc.get("name") or "Claude Code")
    try:
        days = int(doc.get("days") or 30)
    except (TypeError, ValueError):
        raise jerr(web.HTTPBadRequest, "days")
    if not name:
        raise jerr(web.HTTPBadRequest, "name")
    try:
        tid, token = req.app[K_TOKENS].create(req[K_SESS].gh_id, name, str(doc.get("scope", "read")), days)
    except ValueError as e:
        raise jerr(web.HTTPBadRequest if str(e) == "scope" else web.HTTPConflict, str(e))
    audit(req, "mcp.token_create", name, f"{doc.get('scope')}, {days} kun")
    resp = web.json_response({"id": tid, "token": token, "url": req[K_SITE].origin + "/mcp"})
    resp.headers["Cache-Control"] = "no-store"
    return resp


async def api_mcp_token_revoke(req: web.Request) -> web.Response:
    tid = int(req.match_info["tid"])
    if not req.app[K_TOKENS].revoke(req[K_SESS].gh_id, tid):
        raise jerr(web.HTTPNotFound, "token")
    audit(req, "mcp.token_revoke", str(tid))
    return web.json_response({"ok": True})


# ---------------------------------------------------------------- Guardian API proxy

async def api_agent(req: web.Request) -> web.Response:
    tail = req.match_info["tail"]
    if not all(c.isalnum() or c in "/-_." for c in tail) or ".." in tail:
        raise web.HTTPBadRequest(text='{"error":"path"}', content_type="application/json")
    dev = req[K_ROLE] != "admin"
    if dev:
        dev_check(req, tail)
    parts = tail.split("/")
    params = dict(req.query)
    params.pop("redact", None)
    hidden = len(parts) >= 2 and parts[0] == "apps" and env_blocked(req, parts[1])
    sub = "/".join(parts[2:])
    if hidden and ((req.method == "POST" and sub in HIDDEN_BLOCKED) or sub.startswith("env")
                   or (sub == "file" and SECRET_FILE.search(req.query.get("path", "")))):
        audit(req, "env.denied", parts[1], sub, ok=False)
        raise jerr(web.HTTPForbidden, "env_private")
    if hidden and (sub == "logs" or sub.startswith("deploys/")):
        params["redact"] = "1"  # the agent swaps every variable's value for ••••••
    if len(parts) == 3 and parts[0] == "databases" and parts[2] in ("credentials", "query", "attach"):
        _db_unlocked(req, await _db_owned(req, parts[1]))  # staff's raw route: the same lock as /api/me
    if tail == "docker/logs":  # raw container logs: the same rule for an app's container
        m = CONTAINER_APP.match(req.query.get("name", ""))
        if m and env_blocked(req, m.group(1)):
            params["redact"] = m.group(1)
    body = None
    if req.method == "POST":
        if (req.content_length or 0) > MAX_BODY:
            raise web.HTTPRequestEntityTooLarge(max_size=MAX_BODY, actual_size=req.content_length or 0)
        body = await req.read()
        if hidden and sub == "settings":
            try:
                touched = set(json.loads(body or b"{}"))
            except (ValueError, TypeError):
                touched = HIDDEN_SETTINGS
            if touched & HIDDEN_SETTINGS:
                audit(req, "env.denied", parts[1], "settings", ok=False)
                raise jerr(web.HTTPForbidden, "env_private")
        if dev and (tail == "apps" or tail.endswith("/settings")):
            body = dev_capped(req, body, creating=tail == "apps",
                              taken=await dev_taken(req, None if tail == "apps" else tail.split("/")[1]))
    url = "http://agent/v1/" + tail
    async with req.app[K_AGENT].request(
        req.method, url, params=params, data=body, headers={"Content-Type": "application/json"} if body else None
    ) as r:
        data = await r.read()
        status = r.status
    if req.method == "POST":
        detail = ""
        if body and len(body) < 300 and b"secret" not in body.lower() and not tail.endswith(("/env", "/files")):
            detail = body.decode(errors="replace")
        audit(req, "api." + tail.split("/")[-1], tail, detail, ok=status < 400)
        parts = tail.split("/")
        if len(parts) == 3 and parts[0] == "apps" and parts[2] == "delete" and status < 400:
            req.app[K_PEOPLE].forget_app(parts[1])
            req.app[K_GROUPS].forget_app(parts[1])
            req.app[K_CRON].forget_app(parts[1])
        if len(parts) == 3 and parts[0] == "databases" and parts[2] == "delete" and status < 400:
            req.app[K_GROUPS].forget_db(parts[1])
        if tail == "databases" and status < 400:  # a new database goes straight onto its project's board
            try:
                req.app[K_GROUPS].set_db_creator(str(json.loads(data)["name"]), req[K_SESS].gh_id, req[K_SESS].login)
                eid = json.loads(body).get("env")
                if eid is not None and req.app[K_GROUPS].env(int(eid)):
                    req.app[K_GROUPS].place_db(str(json.loads(data)["name"]), int(eid))
            except (ValueError, TypeError, KeyError, AttributeError):
                pass
        if tail == "apps" and status < 400:
            try:
                req.app[K_GROUPS].set_creator(str(json.loads(body)["name"]), req[K_SESS].gh_id, req[K_SESS].login)
            except (ValueError, TypeError, KeyError):
                pass
    if req.method == "GET" and status == 200 and tail.count("/") == 1 and tail.startswith("apps/"):  # one project
        try:
            doc = json.loads(data)
            name = tail.split("/")[1]
            if dev:  # say what they may do
                doc["my_role"] = req.app[K_PEOPLE].role_in(name, req[K_SESS].gh_id)
            doc["env_admin"] = {"hidden": hidden}
            if hidden:
                doc["env"] = []  # not even the names
            data = json.dumps(doc).encode()
        except (ValueError, TypeError, AttributeError):
            pass
    if not dev and tail == "apps" and req.method == "GET" and status == 200:
        data = mark_owners(req, data)
    if dev and tail == "apps" and status == 200:
        if req.method == "GET":
            data = only_shared(req, data)
        else:  # the developer's own new project
            req.app[K_PEOPLE].share(json.loads(body)["name"], req[K_SESS].gh_id, "owner")
    return web.Response(body=data, status=status, content_type="application/json")


async def dev_taken(req: web.Request, editing: str | None) -> tuple[int, float, int, float]:
    """RAM/CPU already given to the developer's own other projects, plus what `editing` has now."""
    mine = {n for n, r in req.app[K_PEOPLE].projects_of(req[K_SESS].gh_id).items() if r == "owner"}
    try:
        async with req.app[K_AGENT].get("http://agent/v1/apps") as r:
            apps = (await r.json()).get("apps", []) if r.status == 200 else []
    except Exception:  # noqa: BLE001  agent down: the request itself fails right after
        apps = []
    mem = cpu = cur_mem = cur_cpu = 0
    for a in apps:
        if a.get("name") not in mine:
            continue
        m, c = int(a.get("mem_mb") or 0), float(a.get("cpus") or 0)
        if a["name"] == editing:
            cur_mem, cur_cpu = m, c
        else:
            mem, cpu = mem + m, cpu + c
    # the databases they made share the same RAM
    made = {n for n, (gh, _) in req.app[K_GROUPS].db_creators().items() if gh == req[K_SESS].gh_id}
    if made:
        try:
            async with req.app[K_AGENT].get("http://agent/v1/databases") as r:
                dbs = (await r.json()).get("databases", []) if r.status == 200 else []
        except Exception:  # noqa: BLE001
            dbs = []
        mem += sum(int(d.get("mem_mb") or 0) for d in dbs if d.get("name") in made)
    return mem, cpu, cur_mem, cur_cpu


def mark_owners(req: web.Request, data: bytes) -> bytes:
    """Staff: whose each service is, so "Loyihalar" shows one's own and "Barcha loyihalar" everyone's.
    Services made before creators were recorded belong to their developer owner, else to the server owner."""
    known = {**req.app[K_PEOPLE].app_owners(), **req.app[K_GROUPS].creators()}
    me, owner_level = req[K_SESS].gh_id, req[K_LEVEL] == "owner"
    try:
        doc = json.loads(data)
        for a in doc.get("apps", []):
            who = known.get(a.get("name"))
            a["owner"] = {"gh_id": who[0], "login": who[1]} if who else {"gh_id": None, "login": None}
            a["mine"] = who[0] == me if who else owner_level
    except (ValueError, TypeError, AttributeError):
        return data
    return json.dumps(doc).encode()


def dev_capped(req: web.Request, body: bytes, creating: bool, taken=(0, 0.0, 0, 0.0)) -> bytes:
    """A developer's projects together never get more CPU/RAM than the developer's own share."""
    try:
        doc = json.loads(body or b"{}")
    except ValueError:
        raise jerr(web.HTTPBadRequest, "json")
    if not isinstance(doc, dict):
        raise jerr(web.HTTPBadRequest, "json")
    me = req.app[K_PEOPLE].get(req[K_SESS].gh_id) or {}
    mem_cap, cpu_cap = int(me.get("mem_mb") or 512), (me.get("cpu_pct") or 100) / 100
    if creating:
        if not APP_NAME.match(str(doc.get("name", ""))):
            raise jerr(web.HTTPBadRequest, "name")
        if sum(1 for r in req.app[K_PEOPLE].projects_of(req[K_SESS].gh_id).values() if r == "owner") >= DEV_MAX_APPS:
            raise jerr(web.HTTPForbidden, "too_many_projects")
    used_mem, used_cpu, cur_mem, cur_cpu = taken
    if creating and doc.get("mem_mb") is None and doc.get("cpus") is None:
        # no plan picked: Standart, or the biggest smaller one that still fits what is left
        fit = [p for p in PLANS.values() if p[0] <= 512 and used_mem + p[0] <= mem_cap and used_cpu + p[1] <= cpu_cap + 1e-9]
        doc["mem_mb"], doc["cpus"] = fit[-1] if fit else PLANS["mikro"]
    if "mem_mb" in doc or "cpus" in doc:
        # developers pick one of the standard plans, never an arbitrary size
        pair = (doc.get("mem_mb", cur_mem), doc.get("cpus", cur_cpu))
        try:
            pair = (int(pair[0]), float(pair[1]))
        except (TypeError, ValueError):
            raise jerr(web.HTTPBadRequest, "json")
        if pair not in PLANS.values():
            raise jerr(web.HTTPBadRequest, "plan")
        doc["mem_mb"], doc["cpus"] = pair
    try:
        # lowering a project is always fine; raising it must fit in what the other projects leave
        if doc.get("mem_mb") is not None and int(doc["mem_mb"]) > cur_mem and used_mem + int(doc["mem_mb"]) > mem_cap:
            raise jerr(web.HTTPForbidden, "over_quota_mem")
        if doc.get("cpus") is not None and float(doc["cpus"]) > cur_cpu and used_cpu + float(doc["cpus"]) > cpu_cap + 1e-9:
            raise jerr(web.HTTPForbidden, "over_quota_cpu")
    except (TypeError, ValueError):
        raise jerr(web.HTTPBadRequest, "json")
    return json.dumps(doc).encode()


def env_owner(req: web.Request, app_name: str) -> int | None:
    """Who owns a service's secrets: whoever created it (a developer or staff), else — for services
    from before creators were recorded — its developer owner. None: nobody to ask, staff decide."""
    who = req.app[K_GROUPS].creators().get(app_name) or req.app[K_PEOPLE].app_owners().get(app_name)
    return who[0] if who else None


def env_blocked(req: web.Request, app_name: str) -> bool:
    """A service's secrets — its variables, and everything that could print them: the service shell,
    scheduled commands and their output, .env files in the code, the webhook key — belong to the
    GitHub accounts on the project: its owner and the people they added (developers only reach
    projects they are on). Staff never get them for a service they did not create, by any path;
    a service with nobody recorded is the server owner's."""
    if req[K_ROLE] != "admin":
        return False
    owner = env_owner(req, app_name)
    if owner is None:
        return req.get(K_LEVEL) != "owner"
    return owner != req[K_SESS].gh_id


SECRET_FILE = re.compile(r"(^|/)\.env(\.[^/]*)?$|(^|/)[^/]*\.(pem|key)$")
# what someone kept out of a service's variables may not do either: each could read or print them
# (edit the code, query its SQLite, the webhook key, a deploy key, change the start command)
HIDDEN_BLOCKED = {"webhook/reveal", "files", "sqlite/query", "deploykey"}
HIDDEN_SETTINGS = {"repo", "branch", "type", "root_dir"}  # another repo could print the variables at start
CONTAINER_APP = re.compile(r"^mk-([a-z0-9][a-z0-9-]*)-[a-z0-9]{1,11}$")


def dev_check(req: web.Request, tail: str) -> None:
    """A developer reaches only their own projects and the ones the owner shared, and only some actions."""
    if tail == "apps" and req.method in ("GET", "POST"):
        return
    parts = tail.split("/", 2)
    if parts[0] != "apps" or len(parts) < 2:
        raise jerr(web.HTTPForbidden, "admin")
    sub = parts[2] if len(parts) > 2 else ""
    if sub.startswith("deploys/"):
        sub = "deploys/*"
    need = DEV_APP_ACTIONS.get((req.method, sub))
    have = req.app[K_PEOPLE].role_in(parts[1], req[K_SESS].gh_id)
    if need is None or have is None or MEMBER_ROLES.index(have) < MEMBER_ROLES.index(need):
        raise jerr(web.HTTPForbidden, "project")


def only_shared(req: web.Request, data: bytes) -> bytes:
    mine = req.app[K_PEOPLE].projects_of(req[K_SESS].gh_id)
    try:
        doc = json.loads(data)
        doc["apps"] = [{**a, "my_role": mine[a["name"]]} for a in doc.get("apps", []) if a.get("name") in mine]
    except (ValueError, TypeError, KeyError, AttributeError):
        return b'{"apps": []}'
    return json.dumps(doc).encode()


# ---------------------------------------------------------------- super admin: developers, sharing, audit

async def admin_users(req: web.Request) -> web.Response:
    online = set(req.app[K_PRESENCE].online())
    devs = req.app[K_PEOPLE].developers()
    for d in devs:
        d["online"] = d["gh_id"] in online
    return web.json_response({"developers": devs})


async def _json(req: web.Request) -> dict:
    try:
        doc = await req.json()
    except ValueError:
        raise jerr(web.HTTPBadRequest, "json")
    if not isinstance(doc, dict):
        raise jerr(web.HTTPBadRequest, "json")
    return doc


async def github_user(req: web.Request, login: str) -> dict:
    try:
        async with req.app[K_HTTP].get("https://api.github.com/users/" + login,
                                       headers={"Accept": "application/vnd.github+json"}) as r:
            status = r.status
            gh = await r.json() if status == 200 else {}
    except Exception:  # noqa: BLE001
        raise jerr(web.HTTPBadGateway, "github")
    if status == 404:
        raise jerr(web.HTTPNotFound, "github_user")
    if status != 200:
        raise jerr(web.HTTPBadGateway, "github")
    if not isinstance(gh.get("id"), int) or gh.get("type") != "User":
        raise jerr(web.HTTPBadRequest, "github_user")
    return gh


MAX_SUPERS = 5  # the owner + four super admins
MAX_STAFF_ADMINS = 30


def owner_only(req: web.Request) -> None:
    if req[K_SESS].gh_id not in req.app[K_CFG].allowed_ids:
        raise jerr(web.HTTPForbidden, "owner_only")


def may_manage(req: web.Request, level: str) -> None:
    """Only the owner touches super admins; the owner and super admins manage admins."""
    if level == "super":
        owner_only(req)
    elif req[K_LEVEL] not in ("owner", "super"):
        raise jerr(web.HTTPForbidden, "super_only")


def room_for(req: web.Request, level: str) -> None:
    cfg, people = req.app[K_CFG], req.app[K_PEOPLE]
    if level == "super" and len(cfg.allowed_ids) + len(people.admins("super")) >= MAX_SUPERS:
        raise jerr(web.HTTPConflict, "admins_full")
    if level == "admin" and len(people.admins("admin")) >= MAX_STAFF_ADMINS:
        raise jerr(web.HTTPConflict, "staff_full")


def wanted_level(doc: dict) -> str:
    level = doc.get("level", "admin")
    if level not in LEVELS:
        raise jerr(web.HTTPBadRequest, "level")
    return level


async def admin_admins(req: web.Request) -> web.Response:
    cfg, people = req.app[K_CFG], req.app[K_PEOPLE]
    if req[K_LEVEL] not in ("owner", "super"):
        raise jerr(web.HTTPForbidden, "super_only")
    online = set(req.app[K_PRESENCE].online())
    extra = people.admins()
    for a in extra:
        a["online"] = a["gh_id"] in online
    owner = req[K_LEVEL] == "owner"
    return web.json_response({"owner_ids": sorted(cfg.allowed_ids), "admins": extra, "max": MAX_SUPERS,
                              "perms": list(PERMS), "can_manage": owner, "can_manage_supers": owner,
                              "can_manage_admins": True})


async def admin_add_admin(req: web.Request) -> web.Response:
    cfg, people = req.app[K_CFG], req.app[K_PEOPLE]
    doc = await _json(req)
    level = wanted_level(doc)
    may_manage(req, level)
    room_for(req, level)
    login = str(doc.get("login", "")).strip().lstrip("@")
    if not GH_LOGIN.match(login):
        raise jerr(web.HTTPBadRequest, "login")
    gh = await github_user(req, login)
    if gh["id"] in cfg.allowed_ids or people.is_admin(gh["id"]):
        raise jerr(web.HTTPConflict, "already_admin")
    was_dev = people.is_developer(gh["id"])
    people.add_admin(gh["id"], str(gh["login"])[:64], str(gh.get("name") or gh["login"])[:80],
                     str(gh.get("avatar_url", ""))[:300], req[K_SESS].login, level, doc.get("perms"))
    req.app[K_SESSIONS].delete_user(gh["id"])  # re-login picks up the new role
    req.app[K_BOT].admins_changed()
    if was_dev:
        await devenv("lock", gh["id"])
    audit(req, "admin.add", "@" + str(gh["login"]), level)
    return web.json_response({"ok": True, "gh_id": gh["id"], "login": gh["login"]})


async def admin_update_admin(req: web.Request) -> web.Response:
    """Change an admin's perms, or (owner only) move someone between admin and super admin."""
    people = req.app[K_PEOPLE]
    gh_id = int(req.match_info["gh_id"])
    st = people.staff(gh_id)
    if st is None:
        raise jerr(web.HTTPNotFound, "user")
    doc = await _json(req)
    level = doc.get("level", st[0])
    if level not in LEVELS:
        raise jerr(web.HTTPBadRequest, "level")
    may_manage(req, st[0])
    may_manage(req, level)
    if level != st[0]:
        room_for(req, level)
    perms = doc.get("perms")
    people.set_admin(gh_id, level, clean_perms(perms) if perms is not None else None)
    req.app[K_BOT].admins_changed()
    audit(req, "admin.update", str(gh_id), json.dumps({"level": level, "perms": perms})[:300])
    return web.json_response({"ok": True})


async def admin_promote_user(req: web.Request) -> web.Response:
    """Turn an existing developer into an admin or super admin (no GitHub lookup: the row already has it)."""
    people = req.app[K_PEOPLE]
    doc = await _json(req) if req.can_read_body else {}
    level = wanted_level({"level": "super", **doc})
    may_manage(req, level)
    gh_id = int(req.match_info["gh_id"])
    d = people.get(gh_id)
    if d is None:
        raise jerr(web.HTTPNotFound, "user")
    room_for(req, level)
    people.add_admin(gh_id, d["login"], d["name"], d["avatar"], req[K_SESS].login, level, doc.get("perms"))
    req.app[K_SESSIONS].delete_user(gh_id)  # re-login picks up the new role
    req.app[K_BOT].admins_changed()
    await devenv("lock", gh_id)
    audit(req, "admin.promote", "@" + d["login"], level)
    return web.json_response({"ok": True})


async def admin_remove_admin(req: web.Request) -> web.Response:
    gh_id = int(req.match_info["gh_id"])
    st = req.app[K_PEOPLE].staff(gh_id)
    if st is None:
        raise jerr(web.HTTPNotFound, "user")
    may_manage(req, st[0])
    if not req.app[K_PEOPLE].remove_admin(gh_id):
        raise jerr(web.HTTPNotFound, "user")
    req.app[K_SESSIONS].delete_user(gh_id)
    req.app[K_BOT].links.unlink(gh_id=gh_id)
    req.app[K_BOT].admins_changed()
    audit(req, "admin.remove", str(gh_id))
    return web.json_response({"ok": True})


async def admin_add_user(req: web.Request) -> web.Response:
    doc = await _json(req)
    login = str(doc.get("login", "")).strip().lstrip("@")
    if not GH_LOGIN.match(login):
        raise jerr(web.HTTPBadRequest, "login")
    gh = await github_user(req, login)
    if gh["id"] in req.app[K_CFG].allowed_ids or req.app[K_PEOPLE].is_admin(gh["id"]):
        raise jerr(web.HTTPConflict, "owner")
    try:
        req.app[K_PEOPLE].add(gh["id"], str(gh["login"])[:64], str(gh.get("name") or gh["login"])[:80],
                              str(gh.get("avatar_url", ""))[:300], req[K_SESS].login, doc)
    except ValueError as e:
        raise jerr(web.HTTPBadRequest, "limit_" + str(e))
    audit(req, "dev.add", "@" + str(gh["login"]))
    return web.json_response({"ok": True, "gh_id": gh["id"], "login": gh["login"]})


async def admin_update_user(req: web.Request) -> web.Response:
    gh_id = int(req.match_info["gh_id"])
    doc = await _json(req)
    disabled = doc.get("disabled")
    try:
        found = req.app[K_PEOPLE].update(gh_id, doc, None if disabled is None else bool(disabled))
    except ValueError as e:
        raise jerr(web.HTTPBadRequest, "limit_" + str(e))
    if not found:
        raise jerr(web.HTTPNotFound, "user")
    if disabled:
        req.app[K_SESSIONS].delete_user(gh_id)
        await devenv("lock", gh_id)
    audit(req, "dev.update", str(gh_id), json.dumps(doc)[:300])
    return web.json_response({"ok": True})


async def admin_delete_user(req: web.Request) -> web.Response:
    gh_id = int(req.match_info["gh_id"])
    if not req.app[K_PEOPLE].remove(gh_id):
        raise jerr(web.HTTPNotFound, "user")
    req.app[K_SESSIONS].delete_user(gh_id)
    req.app[K_BOT].links.unlink(gh_id=gh_id)
    req.app[K_BOT].admins_changed()
    await devenv("lock", gh_id)
    audit(req, "dev.remove", str(gh_id))
    return web.json_response({"ok": True})


# ---------------------------------------------------------------- devices (a developer's own computers)

AGENT_SCRIPTS = {"agent.py": ("device_agent.py", "text/x-python"), "agent.ps1": ("device_agent.ps1", "text/plain")}


async def api_me_devices(req: web.Request) -> web.Response:
    return web.json_response({"devices": req.app[K_DEVICES].mine(req[K_SESS].gh_id), "max": devmod.MAX_PER_USER})


async def api_me_devices_create(req: web.Request) -> web.Response:
    """Pick the OS, get the install command's token at once; the device stays pending until it calls in."""
    doc = await _json(req)
    s: Session = req[K_SESS]
    try:
        rid, token = req.app[K_DEVICES].add(s.gh_id, s.login, s.name, s.avatar,
                                            str(doc.get("label", "")), str(doc.get("os", "")))
    except ValueError as e:
        raise jerr(web.HTTPConflict if str(e) == "too_many" else web.HTTPBadRequest, str(e))
    audit(req, "device.add", str(rid), str(doc.get("label", ""))[:200])
    resp = web.json_response({"ok": True, "id": rid, "token": token})
    resp.headers["Cache-Control"] = "no-store"
    return resp


async def api_me_device_token(req: web.Request) -> web.Response:
    """A fresh pairing token for one's own device (the old one dies; the machine binding stays)."""
    req_id = int(req.match_info["id"])
    token = req.app[K_DEVICES].issue_token(req_id, req[K_SESS].gh_id)
    if token is None:
        raise jerr(web.HTTPNotFound, "device")
    audit(req, "device.token", str(req_id))
    resp = web.json_response({"ok": True, "token": token})
    resp.headers["Cache-Control"] = "no-store"
    return resp


async def api_me_device_delete(req: web.Request) -> web.Response:
    req_id = int(req.match_info["id"])
    if not req.app[K_DEVICES].delete(req_id, req[K_SESS].gh_id):
        raise jerr(web.HTTPNotFound, "device")
    audit(req, "device.delete", str(req_id))
    return web.json_response({"ok": True})


async def admin_devices(req: web.Request) -> web.Response:
    return web.json_response({"devices": req.app[K_DEVICES].all()})


async def admin_device_delete(req: web.Request) -> web.Response:
    req_id = int(req.match_info["id"])
    if not req.app[K_DEVICES].delete(req_id):
        raise jerr(web.HTTPNotFound, "device")
    audit(req, "device.delete", str(req_id))
    return web.json_response({"ok": True})


async def api_me_device_retry_docker(req: web.Request) -> web.Response:
    """Queues the one fixed command the agent understands: have another go at installing Docker."""
    req_id = int(req.match_info["id"])
    if not req.app[K_DEVICES].queue_command(req_id, req[K_SESS].gh_id, "docker.install"):
        raise jerr(web.HTTPNotFound, "device")
    audit(req, "device.retry_docker", str(req_id))
    return web.json_response({"ok": True})


# Faza 3.3: a repo/branch to run on the owner's own device. Validated the same shape as the
# server's paas/engine.py (not imported from there — this never touches the shared deploy engine,
# only the device's own agent, which clones the repo itself).
DEVICE_REPO_RE = re.compile(r"^(https://(github\.com|gitlab\.com|codeberg\.org)/|git@(github\.com|gitlab\.com|codeberg\.org):)"
                            r"[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}?(\.git)?$")
DEVICE_BRANCH_RE = re.compile(r"^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,100}$")


async def api_me_device_deploy(req: web.Request) -> web.Response:
    """Queues a deploy of one of the owner's own repos onto their own device. The device agent
    clones/builds/runs it itself (device_agent.py/.ps1) — nothing here touches the shared engine."""
    req_id = int(req.match_info["id"])
    body = await _json(req)
    repo, branch = str(body.get("repo", "")), str(body.get("branch") or "main")
    if not DEVICE_REPO_RE.match(repo) or not DEVICE_BRANCH_RE.match(branch):
        raise jerr(web.HTTPBadRequest, "repo")
    if not req.app[K_DEVICES].queue_command(req_id, req[K_SESS].gh_id, "project.deploy", {"repo": repo, "branch": branch}):
        raise jerr(web.HTTPNotFound, "device")
    audit(req, "device.deploy", str(req_id), repo)
    return web.json_response({"ok": True})


async def api_device_heartbeat(req: web.Request) -> web.Response:
    """The agent on someone's own computer calling in: bearer-token auth, set by the `security` middleware.
    The reply can carry one pending command (see devices.CMDS) — this is the only channel the server
    has to tell the agent to do anything, and it is a fixed, tiny menu, never a free-form command."""
    doc = await _json(req)
    dev = req[K_DEVICE]
    metrics = doc.get("metrics")
    err = req.app[K_DEVICES].heartbeat(dev["id"], str(doc.get("machine_id", "")), str(doc.get("hostname", ""))[:120],
                                       str(doc.get("os", ""))[:40], metrics if isinstance(metrics, dict) else {})
    if err:
        raise jerr(web.HTTPConflict if err == "other_device" else web.HTTPBadRequest, err)
    return web.json_response({"ok": True, "cmd": req.app[K_DEVICES].take_command(dev["id"])})


async def device_agent_script(req: web.Request) -> web.Response:
    """The agent script itself, so the install command needs nothing but this panel's address."""
    fname, ctype = AGENT_SCRIPTS[req.match_info["name"]]
    body = (Path(__file__).resolve().parent.parent / fname).read_text(encoding="utf-8")
    return web.Response(text=body, content_type=ctype, headers={"Cache-Control": "no-cache"})


# ---------------------------------------------------------------- developer environment (itc-devenv, root)

async def devenv(cmd: str, gh_id: int) -> str | None:
    """Run one itc-devenv verb through its sudoers rule; None when it is not installed or failed."""
    if not Path(DEVENV).exists():
        return None
    try:
        proc = await asyncio.create_subprocess_exec(
            "sudo", "-n", DEVENV, cmd, str(int(gh_id)),
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
        out, _ = await asyncio.wait_for(proc.communicate(), 60)
    except (OSError, asyncio.TimeoutError):
        return None
    return out.decode().strip() if proc.returncode == 0 else None


_usage_cache: dict[int, tuple[float, int | None]] = {}


async def api_me_usage(req: web.Request) -> web.Response:
    """Developer's disk use vs. limit (cached a minute: du walks the whole home)."""
    s: Session = req[K_SESS]
    if req[K_ROLE] != "developer":
        return web.json_response({"used": None, "limit": None})
    me = req.app[K_PEOPLE].get(s.gh_id) or {}
    t, used = _usage_cache.get(s.gh_id, (0.0, None))
    if time.monotonic() - t > 60:
        out = await devenv("usage", s.gh_id)
        used = int(out) if out and out.isdigit() else None
        _usage_cache[s.gh_id] = (time.monotonic(), used)
    limit = int(me.get("disk_gb") or 0) * 1024 ** 3
    owned = sum(1 for r in me.get("projects", {}).values() if r == "owner")
    return web.json_response({"used": used, "limit": limit, "ready": Path(DEVENV).exists(),
                              "projects_owned": owned, "projects_max": DEV_MAX_APPS})


async def _agent_get(req: web.Request, path: str) -> dict:
    async with req.app[K_AGENT].get("http://agent" + path) as r:
        if r.status >= 400:
            raise jerr(web.HTTPBadGateway, "agent")
        return await r.json()


async def api_me_server(req: web.Request) -> web.Response:
    """The server a developer's services run on: size and load only, never checks, IPs or other people's data."""
    st = await _agent_get(req, "/v1/status")
    m = st.get("metrics") or {}
    checks = st.get("checks") or []
    worst = "crit" if any(c.get("severity") == "crit" for c in checks) else \
        "warn" if any(c.get("severity") == "warn" for c in checks) else "ok"
    keep = ("cpu", "mem", "disk", "cores", "mem_total", "mem_used", "mem_installed", "load1")
    return web.json_response({"hostname": st.get("hostname", ""), "os": st.get("os", ""), "uptime": st.get("uptime", 0),
                              "health": worst, "metrics": {k: m.get(k) for k in keep}})


DB_NAME = re.compile(r"^[a-z][a-z0-9-]{1,30}[a-z0-9]$")
DB_MEM = sorted({m for m, _ in PLANS.values()})  # a developer's database takes one of the plan sizes


def _db_manager(req: web.Request) -> bool:
    """Staff who manage projects see and run every database."""
    st = staff_of(req.app, req[K_SESS].gh_id) if req[K_ROLE] == "admin" else None
    return bool(st and (st[0] in ("owner", "super") or "projects" in st[1]))


def _my_envs(req: web.Request) -> set[int]:
    me = req[K_SESS].gh_id
    return {e["id"] for p in req.app[K_GROUPS].all() if p["created_by"] == me for e in p["envs"]}


def _db_mine(req: web.Request, d: dict, creators: dict, envs: set[int]) -> str | None:
    """How the caller relates to a database: "owner" (made it, it sits in their project, or it feeds
    a service they own), "view" (feeds a service shared with them), None (not theirs)."""
    me = req[K_SESS].gh_id
    roles = req.app[K_PEOPLE].projects_of(me)
    attached = d.get("attached") or []
    if creators.get(d["name"], (None,))[0] == me or req.app[K_GROUPS].db_env(d["name"]) in envs \
            or any(roles.get(a) == "owner" for a in attached):
        return "owner"
    if any(a in roles for a in attached):
        return "view"
    return None


def db_locked(req: web.Request, d: dict, creators: dict) -> bool:
    """A database's password follows its services' variables (DATABASE_URL sits there): locked when a
    service it feeds keeps the caller out, or when someone else made it and it feeds nothing."""
    attached = d.get("attached") or []
    who = creators.get(d["name"])
    if who and who[0] == req[K_SESS].gh_id:
        return False
    if any(env_blocked(req, a) for a in attached):
        return True
    return bool(who) and not attached


async def _dbs_seen(req: web.Request) -> list[dict]:
    """Databases the caller may see, each with "my_role" and who made it."""
    doc = await _agent_get(req, "/v1/databases")
    groups = req.app[K_GROUPS]
    creators, envs, boss = groups.db_creators(), _my_envs(req), _db_manager(req)
    out = []
    for d in doc.get("databases") or []:
        role = "owner" if boss else _db_mine(req, d, creators, envs)
        if role:
            who = creators.get(d["name"])
            out.append({**d, "my_role": role, "owner_login": who[1] if who else d.get("created_by"),
                        "env": groups.db_env(d["name"]), "locked": db_locked(req, d, creators)})
    return out


async def _db_owned(req: web.Request, name: str) -> dict:
    if not DB_NAME.match(name):
        raise jerr(web.HTTPBadRequest, "name")
    for d in await _dbs_seen(req):
        if d["name"] == name:
            if d["my_role"] != "owner":
                raise jerr(web.HTTPForbidden, "db")
            return d
    raise jerr(web.HTTPNotFound, "db")


async def _agent_call(req: web.Request, method: str, path: str, doc: dict | None = None,
                      timeout: float = 120) -> tuple[int, bytes]:
    body = json.dumps(doc).encode() if doc is not None else None
    async with req.app[K_AGENT].request(method, "http://agent" + path, data=body,
                                       headers={"Content-Type": "application/json"} if body else None,
                                       timeout=ClientTimeout(total=timeout)) as r:
        return r.status, await r.read()


def _agent_reply(status: int, data: bytes) -> web.Response:
    return web.Response(body=data, status=status, content_type="application/json")


async def api_me_databases(req: web.Request) -> web.Response:
    """The caller's databases: ones they made, ones on their projects' boards, ones feeding their services."""
    return web.json_response({"databases": await _dbs_seen(req)})


async def api_me_db_create(req: web.Request) -> web.Response:
    """A developer makes a database on their own project's board; its RAM comes out of their share."""
    doc = await _json(req)
    name, kind = str(doc.get("name", "")), str(doc.get("kind", ""))
    if not DB_NAME.match(name):
        raise jerr(web.HTTPBadRequest, "name")
    if kind not in ("postgres", "redis"):
        raise jerr(web.HTTPBadRequest, "kind")
    try:
        mem = int(doc.get("mem_mb") or (128 if kind == "redis" else 256))
    except (TypeError, ValueError):
        raise jerr(web.HTTPBadRequest, "mem_mb")
    eid = doc.get("env")
    if eid is not None:
        try:
            eid = int(eid)
        except (TypeError, ValueError):
            raise jerr(web.HTTPBadRequest, "env")
        if not req.app[K_GROUPS].env(eid):
            raise jerr(web.HTTPNotFound, "env")
    if req[K_ROLE] != "admin":
        if mem not in DB_MEM:
            raise jerr(web.HTTPBadRequest, "plan")
        if eid is not None and eid not in _my_envs(req):
            raise jerr(web.HTTPForbidden, "project")
        me = req.app[K_PEOPLE].get(req[K_SESS].gh_id) or {}
        if (await dev_taken(req, None))[0] + mem > int(me.get("mem_mb") or 512):
            raise jerr(web.HTTPForbidden, "over_quota_mem")
    elif not _db_manager(req):
        raise jerr(web.HTTPForbidden, "projects")
    status, data = await _agent_call(req, "POST", "/v1/databases", {"name": name, "kind": kind, "mem_mb": mem}, timeout=420)
    audit(req, "db.create", name, f"{kind}, {mem} MB", ok=status < 400)
    if status < 400:
        s: Session = req[K_SESS]
        req.app[K_GROUPS].set_db_creator(name, s.gh_id, s.login)
        if eid is not None:
            req.app[K_GROUPS].place_db(name, eid)
    return _agent_reply(status, data)


def _db_unlocked(req: web.Request, d: dict) -> None:
    if d.get("locked"):
        audit(req, "env.denied", d["name"], "db", ok=False)
        raise jerr(web.HTTPForbidden, "env_private")


async def api_me_db_credentials(req: web.Request) -> web.Response:
    name = req.match_info["name"]
    _db_unlocked(req, await _db_owned(req, name))
    status, data = await _agent_call(req, "GET", f"/v1/databases/{name}/credentials")
    audit(req, "db.credentials", name, ok=status < 400)
    resp = _agent_reply(status, data)
    resp.headers["Cache-Control"] = "no-store"
    return resp


async def api_me_db_query(req: web.Request) -> web.Response:
    name = req.match_info["name"]
    _db_unlocked(req, await _db_owned(req, name))
    text = str((await _json(req)).get("text", ""))
    status, data = await _agent_call(req, "POST", f"/v1/databases/{name}/query", {"text": text}, timeout=90)
    audit(req, "db.query", name, text[:200], ok=status < 400)
    return _agent_reply(status, data)


async def api_me_db_attach(req: web.Request) -> web.Response:
    """Connect a database to a service: DATABASE_URL / REDIS_URL lands in the service's env."""
    name = req.match_info["name"]
    _db_unlocked(req, await _db_owned(req, name))  # else: attach to your own service, read its env
    doc = await _json(req)
    app_name = str(doc.get("app", ""))
    if not APP_NAME.match(app_name):
        raise jerr(web.HTTPBadRequest, "app")
    if req[K_ROLE] != "admin" and req.app[K_PEOPLE].role_in(app_name, req[K_SESS].gh_id) != "owner":
        raise jerr(web.HTTPForbidden, "project")
    status, data = await _agent_call(req, "POST", f"/v1/databases/{name}/attach", {"app": app_name, "var": doc.get("var") or None})
    audit(req, "db.attach", name, app_name, ok=status < 400)
    return _agent_reply(status, data)


async def api_me_db_delete(req: web.Request) -> web.Response:
    name = req.match_info["name"]
    await _db_owned(req, name)
    doc = await _json(req)
    if str(doc.get("confirm", "")) != name:
        raise jerr(web.HTTPBadRequest, "confirm")
    status, data = await _agent_call(req, "POST", f"/v1/databases/{name}/delete",
                                     {"confirm": name, "drop_data": bool(doc.get("drop_data"))}, timeout=320)
    audit(req, "db.delete", name, "data too" if doc.get("drop_data") else "", ok=status < 400)
    if status < 400:
        req.app[K_GROUPS].forget_db(name)
    return _agent_reply(status, data)


async def api_me_members(req: web.Request) -> web.Response:
    """Who else works on each of the caller's services."""
    people = req.app[K_PEOPLE]
    mine = people.projects_of(req[K_SESS].gh_id)
    return web.json_response({"projects": [{"app": a, "my_role": r, "members": people.members_of(a)} for a, r in mine.items()]})


async def admin_share(req: web.Request) -> web.Response:
    doc = await _json(req)
    app_name, role = str(doc.get("app", "")), str(doc.get("role", ""))
    try:
        gh_id = int(doc.get("gh_id"))
    except (TypeError, ValueError):
        raise jerr(web.HTTPBadRequest, "gh_id")
    if not APP_NAME.match(app_name):
        raise jerr(web.HTTPBadRequest, "app")
    people = req.app[K_PEOPLE]
    if role == "none":
        people.unshare(app_name, gh_id)
    elif role in MEMBER_ROLES and people.is_developer(gh_id):
        people.share(app_name, gh_id, role)
    else:
        raise jerr(web.HTTPBadRequest, "role")
    audit(req, "project.share", app_name, f"{gh_id}={role}")
    return web.json_response({"ok": True, "members": people.members_of(app_name)})


async def admin_members(req: web.Request) -> web.Response:
    app_name = req.query.get("app", "")
    if not APP_NAME.match(app_name):
        raise jerr(web.HTTPBadRequest, "app")
    return web.json_response({"members": req.app[K_PEOPLE].members_of(app_name)})


async def admin_audit(req: web.Request) -> web.Response:
    try:
        n = int(req.query.get("n", "200"))
    except ValueError:
        n = 200
    return web.json_response({"audit": req.app[K_PEOPLE].audit(n, req.query.get("login", "")[:64])})


# ---------------------------------------------------------------- projects (groups of services)

def _project_view(req: web.Request, p: dict) -> dict | None:
    """Admins see every project. A developer sees their own projects, and others' only where a
    service is shared with them — and then only those services. None = not visible."""
    if req[K_ROLE] == "admin":
        return {**p, "can_manage": True}
    gh_id = req[K_SESS].gh_id
    mine = req.app[K_PEOPLE].projects_of(gh_id)
    envs = [{**e, "apps": [a for a in e["apps"] if a in mine]} for e in p["envs"]]
    own = p["created_by"] == gh_id
    if not own and not any(e["apps"] for e in envs):
        return None
    return {**p, "envs": envs, "can_manage": own}


def _project(req: web.Request, manage: bool = False) -> dict:
    p = req.app[K_GROUPS].get(int(req.match_info["pid"]))
    view = _project_view(req, p) if p else None
    if not view:
        raise jerr(web.HTTPNotFound, "project")
    if manage and not view["can_manage"]:
        raise jerr(web.HTTPForbidden, "project")
    return view


def _name(doc: dict, key: str = "name", default: str | None = None) -> str:
    name = clean_name(doc.get(key) or default)
    if not name:
        raise jerr(web.HTTPBadRequest, key)
    return name


async def projects_list(req: web.Request) -> web.Response:
    """Staff see their own projects; ?scope=all (owner and super admins) shows everyone's."""
    groups = req.app[K_GROUPS].all()
    if req[K_ROLE] == "admin":
        if req.query.get("scope") == "all":
            if req[K_LEVEL] not in ("owner", "super"):
                raise jerr(web.HTTPForbidden, "super")
        else:
            groups = [p for p in groups if p["created_by"] == req[K_SESS].gh_id]
    views = (_project_view(req, p) for p in groups)
    return web.json_response({"projects": [v for v in views if v]})


async def projects_create(req: web.Request) -> web.Response:
    doc = await _json(req)
    name, env = _name(doc), _name(doc, "env", "Production")
    s: Session = req[K_SESS]
    if req[K_ROLE] != "admin" and req.app[K_GROUPS].created_by(s.gh_id) >= DEV_MAX_GROUPS:
        raise jerr(web.HTTPForbidden, "too_many_groups")
    pid = req.app[K_GROUPS].create(name, env, s.gh_id, s.login)
    audit(req, "project.create", name, env)
    return web.json_response({"ok": True, "project": _project_view(req, req.app[K_GROUPS].get(pid))})


async def project_get(req: web.Request) -> web.Response:
    return web.json_response(_project(req))


async def project_where(req: web.Request) -> web.Response:
    """Which project a service sits in, for whoever may see it — staff looking at someone else's
    service included (their own project list would not have it). "mine": the caller made it."""
    app_name = req.query.get("app", "")
    if not APP_NAME.match(app_name):
        raise jerr(web.HTTPBadRequest, "app")
    groups = req.app[K_GROUPS]
    eid = groups.app_env(app_name)
    found = groups.env(eid) if eid is not None else None
    p = groups.get(found[0]) if found else None
    view = _project_view(req, p) if p else None
    who = groups.creators().get(app_name)
    return web.json_response({"project": view["id"] if view else None, "env": eid if view else None,
                              "mine": bool(who and who[0] == req[K_SESS].gh_id), "creator": who[1] if who else None})


DEVICE_TARGET_RE = re.compile(r"^device:(\d+)$")


async def api_me_app_target(req: web.Request) -> web.Response:
    """Faza 3.1: where the owner wants this service to run. A recorded choice only — nothing reads
    it yet outside this page, so it can't change how or where any service actually deploys."""
    return web.json_response({"target": req.app[K_GROUPS].target(req.match_info["app"])})


async def api_me_app_target_set(req: web.Request) -> web.Response:
    app_name = req.match_info["app"]
    owner = req.app[K_GROUPS].creators().get(app_name)
    if not owner or owner[0] != req[K_SESS].gh_id:
        raise jerr(web.HTTPForbidden, "not_owner")
    target = str((await _json(req)).get("target", ""))
    if target != "server":
        m = DEVICE_TARGET_RE.match(target)
        dev = req.app[K_DEVICES].get(int(m.group(1))) if m else None
        if not dev or dev["gh_id"] != req[K_SESS].gh_id or dev["status"] != "connected":
            raise jerr(web.HTTPBadRequest, "target")
    req.app[K_GROUPS].set_target(app_name, target)
    audit(req, "app.target", app_name, target)
    return web.json_response({"ok": True})


async def project_rename(req: web.Request) -> web.Response:
    p = _project(req, manage=True)
    name = _name(await _json(req))
    req.app[K_GROUPS].rename(p["id"], name)
    audit(req, "project.rename", p["name"], name)
    return web.json_response({"ok": True})


async def project_delete(req: web.Request) -> web.Response:
    p = _project(req, manage=True)
    req.app[K_GROUPS].delete(p["id"])
    audit(req, "project.delete", p["name"])
    return web.json_response({"ok": True})


async def project_env_add(req: web.Request) -> web.Response:
    p = _project(req, manage=True)
    name = _name(await _json(req))
    eid = req.app[K_GROUPS].add_env(p["id"], name)
    if eid is None:
        raise jerr(web.HTTPBadRequest, "too_many_envs")
    audit(req, "project.env.add", p["name"], name)
    return web.json_response({"ok": True, "id": eid})


def _env_of(req: web.Request, p: dict) -> dict:
    eid = int(req.match_info["eid"])
    env = next((e for e in p["envs"] if e["id"] == eid), None)
    if not env:
        raise jerr(web.HTTPNotFound, "env")
    return env


async def project_env_rename(req: web.Request) -> web.Response:
    p = _project(req, manage=True)
    env, name = _env_of(req, p), _name(await _json(req))
    req.app[K_GROUPS].rename_env(env["id"], name)
    audit(req, "project.env.rename", p["name"], f"{env['name']} -> {name}")
    return web.json_response({"ok": True})


async def project_env_delete(req: web.Request) -> web.Response:
    p = _project(req, manage=True)
    env = _env_of(req, p)
    if not req.app[K_GROUPS].delete_env(env["id"]):
        raise jerr(web.HTTPBadRequest, "last_env")
    audit(req, "project.env.delete", p["name"], env["name"])
    return web.json_response({"ok": True})


async def projects_place(req: web.Request) -> web.Response:
    """Move a service into an environment (env = id) or out of every project (env = null).
    A developer moves only services they own, and only into their own projects.
    {"db": name, "env": id} places a managed database instead (staff only, like the databases themselves)."""
    doc = await _json(req)
    s: Session = req[K_SESS]
    dev = req[K_ROLE] != "admin"
    is_db = "db" in doc
    app_name = str(doc.get("db" if is_db else "app", ""))
    if not APP_NAME.match(app_name):
        raise jerr(web.HTTPBadRequest, "db" if is_db else "app")
    if dev and (is_db or req.app[K_PEOPLE].role_in(app_name, s.gh_id) != "owner"):
        raise jerr(web.HTTPForbidden, "project")
    groups = req.app[K_GROUPS]
    eid = doc.get("env")
    target = "—"
    who = None if is_db else groups.creators().get(app_name)
    others = who is not None and who[0] != s.gh_id  # someone else's service: it stays in its owner's projects
    if not dev and others and req[K_LEVEL] not in ("owner", "super"):
        raise jerr(web.HTTPForbidden, "project")
    if eid is not None:
        try:
            found = groups.env(int(eid))
        except (TypeError, ValueError):
            found = None
        p = groups.get(found[0]) if found else None
        if not p or (dev and p["created_by"] != s.gh_id):
            raise jerr(web.HTTPNotFound, "env")
        if others and p["created_by"] != who[0]:
            raise jerr(web.HTTPForbidden, "project")
        eid, target = int(eid), f"{p['name']} / {found[1]}"
    (groups.place_db if is_db else groups.place)(app_name, eid)
    audit(req, "project.place", ("db:" if is_db else "") + app_name, target)
    return web.json_response({"ok": True})


# ---------------------------------------------------------------- journal logs

# journalctl -p N alone means "N and more important", so every level is an explicit range
PRIORITY = {"error": "0..3", "warn": "4..4", "info": "5..7"}


async def api_logs(req: web.Request) -> web.Response:
    args = ["journalctl", "--no-pager", "-o", "json", "-n", str(min(int(req.query.get("n", "200") or 200), 1000))]
    lvl = req.query.get("level", "")
    if lvl in PRIORITY:
        args += ["-p", PRIORITY[lvl]]
    unit = req.query.get("unit", "")
    if unit:
        if not all(c.isalnum() or c in "@._-" for c in unit) or len(unit) > 120:
            raise web.HTTPBadRequest(text='{"error":"unit"}', content_type="application/json")
        args += ["-u", unit]
    q = req.query.get("q", "")
    if q:
        args += ["--grep", q[:100], "--case-sensitive=false"]
    proc = await asyncio.create_subprocess_exec(*args, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
    out, _ = await asyncio.wait_for(proc.communicate(), 15)
    rows = []
    for line in out.decode(errors="replace").splitlines():
        try:
            e = json.loads(line)
        except ValueError:
            continue
        msg = e.get("MESSAGE")
        if isinstance(msg, list):
            msg = bytes(msg).decode(errors="replace")
        rows.append({
            "ts": int(e.get("__REALTIME_TIMESTAMP", "0")) // 1_000_000,
            "pri": int(e.get("PRIORITY", "6")),
            "src": e.get("SYSLOG_IDENTIFIER") or e.get("_SYSTEMD_UNIT") or "kernel",
            "unit": e.get("_SYSTEMD_UNIT", ""),
            "msg": str(msg or "")[:2000],
        })
    rows.reverse()
    return web.json_response({"logs": rows})


# ---------------------------------------------------------------- files (read-only)

async def api_fs_list(req: web.Request) -> web.Response:
    cfg = req.app[K_CFG]
    raw = req.query.get("path") or str(cfg.fs_roots[0] if cfg.fs_roots else "/")
    p = resolve_inside(cfg.fs_roots, raw)
    if p is None or not p.is_dir():
        raise web.HTTPForbidden(text='{"error":"path"}', content_type="application/json")
    items = []
    try:
        entries = sorted(p.iterdir(), key=lambda x: (not x.is_dir(), x.name.lower()))[:2000]
    except PermissionError:
        raise web.HTTPForbidden(text='{"error":"permission"}', content_type="application/json")
    for e in entries:
        try:
            st = e.lstat()
        except OSError:
            continue
        items.append({
            "name": e.name, "dir": stat.S_ISDIR(st.st_mode), "link": stat.S_ISLNK(st.st_mode),
            "size": st.st_size, "mtime": int(st.st_mtime), "mode": stat.filemode(st.st_mode),
        })
    return web.json_response({"path": str(p), "roots": [str(r) for r in cfg.fs_roots], "items": items})


async def api_fs_read(req: web.Request) -> web.Response:
    cfg = req.app[K_CFG]
    p = resolve_inside(cfg.fs_roots, req.query.get("path", ""))
    if p is None or not p.is_file():
        raise web.HTTPForbidden(text='{"error":"path"}', content_type="application/json")
    size = p.stat().st_size
    if size > MAX_READ:
        return web.json_response({"path": str(p), "size": size, "text": None, "reason": "too_big"})
    try:
        data = p.read_bytes()
    except PermissionError:
        raise web.HTTPForbidden(text='{"error":"permission"}', content_type="application/json")
    if b"\x00" in data[:8192]:
        return web.json_response({"path": str(p), "size": size, "text": None, "reason": "binary"})
    return web.json_response({"path": str(p), "size": size, "text": data.decode(errors="replace")})


# ---------------------------------------------------------------- terminal

async def api_terminal(req: web.Request) -> web.WebSocketResponse:
    s: Session = req[K_SESS]
    argv = None
    if req[K_ROLE] != "admin":
        # a developer's shell is their own Linux user, in their own CPU/RAM slice — never the owner's
        me = req.app[K_PEOPLE].get(s.gh_id)
        if not me or not Path(DEVENV).exists():
            raise jerr(web.HTTPServiceUnavailable, "devenv")
        argv = ["sudo", "-n", DEVENV, "shell", str(s.gh_id), str(int(me["cpu_pct"])), str(int(me["mem_mb"]))]
    ws = web.WebSocketResponse(heartbeat=25, max_msg_size=65536)
    await ws.prepare(req)
    audit(req, "terminal.open", "dev" + str(s.gh_id) if argv else "owner")
    await run_terminal(ws, s.login, argv)
    return ws


async def api_app_terminal(req: web.Request) -> web.WebSocketResponse:
    """Shell inside the project's running container — for its owner/deployers and admins."""
    name = req.match_info["name"]
    s: Session = req[K_SESS]
    if req[K_ROLE] != "admin" and req.app[K_PEOPLE].role_in(name, s.gh_id) not in ("deploy", "owner"):
        raise jerr(web.HTTPForbidden, "project")
    if env_blocked(req, name):  # `env` in the shell would show what the owner keeps private
        raise jerr(web.HTTPForbidden, "env_private")
    if not Path(APPSHELL).exists():
        raise jerr(web.HTTPServiceUnavailable, "appshell")
    ws = web.WebSocketResponse(heartbeat=25, max_msg_size=65536)
    await ws.prepare(req)
    audit(req, "terminal.app", name)
    await run_terminal(ws, s.login, ["sudo", "-n", APPSHELL, name])
    return ws


# ---------------------------------------------------------------- static panel

async def static_files(req: web.Request) -> web.StreamResponse:
    root = req.app[K_CFG].web_root
    rel = req.match_info.get("path", "")
    target = (root / rel).resolve() if rel else root / "index.html"
    if rel and (root.resolve() not in target.parents or not target.is_file()):
        target = root / "index.html"  # SPA route
    if not target.is_file():
        return web.Response(text="ITC-HOST: panel fayllari topilmadi", status=503)
    immutable = "/assets/" in str(target)
    ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
    return web.FileResponse(target, headers={
        "Cache-Control": "public, max-age=31536000, immutable" if immutable else "no-cache",
        "Content-Type": ctype,
    })


async def healthz(_req: web.Request) -> web.Response:
    return web.json_response({"ok": True, "time": int(time.time())})


# ---------------------------------------------------------------- app

async def refresh_sites(app: web.Application) -> None:
    """Public domains come from the agent (Cloudflare settings); refresh every 30 s, keep the last on error."""
    while True:
        try:
            async with app[K_AGENT].get("http://agent/v1/tunnel/sites") as r:
                if r.status == 200:
                    app[K_SITES].apply(await r.json())
        except Exception as e:  # noqa: BLE001 — the agent may be restarting
            log.debug("sites refresh failed: %s", e)
        await asyncio.sleep(30)


def build_app(cfg: cfgmod.Config) -> web.Application:
    app = web.Application(middlewares=[security], client_max_size=MAX_BODY)
    app[K_CFG] = cfg
    app[K_SESSIONS] = SessionStore(cfg.state_dir / "sessions.db", cfg.idle_timeout, cfg.max_age)
    app[K_PEOPLE] = People(cfg.state_dir / "people.db")
    app[K_DEVICES] = Devices(cfg.state_dir / "devices.db")
    app[K_GROUPS] = Groups(app[K_PEOPLE].db)
    app[K_CRON] = Cron(app[K_PEOPLE].db)
    app[K_TOKENS] = Tokens(app[K_PEOPLE].db)
    app[K_MCP_LIMIT] = RateLimiter(limit=120, window=60)
    app[K_PRESENCE] = Presence()
    app[K_SITES] = Sites(cfg.origin, cfg.state_dir / "sites.json")
    app[K_HANDOFF] = {}
    app[K_GH] = GitHubLinks(cfg.state_dir / "github.json")

    async def agent_get(path: str):
        try:
            async with app[K_AGENT].get("http://agent" + path) as r:
                return await r.json() if r.status == 200 else None
        except Exception:  # noqa: BLE001 — the agent may be restarting
            return None

    app[K_BOT] = Bot(cfg.state_dir, app[K_PEOPLE], Links(app[K_PEOPLE].db), agent_get,
                     lambda gh_id: bot_role(app, gh_id), lambda: app[K_SITES].login_origin)
    watch_tasks: set[asyncio.Task] = set()

    def admins_changed() -> None:
        t = asyncio.get_running_loop().create_task(rewatch(app))
        watch_tasks.add(t)
        t.add_done_callback(watch_tasks.discard)
    app[K_BOT].admins_changed = admins_changed
    app[K_STATES] = OAuthStates()
    app[K_LIMIT] = RateLimiter(limit=20, window=60)

    async def on_start(a: web.Application) -> None:
        a[K_AGENT] = ClientSession(connector=UnixConnector(path=cfg.agent_socket), timeout=ClientTimeout(total=60))
        a[K_HTTP] = ClientSession(timeout=GH_TIMEOUT, headers={"User-Agent": "ITC-HOST-gateway"})
        a[K_TASKS] = [asyncio.create_task(refresh_sites(a)),
                      asyncio.create_task(a[K_CRON].loop(cron_runner, a[K_BOT].notify_cron))]
        if not getattr(cfg, "no_bot", False):
            a[K_TASKS].append(asyncio.create_task(a[K_BOT].run()))

    async def on_stop(a: web.Application) -> None:
        for t in a.get(K_TASKS, []):
            t.cancel()
        await a[K_AGENT].close()
        await a[K_HTTP].close()

    app.on_startup.append(on_start)
    app.on_cleanup.append(on_stop)
    r = app.router
    r.add_get("/healthz", healthz)
    r.add_get("/auth/config", auth_config)
    r.add_get("/auth/github", auth_github)
    r.add_get("/auth/github/callback", auth_callback)
    r.add_post("/auth/logout", auth_logout)
    r.add_post("/auth/telegram/webapp", auth_telegram_webapp)
    r.add_get("/auth/handoff", auth_handoff)
    r.add_get("/auth/github/connect", auth_github_connect)
    r.add_get("/api/session", api_session)
    r.add_get("/api/sessions", api_sessions)
    r.add_post("/api/sessions/revoke", api_session_revoke)
    r.add_post("/api/sessions/end-all", api_sessions_end_all)
    r.add_get("/api/admin/security", api_security)
    r.add_route("GET", "/api/v1/{tail:.+}", api_agent)
    r.add_route("POST", "/api/v1/{tail:.+}", api_agent)
    r.add_get("/api/admin/admins", admin_admins)
    r.add_post("/api/admin/admins", admin_add_admin)
    r.add_post("/api/admin/admins/{gh_id:[0-9]+}", admin_update_admin)
    r.add_post("/api/admin/admins/{gh_id:[0-9]+}/delete", admin_remove_admin)
    r.add_get("/api/admin/users", admin_users)
    r.add_post("/api/admin/users", admin_add_user)
    r.add_post("/api/admin/users/{gh_id:[0-9]+}", admin_update_user)
    r.add_post("/api/admin/users/{gh_id:[0-9]+}/delete", admin_delete_user)
    r.add_post("/api/admin/users/{gh_id:[0-9]+}/promote", admin_promote_user)
    r.add_post("/api/admin/share", admin_share)
    r.add_get("/api/admin/members", admin_members)
    r.add_get("/api/admin/audit", admin_audit)
    r.add_get("/api/presence", api_presence)
    r.add_get("/api/projects", projects_list)
    r.add_post("/api/projects", projects_create)
    r.add_post("/api/projects/place", projects_place)
    r.add_get("/api/projects/{pid:[0-9]+}", project_get)
    r.add_get("/api/projects/where", project_where)
    r.add_get("/api/me/apps/{app:[a-z][a-z0-9-]{2,31}}/target", api_me_app_target)
    r.add_post("/api/me/apps/{app:[a-z][a-z0-9-]{2,31}}/target", api_me_app_target_set)
    r.add_route("*", "/mcp", api_mcp)
    r.add_get("/api/me/mcp-tokens", api_mcp_tokens)
    r.add_post("/api/me/mcp-tokens", api_mcp_token_create)
    r.add_post("/api/me/mcp-tokens/{tid:[0-9]+}/revoke", api_mcp_token_revoke)
    r.add_post("/api/projects/{pid:[0-9]+}", project_rename)
    r.add_post("/api/projects/{pid:[0-9]+}/delete", project_delete)
    r.add_post("/api/projects/{pid:[0-9]+}/envs", project_env_add)
    r.add_post("/api/projects/{pid:[0-9]+}/envs/{eid:[0-9]+}", project_env_rename)
    r.add_post("/api/projects/{pid:[0-9]+}/envs/{eid:[0-9]+}/delete", project_env_delete)
    r.add_get("/api/me/usage", api_me_usage)
    r.add_get("/api/me/server", api_me_server)
    r.add_get("/api/me/databases", api_me_databases)
    r.add_post("/api/me/databases", api_me_db_create)
    r.add_get("/api/me/databases/{name}/credentials", api_me_db_credentials)
    r.add_post("/api/me/databases/{name}/query", api_me_db_query)
    r.add_post("/api/me/databases/{name}/attach", api_me_db_attach)
    r.add_post("/api/me/databases/{name}/delete", api_me_db_delete)
    r.add_get("/api/me/members", api_me_members)
    r.add_get("/api/me/telegram", api_me_telegram)
    r.add_post("/api/me/telegram/link", api_me_telegram_link)
    r.add_post("/api/me/telegram/unlink", api_me_telegram_unlink)
    r.add_get("/api/admin/bot", admin_bot)
    r.add_post("/api/admin/bot/token", admin_bot_token)
    r.add_post("/api/admin/bot/settings", admin_bot_settings)
    r.add_post("/api/admin/bot/delete", admin_bot_delete)
    r.add_get("/api/admin/bot/watch", admin_watch)
    r.add_post("/api/admin/bot/watch", admin_watch_set)
    r.add_get("/api/me/devices", api_me_devices)
    r.add_post("/api/me/devices", api_me_devices_create)
    r.add_post("/api/me/devices/{id:[0-9]+}/token", api_me_device_token)
    r.add_post("/api/me/devices/{id:[0-9]+}/delete", api_me_device_delete)
    r.add_post("/api/me/devices/{id:[0-9]+}/retry-docker", api_me_device_retry_docker)
    r.add_post("/api/me/devices/{id:[0-9]+}/deploy", api_me_device_deploy)
    r.add_get("/api/admin/devices", admin_devices)
    r.add_post("/api/admin/devices/{id:[0-9]+}/delete", admin_device_delete)
    r.add_post("/api/device/heartbeat", api_device_heartbeat)
    r.add_get(r"/device/{name:agent\.(?:py|ps1)}", device_agent_script)
    r.add_get("/api/me/sessions", api_me_sessions)
    r.add_get("/api/me/github", api_me_github)
    r.add_get("/api/me/github/repos", api_me_github_repos)
    r.add_post("/api/me/github/deploykey", api_me_github_deploykey)
    r.add_post("/api/me/github/disconnect", api_me_github_disconnect)
    r.add_post("/api/me/sessions/end-others", api_me_end_others)
    r.add_get("/api/me/activity", api_me_activity)
    r.add_get("/api/me/cron", api_cron_list)
    r.add_post("/api/me/cron", api_cron_add)
    r.add_post("/api/me/cron/{jid:[0-9]+}", api_cron_update)
    r.add_post("/api/me/cron/{jid:[0-9]+}/delete", api_cron_delete)
    r.add_post("/api/me/cron/{jid:[0-9]+}/run", api_cron_run)
    r.add_get("/api/me/notify", api_me_notify)
    r.add_post("/api/me/notify", api_me_notify)
    r.add_get("/api/logs", api_logs)
    r.add_get("/api/fs/list", api_fs_list)
    r.add_get("/api/fs/read", api_fs_read)
    r.add_get("/api/terminal", api_terminal)
    r.add_get("/api/apps/{name:[a-z][a-z0-9-]{2,31}}/terminal", api_app_terminal)
    r.add_get("/", static_files)
    r.add_get("/{path:.+}", static_files)
    return app


def main() -> None:
    cfg = cfgmod.load()
    if not cfg.oauth_ready:
        log.warning("GitHub login is not configured yet (%s): only the login page will work", cfgmod.ENV_FILE)
    ctx = None
    if cfg.tls_cert and cfg.tls_key:
        ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        ctx.load_cert_chain(cfg.tls_cert, cfg.tls_key)
    else:
        log.warning("no TLS certificate configured: serving plain HTTP on %s:%s", cfg.listen_host, cfg.listen_port)
    asyncio.run(serve(build_app(cfg), cfg, ctx))


async def serve(app: web.Application, cfg: cfgmod.Config, ctx: ssl.SSLContext | None) -> None:
    """The panel on TCP, plus the local socket the `itc` command talks to (when its directory exists)."""
    runner = web.AppRunner(app, access_log=None)
    await runner.setup()
    await web.TCPSite(runner, cfg.listen_host, cfg.listen_port, ssl_context=ctx).start()
    sock = Path(cfg.dev_socket) if cfg.dev_socket else None
    if sock and sock.parent.is_dir():
        sock.unlink(missing_ok=True)
        await web.UnixSite(runner, str(sock)).start()
        os.chmod(sock, 0o666)  # anyone may connect; who they are comes from SO_PEERCRED, not from the request
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(sig, stop.set)
    try:
        await stop.wait()
    finally:
        await runner.cleanup()
