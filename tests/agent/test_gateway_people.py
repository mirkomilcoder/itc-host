"""Owner vs developer: what a developer can reach, and the owner's admin API."""

import pytest

from mirkomil.gateway.people import People, clean_limits

aiohttp = pytest.importorskip("aiohttp")
from test_gateway_http import ORIGIN, login, run  # noqa: E402

from mirkomil.gateway import app as gw  # noqa: E402

DEV = 77


def test_people_store(tmp_path):
    p = People(tmp_path / "p.db")
    assert not p.is_developer(DEV)
    p.add(DEV, "dev1", "Dev", "", "mirkomilcoder", {"mem_mb": 2048})
    assert p.is_developer(DEV)
    d = p.developers()[0]
    assert d["mem_mb"] == 2048 and d["cpu_pct"] == 100 and d["disk_gb"] == 5
    p.share("shop", DEV, "view")
    assert p.role_in("shop", DEV) == "view" and p.projects_of(DEV) == {"shop": "view"}
    p.share("shop", DEV, "deploy")
    assert p.members_of("shop")[0]["role"] == "deploy"
    with pytest.raises(ValueError):
        p.share("shop", DEV, "owner")
    p.update(DEV, disabled=True)
    assert not p.is_developer(DEV)
    p.remove(DEV)
    assert p.developers() == [] and p.projects_of(DEV) == {}
    p.log(1, "a", "login", ip="1.1.1.1")
    assert p.audit()[0]["action"] == "login"


def test_limits_are_bounded():
    assert clean_limits({"cpu_pct": 50}) == {"cpu_pct": 50}
    for bad in ({"cpu_pct": 0}, {"mem_mb": 10**6}, {"disk_gb": -1}):
        with pytest.raises(ValueError):
            clean_limits(bad)


def as_dev(app, shared=None):
    app[gw.K_PEOPLE].add(DEV, "dev1", "Dev", "", "mirkomilcoder")
    for name, role in (shared or {}).items():
        app[gw.K_PEOPLE].share(name, DEV, role)
    return login(app, gh_id=DEV)


def test_developer_cannot_reach_admin_parts(tmp_path):
    async def s(app, c):
        tok, csrf = as_dev(app, {"shop": "view"})
        ck = {gw.COOKIE: tok}
        h = {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}
        r = await c.get("/api/session", cookies=ck)
        me = (await r.json())["user"]
        assert me["role"] == "developer" and me["projects"] == {"shop": "view"}
        for path in ("/api/logs", "/api/fs/list", "/api/sessions", "/api/admin/users", "/api/admin/audit",
                     "/api/v1/status", "/api/v1/users", "/api/v1/databases", "/api/v1/tunnel"):
            r = await c.get(path, cookies=ck)
            assert r.status == 403, path
        r = await c.get("/api/terminal", cookies=ck, headers={"Origin": ORIGIN})
        assert r.status == 403
        # not shared / not allowed with "view"
        for method, path in (("GET", "/api/v1/apps/other"), ("GET", "/api/v1/apps/shop/env"),
                             ("POST", "/api/v1/apps/shop/deploy"), ("POST", "/api/v1/apps"),
                             ("POST", "/api/v1/apps/shop/env")):
            r = await c.request(method, path, cookies=ck, headers=h)
            assert r.status == 403, (method, path)
        r = await c.post("/api/admin/users", cookies=ck, headers=h, json={"login": "x"})
        assert r.status == 403
    run(tmp_path, s)


def test_disabled_developer_is_logged_out(tmp_path):
    async def s(app, c):
        tok, _ = as_dev(app)
        app[gw.K_PEOPLE].update(DEV, disabled=True)
        r = await c.get("/api/session", cookies={gw.COOKIE: tok})
        assert r.status == 401
    run(tmp_path, s)


def test_owner_shares_and_audits(tmp_path):
    async def s(app, c):
        app[gw.K_PEOPLE].add(DEV, "dev1", "Dev", "", "mirkomilcoder")
        tok, csrf = login(app)
        ck, h = {gw.COOKIE: tok}, {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}
        r = await c.get("/api/session", cookies=ck)
        assert (await r.json())["user"]["role"] == "admin"
        r = await c.post("/api/admin/share", cookies=ck, headers=h, json={"app": "shop", "gh_id": DEV, "role": "deploy"})
        assert r.status == 200 and (await r.json())["members"][0]["role"] == "deploy"
        r = await c.post("/api/admin/share", cookies=ck, headers=h, json={"app": "shop", "gh_id": 5, "role": "view"})
        assert r.status == 400  # not a developer
        r = await c.post(f"/api/admin/users/{DEV}", cookies=ck, headers=h, json={"cpu_pct": 9999})
        assert r.status == 400
        r = await c.post(f"/api/admin/users/{DEV}", cookies=ck, headers=h, json={"cpu_pct": 200})
        assert r.status == 200
        r = await c.get("/api/admin/users", cookies=ck)
        d = (await r.json())["developers"][0]
        assert d["cpu_pct"] == 200 and d["projects"] == {"shop": "deploy"}
        r = await c.post(f"/api/admin/users/{DEV}/delete", cookies=ck, headers=h)
        assert r.status == 200
        r = await c.get("/api/admin/audit", cookies=ck)
        actions = [a["action"] for a in (await r.json())["audit"]]
        assert actions[:3] == ["dev.remove", "dev.update", "project.share"]
    run(tmp_path, s)
