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
        self.saas_on = True

    def __call__(self, method, path, body):
        if path == "/zones/Z/custom_hostnames/fallback_origin":
            self.calls.append((method, path))
            if not self.saas_on:
                raise CFError("Cloudflare: 1407: Cloudflare for SaaS is not enabled on this zone")
            self.fallback = body["origin"]
            return {"origin": body["origin"], "status": "pending_deployment"}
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
    assert "cname.example.uz" not in saas.dns  # no custom domains left: the target record goes too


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
