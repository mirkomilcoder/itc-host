"""HTTP-level checks of the gateway's guards (needs aiohttp: apt install python3-aiohttp)."""

import asyncio
import os

import pytest

aiohttp = pytest.importorskip("aiohttp")
from aiohttp.test_utils import TestClient, TestServer  # noqa: E402

from mirkomil.gateway import app as gw  # noqa: E402
from mirkomil.gateway.config import Config  # noqa: E402

ORIGIN = "https://panel.test:8443"


def make_cfg(tmp_path):
    web = tmp_path / "web"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text("<!doctype html><title>ITC</title>")
    (web / "assets" / "a.js").write_text("console.log(1)")
    return Config(public_url=ORIGIN, github_client_id="id", github_client_secret="sec",
                  allowed_ids=frozenset({42}), telegram_url="https://t.me/mirkomilcoder",
                  web_root=web, state_dir=tmp_path / "state", fs_roots=(tmp_path,),
                  agent_socket=str(tmp_path / "none.sock"))


def run(tmp_path, scenario):
    async def main():
        app = gw.build_app(make_cfg(tmp_path))
        async with TestClient(TestServer(app)) as client:
            await scenario(app, client)
    asyncio.run(main())


def login(app, gh_id=42):
    tok = app[gw.K_SESSIONS].create(gh_id, "mirkomilcoder", "M", "", "1.1.1.1", "t")
    return tok, app[gw.K_SESSIONS].get(tok).csrf


def test_api_requires_login(tmp_path):
    async def s(app, c):
        r = await c.get("/api/session")
        assert r.status == 401
        r = await c.get("/api/fs/list")
        assert r.status == 401
        r = await c.get("/auth/config")
        body = await r.json()
        assert r.status == 200 and body == {"configured": True, "telegram_url": "https://t.me/mirkomilcoder", "page": "panel", "public": False}
        assert "frame-ancestors 'none'" in r.headers["Content-Security-Policy"]
    run(tmp_path, s)


def test_session_and_csrf(tmp_path):
    async def s(app, c):
        tok, csrf = login(app)
        ck = {gw.COOKIE: tok}
        r = await c.get("/api/session", cookies=ck)
        assert r.status == 200 and (await r.json())["user"]["login"] == "mirkomilcoder"
        # POST without Origin / CSRF is refused
        r = await c.post("/auth/logout", cookies=ck)
        assert r.status == 403
        r = await c.post("/auth/logout", cookies=ck, headers={"Origin": "https://evil.example", gw.CSRF_HEADER: csrf})
        assert r.status == 403
        r = await c.post("/auth/logout", cookies=ck, headers={"Origin": ORIGIN, gw.CSRF_HEADER: "wrong"})
        assert r.status == 403
        r = await c.post("/auth/logout", cookies=ck, headers={"Origin": ORIGIN, gw.CSRF_HEADER: csrf})
        assert r.status == 200
        r = await c.get("/api/session", cookies=ck)
        assert r.status == 401  # logged out for real
    run(tmp_path, s)


def test_removed_from_allowlist_is_logged_out(tmp_path):
    async def s(app, c):
        tok, _ = login(app, gh_id=99)  # not in the allowlist
        r = await c.get("/api/session", cookies={gw.COOKIE: tok})
        assert r.status == 401
    run(tmp_path, s)


def test_terminal_rejects_foreign_origin(tmp_path):
    async def s(app, c):
        tok, _ = login(app)
        r = await c.get("/api/terminal", cookies={gw.COOKIE: tok},
                        headers={"Upgrade": "websocket", "Connection": "Upgrade", "Origin": "https://evil.example",
                                 "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ=="})
        assert r.status == 403
    run(tmp_path, s)


def test_oauth_redirect_and_bad_state(tmp_path):
    async def s(app, c):
        r = await c.get("/auth/github", allow_redirects=False)
        loc = r.headers["Location"]
        assert r.status == 302 and loc.startswith("https://github.com/login/oauth/authorize?")
        assert ("scope=read:user" in loc or "scope=read%3Auser" in loc) and "code_challenge_method=S256" in loc
        r = await c.get("/auth/github/callback?code=x&state=forged")
        assert "login_error=state" in await r.text()
        assert gw.COOKIE not in r.cookies
    run(tmp_path, s)


def test_github_connect_is_opt_in_and_token_stays_server_side(tmp_path):
    async def s(app, c):
        r = await c.get("/auth/github/connect", allow_redirects=False)
        assert "github.com" not in r.headers.get("Location", "")  # not logged in: no OAuth at all
        tok, csrf = login(app)
        ck = {gw.COOKIE: tok}
        r = await c.get("/auth/github/connect?back=//evil.example", cookies=ck, allow_redirects=False)
        loc = r.headers["Location"]
        assert r.status == 302 and "scope=repo" in loc and "evil" not in loc
        meta = next(iter(app[gw.K_STATES].items.values()))[2]
        assert meta["connect"] == 42 and meta["back"] == "/profile" and len(meta["n"]) == 64
        assert r.cookies[gw.GHC_COOKIE]["samesite"] == "Lax"  # must survive GitHub's cross-site redirect back
        r = await c.get("/api/me/github", cookies=ck)
        assert (await r.json()) == {"ready": True, "linked": None}
        r = await c.get("/api/me/github/repos", cookies=ck)
        assert r.status == 409 and (await r.json())["error"] == "github_not_connected"
        app[gw.K_GH].set(42, "gho_secret", "mirkomilcoder", "repo, read:user")
        r = await c.get("/api/me/github", cookies=ck)
        assert "gho_secret" not in await r.text() and (await r.json())["linked"]["login"] == "mirkomilcoder"
        assert os.name == "nt" or (tmp_path / "state" / "github.json").stat().st_mode & 0o077 == 0
        h = {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}
        r = await c.post("/api/me/github/deploykey", cookies=ck, headers=h, json={"app": "x", "repo": "a/../b"})
        assert r.status == 400
        app[gw.K_GH].drop(42)
        assert app[gw.K_GH].token(42) is None
        # GitHub's redirect back is cross-site: no Strict session cookie, only the Lax nonce one
        nonce = "n" * 43

        class Req(dict):
            def __init__(self, cookies):
                super().__init__()
                self.app, self.cookies, self.headers, self.remote, self.transport = app, cookies, {}, "127.0.0.1", None
        meta = {"connect": 42, "back": "/new", "n": gw._hash(nonce)}
        user = {"id": 42, "login": "mirkomilcoder"}
        bad = gw.connect_done(Req({}), meta, "gho_x", user, "repo")
        assert "github=session" in bad.text and app[gw.K_GH].token(42) is None
        other = gw.connect_done(Req({gw.GHC_COOKIE: nonce}), meta, "gho_x", {"id": 7}, "repo")
        assert "github=other" in other.text
        ok = gw.connect_done(Req({gw.GHC_COOKIE: nonce}), meta, "gho_x", user, "repo, read:user")
        assert "github=ok" in ok.text and app[gw.K_GH].token(42) == "gho_x"
    run(tmp_path, s)


def test_static_and_traversal(tmp_path):
    async def s(app, c):
        r = await c.get("/assets/a.js")
        assert r.status == 200 and "immutable" in r.headers["Cache-Control"]
        r = await c.get("/monitoring")  # SPA route → index.html
        assert "<title>ITC</title>" in await r.text()
        r = await c.get("/../state/sessions.db")
        assert "<title>ITC</title>" in await r.text()
    run(tmp_path, s)


def test_fs_guards(tmp_path):
    async def s(app, c):
        tok, _ = login(app)
        ck = {gw.COOKIE: tok}
        (tmp_path / "note.txt").write_text("salom")
        r = await c.get("/api/fs/read", params={"path": str(tmp_path / "note.txt")}, cookies=ck)
        assert (await r.json())["text"] == "salom"
        r = await c.get("/api/fs/read", params={"path": "/etc/hostname"}, cookies=ck)
        assert r.status == 403
        r = await c.get("/api/fs/list", params={"path": str(tmp_path)}, cookies=ck)
        names = [i["name"] for i in (await r.json())["items"]]
        assert "note.txt" in names
    run(tmp_path, s)
