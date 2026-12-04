"""HTTP-level checks of the gateway's guards (needs aiohttp: apt install python3-aiohttp)."""

import asyncio
import json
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


def test_mcp_tokens_and_endpoint(tmp_path):
    async def s(app, c):
        tok, csrf = login(app)
        ck, h = {gw.COOKIE: tok}, {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}
        r = await c.post("/api/me/mcp-tokens", cookies=ck, headers=h, json={"name": "Laptop", "scope": "read", "days": 30})
        made = await r.json()
        assert r.status == 200 and made["token"].startswith("itc_mcp_") and made["url"] == ORIGIN + "/mcp"
        r = await c.get("/api/me/mcp-tokens", cookies=ck)
        listed = (await r.json())["tokens"]
        assert len(listed) == 1 and made["token"] not in json.dumps(listed)  # shown once, stored hashed
        bad = await c.post("/api/me/mcp-tokens", cookies=ck, headers=h, json={"scope": "root", "days": 30})
        assert bad.status == 400

        def rpc(method, params=None, mid=1, token=made["token"], **kw):
            hd = {"Authorization": "Bearer " + token, **kw.pop("headers", {})}
            return c.post("/mcp", headers=hd, json={"jsonrpc": "2.0", "id": mid, "method": method, "params": params or {}})
        r = await c.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        assert r.status == 401 and "Bearer" in r.headers["WWW-Authenticate"]
        r = await rpc("tools/list", token="itc_mcp_wrong")
        assert r.status == 401
        r = await rpc("tools/list", headers={"Origin": "https://evil.example"})
        assert r.status == 403  # a web page cannot drive it
        r = await rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t"}})
        assert (await r.json())["result"]["serverInfo"]["name"] == "itc-host"
        r = await c.post("/mcp", headers={"Authorization": "Bearer " + made["token"]},
                         json={"jsonrpc": "2.0", "method": "notifications/initialized"})
        assert r.status == 202
        names = {t["name"] for t in (await (await rpc("tools/list")).json())["result"]["tools"]}
        assert "service_logs" in names and "deploy" not in names and "write_file" not in names  # read scope
        res = (await (await rpc("tools/call", {"name": "deploy", "arguments": {"service": "shop"}})).json())["result"]
        assert res["isError"] and "scope" in res["content"][0]["text"]
        # staff reach only services they made or were added to — not every service on the server
        res = (await (await rpc("tools/call", {"name": "service_status", "arguments": {"service": "shop"}})).json())["result"]
        assert res["isError"] and "no service" in res["content"][0]["text"]
        app[gw.K_GROUPS].set_creator("shop", 42, "mirkomilcoder")
        res = (await (await rpc("tools/call", {"name": "read_file", "arguments": {"service": "shop", "path": "api/.env"}})).json())["result"]
        assert res["isError"] and "secret" in res["content"][0]["text"]
        assert any(a["action"] == "mcp.read_file" and not a["ok"] for a in app[gw.K_PEOPLE].audit(20))
        # revoked: gone at once
        r = await c.post(f"/api/me/mcp-tokens/{made['id']}/revoke", cookies=ck, headers=h)
        assert r.status == 200
        assert (await rpc("tools/list")).status == 401
    run(tmp_path, s)


def test_mcp_tokens_expire_and_cap(tmp_path):
    from mirkomil.gateway.tokens import Tokens
    import sqlite3
    now = [1_000_000.0]
    t = Tokens(sqlite3.connect(":memory:", isolation_level=None), now=lambda: now[0])
    tid, tok = t.create(7, "a", "deploy", 7)
    assert t.check(tok)["scope"] == "deploy" and t.check(tok + "x") is None
    for i in range(4):
        t.create(7, str(i), "read", 30)
    with pytest.raises(ValueError):
        t.create(7, "six", "read", 30)
    now[0] += 8 * 86400
    assert t.check(tok) is None and len(t.of(7)) == 4  # expired and purged


def test_root_shell_and_files_are_the_server_owners_alone(tmp_path):
    async def s(app, c):
        app[gw.K_PEOPLE].add_admin(77, "sup", "Sup", "", "mirkomilcoder", "super", None)
        tok, _ = login(app, 77)
        ck = {gw.COOKIE: tok}
        r = await c.get("/api/fs/list", cookies=ck)
        assert r.status == 403 and (await r.json())["error"] == "owner_only"
        me = (await (await c.get("/api/session", cookies=ck)).json())["user"]
        assert "terminal" not in me["perms"] and "files" not in me["perms"]
        tok, _ = login(app)  # the server owner keeps them
        r = await c.get("/api/fs/list", cookies={gw.COOKIE: tok})
        assert (await r.json()).get("error") != "owner_only"
    run(tmp_path, s)


def test_device_heartbeat_bearer_auth(tmp_path):
    """The device agent authenticates with its own bearer token, never a browser session cookie,
    and that token must not reach any other /api/ path (no CSRF/Origin to steal, no session)."""
    async def s(app, c):
        tok, csrf = login(app)
        ck, h = {gw.COOKIE: tok}, {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}
        r = await c.post("/api/me/devices", cookies=ck, headers=h, json={"label": "Ish noutbuki", "os": "windows"})
        body = await r.json()
        rid, token = body["id"], body["token"]
        assert token.startswith("itc_device_")
        devs = (await (await c.get("/api/me/devices", cookies=ck)).json())
        assert devs["max"] == 5 and devs["devices"][0]["status"] == "pending"
        r = await c.post("/api/device/heartbeat", json={"hostname": "x"})
        assert r.status == 401  # no bearer token at all
        r = await c.post("/api/device/heartbeat", cookies=ck, json={"hostname": "x"})
        assert r.status == 401  # a browser session is not a device token
        r = await c.post("/api/device/heartbeat", headers={"Authorization": "Bearer wrong"}, json={"hostname": "x"})
        assert r.status == 401
        bearer = {"Authorization": "Bearer " + token}
        mid = "0b8f6a52-1111-4c55-9d7e-3a3a3a3a3a3a"
        r = await c.post("/api/device/heartbeat", headers=bearer,
                         json={"machine_id": mid, "hostname": "DESKTOP-1", "os": "Windows 11", "metrics": {"cpu_count": 8}})
        assert r.status == 200
        r = await c.post("/api/device/heartbeat", headers=bearer,
                         json={"machine_id": "7c1d2e3f-2222-4c55-9d7e-4b4b4b4b4b4b", "hostname": "other"})
        assert r.status == 409  # one token = one device
        r = await c.get("/api/session", headers=bearer)
        assert r.status == 401  # a device token opens nothing else
        devs = (await (await c.get("/api/me/devices", cookies=ck)).json())["devices"]
        assert devs[0]["hostname"] == "DESKTOP-1" and devs[0]["status"] == "connected" and devs[0]["online"] is True
        r = await c.post(f"/api/me/devices/{rid}/delete", cookies=ck, headers=h)
        assert r.status == 200
        r = await c.post("/api/device/heartbeat", headers=bearer, json={"machine_id": mid})
        assert r.status == 401  # deleted: the agent is cut off
    run(tmp_path, s)


def test_device_limit_and_agent_scripts(tmp_path):
    async def s(app, c):
        tok, csrf = login(app)
        ck, h = {gw.COOKIE: tok}, {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}
        for i in range(5):
            r = await c.post("/api/me/devices", cookies=ck, headers=h, json={"label": f"PC {i}", "os": "linux"})
            assert r.status == 200
        r = await c.post("/api/me/devices", cookies=ck, headers=h, json={"label": "PC 6", "os": "linux"})
        assert r.status == 409 and (await r.json())["error"] == "too_many"
        for name, needle in (("agent.ps1", "Invoke-RestMethod"), ("agent.py", "def heartbeat")):
            r = await c.get(f"/device/{name}")  # public: the install command needs no session
            assert r.status == 200 and needle in await r.text()
    run(tmp_path, s)


def test_device_retry_docker_queues_a_one_shot_command(tmp_path):
    """The owner can ask their own device to retry installing Docker; the agent's next
    heartbeat carries it exactly once, never a free-form command."""
    async def s(app, c):
        tok, csrf = login(app)
        ck, h = {gw.COOKIE: tok}, {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}
        r = await c.post("/api/me/devices", cookies=ck, headers=h, json={"label": "Ish noutbuki", "os": "linux"})
        body = await r.json()
        rid, bearer = body["id"], {"Authorization": "Bearer " + body["token"]}
        mid = "0b8f6a52-1111-4c55-9d7e-3a3a3a3a3a3a"
        r = await c.post(f"/api/me/devices/{rid}/retry-docker", cookies=ck, headers=h)
        assert r.status == 404  # still pending: nothing to retry yet
        r = await c.post("/api/device/heartbeat", headers=bearer, json={"machine_id": mid, "hostname": "x"})
        assert (await r.json())["cmd"] is None  # connected now, nothing queued yet
        r = await c.post(f"/api/me/devices/{rid}/retry-docker", cookies=ck, headers=h)
        assert r.status == 200
        r = await c.post("/api/device/heartbeat", headers=bearer, json={"machine_id": mid, "hostname": "x"})
        assert (await r.json())["cmd"] == {"verb": "docker.install"}
        r = await c.post("/api/device/heartbeat", headers=bearer, json={"machine_id": mid, "hostname": "x"})
        assert (await r.json())["cmd"] is None  # runs at most once
    run(tmp_path, s)


def test_app_target_server_or_own_approved_device(tmp_path):
    """Faza 3.1: a recorded preference only — owner-only, validated, never touches deploys."""
    async def s(app, c):
        tok, csrf = login(app)
        ck, h = {gw.COOKIE: tok}, {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}
        app[gw.K_GROUPS].set_creator("myapp", 42, "mirkomilcoder")
        r = await c.get("/api/me/apps/myapp/target", cookies=ck)
        assert r.status == 200 and (await r.json())["target"] == "server"

        app[gw.K_PEOPLE].add(99, "other", "O", "", "mirkomilcoder")
        tok2, csrf2 = login(app, gh_id=99)
        r = await c.post("/api/me/apps/myapp/target", cookies={gw.COOKIE: tok2},
                         headers={"Origin": ORIGIN, gw.CSRF_HEADER: csrf2}, json={"target": "server"})
        assert r.status == 403  # not this app's owner

        r = await c.post("/api/me/apps/myapp/target", cookies=ck, headers=h, json={"target": "device:999"})
        assert r.status == 400  # no such device

        rid, _ = app[gw.K_DEVICES].add(42, "mirkomilcoder", "M", "", "Ish noutbuki", "macos")
        r = await c.post("/api/me/apps/myapp/target", cookies=ck, headers=h, json={"target": f"device:{rid}"})
        assert r.status == 400  # pending: no heartbeat yet
        app[gw.K_DEVICES].heartbeat(rid, "m" * 8, "mbp.local", "macOS", {})
        r = await c.post("/api/me/apps/myapp/target", cookies=ck, headers=h, json={"target": f"device:{rid}"})
        assert r.status == 200
        assert (await (await c.get("/api/me/apps/myapp/target", cookies=ck)).json())["target"] == f"device:{rid}"

        rid2, _ = app[gw.K_DEVICES].add(99, "other", "O", "", "Uning noutbuki", "macos")
        app[gw.K_DEVICES].heartbeat(rid2, "n" * 8, "other.local", "macOS", {})
        r = await c.post("/api/me/apps/myapp/target", cookies=ck, headers=h, json={"target": f"device:{rid2}"})
        assert r.status == 400  # someone else's device, even if connected

        r = await c.post("/api/me/apps/myapp/target", cookies=ck, headers=h, json={"target": "server"})
        assert r.status == 200  # back to the shared server
    run(tmp_path, s)


def test_device_deploy_is_owner_only_and_validated(tmp_path):
    """Faza 3.3: queues project.deploy on the owner's own connected device — never a free-form repo."""
    async def s(app, c):
        tok, csrf = login(app)
        ck, h = {gw.COOKIE: tok}, {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}
        rid, _ = app[gw.K_DEVICES].add(42, "mirkomilcoder", "M", "", "Ish noutbuki", "macos")
        body = {"repo": "https://github.com/a/b", "branch": "main"}

        r = await c.post(f"/api/me/devices/{rid}/deploy", cookies=ck, headers=h, json=body)
        assert r.status == 404  # pending: no agent to hear it yet

        app[gw.K_DEVICES].heartbeat(rid, "m" * 8, "mbp.local", "macOS", {})
        r = await c.post(f"/api/me/devices/{rid}/deploy", cookies=ck, headers=h, json={"repo": "not-a-repo", "branch": "main"})
        assert r.status == 400  # bad repo shape

        r = await c.post(f"/api/me/devices/{rid}/deploy", cookies=ck, headers=h, json=body)
        assert r.status == 200
        assert app[gw.K_DEVICES].take_command(rid) == {"verb": "project.deploy", "args": body}

        app[gw.K_PEOPLE].add(99, "other", "O", "", "mirkomilcoder")
        tok2, csrf2 = login(app, gh_id=99)
        r = await c.post(f"/api/me/devices/{rid}/deploy", cookies={gw.COOKIE: tok2},
                         headers={"Origin": ORIGIN, gw.CSRF_HEADER: csrf2}, json=body)
        assert r.status == 404  # someone else's device
    run(tmp_path, s)
