"""Builds web/e2e/social-fixtures.json from the real gateway, so the mock gateway serves the community screens
with the exact shapes the server returns.   usage:  PYTHONPATH=agent:tests/agent python web/e2e/social-fixtures.py"""
import asyncio
import json
import random
import tempfile
import time
from pathlib import Path

from aiohttp.test_utils import TestClient, TestServer

from itc_host.gateway import app as gw
from itc_host.gateway.social import day_of
from test_gateway_http import ORIGIN, make_cfg

OUT = Path(__file__).with_name("social-fixtures.json")
D = 86400
NOW = time.time()
PEOPLE = [  # gh_id, login, name, commits per active day, how often active
    (42, "mirkomilcoder", "Mirkomil", 9, 0.78), (77, "azizdev", "Aziz Karimov", 6, 0.62),
    (78, "dilnoza-r", "Dilnoza", 4, 0.45), (79, "xusanbek", "Xusanbek", 3, 0.35), (80, "sardor.js", "Sardor", 2, 0.2),
]
PROFILES = {
    42: {"bio": "# Salom, men Mirkomil 👋\n\nToshkentda **backend** va DevOps bilan shug‘ullanaman. ITC-HOST shu serverni do‘stlarim bilan birga yuritish uchun yozilgan.\n\n- 🚀 Hozir: `itc-host` v4\n- 🛠 Python, Docker, aiohttp\n- 📫 Telegram: @mirkomilcoder\n\n- [x] Global chat\n- [x] Profil effektlari\n- [ ] Mobil ilova",
         "status_text": "v4 ustida ishlayapman", "status_emoji": "🚀", "presence": "online", "banner": "aurora", "decoration": "orbit",
         "name_fx": "gradient", "effect": "sparkles", "accent": "#7c5cff", "accent2": "#22d3ee", "stack": ["python", "docker", "postgres", "react", "typescript"]},
    77: {"bio": "Bot va Django. Milano Kafe saytini shu yerda yuritaman.", "status_text": "kofe ☕ va deploy", "status_emoji": "☕",
         "presence": "idle", "banner": "synthwave", "decoration": "neon", "name_fx": "glow", "effect": "fireflies",
         "accent": "#ff4d8d", "accent2": "#7c5cff", "stack": ["python", "django", "redis"]},
    78: {"bio": "Frontend, dizayn.", "status_text": "Figma ↔ React", "status_emoji": "🎨", "presence": "dnd", "banner": "sunset",
         "decoration": "ring", "effect": "sakura", "accent": "#f59e0b", "stack": ["react", "vue"]},
    79: {"status_text": "", "presence": "online", "banner": "ocean"},
}
MESSAGES = [
    (77, "Salom hammaga! milano-web yangi menyu bilan chiqdi 🎉", 260 * 60, [("🔥", [42, 78]), ("🎉", [79])]),
    (42, "Zo‘r! Ishlash tezligi qanday, deploy necha soniya ketdi?", 255 * 60, []),
    (77, "Kesh bilan 38 soniya. Oldin 3 daqiqadan oshardi 😅", 254 * 60, [("🚀", [42, 78, 80])]),
    (78, "Men ham landing’ni ochiq qildim, Kashf etish bo‘limida bor. Yulduz qo‘yib ketinglar ⭐", 120 * 60, [("❤️", [42, 77])]),
    (80, "movzenbot yana yiqildi shekilli, kimdir loglarni ko‘rganmi?", 46 * 60, []),
    (42, "@sardor.js aiogram 3.13 da `Dispatcher` o‘zgargan. Hozir tuzatib push qilaman.", 41 * 60, [("👍", [80])]),
    (79, "Bugun kechqurun hammamiz onlayn bo‘lamizmi? Haftalik vazifani tugatish kerak 😄", 9 * 60, [("💯", [42, 77])]),
    (42, "Ha, 21:00 da 🎮", 4 * 60, []),
]


async def main():
    tmp = Path(tempfile.mkdtemp())
    app = gw.build_app(make_cfg(tmp))
    services = {
        "milano-web": ("django", "https://milano-kafe.uz", "success", "up", 99.98),
        "milano-bot": ("bot", None, "success", "up", 99.9),
        "dilnoza-landing": ("static", "https://dilnoza.uz", "success", "up", 100.0),
        "movzenbot": ("bot", None, "failed", "down", 92.4),
        "itc-docs": ("static", "https://docs.itc-host.uz", "running", "up", 99.99),
    }

    async def fake_apps(_app):
        return {n: {"name": n, "type": t, "url": u, "health": h, "uptime": {"pct": up},
                    "last_deploy": {"state": s, "started": NOW - 3600, "finished": NOW - 3500}} for n, (t, u, s, h, up) in services.items()}
    gw._agent_apps = fake_apps
    people, soc, groups = app[gw.K_PEOPLE], app[gw.K_SOCIAL], app[gw.K_GROUPS]
    rnd = random.Random(7)
    for gid, login, name, per, often in PEOPLE:
        if gid != 42:
            people.add(gid, login, name, "", "mirkomilcoder")
        soc.ensure(gid, login, name, "")
        days = {}
        for i in range(0, 372):
            d = day_of(NOW - i * D)
            burst = 1.6 if i < 40 else 1.0
            if rnd.random() < often * (0.55 if i % 7 in (5, 6) else 1):
                days[d] = max(1, int(rnd.expovariate(1 / (per * burst))))
        for i in range({42: 23, 77: 9, 78: 4}.get(gid, 0)):  # an unbroken run up to today
            days.setdefault(day_of(NOW - i * D), rnd.randint(1, per))
        soc.set_commits(gid, days, day_of(NOW - 372 * D))
        for i in range(int(per * 6)):
            soc.record(gid, "api.deploy", NOW - rnd.randint(0, 200) * D, f"apps/x{i}", feed=False)
        soc.db.execute("UPDATE social_users SET first_seen=?, last_seen=? WHERE gh_id=?",
                       (int(NOW - (300 - gid) * D), int(NOW - (gid - 40) * 600), gid))
        if gid in PROFILES:
            soc.db.execute("INSERT OR REPLACE INTO social_profile VALUES (?,?,?)", (gid, json.dumps(PROFILES[gid]), int(NOW)))
    soc.set_premium(77, True, 42)
    projects = [(42, "itc-docs", "ITC-HOST hujjatlari: qanday deploy qilish, domen ulash va bazalar.", ["itc-docs"], []),
                (77, "milano-kafe", "Toshkentdagi kafe uchun buyurtma sayti va Telegram bot.", ["milano-web", "milano-bot"], ["milano-pg"]),
                (78, "dilnoza-landing", "Shaxsiy portfolio: animatsiyalar va qorong‘i rejim.", ["dilnoza-landing"], []),
                (80, "movzenbot", "Kino tavsiya qiluvchi bot.", ["movzenbot"], ["movzen-redis"])]
    for owner, name, desc, apps, dbs in projects:
        login = next(p[1] for p in PEOPLE if p[0] == owner)
        g = groups.create(name, "production", owner, login, visibility="public")
        groups.set_description(g["id"] if isinstance(g, dict) else g, desc)
        pid = g["id"] if isinstance(g, dict) else g
        eid = groups.get(pid)["envs"][0]["id"]
        for a in apps:
            groups.place(a, eid)
        for b in dbs:
            groups.place_db(b, eid)
    pub = {p["name"]: p["id"] for p in groups.public()}
    for who_, proj, ago in [(42, "milano-kafe", 2), (78, "milano-kafe", 1), (79, "milano-kafe", 3), (42, "dilnoza-landing", 4),
                            (77, "dilnoza-landing", 20), (77, "itc-docs", 30), (78, "itc-docs", 40)]:
        soc.db.execute("INSERT INTO project_stars VALUES (?,?,?)", (pub[proj], who_, int(NOW - ago * D)))
    feed = [(77, "deploy", "milano-web", 6 * 60), (80, "deploy", "movzenbot", 40 * 60), (78, "project", "dilnoza-landing", 3 * 3600),
            (42, "deploy", "itc-docs", 5 * 3600), (79, "database", "xusan-pg", 9 * 3600), (77, "service", "milano-bot", 26 * 3600)]
    for gid, kind, target, ago in reversed(feed):
        soc.add_feed(gid, kind, target, NOW - ago)
    soc.feed_react(soc.feed()[0]["id"], 42, "🔥")
    soc.feed_react(soc.feed()[0]["id"], 78, "🚀")
    for gid, body, ago, reacts in MESSAGES:
        mid = soc.post("umumiy", gid, body, None)
        soc.db.execute("UPDATE chat SET ts=? WHERE id=?", (int(NOW - ago), mid))
        for e, ids in reacts:
            for i in ids:
                soc.react(mid, i, e)
    soc.db.execute("UPDATE chat SET reply_to=(SELECT id FROM chat WHERE body LIKE 'Zo%') WHERE body LIKE 'Kesh%'")
    for gid in (42, 77):
        soc.challenges(gid)
    soc._stats.clear()
    out = {}
    async with TestClient(TestServer(app)) as c:
        tok = app[gw.K_SESSIONS].create(42, "mirkomilcoder", "Mirkomil", "", "1.1.1.1", "t")
        kw = {"cookies": {gw.COOKIE: tok}, "headers": {"Origin": ORIGIN}}
        for key, path in [("me", "/api/social/me"), ("users", "/api/social/users"), ("leaderboard", "/api/social/leaderboard"),
                          ("challenges", "/api/social/challenges"), ("feed", "/api/social/feed"), ("explore", "/api/social/explore"),
                          ("chat_umumiy", "/api/social/chat?ch=umumiy&limit=60"), ("u_mirkomilcoder", "/api/social/u/mirkomilcoder"),
                          ("u_azizdev", "/api/social/u/azizdev"), ("u_dilnoza-r", "/api/social/u/dilnoza-r")]:
            r = await c.get(path, **kw)
            assert r.status == 200, (path, r.status, await r.text())
            out[key] = await r.json()
    online = {42: "online", 77: "idle", 78: "dnd", 79: "online"}

    def live(o):
        if isinstance(o, dict):
            if "gh_id" in o and "level" in o and "login" in o:
                o["presence"] = online.get(o["gh_id"], "offline")
            for v in o.values():
                live(v)
        elif isinstance(o, list):
            for v in o:
                live(v)
    live(out)
    for k in ("u_mirkomilcoder", "u_azizdev", "u_dilnoza-r"):
        out[k]["presence"] = out[k]["card"]["presence"]
    out["now"] = int(NOW)
    OUT.write_text(json.dumps(out, ensure_ascii=False))
    print("wrote", OUT, {k: len(json.dumps(v)) for k, v in out.items() if k != "now"})

asyncio.run(main())
