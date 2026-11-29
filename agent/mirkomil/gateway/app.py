"""aiohttp application: GitHub login, sessions, API proxy, logs, files, terminal, static panel."""

from __future__ import annotations

import asyncio
import json
import logging
import mimetypes
import re
import ssl
import stat
import time
from pathlib import Path
from urllib.parse import urlencode

from aiohttp import ClientSession, ClientTimeout, UnixConnector, web

from . import config as cfgmod
from .guard import OAuthStates, RateLimiter, resolve_inside, safe_equal
from .people import MEMBER_ROLES, People
from .sessions import Session, SessionStore
from .terminal import run_terminal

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
K_STATES = web.AppKey("states", OAuthStates)
K_LIMIT = web.AppKey("limit", RateLimiter)
K_AGENT = web.AppKey("agent", ClientSession)
K_HTTP = web.AppKey("http", ClientSession)
# per-request session (RequestKey exists in aiohttp >= 3.12; plain str key before that)
K_SESS = web.RequestKey("session", Session) if hasattr(web, "RequestKey") else "session"
K_ROLE = web.RequestKey("role", str) if hasattr(web, "RequestKey") else "role"

GH_LOGIN = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$")
APP_NAME = re.compile(r"^[a-z0-9][a-z0-9-]{0,40}$")
# what a developer may do inside a project shared with them: (method, sub-path) -> minimum member role
DEV_APP_ACTIONS = {
    ("GET", ""): "view", ("GET", "logs"): "view", ("GET", "deploys/*"): "view",
    ("POST", "deploy"): "deploy", ("POST", "control"): "deploy", ("POST", "rollback"): "deploy",
}
# the only paths a developer reaches outside /api/v1/apps; everything else is the owner's
DEV_PATHS = ("/api/session", "/auth/logout")


def client_ip(req: web.Request) -> str:
    return req.remote or "?"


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
    """admin = the owner (ITC_ALLOWED_GITHUB_IDS), developer = added by the owner, else nobody."""
    if gh_id in app[K_CFG].allowed_ids:
        return "admin"
    if app[K_PEOPLE].is_developer(gh_id):
        return "developer"
    return None


def audit(req: web.Request, action: str, target: str = "", detail: str = "", ok: bool = True) -> None:
    s: Session = req[K_SESS]
    req.app[K_PEOPLE].log(s.gh_id, s.login, action, target, detail, client_ip(req), ok)


def jerr(cls, code: str):
    return cls(text=json.dumps({"error": code}), content_type="application/json")


# ---------------------------------------------------------------- middleware

@web.middleware
async def security(req: web.Request, handler):
    cfg = req.app[K_CFG]
    path = req.path
    if path.startswith("/api/") or path == "/auth/logout":
        sess = current(req)
        if sess is None:
            raise web.HTTPUnauthorized(text='{"error":"login"}', content_type="application/json")
        role = role_of(req.app, sess.gh_id)
        if role is None:  # removed or disabled: end it now
            req.app[K_SESSIONS].delete_user(sess.gh_id)
            raise web.HTTPUnauthorized(text='{"error":"login"}', content_type="application/json")
        if role != "admin" and path not in DEV_PATHS and not path.startswith("/api/v1/apps"):
            raise web.HTTPForbidden(text='{"error":"admin"}', content_type="application/json")
        req[K_SESS] = sess
        req[K_ROLE] = role
        is_ws = req.headers.get("Upgrade", "").lower() == "websocket"
        if req.method not in ("GET", "HEAD") or is_ws:
            # Origin must be our own panel (blocks cross-site requests and WebSocket hijacking)
            if req.headers.get("Origin") != cfg.origin:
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
    if path.startswith(("/api/", "/auth/")):
        h["Cache-Control"] = "no-store"
    return resp


# ---------------------------------------------------------------- auth

async def auth_config(req: web.Request) -> web.Response:
    cfg = req.app[K_CFG]
    return web.json_response({"configured": cfg.oauth_ready, "telegram_url": cfg.telegram_url})


async def auth_github(req: web.Request) -> web.StreamResponse:
    cfg = req.app[K_CFG]
    if not req.app[K_LIMIT].allow(client_ip(req)):
        return html_redirect("/?login_error=rate")
    if not cfg.oauth_ready:
        return html_redirect("/?login_error=setup")
    state, _verifier, challenge = req.app[K_STATES].new()
    q = urlencode({
        "client_id": cfg.github_client_id, "redirect_uri": cfg.redirect_uri, "scope": "read:user",
        "state": state, "allow_signup": "false", "code_challenge": challenge, "code_challenge_method": "S256",
    })
    raise web.HTTPFound("https://github.com/login/oauth/authorize?" + q)


async def auth_callback(req: web.Request) -> web.Response:
    cfg = req.app[K_CFG]
    ip = client_ip(req)
    if not req.app[K_LIMIT].allow(ip):
        return html_redirect("/?login_error=rate")
    verifier = req.app[K_STATES].take(req.query.get("state"))
    code = req.query.get("code", "")
    if not verifier or not code or len(code) > 200:
        log.warning("login refused: bad or expired state from %s", ip)
        return html_redirect("/?login_error=state")
    http = req.app[K_HTTP]
    try:
        async with http.post(
            "https://github.com/login/oauth/access_token",
            data={"client_id": cfg.github_client_id, "client_secret": cfg.github_client_secret, "code": code,
                  "redirect_uri": cfg.redirect_uri, "code_verifier": verifier},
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
    except Exception as e:  # noqa: BLE001
        log.warning("login failed talking to GitHub from %s: %s", ip, type(e).__name__)
        return html_redirect("/?login_error=github")
    gh_id = user.get("id")
    login = str(user.get("login", ""))[:64]
    people = req.app[K_PEOPLE]
    role = role_of(req.app, gh_id) if isinstance(gh_id, int) else None
    if role is None:
        log.warning("login DENIED for GitHub user %r (id %r) from %s", login, gh_id, ip)
        people.log(gh_id if isinstance(gh_id, int) else 0, login, "login.denied", ip=ip, ok=False)
        return html_redirect("/?login_error=denied")
    name, avatar = str(user.get("name") or login)[:80], str(user.get("avatar_url", ""))[:300]
    if role == "developer":
        people.seen(gh_id, login, name, avatar)
    token = req.app[K_SESSIONS].create(gh_id, login, name, avatar, ip, req.headers.get("User-Agent", ""))
    people.log(gh_id, login, "login", role, ip=ip)
    log.info("login OK: %s (id %s, %s) from %s", login, gh_id, role, ip)
    resp = html_redirect("/")
    resp.set_cookie(COOKIE, token, path="/", secure=True, httponly=True, samesite="Strict", max_age=cfg.max_age)
    return resp


async def auth_logout(req: web.Request) -> web.Response:
    req.app[K_SESSIONS].delete(req.cookies.get(COOKIE, ""))
    log.info("logout: %s", req[K_SESS].login)
    resp = web.json_response({"ok": True})
    resp.del_cookie(COOKIE, path="/")
    return resp


async def api_session(req: web.Request) -> web.Response:
    s: Session = req[K_SESS]
    me: dict = {"role": req[K_ROLE]}
    if me["role"] == "developer":
        d = next((d for d in req.app[K_PEOPLE].developers() if d["gh_id"] == s.gh_id), {})
        me.update(limits={k: d.get(k) for k in ("cpu_pct", "mem_mb", "disk_gb")}, projects=d.get("projects", {}))
    return web.json_response({
        "user": {"id": s.gh_id, "login": s.login, "name": s.name, "avatar": s.avatar, **me},
        "csrf": s.csrf, "expires": s.expires, "telegram_url": req.app[K_CFG].telegram_url,
    })


async def api_sessions(req: web.Request) -> web.Response:
    return web.json_response({"sessions": req.app[K_SESSIONS].active()})


# ---------------------------------------------------------------- Guardian API proxy

async def api_agent(req: web.Request) -> web.Response:
    tail = req.match_info["tail"]
    if not all(c.isalnum() or c in "/-_." for c in tail) or ".." in tail:
        raise web.HTTPBadRequest(text='{"error":"path"}', content_type="application/json")
    dev = req[K_ROLE] != "admin"
    if dev:
        dev_check(req, tail)
    body = None
    if req.method == "POST":
        if (req.content_length or 0) > MAX_BODY:
            raise web.HTTPRequestEntityTooLarge(max_size=MAX_BODY, actual_size=req.content_length or 0)
        body = await req.read()
    url = "http://agent/v1/" + tail
    async with req.app[K_AGENT].request(
        req.method, url, params=req.query, data=body, headers={"Content-Type": "application/json"} if body else None
    ) as r:
        data = await r.read()
        status = r.status
    if req.method == "POST":
        detail = ""
        if body and len(body) < 300 and b"secret" not in body.lower() and not tail.endswith("/env"):
            detail = body.decode(errors="replace")
        audit(req, "api." + tail.split("/")[-1], tail, detail, ok=status < 400)
    if dev and tail == "apps" and status == 200:
        data = only_shared(req, data)
    return web.Response(body=data, status=status, content_type="application/json")


def dev_check(req: web.Request, tail: str) -> None:
    """A developer reaches only the projects the owner shared with them, and only some actions."""
    if tail == "apps" and req.method == "GET":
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
    online = {s["login"] for s in req.app[K_SESSIONS].active()}
    devs = req.app[K_PEOPLE].developers()
    for d in devs:
        d["online"] = d["login"] in online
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


async def admin_add_user(req: web.Request) -> web.Response:
    doc = await _json(req)
    login = str(doc.get("login", "")).strip().lstrip("@")
    if not GH_LOGIN.match(login):
        raise jerr(web.HTTPBadRequest, "login")
    gh = await github_user(req, login)
    if gh["id"] in req.app[K_CFG].allowed_ids:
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
    audit(req, "dev.update", str(gh_id), json.dumps(doc)[:300])
    return web.json_response({"ok": True})


async def admin_delete_user(req: web.Request) -> web.Response:
    gh_id = int(req.match_info["gh_id"])
    if not req.app[K_PEOPLE].remove(gh_id):
        raise jerr(web.HTTPNotFound, "user")
    req.app[K_SESSIONS].delete_user(gh_id)
    audit(req, "dev.remove", str(gh_id))
    return web.json_response({"ok": True})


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
    ws = web.WebSocketResponse(heartbeat=25, max_msg_size=65536)
    await ws.prepare(req)
    await run_terminal(ws, req[K_SESS].login)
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

def build_app(cfg: cfgmod.Config) -> web.Application:
    app = web.Application(middlewares=[security], client_max_size=MAX_BODY)
    app[K_CFG] = cfg
    app[K_SESSIONS] = SessionStore(cfg.state_dir / "sessions.db", cfg.idle_timeout, cfg.max_age)
    app[K_PEOPLE] = People(cfg.state_dir / "people.db")
    app[K_STATES] = OAuthStates()
    app[K_LIMIT] = RateLimiter(limit=20, window=60)

    async def on_start(a: web.Application) -> None:
        a[K_AGENT] = ClientSession(connector=UnixConnector(path=cfg.agent_socket), timeout=ClientTimeout(total=60))
        a[K_HTTP] = ClientSession(timeout=GH_TIMEOUT, headers={"User-Agent": "ITC-HOST-gateway"})

    async def on_stop(a: web.Application) -> None:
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
    r.add_get("/api/session", api_session)
    r.add_get("/api/sessions", api_sessions)
    r.add_route("GET", "/api/v1/{tail:.+}", api_agent)
    r.add_route("POST", "/api/v1/{tail:.+}", api_agent)
    r.add_get("/api/admin/users", admin_users)
    r.add_post("/api/admin/users", admin_add_user)
    r.add_post("/api/admin/users/{gh_id:[0-9]+}", admin_update_user)
    r.add_post("/api/admin/users/{gh_id:[0-9]+}/delete", admin_delete_user)
    r.add_post("/api/admin/share", admin_share)
    r.add_get("/api/admin/members", admin_members)
    r.add_get("/api/admin/audit", admin_audit)
    r.add_get("/api/logs", api_logs)
    r.add_get("/api/fs/list", api_fs_list)
    r.add_get("/api/fs/read", api_fs_read)
    r.add_get("/api/terminal", api_terminal)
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
    web.run_app(build_app(cfg), host=cfg.listen_host, port=cfg.listen_port, ssl_context=ctx,
                access_log=None, print=None, shutdown_timeout=5)
