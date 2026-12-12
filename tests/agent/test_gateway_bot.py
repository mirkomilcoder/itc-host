"""Telegram bot: one-time link codes, per-user data only, private chats only, alerts routing."""

import asyncio
import json
import stat

from itc_host.gateway.bot import Bot, Links, bar, chart_html, chart_png, spark, widget_fits
from itc_host.gateway.people import People

OWNER, DEV, OTHER = 42, 77, 99
APPS = {"apps": [{"name": "shop", "type": "django", "stats": {"cpu": "1%"}, "last_deploy": {"state": "success", "started": 1}},
                 {"name": "secret", "type": "node", "stats": None, "last_deploy": None}]}


class FakeBot(Bot):
    def __init__(self, tmp_path):
        self.people = People(tmp_path / "p.db")
        self.people.add(DEV, "dev1", "Dev One", "", "boss")
        self.people.share("shop", DEV, "deploy")
        roles = {OWNER: "admin", DEV: "developer"}
        self.events = {"events": []}

        async def agent_get(path):
            if path.startswith("/v1/apps/") and path.endswith("lines=40"):
                return {"text": "log line <b>x</b>"}
            if path == "/v1/apps":
                return APPS
            if path.startswith("/v1/events"):
                return self.events
            return {"metrics": {"cpu": 12.0, "mem": 40.0, "disk": 30.0}, "checks": [], "uptime": 100, "hostname": "server"}

        super().__init__(tmp_path, self.people, Links(self.people.db), agent_get, roles.get, lambda: "https://panel.x.uz")
        self.sent: list[tuple[int, str]] = []
        self.calls: list = []
        self.fail: set = set()
        self.conf.update(token="1:x", username="itc_bot", enabled=True)

    async def send(self, chat_id, text, buttons=None):
        self.sent.append((chat_id, text))

    async def _call(self, method, payload=None, **k):
        self.calls.append((method, payload))
        if method in self.fail:
            self.last_error = "Bad Request: INPUT_MEDIA_WIDGET_NOT_ALLOWED"  # what production says since 2026-11-13
            return None
        return True


def test_helpers():
    assert spark([0, 50, 100]) == "▁▄█" and spark([]) == ""
    assert bar(50, 10) == "█████░░░░░" and bar(None) == "—"


def test_link_is_one_time_and_shows_only_own_projects(tmp_path):
    async def go():
        b = FakeBot(tmp_path)
        url = b.link_url(DEV, "dev1", "Dev One")
        code = url.split("start=")[1]
        assert url.startswith("https://t.me/itc_bot?start=")
        await b.command(500, f"/start {code}", {"username": "devtg"})
        assert b.links.user_of(500) == DEV
        hello = b.sent[-1][1]
        assert "Salom, <b>Dev One</b>" in hello and "shop" in hello and "secret" not in hello  # not shared with them
        await b.command(501, f"/start {code}", {"username": "thief"})
        assert b.links.user_of(501) is None and "eskirgan" in b.sent[-1][1]  # single use
        await b.command(500, "/log secret", {})
        assert "ulashilmagan" in b.sent[-1][1]
        await b.command(500, "/log shop", {})
        assert "&lt;b&gt;x&lt;/b&gt;" in b.sent[-1][1]  # log text escaped, no HTML injection
        await b.command(500, "/server", {})
        assert "Ulushingiz" in b.sent[-1][1]  # developers don't get the server view
        await b.command(500, "/stop", {})
        assert b.links.user_of(500) is None
    asyncio.run(go())


def test_unlinked_chat_gets_nothing_and_groups_are_ignored(tmp_path):
    async def go():
        b = FakeBot(tmp_path)
        await b.command(600, "/loyihalar", {})
        assert "Profil" in b.sent[-1][1] and "shop" not in b.sent[-1][1]
        n = len(b.sent)
        await b.handle({"update_id": 1, "message": {"chat": {"id": -100, "type": "group"}, "text": "/start"}})
        assert len(b.sent) == n
        # a removed user's chat goes quiet too
        b.links.link(OTHER, 700, "x")
        await b.command(700, "/loyihalar", {})
        assert "shop" not in b.sent[-1][1]
    asyncio.run(go())


def test_alerts_go_to_admins_and_project_members(tmp_path):
    async def go():
        b = FakeBot(tmp_path)
        b.links.link(OWNER, 1, "boss")
        b.links.link(DEV, 2, "dev")
        b.events = {"events": [{"id": 5, "severity": "info", "title": "old"}]}
        await b._forward_events()
        assert b.sent == []  # first run starts from now
        b.events = {"events": [
            {"id": 6, "kind": "problem", "severity": "warn", "title": "Disk 90%", "check_id": "disk"},
            {"id": 7, "kind": "action", "severity": "warn", "title": "Deploy xato bilan tugadi: shop", "check_id": "app:shop", "detail": "<script>"},
            {"id": 8, "kind": "action", "severity": "crit", "title": "Servis ishlamay qoldi: secret", "check_id": "app:secret"},
            {"id": 9, "kind": "action", "severity": "info", "title": "Admin action"},
        ]}
        await b._forward_events()
        to = {}
        for chat, text in b.sent:
            to.setdefault(chat, []).append(text)
        assert any("Disk 90%" in t for t in to[1]) and not any("Disk 90%" in t for t in to.get(2, []))
        assert any("Deploy xato" in t and "&lt;script&gt;" in t and t.startswith("🔴") for t in to[2])  # member of shop, escaped
        assert not any("Deploy xato" in t for t in to[1])  # admin is not in "shop": a failed deploy is the developer's
        assert any("ishlamay qoldi" in t and "secret" in t for t in to[1])  # a service down reaches the admin
        assert not any("secret" in t for t in to.get(2, []))  # not a member of "secret"
        assert not any("Admin action" in t for ts in to.values() for t in ts)
        assert b.conf["last_event"] == 9
    asyncio.run(go())


def test_token_never_exposed_and_file_private(tmp_path):
    b = FakeBot(tmp_path)
    b.conf["token"] = "123456:" + "A" * 35
    b._save()
    pub = b.public()
    assert "A" * 35 not in json.dumps(pub) and pub["token_hint"].startswith("123456:")
    assert stat.S_IMODE((tmp_path / "bot.json").stat().st_mode) == 0o600


def test_server_chart_is_an_html_widget_with_text_fallback(tmp_path):
    async def go():
        b = FakeBot(tmp_path)
        b.links.link(OWNER, 900, "boss")
        await b.command(900, "/server", {})
        method, payload = b.calls[-1]
        assert method == "sendWidget" and payload["chat_id"] == 900 and "<svg" in payload["html"]
        assert widget_fits(payload["html"]) and "CPU 12%" in payload["caption"]
        assert "<script" not in payload["html"] and "http" not in payload["html"]  # sandbox: no JS/network needed
        n = len(b.sent)
        b.fail.add("sendWidget")  # widgets refused → PNG chart via sendPhoto
        await b.command(900, "/server", {})
        method, payload = b.calls[-1]
        assert method == "sendPhoto" and "CPU" in payload["caption"] and len(b.sent) == n
        assert b.widget_retry_at > 0  # back off instead of failing on every chart
        k = len(b.calls)
        await b.command(900, "/server", {})
        assert [c[0] for c in b.calls[k:]] == ["sendPhoto"]
        b.fail.add("sendPhoto")  # last resort: text with sparklines
        await b.command(900, "/server", {})
        assert len(b.sent) == n + 1 and "Protsessor" in b.sent[-1][1]
    asyncio.run(go())


def test_chart_html_escapes_and_stays_within_limits():
    doc = chart_html("<b>x</b>", [("cpu<", "#fff", [float(i % 100) for i in range(5000)], None),
                                  ("mem", "#000", [], 3.0)], "foot&")
    assert "&lt;b&gt;x" in doc and "cpu&lt;" in doc and "foot&amp;" in doc
    assert widget_fits(doc) and not widget_fits("") and not widget_fits("a\x00b")


def test_chart_png_is_a_valid_png():
    import struct
    import zlib
    png = chart_png([((139, 92, 246), [5.0, 80.0, 40.0], "CPU 40%"), ((14, 165, 233), [], "RAM ?")], w=200, panel=60)
    assert png[:8] == b"\x89PNG\r\n\x1a\n"
    w, h = struct.unpack(">II", png[16:24])
    assert (w, h) == (200, 14 + 2 * 74)
    i = png.index(b"IDAT")
    n = struct.unpack(">I", png[i - 4:i])[0]
    assert len(zlib.decompress(png[i + 4:i + 4 + n])) == h * (1 + w * 3)


def test_admin_link_refreshes_outage_watch(tmp_path):
    async def go():
        b = FakeBot(tmp_path)
        hits = []
        b.admins_changed = lambda: hits.append(1)
        url = b.link_url(OWNER, "boss", "Boss")
        await b.command(910, f"/start {url.split('start=')[1]}", {"username": "boss"})
        assert hits == [1]
        await b.command(911, f"/start {b.link_url(DEV, 'dev1', 'Dev').split('start=')[1]}", {})
        assert hits == [1]  # developers are not on the outage alert list
        await b.command(910, "/stop", {})
        assert hits == [1, 1]
    asyncio.run(go())


def _signed(token, fields):
    import hashlib
    import hmac
    from urllib.parse import urlencode
    check = "\n".join(f"{k}={v}" for k, v in sorted(fields.items()))
    secret = hmac.new(b"WebAppData", token.encode(), hashlib.sha256).digest()
    return urlencode({**fields, "hash": hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()})


def test_mini_app_launch_is_signed_fresh_and_single_use(tmp_path):
    import time

    import pytest
    b = FakeBot(tmp_path)
    user = json.dumps({"id": 500, "first_name": "Ali"})
    good = _signed("1:x", {"auth_date": str(int(time.time())), "query_id": "q1", "user": user})
    assert b.verify_webapp(good)["id"] == 500
    with pytest.raises(ValueError, match="used"):
        b.verify_webapp(good)  # a copied launch can't sign in twice
    with pytest.raises(ValueError, match="bad"):
        b.verify_webapp(_signed("2:other-bot", {"auth_date": str(int(time.time())), "user": user}))  # another bot's data
    forged = good.replace("500", "777")
    with pytest.raises(ValueError, match="bad"):
        b.verify_webapp(forged)  # changing the user breaks the signature
    with pytest.raises(ValueError, match="expired"):
        b.verify_webapp(_signed("1:x", {"auth_date": str(int(time.time()) - 7200), "user": user}))
    with pytest.raises(ValueError):
        b.verify_webapp("")


def test_mini_app_menu_button(tmp_path):
    async def go():
        b = FakeBot(tmp_path)
        await b.ensure_menu()
        assert ("setChatMenuButton", {"menu_button": {"type": "web_app", "text": "Panel", "web_app": {"url": "https://panel.x.uz/tg"}}}) in b.calls
        n = len(b.calls)
        await b.ensure_menu()
        assert len(b.calls) == n  # set once, not on every poll
        assert any("web_app" in btn for row in b._menu() for btn in row)
    asyncio.run(go())


def test_panel_actions_and_audit_do_not_reach_telegram(tmp_path):
    async def go():
        b = FakeBot(tmp_path)
        b.links.link(OWNER, 1, "boss")
        b.links.link(DEV, 2, "dev")
        b.conf["last_event"] = 0
        b.events = {"events": [
            {"id": 1, "kind": "action", "severity": "warn", "title": "Env qiymatlari ko'rildi: shop", "check_id": "app:shop"},
            {"id": 2, "kind": "action", "severity": "info", "title": "Fayl tahrirlandi: shop/app.py", "check_id": "app:shop"},
            {"id": 3, "kind": "action", "severity": "info", "title": "Webhook: deploy boshlandi: shop", "check_id": "app:shop"},
            {"id": 4, "kind": "action", "severity": "warn", "title": "Rol o'zgardi: dev1 → admin", "actor": "boss"},
            {"id": 5, "kind": "info", "severity": "info", "title": "Guardian ishga tushdi"},
        ]}
        await b._forward_events()
        assert b.sent == []
    asyncio.run(go())


def test_a_burst_becomes_one_summary_with_critical_first(tmp_path):
    async def go():
        b = FakeBot(tmp_path)
        b.links.link(DEV, 2, "dev")
        b.conf["last_event"] = 0
        evs = [{"id": i, "kind": "action", "severity": "info", "title": "Deploy tugadi: shop", "check_id": "app:shop"} for i in range(1, 6)]
        evs.append({"id": 6, "kind": "action", "severity": "crit", "title": "Servis ishlamay qoldi: shop", "check_id": "app:shop"})
        b.events = {"events": evs}
        await b._forward_events()
        assert len(b.sent) == 1
        text = b.sent[0][1]
        assert text.startswith("🔴 <b>1 ta jiddiy hodisa</b>") and text.index("ishlamay") < text.index("muvaffaqiyatli")
    asyncio.run(go())


def test_failures_only_skips_successful_deploys(tmp_path):
    async def go():
        b = FakeBot(tmp_path)
        b.links.link(DEV, 2, "dev")
        b.links.set_prefs(DEV, {"failures_only": True})
        b.conf["last_event"] = 0
        b.events = {"events": [
            {"id": 1, "kind": "action", "severity": "info", "title": "Deploy tugadi: shop", "check_id": "app:shop"},
            {"id": 2, "kind": "action", "severity": "warn", "title": "Deploy xato bilan tugadi: shop", "check_id": "app:shop"},
        ]}
        await b._forward_events()
        assert len(b.sent) == 1 and "xato" in b.sent[0][1]
    asyncio.run(go())


def test_guardian_alert_is_html_and_escaped():
    from itc_host.telegram import format_alert
    t = format_alert("srv", "crit", "Disk <90%>", "a & b")
    assert t.startswith("🔴 <b>Disk &lt;90%&gt;</b>") and "<blockquote>a &amp; b</blockquote>" in t and "<i>srv</i>" in t


def test_domain_limit_alert_reaches_only_the_owner_and_super_admins(tmp_path):
    async def go():
        b = FakeBot(tmp_path)
        SUPER, ADMIN = 50, 51
        b.people.add_admin(SUPER, "sup", "Super", "", "boss", level="super")
        b.people.add_admin(ADMIN, "adm", "Admin", "", "boss", level="admin", perms=[])
        roles = {OWNER: "admin", SUPER: "admin", ADMIN: "admin", DEV: "developer"}
        b.role_of = roles.get
        for g, chat in ((OWNER, 1), (DEV, 2), (SUPER, 3), (ADMIN, 4)):
            b.links.link(g, chat, str(g))
        b.events = {"events": [{"id": 1, "severity": "info", "title": "old"}]}
        await b._forward_events()
        b.events = {"events": [{"id": 2, "kind": "problem", "severity": "warn", "check_id": "domains:limit",
                                "title": "O'z domenlari 75 taga yetdi (100 tadan)", "detail": "Cloudflare 100 tagacha bepul"}]}
        await b._forward_events()
        got = {chat for chat, text in b.sent if "75 taga" in text}
        assert got == {1, 3}
    asyncio.run(go())
