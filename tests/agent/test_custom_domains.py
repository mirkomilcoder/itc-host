"""Owners' own domains through Cloudflare for SaaS: claim, verify, route, release."""
import json
import time

import pytest

from itc_host import cloudflare as cfm
from itc_host.cloudflare import CFError

from test_cloudflare import TOKEN, FakeAPI


class SaaS(FakeAPI):
    """FakeAPI + custom hostnames and the fallback origin."""

    def __init__(self, **kw):
        super().__init__(access=False, **kw)
        self.ch: dict[str, dict] = {}
        self.fallback = None
        self.fallback_status = "pending_deployment"
        self.saas_on = True

    def __call__(self, method, path, body):
        if path == "/zones/Z/custom_hostnames/fallback_origin":
            self.calls.append((method, path))
            if not self.saas_on:
                raise CFError("Cloudflare: 1407: Cloudflare for SaaS is not enabled on this zone")
            if method == "GET":
                return {"origin": self.fallback, "status": self.fallback_status} if self.fallback else {}
            rec = self.dns.get(body["origin"])  # Cloudflare takes only a proxied record of the zone
            if not rec or not rec.get("proxied"):
                raise CFError("Cloudflare: 1414: fallback origin must be a proxied DNS record in the zone")
            self.fallback = body["origin"]
            return {"origin": body["origin"], "status": self.fallback_status}
        if path.startswith("/zones/Z/custom_hostnames"):
            self.calls.append((method, path))
            if method == "POST":
                if any(c["hostname"] == body["hostname"] for c in self.ch.values()):
                    raise CFError("Cloudflare: 1406: Duplicate custom hostname found.")
                cid = f"0000aaaa-bbbb-cccc-dddd-{len(self.ch):012d}"
                self.ch[cid] = {"id": cid, "hostname": body["hostname"], "status": "pending",
                                "ssl": {"status": "initializing"},
                                "ownership_verification": {"type": "txt", "name": f"_cf-custom-hostname.{body['hostname']}",
                                                           "value": "token-123"}}
                return self.ch[cid]
            if "?hostname=" in path:
                h = path.split("=", 1)[1]
                return [c for c in self.ch.values() if c["hostname"] == h]
            cid = path.rsplit("/", 1)[1]
            if method == "DELETE":
                self.ch.pop(cid, None)
                return {"id": cid}
            if method == "PATCH":
                self.ch[cid]["ssl"] = {"status": "pending_validation"}
            return self.ch[cid]
        return super().__call__(method, path, body)

    def go_live(self, host):
        c = next(c for c in self.ch.values() if c["hostname"] == host)
        c.update(status="active", ssl={"status": "active"})


@pytest.fixture
def saas(tmp_path, monkeypatch):
    monkeypatch.setattr(cfm, "TUNNEL_DIR", tmp_path / "tunnel")
    monkeypatch.setattr(cfm, "ROUTES", tmp_path / "routes.json")
    (tmp_path / "routes.json").write_text(json.dumps({
        "shop": {"hosts": ["shop.example.uz"], "upstream": "itc-shop-1:8000"},
        "blog": {"hosts": ["blog.example.uz"], "upstream": "itc-blog-1:8000"},
    }))
    api = SaaS()
    cfm.setup(TOKEN, "example.uz", [], sites=[{"host": "panel.example.uz", "page": "panel"}], requester=api)
    return api


def rehoster(tmp_path_routes):
    def rehost(hosts_of):
        routes = json.loads(cfm.ROUTES.read_text())
        cfm.ROUTES.write_text(json.dumps({a: {**r, "hosts": hosts_of(a)} for a, r in routes.items()}))
    return rehost


def test_add_creates_custom_hostname_routes_and_cname_target(saas):
    out = cfm.custom_add("shop", "https://WWW.MyShop.COM/", by="dev1", requester=saas, rehost=rehoster(None))
    d = out["domain"]
    assert d["host"] == "www.myshop.com" and d["status"] == "pending" and d["target"] == "cname.example.uz"
    assert d["txt"] == {"name": "_cf-custom-hostname.www.myshop.com", "value": "token-123"}
    assert saas.fallback == "cname.example.uz"
    # the project answers on it (Caddy route + tunnel rule) and the CNAME target has a proxied record of ours
    assert "www.myshop.com" in json.loads(cfm.ROUTES.read_text())["shop"]["hosts"]
    rule = next(r for r in saas.ingress if r.get("hostname") == "www.myshop.com")
    assert rule["service"] == "http://localhost:8088" and rule["originRequest"]["httpHostHeader"] == "www.myshop.com"
    assert saas.dns["cname.example.uz"]["content"] == "TUN.cfargotunnel.com"
    assert "www.myshop.com" not in saas.dns  # the owner's DNS, never ours
    assert ("GET", "/zones?name=www.myshop.com") not in saas.calls  # no zone lookups for foreign domains
    assert saas.ingress[-1] == {"service": "http_status:404"}


def test_add_twice_is_idempotent_and_another_project_cannot_take_it(saas):
    cfm.custom_add("shop", "myshop.com", requester=saas)
    again = cfm.custom_add("shop", "myshop.com", requester=saas)
    assert again["existing"] and len(saas.ch) == 1
    with pytest.raises(CFError, match="boshqa loyihaga"):
        cfm.custom_add("blog", "myshop.com", requester=saas)


@pytest.mark.parametrize("host,msg", [
    ("example.uz", "ITC-HOST domeni"), ("evil.example.uz", "ITC-HOST domeni"), ("cname.example.uz", "ITC-HOST domeni"),
    ("panel.myshop.com.", None), ("*.shop.uz", "wildcard"), ("not a domain", "noto'g'ri"), ("localhost", "noto'g'ri"),
    ("x.shop.uz", "ITC-HOST domeni"),  # shop.uz is a zone of the same Cloudflare account (FakeAPI lists it)
])
def test_add_refuses_bad_or_our_own_domains(saas, host, msg):
    if msg is None:
        assert cfm.custom_add("shop", host, requester=saas)["domain"]["host"] == "panel.myshop.com"
        return
    with pytest.raises(CFError, match=msg):
        cfm.custom_add("shop", host, requester=saas)
    assert not saas.ch


def test_aliases_and_custom_cannot_clash(saas):
    cfm.custom_add("shop", "www.mybrand.com", requester=saas)
    with pytest.raises(CFError, match="band"):
        cfm.set_hosting({"aliases": {"blog": ["www.mybrand.com"]}}, requester=saas)


def test_per_project_limit(saas):
    for i in range(cfm.CUSTOM_PER_APP):
        cfm.custom_add("shop", f"d{i}.brand.com", requester=saas)
    with pytest.raises(CFError, match="ko'pi bilan"):
        cfm.custom_add("shop", "one-more.brand.com", requester=saas)


def test_saas_not_enabled_gives_clear_message_and_saves_nothing(saas):
    saas.saas_on = False
    with pytest.raises(CFError, match="Custom Hostnames"):
        cfm.custom_add("shop", "shop.com", requester=saas)
    assert not cfm.load_state().get("custom") and not saas.ch


def test_failed_sync_rolls_back_the_claim(saas, monkeypatch):
    def boom(**_kw):
        raise CFError("Cloudflare: 500: down")
    monkeypatch.setattr(cfm, "sync", boom)
    with pytest.raises(CFError):
        cfm.custom_add("shop", "shop.com", requester=saas)
    assert not cfm.load_state().get("custom") and not saas.ch


def test_check_goes_live_and_shows_in_project_domains(saas):
    cfm.custom_add("shop", "shop.com", requester=saas)
    saas.go_live("shop.com")
    assert cfm.custom_check("shop", "shop.com", requester=saas)["domain"]["status"] == "active"
    from itc_host.paas.api_apps import hosting

    class S:
        class cfg:
            domain = "local"
    assert hosting(S)[2]["shop"] == ["shop.com"]


def test_timed_out_certificate_is_retried_on_check(saas):
    cfm.custom_add("shop", "shop.com", requester=saas)
    c = next(iter(saas.ch.values()))
    c["ssl"] = {"status": "validation_timed_out"}
    d = cfm.custom_check("shop", "shop.com", requester=saas)["domain"]
    assert ("PATCH", f"/zones/Z/custom_hostnames/{c['id']}") in saas.calls and d["status"] == "pending"


def test_check_and_remove_only_for_the_owning_project(saas):
    cfm.custom_add("shop", "shop.com", requester=saas)
    for fn in (cfm.custom_check, cfm.custom_remove):
        with pytest.raises(CFError, match="ulanmagan"):
            fn("blog", "shop.com", requester=saas)


def test_remove_deletes_at_cloudflare_and_unroutes(saas):
    cfm.custom_add("shop", "shop.com", requester=saas, rehost=rehoster(None))
    cfm.custom_remove("shop", "shop.com", requester=saas, rehost=rehoster(None))
    assert not saas.ch and "shop.com" not in json.loads(cfm.ROUTES.read_text())["shop"]["hosts"]
    assert all(r.get("hostname") != "shop.com" for r in saas.ingress)
    assert "cname.example.uz" in saas.dns  # the fallback origin keeps its record, even with no domains left


def test_unfinished_claim_is_released_after_a_week(saas):
    cfm.custom_add("shop", "squat.com", requester=saas)
    cfm.custom_add("shop", "live.com", requester=saas)
    saas.go_live("live.com")
    st = cfm.load_state()
    st["custom"]["squat.com"]["added"] = int(time.time()) - cfm.CUSTOM_PENDING_TTL - 10
    cfm.save_state(st)
    out = cfm.custom_list("shop", refresh=True, requester=saas)
    assert out["released"] == ["squat.com"]
    assert [d["host"] for d in out["domains"]] == ["live.com"] and out["domains"][0]["status"] == "active"
    assert [c["hostname"] for c in saas.ch.values()] == ["live.com"]


def test_deleted_project_releases_its_domains(saas):
    cfm.custom_add("shop", "shop.com", requester=saas)
    cfm.forget_app("shop", requester=saas)
    assert not cfm.load_state().get("custom") and not saas.ch


def test_leftover_hostname_at_cloudflare_is_taken_over(saas):
    saas("POST", "/zones/Z/custom_hostnames", {"hostname": "shop.com"})
    d = cfm.custom_add("shop", "shop.com", requester=saas)["domain"]
    assert d["status"] == "pending" and len(saas.ch) == 1


def test_outage_routes_skip_custom_domains(saas):
    cfm.custom_add("shop", "shop.com", requester=saas)
    st = cfm.load_state()
    hosts = cfm._outage_hosts(st)
    assert "shop.com" not in hosts and "cname.example.uz" not in hosts and "shop.example.uz" in hosts


def test_fallback_record_is_published_before_the_fallback_origin_is_set(saas):
    cfm.custom_add("shop", "www.myshop.com", requester=saas, rehost=rehoster(None))
    assert saas.dns["cname.example.uz"]["proxied"] is True
    assert saas.fallback == "cname.example.uz"
    put = saas.calls.index(("PUT", "/zones/Z/custom_hostnames/fallback_origin"))
    post = saas.calls.index(("POST", "/zones/Z/custom_hostnames"))
    assert put < post  # the origin is in place before the first hostname
    st = cfm.load_state()
    assert st["custom_fallback"] == "cname.example.uz" and st["custom_fallback_status"] == "pending_deployment"


def test_fallback_record_stays_when_the_last_domain_goes(saas):
    cfm.custom_add("shop", "www.myshop.com", requester=saas, rehost=rehoster(None))
    cfm.custom_remove("shop", "www.myshop.com", requester=saas, rehost=rehoster(None))
    assert "cname.example.uz" in saas.dns  # Cloudflare's fallback origin must keep pointing at a live record
    n = sum(1 for c in saas.calls if c[0] == "PUT" and c[1].endswith("fallback_origin"))
    cfm.custom_add("blog", "blog.com", requester=saas, rehost=rehoster(None))
    assert sum(1 for c in saas.calls if c[0] == "PUT" and c[1].endswith("fallback_origin")) == n  # set once


def test_pending_fallback_is_shown_until_cloudflare_says_active(saas):
    cfm.custom_add("shop", "www.myshop.com", requester=saas, rehost=rehoster(None))
    assert cfm.custom_list("shop", refresh=True, requester=saas)["fallback"] == "pending_deployment"
    saas.fallback_status = "active"
    assert cfm.custom_list("shop", refresh=True, requester=saas)["fallback"] == "active"


def test_saas_off_leaves_no_fallback_record_behind(saas):
    saas.saas_on = False
    with pytest.raises(CFError, match="Custom Hostnames"):
        cfm.custom_add("shop", "shop.com", requester=saas)
    st = cfm.load_state()
    assert "custom_fallback" not in st and "cname.example.uz" not in saas.dns


def test_warning_once_when_domains_reach_the_mark_and_again_after_dropping(saas, monkeypatch):
    monkeypatch.setattr(cfm, "CUSTOM_WARN_AT", 2)
    add = lambda app, h: cfm.custom_add(app, h, requester=saas, rehost=rehoster(None))  # noqa: E731
    assert add("shop", "a.com")["warn"] is False
    r = add("shop", "b.com")
    assert r["warn"] is True and r["total"] == 2 and r["max"] == cfm.CUSTOM_MAX
    assert add("blog", "c.com")["warn"] is False  # already told
    assert add("blog", "c.com").get("warn") is None  # same claim again: nothing new
    cfm.custom_remove("blog", "c.com", requester=saas, rehost=rehoster(None))
    assert add("blog", "c.com")["warn"] is False  # still at the mark: no second alert
    cfm.custom_remove("blog", "c.com", requester=saas, rehost=rehoster(None))
    cfm.custom_remove("shop", "b.com", requester=saas, rehost=rehoster(None))
    assert add("shop", "b.com")["warn"] is True  # dropped below and crossed again


def test_server_limit_refuses_past_the_free_hostnames(saas, monkeypatch):
    monkeypatch.setattr(cfm, "CUSTOM_MAX", 2)
    cfm.custom_add("shop", "a.com", requester=saas, rehost=rehoster(None))
    cfm.custom_add("blog", "b.com", requester=saas, rehost=rehoster(None))
    n = len(saas.ch)
    with pytest.raises(CFError, match="2 ta"):
        cfm.custom_add("blog", "c.com", requester=saas, rehost=rehoster(None))
    assert len(saas.ch) == n and cfm.custom_list()["total"] == 2


def test_api_records_the_limit_alert_only_when_the_helper_says_so(monkeypatch):
    import asyncio
    import sqlite3

    from itc_host import api as api_mod, helper
    from itc_host.auth import Peer
    from itc_host.paas import api_apps

    events = []

    class DB:
        conn = sqlite3.connect(":memory:", check_same_thread=False)
        conn.row_factory = sqlite3.Row

        @staticmethod
        def add_event(*a, **k):
            events.append((a, k))

        @staticmethod
        def get(_k, default=None):
            return default

    class State:
        db = DB()
        cfg = type("C", (), {"domain": "itc-host.uz", "brand": "ITC"})()

        def snapshot(self):
            return {}

    replies = []
    monkeypatch.setattr(helper, "call", lambda verb, args, timeout=0: replies.pop(0) if verb == "tunnel.custom" else {})
    api = api_mod.build_api(State())
    State.db.conn.execute("INSERT INTO apps (name, repo, branch, created_by) VALUES ('shop', 'https://github.com/a/b', 'main', 'boss')")
    admin = Peer(1000, "boss", ("itc-host-admin",), "admin")

    def add(host):
        async def go():
            body = json.dumps({"host": host}).encode()
            reader = asyncio.StreamReader()
            reader.feed_data(f"POST /v1/apps/shop/domains HTTP/1.1\r\nContent-Length: {len(body)}\r\n\r\n".encode() + body)
            reader.feed_eof()
            return await api._dispatch(admin, reader)
        return asyncio.run(go())

    dom = lambda h: {"host": h, "target": "cname.itc-host.uz"}  # noqa: E731
    replies.append({"domain": dom("a.com"), "existing": False, "warn": False, "total": 74, "max": 100})
    add("a.com")
    replies.append({"domain": dom("b.com"), "existing": False, "warn": True, "total": 75, "max": 100})
    add("b.com")
    alerts = [(a, k) for a, k in events if k.get("check_id") == api_apps.DOMAINS_LIMIT_CHECK]
    assert len(alerts) == 1
    (kind, sev, title, detail), _k = alerts[0]
    assert (kind, sev) == ("problem", "warn") and "75" in title and "100" in detail


def test_bot_and_api_agree_on_the_alert_id():
    from itc_host.gateway import bot
    from itc_host.paas import api_apps
    assert bot.DOMAINS_LIMIT == api_apps.DOMAINS_LIMIT_CHECK
