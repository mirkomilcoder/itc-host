"""Owner vs developer: what a developer can reach, and the owner's admin API."""
import asyncio
import json

import pytest

from itc_host.gateway.groups import Groups
from itc_host.gateway.people import People, clean_limits

aiohttp = pytest.importorskip("aiohttp")
from test_gateway_http import ORIGIN, login, run  # noqa: E402

from itc_host.gateway import app as gw  # noqa: E402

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
        p.share("shop", DEV, "admin")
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
        # a developer's terminal needs itc-devenv (their own Linux user); never the owner's shell
        old, gw.DEVENV = gw.DEVENV, str(tmp_path / "no-devenv")
        try:
            r = await c.get("/api/terminal", cookies=ck, headers={"Origin": ORIGIN})
            assert r.status == 503
        finally:
            gw.DEVENV = old
        # not shared / not allowed with "view"
        for method, path in (("GET", "/api/v1/apps/other"), ("GET", "/api/v1/apps/shop/env"),
                             ("POST", "/api/v1/apps/shop/deploy"), ("POST", "/api/v1/apps/shop/delete"),
                             ("POST", "/api/v1/apps/shop/env"), ("POST", "/api/v1/apps/shop/settings"),
                             ("POST", "/api/v1/apps/shop/domains"), ("POST", "/api/v1/apps/shop/domains/check"),
                             ("POST", "/api/v1/apps/shop/domains/remove"), ("GET", "/api/v1/apps/other/domains")):
            r = await c.request(method, path, cookies=ck, headers=h)
            assert r.status == 403, (method, path)
        r = await c.post("/api/admin/users", cookies=ck, headers=h, json={"login": "x"})
        assert r.status == 403
        # own new project: bounded by the developer's own share (defaults 100% CPU, 1024 MB)
        r = await c.post("/api/v1/apps", cookies=ck, headers=h, json={"name": "x", "repo": "r", "mem_mb": 2048, "cpus": 2})
        assert r.status == 403 and (await r.json())["error"] == "over_quota_mem"
        r = await c.post("/api/v1/apps", cookies=ck, headers=h, json={"name": "y", "repo": "r", "mem_mb": 700, "cpus": 0.3})
        assert r.status == 400 and (await r.json())["error"] == "plan"  # only the standard plans
        r = await c.post("/api/v1/apps", cookies=ck, headers=h, json={"name": "../etc", "repo": "r"})
        assert r.status == 400
        r = await c.get("/api/me/usage", cookies=ck)
        assert r.status == 200 and "limit" in await r.json()
    run(tmp_path, s)


def test_developer_share_is_for_all_projects_together(tmp_path):
    """1024 MB share: 700 MB already used elsewhere leaves 324 MB; sizes are plans; lowering is always allowed."""
    class Req(dict):
        app = {}
    import json as _json
    p = People(tmp_path / "p.db")
    p.add(DEV, "dev1", "Dev", "", "boss")  # 1024 MB, 100% CPU
    req = Req()
    req.app = {gw.K_PEOPLE: p}
    req[gw.K_SESS] = type("S", (), {"gh_id": DEV})()

    def cap(doc, creating=False, taken=(700, 0.5, 0, 0.0)):
        return _json.loads(gw.dev_capped(req, _json.dumps(doc).encode(), creating, taken))

    assert cap({"mem_mb": 256, "cpus": 0.25}) == {"mem_mb": 256, "cpus": 0.25}  # Kichik fits
    with pytest.raises(aiohttp.web.HTTPForbidden):
        cap({"mem_mb": 512, "cpus": 0.5})  # Standart does not
    with pytest.raises(aiohttp.web.HTTPForbidden):
        cap({"mem_mb": 256, "cpus": 0.25}, taken=(0, 0.8, 0, 0.0))  # CPU share used up
    with pytest.raises(aiohttp.web.HTTPBadRequest):
        cap({"mem_mb": 300, "cpus": 0.3})  # not a plan
    with pytest.raises(aiohttp.web.HTTPBadRequest):
        cap({"mem_mb": 512}, taken=(0, 0.0, 256, 0.25))  # half a plan: 512 MB with 0.25 CPU
    # no size given: Standart when it fits, else the biggest smaller plan that does
    assert cap({"name": "new", "repo": "r"}, creating=True) == {"name": "new", "repo": "r", "mem_mb": 256, "cpus": 0.25}
    assert cap({"name": "new", "repo": "r"}, creating=True, taken=(0, 0.0, 0, 0.0))["mem_mb"] == 512
    assert cap({"mem_mb": 512, "cpus": 0.5}, taken=(900, 0.5, 900, 0.5))["mem_mb"] == 512  # lowering an over-share project


def test_owner_role_covers_everything_in_own_project(tmp_path):
    from itc_host.gateway.people import MEMBER_ROLES
    assert MEMBER_ROLES.index("owner") > MEMBER_ROLES.index("deploy") > MEMBER_ROLES.index("view")
    p = People(tmp_path / "p.db")
    p.add(DEV, "dev1", "Dev", "", "boss")
    p.share("site", DEV, "owner")
    p.forget_app("site")
    assert p.role_in("site", DEV) is None  # a new project with the same name starts clean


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


def test_second_super_admin(tmp_path):
    """Owner (gateway.env) + at most four admins it adds; only the owner manages admins."""
    async def s(app, c):
        people = app[gw.K_PEOPLE]
        people.add_admin(55, "second", "Second", "", "mirkomilcoder")
        for i in range(56, 59):
            people.add_admin(i, f"a{i}", "", "", "mirkomilcoder")
        tok, csrf = login(app, gh_id=55)
        ck, h = {gw.COOKIE: tok}, {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}
        me = (await (await c.get("/api/session", cookies=ck)).json())["user"]
        assert me["role"] == "admin" and me["owner"] is False
        r = await c.get("/api/admin/users", cookies=ck)
        assert r.status == 200  # a full super admin...
        r = await c.post("/api/admin/admins", cookies=ck, headers=h, json={"login": "third", "level": "super"})
        assert r.status == 403  # ...but cannot add super admins
        r = await c.post("/api/admin/admins/56/delete", cookies=ck, headers=h)
        assert r.status == 403  # nor remove one
        otok, ocsrf = login(app)
        ock, oh = {gw.COOKIE: otok}, {"Origin": ORIGIN, gw.CSRF_HEADER: ocsrf}
        body = await (await c.get("/api/admin/admins", cookies=ock)).json()
        assert body["can_manage"] and len(body["admins"]) == 4 and body["max"] == 5
        r = await c.post("/api/admin/admins", cookies=ock, headers=oh, json={"login": "sixth", "level": "super"})
        assert r.status == 409  # owner + 4 = full, before even asking GitHub
        r = await c.post("/api/admin/admins/55/delete", cookies=ock, headers=oh)
        assert r.status == 200
        r = await c.get("/api/session", cookies=ck)
        assert r.status == 401  # removed admin is logged out at once
    run(tmp_path, s)


def test_promote_developer_to_super_admin(tmp_path):
    """Owner turns a developer into a super admin straight from the developers list."""
    async def s(app, c):
        people = app[gw.K_PEOPLE]
        people.add(77, "dev", "Dev", "", "mirkomilcoder")
        people.add(78, "dev2", "Dev2", "", "mirkomilcoder")
        dtok, dcsrf = login(app, gh_id=77)
        otok, ocsrf = login(app)
        ock, oh = {gw.COOKIE: otok}, {"Origin": ORIGIN, gw.CSRF_HEADER: ocsrf}
        people.add_admin(55, "second", "Second", "", "mirkomilcoder")
        atok, acsrf = login(app, gh_id=55)
        r = await c.post("/api/admin/users/77/promote", cookies={gw.COOKIE: atok},
                         headers={"Origin": ORIGIN, gw.CSRF_HEADER: acsrf})
        assert r.status == 403  # only the owner promotes
        r = await c.post("/api/admin/users/77/promote", cookies=ock, headers=oh)
        assert r.status == 200
        assert people.is_admin(77) and not people.is_developer(77)
        assert (await c.get("/api/session", cookies={gw.COOKIE: dtok})).status == 401  # re-login as admin
        assert [d["gh_id"] for d in (await (await c.get("/api/admin/users", cookies=ock)).json())["developers"]] == [78]
        r = await c.post("/api/admin/users/999/promote", cookies=ock, headers=oh)
        assert r.status == 404
        for i in (56, 57):
            people.add_admin(i, f"a{i}", "", "", "mirkomilcoder")
        r = await c.post("/api/admin/users/78/promote", cookies=ock, headers=oh)
        assert r.status == 409 and people.is_developer(78)  # owner + 4 = full
    run(tmp_path, s)


def test_admin_levels_and_perms(tmp_path):
    """Super admin manages admins (not super admins); an admin reaches only its perms."""
    async def s(app, c):
        people = app[gw.K_PEOPLE]
        people.add_admin(55, "boss", "Boss", "", "mirkomilcoder")  # super by default
        people.add_admin(60, "ops", "Ops", "", "boss", "admin", None)  # default perms
        people.add(77, "dev", "Dev", "", "mirkomilcoder")
        stok, scsrf = login(app, gh_id=55)
        sk, sh = {gw.COOKIE: stok}, {"Origin": ORIGIN, gw.CSRF_HEADER: scsrf}
        atok, _ = login(app, gh_id=60)
        ak = {gw.COOKIE: atok}

        me = (await (await c.get("/api/session", cookies=ak)).json())["user"]
        assert me["role"] == "admin" and me["level"] == "admin" and me["perms"] == ["monitoring", "projects"]
        sme = (await (await c.get("/api/session", cookies=sk)).json())["user"]
        assert sme["level"] == "super" and set(sme["perms"]) == set(gw.PERMS) - {"terminal", "files"}  # those two: the server owner only
        # the admin: projects + monitoring only
        for path in ("/api/fs/list", "/api/terminal", "/api/admin/users", "/api/admin/audit", "/api/admin/bot",
                     "/api/v1/tunnel", "/api/sessions", "/api/admin/admins", "/api/v1/settings"):
            assert (await c.get(path, cookies=ak)).status == 403, path
        assert gw.admin_may("GET", "/api/v1/apps/shop", frozenset({"projects"}))
        assert gw.admin_may("GET", "/api/v1/history", frozenset({"monitoring"}))
        assert not gw.admin_may("GET", "/api/v1/appsx", frozenset({"projects"}))
        assert gw.admin_may("GET", "/api/v1/status", frozenset())

        # super admin: give the admin the developers page, then promote a developer to admin
        r = await c.post("/api/admin/admins/60", cookies=sk, headers=sh, json={"perms": ["projects", "developers", "bogus"]})
        assert r.status == 200 and people.staff(60) == ("admin", frozenset({"projects", "developers"}))
        assert (await c.get("/api/admin/users", cookies=ak)).status == 200
        r = await c.post("/api/admin/users/77/promote", cookies=sk, headers=sh, json={"level": "admin", "perms": ["files"]})
        assert r.status == 200 and people.staff(77) == ("admin", frozenset({"files"}))
        # ...but cannot make super admins, change one, or turn an admin into one
        r = await c.post("/api/admin/admins/60", cookies=sk, headers=sh, json={"level": "super"})
        assert r.status == 403
        r = await c.post("/api/admin/admins/55", cookies=sk, headers=sh, json={"perms": []})
        assert r.status == 403
        r = await c.post("/api/admin/admins/77/delete", cookies=sk, headers=sh)
        assert r.status == 200 and people.staff(77) is None
        # a limited admin manages nobody, even with the developers perm
        atok, acsrf = login(app, gh_id=60)
        r = await c.post("/api/admin/users/77/promote", cookies={gw.COOKIE: atok},
                         headers={"Origin": ORIGIN, gw.CSRF_HEADER: acsrf}, json={"level": "admin"})
        assert r.status in (403, 404)
        # owner moves the admin up to super
        otok, ocsrf = login(app)
        r = await c.post("/api/admin/admins/60", cookies={gw.COOKIE: otok},
                         headers={"Origin": ORIGIN, gw.CSRF_HEADER: ocsrf}, json={"level": "super"})
        assert r.status == 200 and people.staff(60)[0] == "super"
        assert gw.bot_role(app, 60) == "admin"
    run(tmp_path, s)


def test_old_admin_rows_become_super(tmp_path):
    import sqlite3
    db = sqlite3.connect(str(tmp_path / "p.db"))
    db.execute("CREATE TABLE admins (gh_id INTEGER PRIMARY KEY, login TEXT, name TEXT, avatar TEXT,"
               " added_by TEXT, added_at INTEGER, last_login INTEGER)")
    db.execute("INSERT INTO admins (gh_id, login) VALUES (5, 'old')")
    db.commit()
    db.close()
    p = People(tmp_path / "p.db")
    assert p.staff(5)[0] == "super" and p.admins()[0]["level"] == "super"


def test_presence_online_until_last_tab_closes():
    from itc_host.gateway.presence import Presence
    p = Presence(now=lambda: 100)
    assert p.join(7) is True and p.join(7) is False  # two tabs
    assert p.online() == [7]
    assert p.leave(7) is False and p.online() == [7]  # one tab still open
    assert p.leave(7) is True and p.online() == []    # offline at once
    assert '"7": 100' in p.snapshot()                  # last seen kept


def test_presence_socket_needs_login_and_own_origin(tmp_path):
    async def s(app, c):
        r = await c.get("/api/presence", headers={"Origin": ORIGIN})
        assert r.status == 401
        tok, _ = as_dev(app)
        with pytest.raises(aiohttp.WSServerHandshakeError) as e:
            await c.ws_connect("/api/presence", headers={"Origin": "https://evil.example", "Cookie": f"{gw.COOKIE}={tok}"})
        assert e.value.status == 403  # cross-site WebSocket hijacking refused
        ws = await c.ws_connect("/api/presence", headers={"Origin": ORIGIN, "Cookie": f"{gw.COOKIE}={tok}"})
        await asyncio.sleep(0.05)
        assert app[gw.K_PRESENCE].online() == [DEV]
        await ws.close()
        await asyncio.sleep(0.05)
        assert app[gw.K_PRESENCE].online() == []
    run(tmp_path, s)


def test_project_terminal_only_for_deployers(tmp_path):
    async def s(app, c):
        tok, _ = as_dev(app, {"shop": "view", "site": "deploy"})
        h = {"Origin": ORIGIN, "Cookie": f"{gw.COOKIE}={tok}"}
        with pytest.raises(aiohttp.WSServerHandshakeError) as e:
            await c.ws_connect("/api/apps/shop/terminal", headers=h)
        assert e.value.status == 403  # view-only member: no shell
        with pytest.raises(aiohttp.WSServerHandshakeError) as e:
            await c.ws_connect("/api/apps/other/terminal", headers=h)
        assert e.value.status == 403  # not shared at all
        old, gw.APPSHELL = gw.APPSHELL, str(tmp_path / "none")
        try:
            with pytest.raises(aiohttp.WSServerHandshakeError) as e:
                await c.ws_connect("/api/apps/site/terminal", headers=h)
            assert e.value.status == 503  # allowed, but the shell helper is not installed here
        finally:
            gw.APPSHELL = old
    run(tmp_path, s)


def test_projects_group_services(tmp_path):
    async def s(app, c):
        tok, csrf = login(app)
        ck, h = {gw.COOKIE: tok}, {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}
        r = await c.post("/api/projects", cookies=ck, headers=h, json={"name": "  Kafe   sayti ", "env": ""})
        p = (await r.json())["project"]
        assert p["name"] == "Kafe sayti" and [e["name"] for e in p["envs"]] == ["Production"]
        pid, prod = p["id"], p["envs"][0]["id"]
        r = await c.post(f"/api/projects/{pid}/envs", cookies=ck, headers=h, json={"name": "Staging"})
        stg = (await r.json())["id"]
        for app_name, env in (("shop", prod), ("admin-ui", stg)):
            r = await c.post("/api/projects/place", cookies=ck, headers=h, json={"app": app_name, "env": env})
            assert r.status == 200
        r = await c.get(f"/api/projects/{pid}", cookies=ck)
        assert [e["apps"] for e in (await r.json())["envs"]] == [["shop"], ["admin-ui"]]
        # a database sits on the same board; moving it to another env takes it out of the first
        for env in (prod, stg):
            r = await c.post("/api/projects/place", cookies=ck, headers=h, json={"db": "kafe-db", "env": env})
            assert r.status == 200
        r = await c.get(f"/api/projects/{pid}", cookies=ck)
        assert [e["dbs"] for e in (await r.json())["envs"]] == [[], ["kafe-db"]]
        r = await c.post("/api/projects", cookies=ck, headers=h, json={"name": ""})
        assert r.status == 400

        # a developer sees another's project only through a shared service, and can't change it
        dtok, dcsrf = as_dev(app, {"shop": "view"})
        dck, dh = {gw.COOKIE: dtok}, {"Origin": ORIGIN, gw.CSRF_HEADER: dcsrf}
        r = await c.get("/api/projects", cookies=dck)
        [seen] = (await r.json())["projects"]
        assert [e["apps"] for e in seen["envs"]] == [["shop"], []] and not seen["can_manage"]
        for path, body in ((f"/api/projects/{pid}", {"name": "x"}), (f"/api/projects/{pid}/delete", None),
                           ("/api/projects/place", {"app": "shop", "env": None}),
                           ("/api/projects/place", {"db": "kafe-db", "env": None})):
            r = await c.post(path, cookies=dck, headers=dh, json=body)
            assert r.status == 403, path
        # their own project: only their own services go in
        r = await c.post("/api/projects", cookies=dck, headers=dh, json={"name": "Mine"})
        mine = (await r.json())["project"]
        assert mine["can_manage"]
        r = await c.post("/api/projects/place", cookies=dck, headers=dh, json={"app": "shop", "env": mine["envs"][0]["id"]})
        assert r.status == 403
        app[gw.K_PEOPLE].share("blog", DEV, "owner")
        r = await c.post("/api/projects/place", cookies=dck, headers=dh, json={"app": "blog", "env": stg})
        assert r.status == 404  # not their project
        r = await c.post("/api/projects/place", cookies=dck, headers=dh, json={"app": "blog", "env": mine["envs"][0]["id"]})
        assert r.status == 200

        # the last environment stays; deleting a project only ungroups its services
        r = await c.post(f"/api/projects/{pid}/envs/{stg}/delete", cookies=ck, headers=h)
        assert r.status == 200
        r = await c.post(f"/api/projects/{pid}/envs/{prod}/delete", cookies=ck, headers=h)
        assert r.status == 400
        r = await c.post(f"/api/projects/{pid}/delete", cookies=ck, headers=h)
        assert r.status == 200
        # staff see their own projects; everyone's only with ?scope=all, for the owner and super admins
        r = await c.get("/api/projects", cookies=ck)
        assert (await r.json())["projects"] == []
        r = await c.get("/api/projects?scope=all", cookies=ck)
        assert [p["name"] for p in (await r.json())["projects"]] == ["Mine"]
        app[gw.K_PEOPLE].add_admin(55, "adm", "A", "", "mirkomilcoder", "admin", ["projects"])
        atok, _ = login(app, gh_id=55)
        r = await c.get("/api/projects?scope=all", cookies={gw.COOKIE: atok})
        assert r.status == 403
    run(tmp_path, s)


def test_staff_see_whose_each_service_is(tmp_path):
    from types import SimpleNamespace

    async def s(app, c):
        app[gw.K_PEOPLE].add(DEV, "dev1", "Dev", "", "mirkomilcoder")
        app[gw.K_PEOPLE].share("devapp", DEV, "owner")
        app[gw.K_GROUPS].set_creator("mine", 42, "mirkomilcoder")
        app[gw.K_GROUPS].set_creator("theirs", 55, "adm")
        doc = {"apps": [{"name": n} for n in ("mine", "theirs", "devapp", "old")]}

        class Req(dict):
            pass
        for level, me, mine in (("owner", 42, {"mine", "old"}), ("super", 55, {"theirs"})):
            req = Req({gw.K_SESS: SimpleNamespace(gh_id=me), gw.K_LEVEL: level})
            req.app = app
            out = json.loads(gw.mark_owners(req, json.dumps(doc).encode()))["apps"]
            assert {a["name"] for a in out if a["mine"]} == mine
            assert {a["name"]: a["owner"]["login"] for a in out} == {"mine": "mirkomilcoder", "theirs": "adm", "devapp": "dev1", "old": None}
        app[gw.K_GROUPS].forget_app("mine")
        assert "mine" not in app[gw.K_GROUPS].creators()
    run(tmp_path, s)


def test_developer_sees_only_own_databases_server_and_team(tmp_path, monkeypatch):
    status = {"hostname": "itc-1", "os": "Ubuntu", "uptime": 5, "tailscale_ip": "100.1.2.3", "ip": "9.9.9.9",
              "checks": [{"id": "disk", "severity": "warn", "title": "Disk", "detail": "/secret/path"}],
              "metrics": {"cpu": 9.0, "mem": 38.0, "disk": 21.0, "cores": 12, "mem_total": 1, "mem_used": 1, "rx_bps": 5}}
    dbs = {"databases": [{"name": "shop-db", "attached": ["shop"]}, {"name": "other-db", "attached": ["other"]}]}

    async def fake(req, path):
        return status if path == "/v1/status" else dbs
    monkeypatch.setattr(gw, "_agent_get", fake)

    async def s(app, c):
        tok, _ = as_dev(app, {"shop": "owner"})
        app[gw.K_PEOPLE].add(78, "dev2", "", "", "mirkomilcoder")
        app[gw.K_PEOPLE].share("shop", 78, "deploy")
        ck = {gw.COOKIE: tok}
        r = await c.get("/api/me/databases", cookies=ck)
        assert [d["name"] for d in (await r.json())["databases"]] == ["shop-db"]
        srv = await (await c.get("/api/me/server", cookies=ck)).json()
        assert srv["health"] == "warn" and srv["metrics"]["cores"] == 12
        assert "checks" not in srv and "tailscale_ip" not in srv and "rx_bps" not in srv["metrics"]
        team = (await (await c.get("/api/me/members", cookies=ck)).json())["projects"]
        assert team[0]["app"] == "shop" and {m["login"] for m in team[0]["members"]} == {"dev1", "dev2"}
        # the owner sees every database
        otok, _ = login(app)
        r = await c.get("/api/me/databases", cookies={gw.COOKIE: otok})
        assert len((await r.json())["databases"]) == 2
    run(tmp_path, s)


def test_itc_command_socket_maps_linux_user_to_developer(tmp_path, monkeypatch):
    """`itc` in a terminal: the kernel's peer uid -> Linux user dev<N> -> developer N, with developer rights only."""
    import sys
    import types
    assert gw.dev_of_user("dev77") == 77 and gw.dev_of_user("dev") is None and gw.dev_of_user("root") is None
    users = {1077: "dev77", 1078: "dev78", 1000: "server"}
    fake = types.SimpleNamespace(getpwuid=lambda uid: types.SimpleNamespace(pw_name=users[uid]) if uid in users else (_ for _ in ()).throw(KeyError(uid)))
    monkeypatch.setitem(sys.modules, "pwd", fake)
    caller = {"uid": 1077}
    monkeypatch.setattr(gw, "peer_uid", lambda req: caller["uid"])

    async def s(app, c):
        app[gw.K_PEOPLE].add(DEV, "dev1", "Dev", "", "mirkomilcoder")
        r = await c.get("/api/me/members")  # no cookie, no Origin: the socket identity is enough
        assert r.status == 200 and (await r.json())["projects"] == []
        for path in ("/api/admin/users", "/api/v1/status", "/api/session", "/api/fs/list", "/api/terminal"):
            r = await c.get(path)
            assert r.status == 403, path
        r = await c.post("/api/v1/apps/shop/deploy")  # not their project: the normal developer check says no
        assert r.status == 403
        for uid in (1078, 1000, 4242):  # not a developer / the admin's own user / no such user
            caller["uid"] = uid
            r = await c.get("/api/me/members")
            assert r.status == 403, uid
    run(tmp_path, s)


def test_cron_jobs_only_for_deployers(tmp_path, monkeypatch):
    from itc_host.gateway import cron

    ran = []

    async def fake_runner(app_name, cmd):
        ran.append((app_name, cmd))
        return 0, "ok\n"
    monkeypatch.setattr(gw, "cron_runner", fake_runner)
    assert cron.parse("*/15 9-18 * * 1-5") and not cron.parse("61 * * * *") and not cron.parse("* * *")

    async def s(app, c):
        dtok, dcsrf = as_dev(app, {"shop": "deploy", "blog": "view"})
        ck, h = {gw.COOKIE: dtok}, {"Origin": ORIGIN, gw.CSRF_HEADER: dcsrf}
        job = {"app": "shop", "name": "Tozalash", "cmd": "python manage.py clearsessions", "schedule": "0 3 * * *"}
        r = await c.post("/api/me/cron", cookies=ck, headers=h, json={**job, "app": "blog"})
        assert r.status == 403  # only viewing that one
        r = await c.post("/api/me/cron", cookies=ck, headers=h, json={**job, "schedule": "every day"})
        assert r.status == 400
        r = await c.post("/api/me/cron", cookies=ck, headers=h, json=job)
        j = (await r.json())["job"]
        assert j["enabled"] and j["next_at"]
        r = await c.post(f"/api/me/cron/{j['id']}/run", cookies=ck, headers=h)
        assert r.status == 200
        await asyncio.sleep(0.1)
        assert ran == [("shop", "python manage.py clearsessions")]
        r = await c.get("/api/me/cron", cookies=ck)
        [got] = (await r.json())["jobs"]
        assert got["last_code"] == 0 and got["last_out"] == "ok\n"
        r = await c.post(f"/api/me/cron/{j['id']}", cookies=ck, headers=h, json={"enabled": False})
        assert (await r.json())["job"]["next_at"] is None
        app[gw.K_PEOPLE].share("shop", DEV, "view")
        r = await c.post(f"/api/me/cron/{j['id']}/delete", cookies=ck, headers=h)
        assert r.status == 404
        # notification choices are per person
        r = await c.post("/api/me/notify", cookies=ck, headers=h, json={"failures_only": True, "evil": 1})
        p = (await r.json())["prefs"]
        assert p["failures_only"] and p["deploys"] and "evil" not in p
    run(tmp_path, s)


def test_staff_never_see_a_services_secrets_unless_they_made_it(tmp_path):
    people = People(tmp_path / "p.db")
    groups = Groups(people.db)
    people.add(7, "dev1", "Dev", "", "boss")
    people.add(8, "dev2", "Dev2", "", "boss")
    people.share("shop", 7, "owner")
    people.share("shop", 8, "deploy")  # added by the owner: sees them
    groups.set_creator("shop", 7, "dev1")
    groups.set_creator("staff-app", 1, "boss")

    class Req(dict):
        def __init__(self, role, gh_id, level=""):
            super().__init__()
            self.app = {gw.K_PEOPLE: people, gw.K_GROUPS: groups}
            self[gw.K_ROLE], self[gw.K_LEVEL] = role, level
            self[gw.K_SESS] = gw.Session(gh_id, "x", "", "", "", 0, 0)

    admin, boss, owner, mate = Req("admin", 42, "super"), Req("admin", 99, "owner"), Req("developer", 7), Req("developer", 8)
    assert gw.env_owner(admin, "shop") == 7
    assert not gw.env_blocked(owner, "shop") and not gw.env_blocked(mate, "shop")
    assert gw.env_blocked(admin, "shop") and gw.env_blocked(boss, "shop")  # no switch opens them to staff
    assert gw.env_blocked(admin, "staff-app") and not gw.env_blocked(Req("admin", 1), "staff-app")
    assert gw.env_blocked(admin, "legacy-app") and not gw.env_blocked(boss, "legacy-app")  # nobody recorded: the server owner's
    assert not gw._cron_can_edit(admin, "shop")
    # a database follows the services it feeds
    creators = groups.db_creators()
    assert gw.db_locked(admin, {"name": "pg1", "attached": ["shop"]}, creators)
    assert not gw.db_locked(boss, {"name": "pg1", "attached": ["legacy-app"]}, creators)
    groups.set_db_creator("pg2", 7, "dev1")
    creators = groups.db_creators()
    assert gw.db_locked(admin, {"name": "pg2", "attached": []}, creators)
    assert not gw.db_locked(owner, {"name": "pg2", "attached": []}, creators)
    assert gw.SECRET_FILE.search(".env") and gw.SECRET_FILE.search("api/.env.production")
    assert gw.SECRET_FILE.search("certs/server.key") and not gw.SECRET_FILE.search("src/env.ts")
    for secret in ("deploy/id_ed25519", ".npmrc", "conf/credentials.json", "gcp/service-account.json",
                   "store.P12", "config/secrets.yaml", ".git-credentials"):
        assert gw.SECRET_FILE.search(secret), secret
    for code in ("src/keys.ts", "secrets.py", "credentials.md", "id_rsa.pub", "package.json"):
        assert not gw.SECRET_FILE.search(code), code
    assert gw.CONTAINER_APP.match("mk-my-shop-20261202abc").group(1) == "my-shop"

def test_staff_never_pull_someone_elses_service_into_their_project(tmp_path):
    async def s(app, c):
        groups = app[gw.K_GROUPS]
        dev_pid = groups.create("Dev loyiha", "Production", 7, "dev1")
        dev_env = groups.get(dev_pid)["envs"][0]["id"]
        groups.set_creator("shop", 7, "dev1")
        groups.place("shop", dev_env)
        tok, csrf = login(app)  # the server owner (42)
        ck, h = {gw.COOKIE: tok}, {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}
        r = await c.get("/api/projects/where", params={"app": "shop"}, cookies=ck)
        assert (await r.json()) == {"project": dev_pid, "env": dev_env, "mine": False, "creator": "dev1"}
        mine = groups.create("shop", "Production", 42, "boss")
        r = await c.post("/api/projects/place", cookies=ck, headers=h,
                         json={"app": "shop", "env": groups.get(mine)["envs"][0]["id"]})
        assert r.status == 403 and groups.app_env("shop") == dev_env  # stays in its owner's project
        r = await c.get("/api/projects/where", params={"app": "nowhere"}, cookies=ck)
        assert (await r.json())["project"] is None
    run(tmp_path, s)


def test_two_owners_cannot_manage_each_other(tmp_path):
    """Two server owners (mirkomilcoder, Xusanbek0039): both can do everything, neither signs the other out."""
    import dataclasses
    from aiohttp.test_utils import TestClient, TestServer
    from test_gateway_http import make_cfg
    OTHER = 43

    async def main():
        cfg = dataclasses.replace(make_cfg(tmp_path), allowed_ids=frozenset({42, OTHER}))
        app = gw.build_app(cfg)
        async with TestClient(TestServer(app)) as c:
            tok, csrf = login(app)                      # owner 1
            other_tok = app[gw.K_SESSIONS].create(OTHER, "Xusanbek0039", "X", "", "2.2.2.2", "t")
            ck, h = {gw.COOKIE: tok}, {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}
            me = (await (await c.get("/api/session", cookies=ck)).json())["user"]
            assert me["owner"] and me["level"] == "owner"
            rows = (await (await c.get("/api/sessions", cookies=ck)).json())["sessions"]
            theirs = next(r for r in rows if r["gh_id"] == OTHER)
            assert theirs["protected"] and not next(r for r in rows if r["current"])["protected"]
            r = await c.post("/api/sessions/revoke", json={"sid": theirs["sid"]}, cookies=ck, headers=h)
            assert r.status == 403
            r = await c.post("/api/sessions/end-all", cookies=ck, headers=h)
            assert r.status == 200
            assert app[gw.K_SESSIONS].get(other_tok) is not None   # the other owner is still signed in
            # the other owner sees owner 1 as protected too
            o_csrf = app[gw.K_SESSIONS].get(other_tok).csrf
            rows = (await (await c.get("/api/sessions", cookies={gw.COOKIE: other_tok})).json())["sessions"]
            mine = next(r for r in rows if r["gh_id"] == 42)
            r = await c.post("/api/sessions/revoke", json={"sid": mine["sid"]}, cookies={gw.COOKIE: other_tok},
                             headers={"Origin": ORIGIN, gw.CSRF_HEADER: o_csrf})
            assert r.status == 403 and app[gw.K_SESSIONS].get(tok) is not None
    asyncio.run(main())


def test_custom_domain_roles():
    # anyone on the project sees its domains, deployers may re-check, only owners connect or remove
    a = gw.DEV_APP_ACTIONS
    assert a[("GET", "domains")] == "view" and a[("POST", "domains/check")] == "deploy"
    assert a[("POST", "domains")] == "owner" and a[("POST", "domains/remove")] == "owner"


def test_help_requests_reach_super_admins_only(tmp_path):
    """«Qila olmayapman, admin qilsin»: a member asks for their project; only the owner / super admins see the list."""
    async def s(app, c):
        sent = []

        async def fake_notify(r):
            sent.append(r)
            return 1
        app[gw.K_BOT].notify_help = fake_notify
        tok, csrf = as_dev(app, {"shop": "view"})
        ck, h = {gw.COOKIE: tok}, {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}
        r = await c.post("/api/me/help", cookies=ck, headers=h, json={"app": "other", "topic": "google"})
        assert r.status == 403  # not their project
        r = await c.post("/api/me/help", cookies=ck, headers=h, json={"app": "shop", "topic": "bogus"})
        assert r.status == 400
        r = await c.post("/api/me/help", cookies=ck, headers=h, json={"app": "shop", "topic": "google", "text": "ulab bering"})
        body = await r.json()
        assert r.status == 200 and body["created"] and body["sent"] == 1 and sent[0]["gh_id"] == DEV
        r = await c.post("/api/me/help", cookies=ck, headers=h, json={"app": "shop", "topic": "google"})
        assert (await r.json())["created"] is False and len(sent) == 1  # no second message for the same ask
        mine = (await (await c.get("/api/me/help?app=shop", cookies=ck)).json())["requests"]
        assert len(mine) == 1 and mine[0]["status"] == "open"
        assert (await c.get("/api/admin/help", cookies=ck)).status == 403
        # a limited admin does not see them either; the owner does and closes one
        app[gw.K_PEOPLE].add_admin(60, "ops", "Ops", "", "boss", "admin", None)
        atok, _ = login(app, gh_id=60)
        assert (await c.get("/api/admin/help", cookies={gw.COOKIE: atok})).status == 403
        otok, ocsrf = login(app)
        ok, oh = {gw.COOKIE: otok}, {"Origin": ORIGIN, gw.CSRF_HEADER: ocsrf}
        lst = await (await c.get("/api/admin/help", cookies=ok)).json()
        assert lst["open"] == 1 and lst["requests"][0]["app"] == "shop"
        r = await c.post("/api/admin/help", cookies=ok, headers=oh, json={"id": lst["requests"][0]["id"], "status": "done"})
        assert r.status == 200 and (await r.json())["request"]["done_by"] == "mirkomilcoder"
        # rate limit: a handful an hour
        for topic in ("metrics", "domain", "other"):
            await c.post("/api/me/help", cookies=ck, headers=h, json={"app": "shop", "topic": topic})
        app[gw.K_PEOPLE].share("blog", DEV, "view")
        r = await c.post("/api/me/help", cookies=ck, headers=h, json={"app": "blog", "topic": "google"})
        assert r.status == 200
        r = await c.post("/api/me/help", cookies=ck, headers=h, json={"app": "blog", "topic": "other"})
        assert r.status == 429
    run(tmp_path, s)


def test_metrika_rights_for_project_members():
    acts = gw.DEV_APP_ACTIONS
    assert acts[("GET", "traffic")] == "view" and ("GET", "metrics") not in acts and acts[("GET", "seo")] == "view"
    assert acts[("POST", "seo")] == "owner" and acts[("POST", "seo/check")] == "view"
