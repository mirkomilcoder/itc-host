"""HTTP-level checks of the gateway's guards (needs aiohttp: apt install python3-aiohttp)."""

import asyncio
import json
import os

import pytest

aiohttp = pytest.importorskip("aiohttp")
from aiohttp.test_utils import TestClient, TestServer  # noqa: E402

from itc_host.gateway import app as gw  # noqa: E402
from itc_host.gateway.config import Config  # noqa: E402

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
        # an MCP client's hello is a sign-in: in the login history as "with MCP", once per token+IP+client
        await rpc("initialize", {"protocolVersion": "2025-06-18", "clientInfo": {"name": "t"}})
        rows = app[gw.K_PEOPLE].audit_since(0, ("login.mcp",))
        assert len(rows) == 1 and "MCP · t" in rows[0]["target"]
        listed = (await (await c.get("/api/me/mcp-tokens", cookies=ck)).json())["tokens"]
        assert listed[0]["last_client"] == "t"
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
        # a bad argument is a tool error that names it, not a half-formed call to the server agent
        res = (await (await rpc("tools/call", {"name": "service_logs", "arguments": {"service": "shop", "lines": 5}})).json())["result"]
        assert res["isError"] and "between 10 and 1000" in res["content"][0]["text"]
        tools = (await (await rpc("tools/list")).json())["result"]["tools"]
        assert all(t["title"] and t["annotations"]["readOnlyHint"] for t in tools)  # read scope: read-only tools only
        assert all("scope" not in t and "role" not in t for t in tools)
        # revoked: gone at once
        r = await c.post(f"/api/me/mcp-tokens/{made['id']}/revoke", cookies=ck, headers=h)
        assert r.status == 200
        assert (await rpc("tools/list")).status == 401
    run(tmp_path, s)


def test_mcp_tokens_expire_and_cap(tmp_path):
    from itc_host.gateway.tokens import Tokens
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


# ---- OAuth for MCP clients (Claude's "Connect")

def _pkce():
    import base64
    import hashlib
    verifier = "a" * 60
    return verifier, base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()


CB = "https://claude.ai/api/mcp/auth_callback"


def test_oauth_discovery_and_401(tmp_path):
    async def s(app, c):
        r = await c.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
        www = r.headers["WWW-Authenticate"]
        assert r.status == 401 and f'resource_metadata="{ORIGIN}/.well-known/oauth-protected-resource/mcp"' in www
        r = await c.get("/mcp")  # unauthenticated GET also says how to sign in
        assert r.status == 401
        for path in ("/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"):
            r = await c.get(path)
            prm = await r.json()
            assert r.status == 200 and prm["resource"] == ORIGIN + "/mcp" and prm["authorization_servers"] == [ORIGIN]
            assert r.headers["Access-Control-Allow-Origin"] == "*"
        r = await c.get("/.well-known/oauth-authorization-server")
        m = await r.json()
        assert m["issuer"] == ORIGIN and m["authorization_endpoint"] == ORIGIN + "/oauth/authorize"
        assert m["token_endpoint"] == ORIGIN + "/oauth/token" and m["registration_endpoint"] == ORIGIN + "/oauth/register"
        assert m["code_challenge_methods_supported"] == ["S256"] and m["client_id_metadata_document_supported"] is True
        r = await c.options("/oauth/token")
        assert r.status == 204 and r.headers["Access-Control-Allow-Origin"] == "*"
        # a client's metadata URL is never fetched from inside the network
        assert not gw._public_ip("127.0.0.1") and not gw._public_ip("10.0.0.5") and not gw._public_ip("100.64.1.2")
        assert gw._public_ip("8.8.8.8")
    run(tmp_path, s)


async def _connect(app, c, client_id, scope="deploy"):
    """Claude's side of the dance plus the person's clicks, up to the redirect back with a code."""
    _verifier, challenge = _pkce()
    q = {"response_type": "code", "client_id": client_id, "redirect_uri": CB, "state": "xyz",
         "code_challenge": challenge, "code_challenge_method": "S256", "scope": "read deploy write",
         "resource": ORIGIN + "/mcp"}
    r = await c.get("/oauth/authorize", params=q)  # arrives cross-site: no session cookie yet
    body = await r.text()
    assert r.status == 200 and "/oauth/authorize?rid=" in body  # same-site hop so the Strict cookie comes along
    rid = body.split("rid=")[1].split('"')[0]
    r = await c.get("/oauth/authorize", params={"rid": rid}, allow_redirects=False)
    assert "/auth/github?next=" in await r.text()  # not signed in: the panel's login, then back here
    r = await c.get("/auth/github", params={"next": "/oauth/authorize?rid=" + rid}, allow_redirects=False)
    assert r.status == 302 and r.headers["Location"].startswith("https://github.com/login/oauth/authorize")
    assert any(meta.get("next") == "/oauth/authorize?rid=" + rid for _v, _t, meta in app[gw.K_STATES].items.values())
    tok, csrf = login(app)
    ck = {gw.COOKIE: tok}
    r = await c.get("/oauth/authorize", params={"rid": rid}, cookies=ck)
    page = await r.text()
    assert r.status == 200 and "Ruxsat berish" in page and "claude.ai" in page and csrf in page
    assert "form-action 'self' https://claude.ai" in r.headers["Content-Security-Policy"]
    form = {"rid": rid, "csrf": csrf, "scope": scope, "decision": "allow"}
    r = await c.post("/oauth/authorize", data=form, cookies=ck, headers={"Origin": "https://evil.example"}, allow_redirects=False)
    assert r.status == 403
    r = await c.post("/oauth/authorize", data={**form, "csrf": "wrong"}, cookies=ck, headers={"Origin": ORIGIN}, allow_redirects=False)
    assert r.status == 403
    r = await c.post("/oauth/authorize", data=form, cookies=ck, headers={"Origin": ORIGIN}, allow_redirects=False)
    loc = r.headers["Location"]
    assert r.status == 303 and loc.startswith(CB + "?") and "state=xyz" in loc
    from urllib.parse import parse_qs, urlsplit
    code = parse_qs(urlsplit(loc).query)["code"][0]
    r = await c.post("/oauth/token", data={"grant_type": "authorization_code", "code": code, "redirect_uri": CB,
                                           "client_id": client_id, "code_verifier": "b" * 60})
    assert r.status == 400 and (await r.json())["error"] == "invalid_grant"
    return code


def test_oauth_dynamic_registration_full_flow(tmp_path):
    async def s(app, c):
        r = await c.post("/oauth/register", json={"redirect_uris": [CB], "client_name": "Claude",
                                                   "token_endpoint_auth_method": "none"})
        reg = await r.json()
        assert r.status == 201 and reg["client_id"].startswith("itc_cl_")
        bad = await c.post("/oauth/register", json={"redirect_uris": ["http://evil.example/cb"]})
        assert bad.status == 400
        await _connect(app, c, reg["client_id"])  # the browser side; its code is spent by a wrong verifier there
        verifier, challenge = _pkce()
        p = app[gw.K_OAUTH].start({"response_type": "code", "client_id": reg["client_id"], "redirect_uri": CB,
                                   "code_challenge": challenge, "code_challenge_method": "S256"},
                                  app[gw.K_OAUTH].client(reg["client_id"]), (ORIGIN + "/mcp",))
        code = app[gw.K_OAUTH].issue_code(app[gw.K_OAUTH].take(p["rid"]), 42, "deploy")
        r = await c.post("/oauth/token", data={"grant_type": "authorization_code", "code": code, "redirect_uri": CB,
                                               "client_id": reg["client_id"], "code_verifier": verifier})
        out = await r.json()
        assert r.status == 200 and out["token_type"] == "Bearer" and out["scope"] == "deploy" and out["refresh_token"]

        def rpc(method, params=None, token=out["access_token"], **kw):
            return c.post("/mcp", headers={"Authorization": "Bearer " + token, **kw.pop("headers", {})},
                          json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}})
        r = await rpc("initialize", {"protocolVersion": "2025-11-25", "clientInfo": {"name": "claude-ai"}},
                      headers={"Origin": "https://claude.ai"})
        res = (await r.json())["result"]
        assert r.status == 200 and res["protocolVersion"] == "2025-11-25" and res["serverInfo"]["name"] == "itc-host"
        names = {t["name"] for t in (await (await rpc("tools/list")).json())["result"]["tools"]}
        assert "deploy" in names and "write_file" not in names  # the scope chosen on the consent page
        assert (await rpc("tools/list", headers={"Origin": "https://evil.example"})).status == 403
        r = await c.get("/mcp", headers={"Authorization": "Bearer " + out["access_token"]})
        assert r.status == 405  # no stream: every answer comes back on the POST
        # the panel lists the connection; refresh rotates; revoking it ends it
        tok, csrf = login(app)
        ck, h = {gw.COOKIE: tok}, {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}
        apps = (await (await c.get("/api/me/mcp-tokens", cookies=ck)).json())["apps"]
        assert len(apps) == 1 and apps[0]["client_name"] == "Claude" and apps[0]["last_client"] == "claude-ai"
        r = await c.post("/oauth/token", data={"grant_type": "refresh_token", "refresh_token": out["refresh_token"],
                                               "client_id": reg["client_id"]})
        new = await r.json()
        assert r.status == 200 and new["access_token"] != out["access_token"]
        assert (await rpc("tools/list")).status == 401  # the old access token died with the refresh
        r = await c.post(f"/api/me/mcp-apps/{apps[0]['id']}/revoke", cookies=ck, headers=h)
        assert r.status == 200
        assert (await rpc("tools/list", token=new["access_token"])).status == 401
    run(tmp_path, s)


def test_oauth_metadata_document_client_and_secrets(tmp_path):
    async def s(app, c):
        url = "https://claude.ai/oauth/mcp-oauth-client-metadata"
        import time as _t
        app[gw.K_CIMD][url] = (_t.monotonic() + 600, gw.oamod.client_from_metadata(
            url, {"client_id": url, "client_name": "Claude", "redirect_uris": [CB]}))
        await _connect(app, c, url, scope="read")
        # a confidential (registered with a secret) client must authenticate at the token endpoint
        reg = await (await c.post("/oauth/register", json={"redirect_uris": [CB], "client_name": "Desk"})).json()
        r = await c.post("/oauth/token", data={"grant_type": "authorization_code", "code": "x", "client_id": reg["client_id"]})
        assert r.status == 401 and (await r.json())["error"] == "invalid_client"
        import base64
        basic = base64.b64encode(f"{reg['client_id']}:{reg['client_secret']}".encode()).decode()
        r = await c.post("/oauth/token", data={"grant_type": "authorization_code", "code": "x"},
                         headers={"Authorization": "Basic " + basic})
        assert r.status == 400 and (await r.json())["error"] == "invalid_grant"  # authenticated; the code is wrong
        # an unknown redirect address never gets the error; a known one does
        _v, ch = _pkce()
        r = await c.get("/oauth/authorize", params={"response_type": "code", "client_id": url, "redirect_uri": "https://evil.example/cb",
                                                   "code_challenge": ch, "code_challenge_method": "S256"}, allow_redirects=False)
        assert r.status == 400 and "evil" not in r.headers.get("Location", "")
        r = await c.get("/oauth/authorize", params={"response_type": "token", "client_id": url, "redirect_uri": CB, "state": "s1",
                                                   "code_challenge": ch, "code_challenge_method": "S256"}, allow_redirects=False)
        assert r.status == 302 and "error=unsupported_response_type" in r.headers["Location"] and "state=s1" in r.headers["Location"]
        # deny goes back as access_denied
        r = await c.get("/oauth/authorize", params={"response_type": "code", "client_id": url, "redirect_uri": CB, "state": "s2",
                                                   "code_challenge": ch, "code_challenge_method": "S256"})
        rid = (await r.text()).split("rid=")[1].split('"')[0]
        tok, csrf = login(app)
        r = await c.post("/oauth/authorize", data={"rid": rid, "csrf": csrf, "decision": "deny"}, cookies={gw.COOKIE: tok},
                         headers={"Origin": ORIGIN}, allow_redirects=False)
        assert r.status == 303 and "error=access_denied" in r.headers["Location"]
    run(tmp_path, s)


def test_mcp_list_services_reports_container_state(monkeypatch):
    """list_services used to say state: null for every service; the agent reports it as health."""
    apps = [{"name": "up-one", "health": "up", "current": {"container": "c1"}, "last_deploy": {"id": "d1", "state": "ok"}},
            {"name": "fresh", "health": None, "current": {}, "last_deploy": None},
            {"name": "just-deployed", "health": None, "current": {"container": "c3"}, "last_deploy": None}]

    async def agent(_req, method, path, doc=None, timeout=120):
        assert (method, path) == ("GET", "apps")
        return {"apps": apps}

    class Groups:
        def all(self):
            return []

    class Req:
        app = {gw.K_GROUPS: Groups()}

    monkeypatch.setattr(gw, "_mcp_agent", agent)
    monkeypatch.setattr(gw, "mcp_role", lambda _req, _name: "owner")
    out = asyncio.run(gw.mcp_call(Req(), "read", gw.MCP_BY_NAME["list_services"], {}))["services"]
    assert out[0]["state"] == "up" and out[0]["last_deploy"]["state"] == "ok"
    assert out[1]["state"] == "not_running" and out[1]["last_deploy"] is None
    assert out[2]["state"] == "starting"  # deployed seconds ago: the guardian has not looked yet
