"""MCP over OAuth 2.1 (how claude.ai, Claude Desktop and Claude Code connect) and the admin scope."""

import asyncio
import base64
import hashlib
import re
import secrets
import sqlite3
from urllib.parse import parse_qs, urlsplit

import pytest

aiohttp = pytest.importorskip("aiohttp")
from aiohttp.test_utils import TestClient, TestServer  # noqa: E402

from itc_host.gateway import app as gw  # noqa: E402
from itc_host.gateway import oauth  # noqa: E402
from itc_host.gateway.tokens import TokenError, Tokens  # noqa: E402

from test_gateway_http import ORIGIN, login, make_cfg  # noqa: E402

CLAUDE = "https://claude.ai/api/mcp/auth_callback"
DEV = 501


def run(tmp_path, scenario):
    async def main():
        app = gw.build_app(make_cfg(tmp_path))
        async with TestClient(TestServer(app)) as client:
            await scenario(app, client)
    asyncio.run(main())


def pkce():
    v = secrets.token_urlsafe(48)
    return v, base64.urlsafe_b64encode(hashlib.sha256(v.encode()).digest()).rstrip(b"=").decode()


def test_redirect_allowlist_and_pkce():
    assert oauth.redirect_ok(CLAUDE) and oauth.redirect_ok("https://claude.com/api/mcp/auth_callback")
    assert oauth.redirect_ok("http://localhost:3118/callback") and oauth.redirect_ok("http://127.0.0.1:9/callback")
    for bad in ("https://evil.example/cb", "https://claude.ai.evil.example/api/mcp/auth_callback", "http://evil.example/cb",
                "https://claude.ai/api/mcp/auth_callback#x", "http://user@localhost:1/cb", "javascript:alert(1)",
                "https://localhost/cb", "http://localhost:99999/cb", "http://localhost.evil.example/cb"):
        assert not oauth.redirect_ok(bad), bad
    v, c = pkce()
    assert oauth.pkce_ok(v, c) and not oauth.pkce_ok(v + "x", c) and not oauth.pkce_ok("short", c)


def test_refresh_rotates_and_reuse_ends_the_grant():
    now = [1_000_000.0]
    t = Tokens(sqlite3.connect(":memory:", isolation_level=None), now=lambda: now[0])
    g = t.grant(7, "itc_c_" + "a" * 20, "Claude", "write", 30)
    assert t.check(g["access_token"])["scope"] == "write"
    now[0] += 3601
    assert t.check(g["access_token"]) is None  # an access token lives an hour
    r = t.refresh(g["refresh_token"], "itc_c_" + "a" * 20)
    assert t.check(r["access_token"]) and r["refresh_token"] != g["refresh_token"]
    with pytest.raises(TokenError):
        t.refresh(r["refresh_token"], "itc_c_" + "b" * 20)  # another client
    with pytest.raises(TokenError):
        t.refresh(g["refresh_token"], "itc_c_" + "a" * 20)  # the old one again: copied
    assert t.check(r["access_token"]) is None and t.of(7) == []  # the whole grant is gone
    for i in range(12):
        t.grant(7, "itc_c_" + "a" * 20, f"c{i}", "read", 7)
    assert len(t.of(7)) == 10  # connected apps are capped; personal tokens are counted apart
    t.create(7, "pat", "read", 7)
    assert len(t.of(7)) == 11


async def _connect(app, c, gh_id=42, scope="write", redirect=CLAUDE):
    """The whole dance Claude does: discovery, registration, consent, code exchange."""
    r = await c.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
    assert r.status == 401
    assert r.headers["WWW-Authenticate"] == f'Bearer resource_metadata="{ORIGIN}/.well-known/oauth-protected-resource"'
    prm = await (await c.get("/.well-known/oauth-protected-resource")).json()
    assert prm["resource"] == ORIGIN + "/mcp" and prm["authorization_servers"] == [ORIGIN]
    asm = await (await c.get("/.well-known/oauth-authorization-server")).json()
    assert asm["code_challenge_methods_supported"] == ["S256"] and asm["token_endpoint_auth_methods_supported"] == ["none"]
    reg = await c.post("/oauth/register", json={"client_name": "Claude <b>", "redirect_uris": [redirect]})
    assert reg.status == 201
    client = await reg.json()
    assert client["token_endpoint_auth_method"] == "none" and "client_secret" not in client
    v, ch = pkce()
    q = {"response_type": "code", "client_id": client["client_id"], "redirect_uri": redirect, "code_challenge": ch,
         "code_challenge_method": "S256", "state": "st8", "scope": "read deploy write admin", "resource": ORIGIN + "/mcp"}
    r = await c.get("/oauth/authorize", params=q)
    rid = re.search(r"req=([A-Za-z0-9_-]+)", await r.text())[1]
    tok, csrf = login(app, gh_id)
    ck = {gw.COOKIE: tok}
    page = await c.get("/oauth/authorize", params={"req": rid}, cookies=ck)
    text = await page.text()
    assert page.status == 200 and "claude.ai" in text and "Claude b" in text and "<b>Claude" not in text
    assert "form-action 'self' https://claude.ai" in page.headers["Content-Security-Policy"]
    r = await c.post("/oauth/authorize", data={"req": rid, "csrf": csrf, "scope": scope, "days": "30", "action": "allow"},
                     cookies=ck, headers={"Origin": ORIGIN}, allow_redirects=False)
    assert r.status == 302, await r.text()
    back = urlsplit(r.headers["Location"])
    got = parse_qs(back.query)
    assert f"{back.scheme}://{back.netloc}{back.path}" == redirect and got["state"] == ["st8"] and got["iss"] == [ORIGIN]
    form = {"grant_type": "authorization_code", "code": got["code"][0], "redirect_uri": redirect,
            "client_id": client["client_id"], "code_verifier": v}
    r = await c.post("/oauth/token", data=form)
    assert r.status == 200 and r.headers["Cache-Control"] == "no-store"
    toks = await r.json()
    again = await c.post("/oauth/token", data=form)
    assert again.status == 400 and (await again.json())["error"] == "invalid_grant"  # a code works once
    return client, toks, ck, csrf


def test_claude_connects_with_oauth(tmp_path):
    async def s(app, c):
        client, toks, ck, csrf = await _connect(app, c)
        assert toks["scope"] == "write" and toks["token_type"] == "Bearer" and toks["expires_in"] == 3600

        def rpc(method, params=None, token=toks["access_token"]):
            return c.post("/mcp", headers={"Authorization": "Bearer " + token},
                          json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}})
        init = await (await rpc("initialize", {"protocolVersion": "2025-11-25", "clientInfo": {"name": "claude-ai"}})).json()
        assert init["result"]["protocolVersion"] == "2025-11-25"
        names = {t["name"] for t in (await (await rpc("tools/list")).json())["result"]["tools"]}
        assert {"set_variables", "add_domain", "list_domains"} <= names and "server_status" not in names
        # the connected app is listed in the panel and can be cut off there
        listed = (await (await c.get("/api/me/mcp-tokens", cookies=ck)).json())["tokens"]
        assert listed[0]["kind"] == "oauth" and listed[0]["redirect_host"] == "claude.ai"
        # refresh rotates; the old refresh token is dead
        r = await c.post("/oauth/token", data={"grant_type": "refresh_token", "refresh_token": toks["refresh_token"],
                                               "client_id": client["client_id"]})
        new = await r.json()
        assert r.status == 200 and new["refresh_token"] != toks["refresh_token"]
        assert (await rpc("tools/list", token=new["access_token"])).status == 200
        r = await c.post(f"/api/me/mcp-tokens/{listed[0]['id']}/revoke", cookies=ck, headers={"Origin": ORIGIN, gw.CSRF_HEADER: csrf})
        assert r.status == 200 and (await rpc("tools/list", token=new["access_token"])).status == 401
        assert any(a["action"] == "mcp.oauth_allow" for a in app[gw.K_PEOPLE].audit(50))
    run(tmp_path, s)


def test_oauth_refuses_what_it_should(tmp_path):
    async def s(app, c):
        bad = await c.post("/oauth/register", json={"client_name": "x", "redirect_uris": ["https://evil.example/cb"]})
        assert bad.status == 400 and (await bad.json())["error"] == "invalid_redirect_uri"
        client = await (await c.post("/oauth/register", json={"redirect_uris": [CLAUDE]})).json()
        # an unregistered redirect never gets a redirect, only a page
        r = await c.get("/oauth/authorize", params={"response_type": "code", "client_id": client["client_id"],
                                                    "redirect_uri": "http://localhost:1/cb", "code_challenge": "x" * 43,
                                                    "code_challenge_method": "S256"}, allow_redirects=False)
        assert r.status == 400 and "Location" not in r.headers
        # no PKCE: the error goes back to Claude
        r = await c.get("/oauth/authorize", params={"response_type": "code", "client_id": client["client_id"],
                                                    "redirect_uri": CLAUDE, "state": "s"}, allow_redirects=False)
        assert r.status == 302 and "error=invalid_request" in r.headers["Location"]
        _, ch = pkce()
        r = await c.get("/oauth/authorize", params={"response_type": "code", "client_id": client["client_id"],
                                                    "redirect_uri": CLAUDE, "code_challenge": ch, "code_challenge_method": "S256"})
        rid = re.search(r"req=([A-Za-z0-9_-]+)", await r.text())[1]
        page = await c.get("/oauth/authorize", params={"req": rid})  # not signed in: GitHub first, then back here
        assert "/auth/github?back=" in await page.text()
        tok, csrf = login(app)
        ck = {gw.COOKIE: tok}
        form = {"req": rid, "csrf": csrf, "scope": "write", "days": "30", "action": "allow"}
        r = await c.post("/oauth/authorize", data=form, cookies=ck, headers={"Origin": "https://evil.example"}, allow_redirects=False)
        assert r.status == 400
        r = await c.post("/oauth/authorize", data={**form, "csrf": "nope"}, cookies=ck, headers={"Origin": ORIGIN},
                         allow_redirects=False)
        assert r.status == 400
        r = await c.post("/oauth/authorize", data={**form, "action": "deny"}, cookies=ck, headers={"Origin": ORIGIN},
                         allow_redirects=False)
        assert r.status == 302 and "error=access_denied" in r.headers["Location"]
        r = await c.post("/oauth/token", data={"grant_type": "authorization_code", "code": "x", "client_id": "itc_c_nope"})
        assert r.status == 401
    run(tmp_path, s)


def test_login_comes_back_to_the_consent_page_only(tmp_path):
    async def s(app, c):
        r = await c.get("/auth/github", params={"back": "/oauth/authorize?req=" + "a" * 30}, allow_redirects=False)
        state = parse_qs(urlsplit(r.headers["Location"]).query)["state"][0]
        assert app[gw.K_STATES].items[state][2]["back"] == "/oauth/authorize?req=" + "a" * 30
        r = await c.get("/auth/github", params={"back": "https://evil.example/"}, allow_redirects=False)
        state = parse_qs(urlsplit(r.headers["Location"]).query)["state"][0]
        assert "back" not in app[gw.K_STATES].items[state][2]
    run(tmp_path, s)


def test_admin_scope_is_staff_only_and_opens_the_server(tmp_path):
    async def s(app, c):
        app[gw.K_PEOPLE].add(DEV, "dev1", "Dev", "", "mirkomilcoder")
        tok, csrf = login(app, DEV)
        h = {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}
        r = await c.post("/api/me/mcp-tokens", cookies={gw.COOKIE: tok}, headers=h, json={"name": "x", "scope": "admin", "days": 7})
        assert r.status == 400  # a developer cannot make an admin token
        listed = await (await c.get("/api/me/mcp-tokens", cookies={gw.COOKIE: tok})).json()
        assert "admin" not in listed["scopes"]
        _, toks, _, _ = await _connect(app, c, gh_id=42, scope="admin")

        def rpc(method, params=None):
            return c.post("/mcp", headers={"Authorization": "Bearer " + toks["access_token"]},
                          json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}})
        names = {t["name"] for t in (await (await rpc("tools/list")).json())["result"]["tools"]}
        assert {"server_status", "audit_log", "list_people", "security_overview", "create_service", "delete_service"} <= names
        tools = {t["name"]: t for t in (await (await rpc("tools/list")).json())["result"]["tools"]}
        assert tools["delete_service"]["annotations"]["destructiveHint"] and "perm" not in tools["delete_service"]
        res = (await (await rpc("tools/call", {"name": "audit_log", "arguments": {"limit": 5}})).json())["result"]
        assert not res["isError"] and res["structuredContent"]["audit"]
        res = (await (await rpc("tools/call", {"name": "list_people", "arguments": {}})).json())["result"]
        assert [d["login"] for d in res["structuredContent"]["developers"]] == ["dev1"]
        # every service is reachable in admin scope — not only the ones the admin made
        assert gw.mcp_role.__doc__ and "admin scope" in gw.mcp_role.__doc__
        res = (await (await rpc("tools/call", {"name": "delete_service", "arguments": {"service": "shop", "confirm": "shp"}})).json())["result"]
        assert res["isError"] and "confirm" in res["content"][0]["text"]
        # a limited admin gets only the tools of their permissions
        app[gw.K_PEOPLE].add_admin(55, "adm", "A", "", "mirkomilcoder", "admin", ["audit"])
        tid, pat = app[gw.K_TOKENS].create(55, "lim", "admin", 7)
        r = await c.post("/mcp", headers={"Authorization": "Bearer " + pat},
                         json={"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}})
        names = {t["name"] for t in (await r.json())["result"]["tools"]}
        assert "audit_log" in names and "server_status" in names and "list_people" not in names and "create_service" not in names
        r = await c.post("/mcp", headers={"Authorization": "Bearer " + pat},
                         json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "list_sessions", "arguments": {}}})
        assert (await r.json())["result"]["isError"]
        # removed from staff: the admin token falls back to a developer's reach, it does not keep the server
        app[gw.K_PEOPLE].remove_admin(55)
        app[gw.K_PEOPLE].add(55, "adm", "A", "", "mirkomilcoder")  # now a developer
        r = await c.post("/mcp", headers={"Authorization": "Bearer " + pat},
                         json={"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}})
        names = {t["name"] for t in (await r.json())["result"]["tools"]}
        assert "audit_log" not in names and "server_status" not in names and "set_variables" in names
    run(tmp_path, s)


def test_secret_files_are_refused_in_any_letter_case():
    for p in (".env", "app/.env.local", ".ENV", "certs/KEY.PEM", "x/server.Key"):
        assert gw.SECRET_FILE.search(p), p
    for p in ("env.py", "README.md", "keys/notes.txt", ".envrc/x"):
        assert not gw.SECRET_FILE.search(p), p


def test_one_address_cannot_flood_the_pending_consent_list(tmp_path):
    async def s(app, c):
        client = await (await c.post("/oauth/register", json={"redirect_uris": [CLAUDE]})).json()
        _, ch = pkce()
        q = {"response_type": "code", "client_id": client["client_id"], "redirect_uri": CLAUDE,
             "code_challenge": ch, "code_challenge_method": "S256"}
        codes = [(await c.get("/oauth/authorize", params=q, allow_redirects=False)).status for _ in range(65)]
        assert codes[:60] == [200] * 60 and codes[60:] == [400] * 5  # 60 in ten minutes, then a refusal page
        assert len(app[gw.K_OAUTH_PENDING].items) == 60
    run(tmp_path, s)
