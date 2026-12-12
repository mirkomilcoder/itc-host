"""Metrika (Cloudflare analytics per project), Google Search ownership files and the SEO check, help requests."""
import json

import pytest

from itc_host import analytics, cloudflare as cfm
from itc_host.cloudflare import CFError
from itc_host.paas import engine, seo
from itc_host.gateway.helpdesk import Helpdesk

NOW = 1_765_540_800  # 2025-12-12T12:00:00Z


@pytest.fixture
def state(tmp_path, monkeypatch):
    monkeypatch.setattr(cfm, "TUNNEL_DIR", tmp_path / "tunnel")
    (tmp_path / "tunnel").mkdir()
    st = {"tunnel_id": "T", "domain": "itc-host.uz", "zone_id": "Z1", "zones": {"shop.uz": "Z2"},
          "aliases": {"shop": ["www.shop.uz"]},
          "custom": {"myshop.com": {"app": "shop", "status": "active"}, "other.com": {"app": "blog", "status": "active"}}}
    (tmp_path / "tunnel" / "state.json").write_text(json.dumps(st))
    return st


class FakeGQL:
    def __init__(self, fail_seo=False, errors=None):
        self.calls = []
        self.fail_seo, self.errors = fail_seo, errors

    def __call__(self, query, variables):
        self.calls.append((query, variables))
        if self.errors:
            return {"data": None, "errors": [{"message": self.errors}]}
        if "botPaths" in query:
            if self.fail_seo:
                return {"errors": [{"message": "unknown field userAgent_like"}]}
            return {"data": {"viewer": {"zones": [{"bot": [{"count": 7}], "botPaths": [{"count": 5, "dimensions": {"k": "/"}}],
                                                   "google": [{"count": 3, "sum": {"visits": 2}}]}]}}}
        if "series:" in query:
            t0 = variables["f"]["datetime_geq"]
            z1 = {"total": [{"count": 100, "sum": {"edgeResponseBytes": 5000, "visits": 20}}],
                  "prev": [{"count": 50, "sum": {"edgeResponseBytes": 2000, "visits": 10}}],
                  "series": [{"count": 100, "sum": {"edgeResponseBytes": 5000, "visits": 20}, "dimensions": {"t": t0}}],
                  "status": [{"count": 90, "dimensions": {"t": t0, "s": 200}}, {"count": 10, "dimensions": {"t": t0, "s": 502}}],
                  "cache": [{"count": 30, "dimensions": {"t": t0, "c": "hit"}}, {"count": 70, "dimensions": {"t": t0, "c": "dynamic"}}]}
            z2 = {"total": [{"count": 10, "sum": {"edgeResponseBytes": 100, "visits": 4}}], "prev": [], "series": [],
                  "status": [], "cache": []}
            return {"data": {"viewer": {"zones": [z1, z2]}}}
        row = lambda k, n: {"count": n, "dimensions": {"k": k}}  # noqa: E731
        return {"data": {"viewer": {"zones": [
            {"paths": [row("/", 60), row("/menu", 30)], "countries": [row("UZ", 80)], "referrers": [row("google.com", 9)],
             "browsers": [row("Chrome", 70)], "devices": [row("mobile", 66)], "hosts": [row("shop.itc-host.uz", 90)],
             "codes": [row(200, 90)]},
            {"paths": [row("/menu", 40)], "countries": [], "referrers": [], "browsers": [], "devices": [], "hosts": [], "codes": []},
        ]}}}


def test_analytics_scopes_to_project_hosts_and_zones(state):
    fake = FakeGQL()
    out = analytics.analytics("shop", "24h", requester=fake, now=NOW)
    assert out["hosts"] == ["shop.itc-host.uz", "www.shop.uz", "myshop.com"]
    q, v = fake.calls[0]
    assert v["f"]["clientRequestHTTPHost_in"] == out["hosts"] and v["f"]["requestSource"] == "eyeball"
    assert v["zones"] == ["Z1", "Z2"]  # the customer's own domain is counted in the projects' zone
    assert "other.com" not in json.dumps(fake.calls)  # another project's domain never asked for
    assert len(out["series"]) == 96 and out["step"] == 900  # 24 h in 15-minute buckets, quiet ones as zeros
    first = out["series"][0]
    assert first["requests"] == 100 and first["2xx"] == 90 and first["5xx"] == 10 and first["c_hit"] == 30
    assert out["totals"]["requests"] == 110 and out["totals"]["visits"] == 24
    assert out["totals"]["error_rate"] == round(10 / 110, 4) and out["totals"]["cache_hit_rate"] == round(30 / 110, 4)
    assert out["prev"]["requests"] == 50
    assert out["top"]["paths"][0] == {"k": "/menu", "n": 70}  # merged across zones
    assert out["seo"] == {"googlebot": 7, "googlebot_paths": [{"k": "/", "n": 5}], "from_google": 2}


def test_analytics_30_days_has_no_previous_period_and_seo_errors_are_quiet(state):
    out = analytics.analytics("shop", "30d", requester=FakeGQL(fail_seo=True), now=NOW)
    assert out["prev"] is None and out["seo"] is None and len(out["series"]) == 30


def test_analytics_errors_are_plain(state):
    with pytest.raises(CFError, match="Zone · Analytics · Read"):
        analytics.analytics("shop", "24h", requester=FakeGQL(errors="not authorized for that account"), now=NOW)
    with pytest.raises(CFError, match="oralig"):
        analytics.analytics("shop", "1y", requester=FakeGQL(), now=NOW)
    with pytest.raises(CFError):
        analytics.analytics("../x", "24h", requester=FakeGQL(), now=NOW)


def test_analytics_needs_the_tunnel(state, tmp_path):
    (tmp_path / "tunnel" / "state.json").write_text("{}")
    with pytest.raises(CFError, match="ulanmagan"):
        analytics.analytics("shop", "24h", requester=FakeGQL(), now=NOW)


# ---- Google Search ownership files

def test_parse_code_accepts_name_text_or_address():
    f = "google0123456789abcdef.html"
    assert seo.parse_code(f) == f
    assert seo.parse_code(f"google-site-verification: {f}") == f
    assert seo.parse_code(f"https://shop.uz/{f}") == f
    with pytest.raises(seo.CodeError, match="HTML fayl"):
        seo.parse_code('<meta name="google-site-verification" content="AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd" />')
    with pytest.raises(seo.CodeError):
        seo.parse_code("hello")
    with pytest.raises(seo.CodeError):
        seo.parse_code("google0123.html; rm -rf /")


@pytest.fixture
def proxy(tmp_path, monkeypatch):
    monkeypatch.setattr(engine, "PROXY", tmp_path / "proxy")
    applied = []
    monkeypatch.setattr(engine, "_apply_routes", lambda routes: (applied.append(routes), engine.write_caddyfile(routes)))
    engine.write_caddyfile({"shop": {"hosts": ["shop.itc-host.uz"], "upstream": "itc-shop:8080"}})
    return applied


def test_verification_file_is_served_before_the_app(proxy, tmp_path):
    f = "google0123456789abcdef.html"
    assert engine.set_seo_files("shop", [f]) == [f]
    caddy = (tmp_path / "proxy" / "Caddyfile").read_text()
    assert f'\trespond /{f} "google-site-verification: {f}" 200\n\treverse_proxy itc-shop:8080' in caddy
    assert proxy  # Caddy reloaded
    for bad in (["google0123.html"], ["../x"], ['google0123456789abcdef.html" 200\n}']):
        with pytest.raises(engine.DeployError):
            engine.set_seo_files("shop", bad)
    with pytest.raises(engine.DeployError):
        engine.set_seo_files("shop", [f"google{i:016x}.html" for i in range(6)])
    engine.drop_seo("shop")
    assert engine.seo_files("shop") == []


def test_failed_reload_restores_the_files(tmp_path, monkeypatch):
    monkeypatch.setattr(engine, "PROXY", tmp_path / "proxy")
    engine.write_caddyfile({"shop": {"hosts": ["shop.itc-host.uz"], "upstream": "u:1"}})

    def boom(routes):
        raise engine.DeployError("no")
    monkeypatch.setattr(engine, "_apply_routes", boom)
    with pytest.raises(engine.DeployError):
        engine.set_seo_files("shop", ["google0123456789abcdef.html"])
    assert engine.seo_files("shop") == []


def test_robots_rules():
    assert seo.robots_blocks_all("User-agent: *\nDisallow: /\n")
    assert seo.robots_blocks_all("User-agent: Googlebot\nDisallow: /")
    assert not seo.robots_blocks_all("User-agent: *\nDisallow: /admin\nSitemap: https://x/sitemap.xml")
    assert not seo.robots_blocks_all("User-agent: BadBot\nDisallow: /\n\nUser-agent: *\nAllow: /")


def test_seo_check_reads_the_page():
    f = "google0123456789abcdef.html"
    page = ('<html lang="uz"><head><title>Milano kafe — Toshkentdagi pitsa</title>'
            '<meta name="description" content="Milano kafe: pitsa, pasta va qahva. Toshkent markazida, har kuni 9 dan 23 gacha.">'
            '<meta name="viewport" content="width=device-width"><meta property="og:title" content="Milano">'
            '</head><body><h1>Milano</h1><img src="a.png"></body></html>')
    pages = {"/": (200, {}, page), "/robots.txt": (200, {}, "User-agent: *\nAllow: /\nSitemap: https://x/sitemap.xml"),
             "/sitemap.xml": (200, {}, "<urlset><url><loc>https://x/</loc></url></urlset>"),
             "/" + f: (200, {}, f"google-site-verification: {f}")}
    out = seo.check("shop.uz", [f], fetch=lambda path, host: pages.get(path, (404, {}, "")))
    lv = {i["id"]: i["level"] for i in out["items"]}
    assert lv["home"] == lv["title"] == lv["description"] == lv["verify"] == lv["sitemap"] == lv["robots"] == "good"
    assert lv["alt"] == "warn" and "noindex" not in lv and out["score"] > 80

    bad = seo.check("shop.uz", [], fetch=lambda path, host: (200, {"x-robots-tag": "noindex"}, "<html></html>") if path == "/" else (404, {}, ""))
    lv = {i["id"]: i["level"] for i in bad["items"]}
    assert lv["noindex"] == "bad" and lv["title"] == "bad" and lv["verify"] == "warn" and bad["score"] < 50
    down = seo.check("shop.uz", [], fetch=lambda path, host: (0, {}, ""))
    assert down["items"][0]["level"] == "bad"


# ---- «admin qilsin»

def test_helpdesk(tmp_path):
    import sqlite3
    t = [1000]
    desk = Helpdesk(sqlite3.connect(str(tmp_path / "p.db"), isolation_level=None), now=lambda: t[0])
    r, new = desk.add(77, "dev1", "Dev", "shop", "google", "  iltimos   ulab bering ")
    assert new and r["text"] == "iltimos ulab bering" and r["topic_title"].startswith("Google")
    again, new2 = desk.add(77, "dev1", "Dev", "shop", "google", "yana")
    assert not new2 and again["id"] == r["id"]  # an open request is not sent twice
    desk.add(77, "dev1", "Dev", "blog", "other", "x" * 5000)
    assert len(desk.mine(77)) == 2 and len(desk.mine(77, "shop")) == 1 and desk.open_count() == 2
    assert len(desk.all()[1]["text"]) <= 1000
    done = desk.set_status(r["id"], "done", "mirkomilcoder")
    assert done["status"] == "done" and done["done_by"] == "mirkomilcoder"
    assert desk.all()[-1]["id"] == r["id"]  # done ones last
    with pytest.raises(ValueError):
        desk.set_status(r["id"], "bogus", "x")
    with pytest.raises(ValueError):
        desk.add(77, "d", "", "shop", "bogus", "")


def test_traffic_route_keeps_the_cpu_metrics_route():
    """Metrika lives on /traffic; the service CPU/memory chart keeps /metrics, and no route can replace another."""
    from unittest.mock import MagicMock

    import pytest

    from itc_host.api import Api, build_api

    routes = build_api(MagicMock()).routes
    assert routes[("GET", "/v1/apps/{name}/metrics")][1].__name__ == "app_metrics"
    assert routes[("GET", "/v1/apps/{name}/traffic")][1].__name__ == "traffic"
    api = Api()
    api.route("GET", "/x")(lambda *_: None)
    with pytest.raises(ValueError):
        api.route("GET", "/x")(lambda *_: None)
