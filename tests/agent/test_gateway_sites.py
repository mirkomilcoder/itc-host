"""Public domains (Cloudflare) next to the Tailscale name: Host allowlist, per-domain origin,
owner tools only over Tailscale, and the one-time login hand-off between domains."""

import hashlib
from urllib.parse import parse_qs, urlsplit

import pytest

aiohttp = pytest.importorskip("aiohttp")
from test_gateway_http import ORIGIN, login, run  # noqa: E402

from itc_host.gateway import app as gw  # noqa: E402
from itc_host.gateway.sites import Sites  # noqa: E402

PUB = "panel.misol.uz"
DEVP = "dev.jelair.uz"


def with_sites(app, login_host=""):
    app[gw.K_SITES].apply({"sites": [{"host": PUB, "page": "panel"}, {"host": DEVP, "page": "developer"}],
                           "login_host": login_host}, save=False)


def test_sites_parsing():
    s = Sites("https://server.ts.net:8443")
    s.apply({"sites": [{"host": "A.uz", "page": "panel"}, {"host": "bad host", "page": "panel"},
                       {"host": "x.uz", "page": "root"}, {"host": "server.ts.net:8443", "page": "panel"}],
             "login_host": "x.uz"}, save=False)
    assert s.hosts == {"a.uz": "panel"} and s.login_host == ""  # login host must be a panel site
    assert s.of("evil.example") is None and s.of("a.uz").public and not s.of("server.ts.net:8443").public
    assert s.page_of_origin("https://a.uz") == "panel" and s.page_of_origin("http://a.uz") is None
    assert s.page_of_origin("https://a.uz:444") is None


def test_unknown_host_refused(tmp_path):
    async def s(app, c):
        r = await c.get("/", headers={"Host": "evil.example"})
        assert r.status == 421
        r = await c.get("/healthz", headers={"Host": "evil.example"})
        assert r.status == 200
    run(tmp_path, s)


def test_public_domain_origin_and_owner_tools(tmp_path):
    async def s(app, c):
        with_sites(app)
        tok, csrf = login(app)
        ck = {gw.COOKIE: tok}
        r = await c.get("/api/session", cookies=ck, headers={"Host": PUB})
        assert r.status == 200 and (await r.json())["user"]["site"] == {"page": "panel", "public": True}
        # POST from the public domain needs the public domain's Origin, not the Tailscale one
        r = await c.post("/auth/logout", cookies=ck, headers={"Host": PUB, "Origin": ORIGIN, gw.CSRF_HEADER: csrf})
        assert r.status == 403
        for path in ("/api/fs/list", "/api/logs"):
            r = await c.get(path, cookies=ck, headers={"Host": PUB})
            assert r.status == 403 and (await r.json())["error"] == "tailscale_only"
        r = await c.get("/api/terminal", cookies=ck, headers={"Host": PUB, "Origin": "https://" + PUB})
        assert r.status == 403 and (await r.json())["error"] == "password"  # the owner's shell: Linux password first
        r = await c.post("/api/terminal/unlock", cookies=ck, json={"password": 5},
                         headers={"Host": PUB, "Origin": "https://" + PUB, gw.CSRF_HEADER: csrf})
        assert r.status == 403 and (await r.json())["error"] == "password"
        # owners don't use the developer portal; the session there says where their panel is
        r = await c.get("/api/session", cookies=ck, headers={"Host": DEVP})
        assert r.status == 200 and (await r.json())["user"]["site"]["home"] == "https://" + PUB
        r = await c.get("/api/admin/users", cookies=ck, headers={"Host": DEVP})
        assert r.status == 403 and (await r.json())["error"] == "developer_portal"
        r = await c.post("/auth/logout", cookies=ck, headers={"Host": PUB, "Origin": "https://" + PUB, gw.CSRF_HEADER: csrf})
        assert r.status == 200
    run(tmp_path, s)


def test_admin_only_domain_keeps_developers_out(tmp_path):
    adm = "admin.misol.uz"

    async def s(app, c):
        app[gw.K_SITES].apply({"sites": [{"host": adm, "page": "admin"}], "login_host": adm}, save=False)
        assert app[gw.K_SITES].login_host == adm  # an admin-only domain can host the GitHub login
        app[gw.K_PEOPLE].add(77, "dev1", "Dev", "", "mirkomilcoder")
        tok, _ = login(app, gh_id=77)
        r = await c.get("/api/session", cookies={gw.COOKIE: tok}, headers={"Host": adm})
        assert r.status == 200 and (await r.json())["user"]["site"]["page"] == "admin"
        r = await c.get("/api/v1/apps", cookies={gw.COOKIE: tok}, headers={"Host": adm})
        assert r.status == 403 and (await r.json())["error"] == "admin_portal"
        r = await c.get("/api/session", cookies={gw.COOKIE: tok}, headers={"Host": adm})
        assert (await r.json())["user"]["site"]["home"] == ORIGIN  # no developer domain: the Tailscale name
        tok, _ = login(app)  # the owner is fine there
        r = await c.get("/api/admin/users", cookies={gw.COOKIE: tok}, headers={"Host": adm})
        assert r.status != 403
    run(tmp_path, s)


def test_login_from_other_domain_goes_through_login_domain(tmp_path):
    async def s(app, c):
        with_sites(app, login_host=PUB)
        # Tailscale name is not the login domain: bounce there with a nonce hash, nonce kept in a cookie
        r = await c.get("/auth/github", allow_redirects=False)
        assert r.status == 302
        loc = urlsplit(r.headers["Location"])
        assert loc.netloc == PUB and loc.path == "/auth/github"
        q = parse_qs(loc.query)
        assert q["to"] == [ORIGIN] and len(q["n"][0]) == 64
        assert gw.PRE_COOKIE in r.cookies and r.cookies[gw.PRE_COOKIE]["samesite"] == "Lax"
        # the login domain sends GitHub its own callback
        r = await c.get("/auth/github", params={"to": ORIGIN, "n": q["n"][0]}, headers={"Host": PUB}, allow_redirects=False)
        gh = parse_qs(urlsplit(r.headers["Location"]).query)
        assert gh["redirect_uri"] == [f"https://{PUB}/auth/github/callback"]
        # a foreign "to" is refused
        r = await c.get("/auth/github", params={"to": "https://evil.example", "n": "a" * 64}, headers={"Host": PUB})
        assert "login_error=state" in await r.text()
        # GitHub never returns to a non-login domain
        r = await c.get("/auth/github/callback", params={"state": gh["state"][0], "code": "x"})
        assert "login_error=state" in await r.text()
    run(tmp_path, s)


def test_handoff_single_use_and_bound_to_browser(tmp_path):
    async def s(app, c):
        with_sites(app, login_host=PUB)
        nonce = "n" * 43
        nh = hashlib.sha256(nonce.encode()).hexdigest()
        ho = app[gw.K_HANDOFF]
        import time
        ho["good"] = {"gh_id": 42, "login": "mirkomilcoder", "name": "M", "avatar": "", "to": ORIGIN, "n": nh,
                      "exp": time.monotonic() + 60}
        ho["other"] = dict(ho["good"])
        r = await c.get("/auth/handoff", params={"code": "other"}, cookies={gw.PRE_COOKIE: "wrong"})
        assert "login_error=state" in await r.text() and gw.COOKIE not in r.cookies  # another browser: no
        r = await c.get("/auth/handoff", params={"code": "good"}, cookies={gw.PRE_COOKIE: nonce})
        assert gw.COOKIE in r.cookies and r.cookies[gw.COOKIE]["samesite"] == "Strict"
        r = await c.get("/auth/handoff", params={"code": "good"}, cookies={gw.PRE_COOKIE: nonce})
        assert "login_error=state" in await r.text()  # single use
    run(tmp_path, s)
