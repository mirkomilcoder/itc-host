"""Community: profiles, levels and perks, activity, public/secret projects and the global chat."""

import asyncio
import json
import sqlite3
import time

import pytest

aiohttp = pytest.importorskip("aiohttp")
from aiohttp.test_utils import TestClient, TestServer  # noqa: E402

from itc_host.gateway import app as gw  # noqa: E402
from itc_host.gateway import social as socmod  # noqa: E402
from itc_host.gateway.social import Social, clean_text, level_of, streaks  # noqa: E402

from test_gateway_http import ORIGIN, make_cfg  # noqa: E402

DEV, OTHER = 77, 78


def run(tmp_path, scenario):
    async def main():
        app = gw.build_app(make_cfg(tmp_path))
        app[gw.K_PEOPLE].add(DEV, "dev1", "Dev One", "", "mirkomilcoder")
        app[gw.K_PEOPLE].add(OTHER, "dev2", "Dev Two", "", "mirkomilcoder")
        async with TestClient(TestServer(app)) as client:
            await scenario(app, client)
    asyncio.run(main())


def recent_commits(per_day=100, days=5):
    """Enough of a person's own commits (in the last few days) to reach Platina (level 5)."""
    import time as _t
    ds = [socmod.day_of(_t.time() - i * 86400) for i in range(days)]
    return {d: per_day for d in ds}, min(ds)


def who(app, gh_id=42, login="mirkomilcoder"):
    tok = app[gw.K_SESSIONS].create(gh_id, login, login, "", "1.1.1.1", "t")
    csrf = app[gw.K_SESSIONS].get(tok).csrf
    return {"cookies": {gw.COOKIE: tok}, "headers": {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}}


# ---------------------------------------------------------------- pure logic

def test_levels_and_streaks():
    assert level_of(0)["n"] == 1 and level_of(99)["next"] == 100
    assert level_of(100)["key"] == "bronze" and level_of(10**6)["n"] == socmod.MAX_LEVEL
    assert level_of(10**6)["next"] is None
    today = "2026-12-11"
    assert streaks({"2026-12-11", "2026-12-10", "2026-12-09"}, today) == (3, 3)
    # today not done yet keeps yesterday's streak alive (like GitHub)
    assert streaks({"2026-12-10", "2026-12-09"}, today) == (2, 2)
    assert streaks({"2026-12-08", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"}, today) == (0, 4)
    assert streaks(set(), today) == (0, 0)


def test_clean_text_strips_controls():
    assert clean_text("hi\x00‮ there\r\n\n\n\nok", 100) == "hi there\n\nok"
    assert clean_text("a\nb", 10, multiline=False) == "a b"
    assert len(clean_text("x" * 5000, 2000)) == 2000


def test_activity_counts_survive_audit_pruning(tmp_path):
    db = sqlite3.connect(tmp_path / "p.db", isolation_level=None)
    db.execute("CREATE TABLE audit (id INTEGER PRIMARY KEY, ts INTEGER, gh_id INTEGER, login TEXT, action TEXT,"
               " target TEXT, detail TEXT, ip TEXT, ok INTEGER)")
    now = time.time()
    db.execute("INSERT INTO audit (ts, gh_id, action, ok) VALUES (?,?,?,1)", (int(now - 86400), 5, "api.deploy"))
    db.execute("INSERT INTO audit (ts, gh_id, action, ok) VALUES (?,?,?,0)", (int(now), 5, "api.deploy"))  # failed
    db.execute("INSERT INTO audit (ts, gh_id, action, ok) VALUES (?,?,?,1)", (int(now), 5, "login"))  # not work
    s = Social(db, now=lambda: now)
    s.record(5, "project.create")
    db.execute("DELETE FROM audit")  # pruned: the graph keeps its own counts
    st = s.stats(5)
    assert st["totals"]["deploy"] == 1 and st["totals"]["project"] == 1
    assert st["streak"] == 2 and st["active_days"] == 2
    assert st["xp"] == socmod.XP["deploy"] + socmod.XP["project"] + 2 * socmod.XP_ACTIVE_DAY
    # a second Social on the same db does not count the old audit rows twice
    assert Social(db, now=lambda: now).stats(5)["totals"]["deploy"] == 1


def test_only_the_banner_and_rain_can_be_set(tmp_path):
    db = sqlite3.connect(tmp_path / "p.db", isolation_level=None)
    s = Social(db)
    # every banner and every rain is open to everyone, whatever their level
    p = s.set_profile(1, {"banner": "prism", "effect": "neonrain", "bio": "# Salom\n<b>x</b>"}, level=1)
    assert p["banner"] == "prism" and p["effect"] == "neonrain"
    assert p["bio"] == "# Salom\n<b>x</b>"  # kept as text; the panel never renders it as HTML
    for e in ("none", "rain", "storm", "neonrain"):
        assert s.set_profile(1, {"effect": e})["effect"] == e
    with pytest.raises(ValueError):
        s.set_profile(1, {"effect": "sakura"})  # the old effects are no longer offered
    with pytest.raises(ValueError):
        s.set_profile(1, {"banner": "javascript:alert(1)"})
    # the removed settings (status, presence, frames, colours …) are ignored, not saved
    s.set_profile(1, {"status_text": "x", "presence": "dnd", "frame": "frost", "accent": "#ff00aa"})
    raw = json.loads(db.execute("SELECT doc FROM social_profile WHERE gh_id=1").fetchone()[0])
    assert "status_text" not in raw and "frame" not in raw and "accent" not in raw and "presence" not in raw
    s.set_commits(2, *recent_commits())  # 2000 XP of own work: Platina
    st = s.stats(2)
    assert "premium" not in st and st["level"]["n"] == 5


def test_old_cosmetics_stay_stored_but_are_not_shown(tmp_path):
    db = sqlite3.connect(tmp_path / "p.db", isolation_level=None)
    s = Social(db)
    old = {"banner": "waves", "status_text": "Kod yozyapman", "status_emoji": "💻", "presence": "dnd",
           "decoration": "flame", "frame": "frost", "effect": "sakura", "accent": "#7c5cff", "bio": "Salom"}
    db.execute("INSERT INTO social_profile (gh_id, doc, updated_at) VALUES (1, ?, 0)", (json.dumps(old),))
    s.set_profile(1, {"bio": "Yangi"})
    raw = json.loads(db.execute("SELECT doc FROM social_profile WHERE gh_id=1").fetchone()[0])
    # a save changes only what it was given: the old values are still there to bring back
    assert raw["bio"] == "Yangi" and raw["status_text"] == "Kod yozyapman" and raw["frame"] == "frost"
    u = {"gh_id": 1, "login": "a", "name": "A", "avatar": ""}
    card = socmod.public_card(u, s.profile(1), s.stats(1), "developer", False)
    assert card["banner"] == "waves" and card["effect"] == "none"  # sakura is not one of the three rains
    assert card["status_text"] == "" and card["frame"] == "none" and card["decoration"] == "none"
    assert card["accent"] == "" and card["badges"] == [] and card["streak"] == 0


# ---------------------------------------------------------------- HTTP

def test_social_needs_login_and_csrf(tmp_path):
    async def s(app, c):
        assert (await c.get("/api/social/me")).status == 401
        d = who(app, DEV, "dev1")
        r = await c.post("/api/social/chat", json={"ch": "umumiy", "body": "salom"}, cookies=d["cookies"],
                          headers={"Origin": ORIGIN})
        assert r.status == 403  # no CSRF token
        r = await c.post("/api/social/chat", json={"ch": "umumiy", "body": "salom"}, cookies=d["cookies"],
                          headers={"Origin": "https://evil.example", gw.CSRF_HEADER: d["headers"][gw.CSRF_HEADER]})
        assert r.status == 403  # another site
        r = await c.get("/api/social/me", **d)
        assert r.status == 200  # developers reach the community
        body = await r.json()
        assert body["card"]["login"] == "dev1" and body["card"]["level"]["n"] == 1
        assert body["catalog"]["banners"]["prism"] == 1
    run(tmp_path, s)


def test_profile_saves_without_levels(tmp_path):
    async def s(app, c):
        d = who(app, DEV, "dev1")
        r = await c.post("/api/social/me/profile", json={"banner": "prism", "effect": "rain", "bio": "Salom!"}, **d)
        assert r.status == 200  # level 1 is enough for everything
        r = await c.post("/api/social/me/profile", json={"effect": "sakura"}, **d)
        assert r.status == 400
        r = await c.post("/api/social/me/profile", json={"status_text": "Kod yozyapman", "presence": "dnd"}, **d)
        assert r.status == 200  # ignored
        o = who(app)
        r = await c.get("/api/social/u/dev1", **o)
        body = await r.json()
        assert r.status == 200 and body["bio"] == "Salom!" and body["card"]["status_text"] == ""
        assert body["card"]["banner"] == "prism" and body["card"]["effect"] == "rain"
        assert (await c.get("/api/social/u/nobody", **o)).status == 404
    run(tmp_path, s)
def test_no_premium_and_nobody_grants_levels(tmp_path):
    async def s(app, c):
        o = who(app)
        # the old grant route is gone
        assert (await c.post(f"/api/social/premium/{OTHER}", json={"on": True}, **o)).status in (404, 405)
        me = await (await c.get("/api/social/me", **o)).json()
        assert "premium" not in me["card"] and "premium" not in me["stats"] and "premium" not in me["catalog"]
        assert set(me["catalog"]["effects"]) == {"none", "rain", "storm", "neonrain"}
        assert set(me["catalog"]["banners"].values()) == {1}
    run(tmp_path, s)
def test_public_and_secret_projects(tmp_path):
    async def s(app, c):
        d, d2 = who(app, DEV, "dev1"), who(app, OTHER, "dev2")
        r = await c.post("/api/projects", json={"name": "Ochiq", "visibility": "public", "description": "Bot"}, **d)
        pub = (await r.json())["project"]
        assert pub["visibility"] == "public"
        r = await c.post("/api/projects", json={"name": "Maxfiy"}, **d)
        sec = (await r.json())["project"]
        assert sec["visibility"] == "secret"  # secret unless they say otherwise
        r = await c.get("/api/social/u/dev1", **d2)  # someone's profile lists their public projects only
        names = [p["name"] for p in (await r.json())["projects"]]
        assert names == ["Ochiq"]
        for gone in ("/api/social/explore", "/api/social/leaderboard"):  # no Explore page or top list any more
            r = await c.get(gone, **d2)
            assert r.status == 404 or not r.headers["Content-Type"].startswith("application/json")
        assert (await c.get(f"/api/projects/{sec['id']}", **d2)).status == 404
        # only the owner (or staff) changes it
        assert (await c.post(f"/api/projects/{sec['id']}/visibility", json={"visibility": "public"}, **d2)).status == 404
        assert (await c.post(f"/api/projects/{pub['id']}/visibility", json={"visibility": "secret"}, **d2)).status == 404
        assert (await c.post(f"/api/projects/{sec['id']}/visibility", json={"visibility": "x"}, **d)).status == 400
        assert (await c.post(f"/api/projects/{sec['id']}/visibility", json={"visibility": "public"}, **d)).status == 200
        r = await c.post(f"/api/social/projects/{pub['id']}/star", json={}, **d2)
        assert (await r.json())["starred"] is True
        r = await c.get("/api/social/u/dev1", **d2)
        got = {p["name"]: p for p in (await r.json())["projects"]}
        assert set(got) == {"Ochiq", "Maxfiy"} and got["Ochiq"]["stars"] == 1 and got["Ochiq"]["starred"]
        assert (await c.post(f"/api/projects/{pub['id']}/visibility", json={"visibility": "secret"}, **d)).status == 200
        assert (await c.post(f"/api/social/projects/{pub['id']}/star", json={}, **d2)).status == 404
        # the activity graph counted the projects
        st = (await (await c.get("/api/social/me", **d)).json())["stats"]
        assert st["totals"]["project"] == 2 and st["streak"] == 1
    run(tmp_path, s)


def test_chat_flow_and_guards(tmp_path):
    async def s(app, c):
        d, d2, o = who(app, DEV, "dev1"), who(app, OTHER, "dev2"), who(app)
        r = await c.post("/api/social/chat", json={"ch": "umumiy", "body": "<script>alert(1)</script>"}, **d)
        assert r.status == 200
        m1 = (await r.json())["message"]
        assert m1["body"] == "<script>alert(1)</script>"  # stored as text, shown as text
        assert r.headers["Content-Type"].startswith("application/json")
        assert (await c.post("/api/social/chat", json={"ch": "secret-room", "body": "x"}, **d)).status == 400
        assert (await c.post("/api/social/chat", json={"ch": "umumiy", "body": "   "}, **d)).status == 400
        r = await c.post("/api/social/chat", json={"ch": "umumiy", "body": "javob", "reply_to": m1["id"]}, **d2)
        m2 = (await r.json())["message"]
        assert m2["reply_to"] == m1["id"]
        # someone else's message: no edit, no delete; staff may delete
        assert (await c.post(f"/api/social/chat/{m1['id']}/edit", json={"body": "x"}, **d2)).status == 403
        assert (await c.post(f"/api/social/chat/{m1['id']}/delete", json={}, **d2)).status == 403
        assert (await c.post(f"/api/social/chat/{m1['id']}/edit", json={"body": "tuzatildi"}, **d)).status == 200
        r = await c.post(f"/api/social/chat/{m2['id']}/star", json={}, **d)
        assert r.status == 200 and (await r.json())["starred"] is True
        assert (await c.post(f"/api/social/chat/{m2['id']}/react", json={"e": "🔥"}, **d)).status in (404, 405)  # no emoji
        r = await c.get("/api/social/chat?ch=umumiy", **d2)
        body = await r.json()
        assert [m["body"] for m in body["messages"]] == ["tuzatildi", "javob"]
        assert body["messages"][0]["edited"] and body["messages"][1]["stars"] == [DEV]
        assert "reactions" not in body["messages"][1]
        r = await c.post(f"/api/social/chat/{m2['id']}/star", json={}, **d)  # a second press takes it back
        assert (await r.json()) == {"ok": True, "starred": False, "stars": []}
        assert set(body["authors"]) == {str(DEV), str(OTHER)}
        assert (await c.post(f"/api/social/chat/{m2['id']}/delete", json={}, **o)).status == 200
        body = await (await c.get(f"/api/social/chat?ch=umumiy&after={m1['id'] - 1}", **d)).json()
        assert body["messages"][1]["deleted"] and body["messages"][1]["body"] == ""
        # only one room now: the old channels are refused
        for old in ("yordam", "loyihalar"):
            assert (await c.post("/api/social/chat", json={"ch": old, "body": "x"}, **d)).status == 400
            assert (await c.get(f"/api/social/chat?ch={old}", **d)).status == 400
        # duplicates and floods are refused
        assert (await c.post("/api/social/chat", json={"ch": "umumiy", "body": "a"}, **d)).status == 200
        assert (await c.post("/api/social/chat", json={"ch": "umumiy", "body": "a"}, **d)).status == 429
        codes = [(await c.post("/api/social/chat", json={"ch": "umumiy", "body": f"m{i}"}, **d)).status for i in range(10)]
        assert 429 in codes
    run(tmp_path, s)


def test_chat_websocket_checks_origin_and_pushes(tmp_path):
    async def s(app, c):
        d, d2 = who(app, DEV, "dev1"), who(app, OTHER, "dev2")
        cookie = f"{gw.COOKIE}={d['cookies'][gw.COOKIE]}"
        with pytest.raises(aiohttp.WSServerHandshakeError):
            await c.ws_connect("/api/social/ws", headers={"Origin": "https://evil.example", "Cookie": cookie})
        ws = await c.ws_connect("/api/social/ws", headers={"Origin": ORIGIN, "Cookie": cookie})
        first = await ws.receive_json(timeout=2)
        assert first["t"] == "online"
        await c.post("/api/social/chat", json={"ch": "umumiy", "body": "jonli"}, **d2)
        ev = await ws.receive_json(timeout=2)
        assert ev["t"] == "msg" and ev["m"]["body"] == "jonli" and str(OTHER) in ev["authors"]
        await ws.close()
    run(tmp_path, s)


def test_private_messages_reach_only_their_two_people(tmp_path):
    THIRD = 79

    async def s(app, c):
        app[gw.K_PEOPLE].add(THIRD, "dev3", "Dev Three", "", "mirkomilcoder")
        d, d2, d3, o = who(app, DEV, "dev1"), who(app, OTHER, "dev2"), who(app, THIRD, "dev3"), who(app)
        await c.get("/api/social/me", **d3)
        ws2 = await c.ws_connect("/api/social/ws", headers={"Origin": ORIGIN, "Cookie": f"{gw.COOKIE}={d2['cookies'][gw.COOKIE]}"})
        ws3 = await c.ws_connect("/api/social/ws", headers={"Origin": ORIGIN, "Cookie": f"{gw.COOKIE}={d3['cookies'][gw.COOKIE]}"})
        assert (await ws2.receive_json(timeout=2))["t"] == "online" and (await ws3.receive_json(timeout=2))["t"] == "online"
        # start a conversation by the other person's id; its name is the same whoever writes first
        r = await c.post("/api/social/chat", json={"peer": OTHER, "body": "salom, shaxsiy"}, **d)
        m = (await r.json())["message"]
        assert r.status == 200 and m["ch"] == socmod.dm_channel(OTHER, DEV) == f"dm:{DEV}:{OTHER}"
        ev = await ws2.receive_json(timeout=2)
        assert ev["t"] == "msg" and ev["m"]["body"] == "salom, shaxsiy"
        # the third person's socket hears nothing of it; the next thing it gets is a global message
        await c.post("/api/social/chat", json={"ch": "umumiy", "body": "hammaga"}, **d)
        assert (await ws3.receive_json(timeout=2))["m"]["body"] == "hammaga"
        assert (await ws2.receive_json(timeout=2))["m"]["body"] == "hammaga"
        # the other person answers in the same room, by name or by id
        assert (await c.post("/api/social/chat", json={"ch": m["ch"], "body": "va alaykum"}, **d2)).status == 200
        body = await (await c.get("/api/social/chat", params={"peer": str(DEV)}, **d2)).json()
        assert body["ch"] == m["ch"] and [x["body"] for x in body["messages"]] == ["salom, shaxsiy", "va alaykum"]
        # nobody else reads, writes, stars or deletes in it, staff included
        for who_ in (d3, o):
            assert (await c.get("/api/social/chat", params={"ch": m["ch"]}, **who_)).status == 403
            assert (await c.post("/api/social/chat", json={"ch": m["ch"], "body": "x"}, **who_)).status == 403
            assert (await c.post(f"/api/social/chat/{m['id']}/star", json={}, **who_)).status == 404
            assert (await c.post(f"/api/social/chat/{m['id']}/delete", json={}, **who_)).status == 404
        assert (await c.post(f"/api/social/chat/{m['id']}/star", json={}, **d2)).status == 200
        # a conversation with yourself, someone unknown or a made-up room name is refused
        assert (await c.post("/api/social/chat", json={"peer": DEV, "body": "x"}, **d)).status == 400
        assert (await c.post("/api/social/chat", json={"peer": 999, "body": "x"}, **d)).status == 400
        assert (await c.post("/api/social/chat", json={"ch": f"dm:{OTHER}:{DEV}", "body": "x"}, **d)).status == 400
        # each person's list of conversations, newest first, with the other person's card
        dms = await (await c.get("/api/social/dms", **d)).json()
        assert [x["peer"] for x in dms["conversations"]] == [OTHER] and dms["conversations"][0]["last"]["body"] == "va alaykum"
        assert str(OTHER) in dms["authors"]
        assert (await (await c.get("/api/social/dms", **d3)).json())["conversations"] == []
        # private messages never show in the global room
        glob = await (await c.get("/api/social/chat?ch=umumiy", **d3)).json()
        assert [x["body"] for x in glob["messages"]] == ["hammaga"]
        await ws2.close()
        await ws3.close()
    run(tmp_path, s)


def test_old_channels_and_reactions_stay_in_the_database(tmp_path):
    db = sqlite3.connect(tmp_path / "p.db", isolation_level=None)
    s = Social(db)
    old = s.post("yordam", 5, "eski savol", None)  # written before the channels were merged
    s.react(old, 6, "🔥")
    star = s.post("umumiy", 5, "yangi", None)
    s.react(star, 6, socmod.STAR)
    s.react(star, 7, "🔥")
    assert s.message(old)["body"] == "eski savol" and s.reactions([old]) == {old: [{"e": "🔥", "ids": [6]}]}
    assert s.stars_on([old, star]) == {star: [6]}  # only stars are shown


def test_users_list_is_online_or_offline(tmp_path):
    async def s(app, c):
        d = who(app, DEV, "dev1")
        # an "invisible" or "busy" choice saved before this change no longer hides or labels anyone
        db = app[gw.K_SOCIAL].db
        db.execute("INSERT INTO social_profile (gh_id, doc, updated_at) VALUES (?, ?, 0) ON CONFLICT(gh_id)"
                   " DO UPDATE SET doc=excluded.doc", (DEV, '{"presence": "invisible"}'))
        app[gw.K_PRESENCE].join(DEV)
        r = await c.get("/api/social/users", **who(app, OTHER, "dev2"))
        users = {u["login"]: u for u in (await r.json())["users"]}
        assert {"dev1", "dev2"} <= set(users)
        assert users["dev1"]["presence"] == "online"
        r = await c.get("/api/social/u/dev1", **who(app, OTHER, "dev2"))
        assert (await r.json())["presence"] == "online"
        app[gw.K_PEOPLE].update(DEV, {}, True)  # disabled: gone from the community
        r = await c.get("/api/social/users", **who(app, OTHER, "dev2"))
        assert "dev1" not in {u["login"] for u in (await r.json())["users"]}
        assert d
    run(tmp_path, s)


# ---------------------------------------------------------------- feed, challenges, invites, banners, uptime

def test_feed_hides_secret_names_and_takes_reactions(tmp_path):
    async def s(app, c):
        d, d2 = who(app, DEV, "dev1"), who(app, OTHER, "dev2")
        await c.post("/api/projects", json={"name": "Ochiq", "visibility": "public"}, **d)
        await c.post("/api/projects", json={"name": "Maxfiy"}, **d)
        # a deploy of a service nobody else can see: shown, but without its name
        app[gw.K_PEOPLE].log(DEV, "dev1", "api.deploy", "apps/yashirin-bot/deploy")
        items = (await (await c.get("/api/social/feed", **d2)).json())["items"]
        kinds = [(i["kind"], i["target"]) for i in items]
        assert ("project", "Ochiq") in kinds and ("project", "") in kinds and ("deploy", "") in kinds
        mine = (await (await c.get("/api/social/feed", **d)).json())["items"]
        assert ("project", "Maxfiy") in [(i["kind"], i["target"]) for i in mine]  # your own lines keep their names
        fid = items[0]["id"]
        assert (await c.post(f"/api/social/feed/{fid}/react", json={"e": "<b>"}, **d2)).status == 400
        assert (await c.post(f"/api/social/feed/{fid}/react", json={"e": "🚀"}, **d2)).status == 400  # stars only
        r = await c.post(f"/api/social/feed/{fid}/react", json={"e": socmod.STAR}, **d2)
        assert (await r.json())["reactions"] == [{"e": socmod.STAR, "ids": [OTHER]}]
        assert (await c.post("/api/social/feed/999999/react", json={"e": socmod.STAR}, **d2)).status == 404
    run(tmp_path, s)


def test_weekly_challenges_give_xp_once(tmp_path):
    db = sqlite3.connect(tmp_path / "p.db", isolation_level=None)
    now = time.mktime(time.strptime("2026-12-09 12:00", "%Y-%m-%d %H:%M"))  # a Wednesday
    s = Social(db, now=lambda: now)
    week = socmod.week_start(now)
    assert week == "2026-12-07"
    picks = socmod.week_challenges(week)
    assert len(picks) == 3 and len({p[0] for p in picks}) == 3 and picks == socmod.week_challenges(week)
    before = s.stats(5)["xp"]
    for _ in range(12):
        s.record(5, "api.deploy", now, "apps/x/deploy")
    for _ in range(3):
        s.record(5, "api.apps")
        s.record(5, "project.create", now, "P")
        s.record(5, "db.create", now, "d")
    ch = s.challenges(5)
    done = [i for i in ch["items"] if i["done"]]
    for i in ch["items"]:
        assert i["n"] <= i["goal"]
    s.challenges(5)  # asking again gives nothing twice
    assert s.stats(5)["challenges"] == len(done)
    assert s.week_xp(5) > 0 and s.stats(5)["xp"] > before


def test_custom_banner_is_open_and_must_be_an_image(tmp_path):
    gif = b"GIF89a" + b"\x00" * 64
    async def s(app, c):
        d, d2 = who(app, DEV, "dev1"), who(app, OTHER, "dev2")
        assert (await c.post("/api/social/me/banner", data=b"<svg onload=alert(1)>", **d)).status == 400
        assert (await c.post("/api/social/me/banner", data=b"GIF89a" + b"x" * (socmod.BANNER_MAX + 1), **d)).status == 413
        r = await c.post("/api/social/me/banner", data=gif, **d)  # level 1: allowed
        assert r.status == 200
        url = (await r.json())["card"]["banner_img"]
        assert url.startswith(f"/api/social/media/banner/{DEV}/")
        r = await c.get(url, **d2)
        assert r.status == 200 and r.headers["Content-Type"] == "image/gif" and await r.read() == gif
        assert "sandbox" in r.headers["Content-Security-Policy"]
        # it cannot be pointed somewhere else through the profile route
        await c.post("/api/social/me/profile", json={"banner_img": "gif:1"}, **d)
        assert (await (await c.get("/api/social/me", **d)).json())["card"]["banner_img"] == url
        assert (await c.get(url, cookies={})).status in (401, 403)
    run(tmp_path, s)
def test_stars_are_for_other_peoples_projects(tmp_path):
    async def s(app, c):
        d = who(app, DEV, "dev1")
        pub = (await (await c.post("/api/projects", json={"name": "Mine", "visibility": "public"}, **d)).json())["project"]
        assert (await c.post(f"/api/social/projects/{pub['id']}/star", json={}, **d)).status == 400
    run(tmp_path, s)


def test_agent_uptime_counts_whole_days():
    from itc_host.paas import api_apps

    class KV:
        def __init__(self):
            self.d = {}

        def get(self, k, default=None):
            return self.d.get(k, default)

        def put(self, k, v):
            self.d[k] = v
    kv = KV()
    assert api_apps.uptime_of(kv, "a") is None
    kv.put("uptime:a", {"2026-12-01": [10, 10], "2026-12-02": [9, 10], "2026-12-03": [10, 10], "2026-12-04": [10, 10]})
    u = api_apps.uptime_of(kv, "a")
    assert u["clean_days"] == 2 and u["pct"] == 97.5 and u["days"] == 4
    api_apps.note_uptime(kv, "a", True)
    assert kv.get("uptime:a")[api_apps._today()] == [1, 1]
