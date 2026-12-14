"""OAuth store for the MCP endpoint (no aiohttp needed): registration, PKCE, codes, refresh rotation."""

import base64
import hashlib
import sqlite3

import pytest

from itc_host.gateway import oauth as oamod
from itc_host.gateway.oauth import OAuth, OAuthError

RES = ("https://panel.test/mcp", "https://panel.test")
CB = "https://claude.ai/api/mcp/auth_callback"


def pkce():
    verifier = "v" * 20 + "-._~" + "x" * 30
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return verifier, challenge


def store(now):
    return OAuth(sqlite3.connect(":memory:", isolation_level=None), now=lambda: now[0])


def authorize(oa, client, challenge, **extra):
    q = {"response_type": "code", "client_id": client["client_id"], "redirect_uri": CB, "state": "st",
         "code_challenge": challenge, "code_challenge_method": "S256", **extra}
    return oa.start(q, client, RES)


def test_redirect_uris():
    assert oamod.redirect_ok(CB) and oamod.redirect_ok("http://localhost:33418/callback")
    assert oamod.redirect_ok("http://127.0.0.1:5000/cb")
    assert not oamod.redirect_ok("http://evil.example/cb")  # plain http only back to this computer
    assert not oamod.redirect_ok("https://a.example/cb#frag") and not oamod.redirect_ok("javascript:alert(1)")
    assert not oamod.redirect_ok("https://user:pw@a.example/cb")


def test_cimd_ids_and_documents():
    url = "https://claude.ai/oauth/mcp-client-metadata"
    assert oamod.is_cimd(url)
    assert not oamod.is_cimd("https://claude.ai") and not oamod.is_cimd("http://claude.ai/x")
    assert not oamod.is_cimd("https://localhost/x") and not oamod.is_cimd("itc_cl_abc")
    c = oamod.client_from_metadata(url, {"client_id": url, "client_name": "Claude", "redirect_uris": [CB]})
    assert c["name"] == "Claude" and c["redirect_uris"] == [CB] and c["auth_method"] == "none"
    with pytest.raises(OAuthError):
        oamod.client_from_metadata(url, {"client_id": "https://other.example/x", "redirect_uris": [CB]})
    with pytest.raises(OAuthError):
        oamod.client_from_metadata(url, {"client_id": url, "redirect_uris": ["http://evil.example/cb"]})


def test_registration():
    oa = store([1000.0])
    pub = oa.register({"redirect_uris": [CB], "client_name": "Claude", "token_endpoint_auth_method": "none",
                       "grant_types": ["authorization_code", "refresh_token"]})
    assert pub["client_id"].startswith("itc_cl_") and "client_secret" not in pub
    conf = oa.register({"redirect_uris": [CB], "client_name": "<b>X</b>"})  # RFC 7591 default: client_secret_basic
    assert conf["client_secret"] and conf["client_name"] == "bX/b"
    c = oa.client(conf["client_id"])
    assert OAuth.client_secret_ok(c, conf["client_secret"]) and not OAuth.client_secret_ok(c, "wrong")
    assert OAuth.client_secret_ok(oa.client(pub["client_id"]), None)
    for bad in ({}, {"redirect_uris": []}, {"redirect_uris": ["http://evil.example/cb"]},
                {"redirect_uris": [CB], "grant_types": ["password"]}, {"redirect_uris": [CB], "response_types": ["token"]}):
        with pytest.raises(OAuthError):
            oa.register(bad)


def test_authorize_checks():
    now = [1000.0]
    oa = store(now)
    client = oa.client(oa.register({"redirect_uris": [CB], "token_endpoint_auth_method": "none"})["client_id"])
    _, ch = pkce()
    with pytest.raises(OAuthError) as e:
        authorize(oa, client, ch, redirect_uri="https://evil.example/cb")
    assert not getattr(e.value, "redirect", "")  # never sent back to an unknown address
    with pytest.raises(OAuthError) as e:
        authorize(oa, client, ch, code_challenge_method="plain")
    assert e.value.redirect == CB and e.value.state == "st"  # known address: the error goes back to the client
    with pytest.raises(OAuthError) as e:
        authorize(oa, client, ch, resource="https://other.example/mcp")
    assert e.value.code == "invalid_target"
    p = authorize(oa, client, ch, scope="read deploy write", resource="https://panel.test/mcp")
    assert p["scope"] == "write" and oa.peek(p["rid"])
    assert authorize(oa, client, ch)["scope"] == oamod.DEFAULT_SCOPE
    now[0] += oamod.PENDING_TTL + 1
    assert oa.peek(p["rid"]) is None


def test_code_exchange_refresh_and_revoke():
    now = [1000.0]
    oa = store(now)
    cid = oa.register({"redirect_uris": [CB], "token_endpoint_auth_method": "none"})["client_id"]
    client = oa.client(cid)
    verifier, ch = pkce()
    p = oa.take(authorize(oa, client, ch)["rid"])
    code = oa.issue_code(p, 42, "deploy")
    with pytest.raises(OAuthError):
        oa.exchange(code, cid, CB, "w" * 50)  # wrong verifier: and the code is spent
    with pytest.raises(OAuthError):
        oa.exchange(code, cid, CB, verifier)
    code = oa.issue_code(p, 42, "deploy")
    with pytest.raises(OAuthError):
        oa.exchange(code, "itc_cl_other", CB, verifier)
    code = oa.issue_code(p, 42, "deploy")
    out, item = oa.exchange(code, cid, CB, verifier)
    assert item["gh_id"] == 42 and out["scope"] == "deploy" and out["access_token"].startswith("itc_oat_")
    tok = oa.check(out["access_token"], "1.1.1.1")
    assert tok == {"id": tok["id"], "kind": "oauth", "gh_id": 42, "name": "MCP client", "scope": "deploy"}
    assert oa.check(out["refresh_token"]) is None  # a refresh token is not an access token
    # refresh rotates both; the old ones stop working; it cannot widen the scope
    with pytest.raises(OAuthError):
        oa.refresh(out["refresh_token"], cid, "write")
    new, gh = oa.refresh(out["refresh_token"], cid)
    assert gh == 42 and oa.check(out["access_token"]) is None and oa.check(new["access_token"])
    with pytest.raises(OAuthError):
        oa.refresh(out["refresh_token"], cid)
    with pytest.raises(OAuthError):
        oa.refresh(new["refresh_token"], "itc_cl_other")
    narrow, _ = oa.refresh(new["refresh_token"], cid, "read")
    assert narrow["scope"] == "read"
    # access tokens live an hour
    now[0] += oamod.ACCESS_TTL + 1
    assert oa.check(narrow["access_token"]) is None
    assert [g["client_name"] for g in oa.of(42)] == ["MCP client"]
    oa.revoke_token(narrow["refresh_token"])
    assert oa.of(42) == []


def test_panel_revoke_and_end_all():
    now = [1000.0]
    oa = store(now)
    cid = oa.register({"redirect_uris": [CB], "token_endpoint_auth_method": "none"})["client_id"]
    v, ch = pkce()
    grants = {}
    for gh in (1, 2):
        p = oa.take(authorize(oa, oa.client(cid), ch)["rid"])
        grants[gh] = oa.exchange(oa.issue_code(p, gh, "read"), cid, CB, v)[0]
    gid = oa.of(1)[0]["id"]
    assert not oa.revoke(2, gid) and oa.revoke(1, gid)  # only one's own
    assert oa.check(grants[1]["access_token"]) is None and oa.check(grants[2]["access_token"])
    oa.revoke_all_except([])
    assert oa.check(grants[2]["access_token"]) is None


def test_codes_expire_and_are_single_use():
    now = [1000.0]
    oa = store(now)
    cid = oa.register({"redirect_uris": [CB], "token_endpoint_auth_method": "none"})["client_id"]
    v, ch = pkce()
    p = oa.take(authorize(oa, oa.client(cid), ch)["rid"])
    code = oa.issue_code(p, 1, "read")
    now[0] += oamod.CODE_TTL + 1
    with pytest.raises(OAuthError):
        oa.exchange(code, cid, CB, v)
