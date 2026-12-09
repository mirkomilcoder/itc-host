import json
import os
import stat

import pytest

from itc_host import cloudflare as cfm
from itc_host.cloudflare import CF, CFError, build_ingress, hosts_of

TOKEN = "t" * 40


class FakeAPI:
    """Tiny in-memory Cloudflare: enough to drive setup/sync end to end."""

    def __init__(self, zone_found=True, access=True, account_token=False):
        self.calls: list[tuple[str, str]] = []
        self.zone_found, self.access = zone_found, access
        # new "cfat_…" Account API tokens: valid only on /accounts/<id>/tokens/verify
        self.account_token = account_token
        self.tunnels: list[dict] = []
        self.dns: dict[str, dict] = {}
        self.apps: list[dict] = []
        self.policies: dict[str, list[dict]] = {}
        self.ingress = None
        self.n = 0

    def _id(self):
        self.n += 1
        return f"id{self.n}"

    def __call__(self, method, path, body):
        self.calls.append((method, path))
        if path == "/user/tokens/verify":
            if self.account_token:
                raise CFError("Cloudflare: 1000: Invalid API Token")
            return {"status": "active"}
        if path == "/accounts/A/tokens/verify":
            if not self.account_token:
                raise CFError("Cloudflare: 1000: Invalid API Token")
            return {"status": "active"}
        if path.startswith("/zones?account.id=A"):
            return [{"name": "example.uz"}, {"name": "shop.uz"}]
        if path.startswith("/zones?name="):
            return [{"id": "Z", "account": {"id": "A"}}] if self.zone_found else []
        if path == "/accounts/A/access/organizations":
            return {"auth_domain": "myteam.cloudflareaccess.com"} if self.access else {}
        if path.startswith("/accounts/A/cfd_tunnel?name="):
            return self.tunnels
        if path == "/accounts/A/cfd_tunnel" and method == "POST":
            t = {"id": "TUN", "name": body["name"]}
            self.tunnels.append(t)
            return t
        if path == "/accounts/A/cfd_tunnel/TUN/token":
            return "tunnel-secret-token"
        if path == "/accounts/A/cfd_tunnel/TUN/configurations":
            self.ingress = body["config"]["ingress"]
            return {}
        if path == "/accounts/A/cfd_tunnel/TUN" and method == "PATCH":
            self.tunnels[0]["name"] = body["name"]
            return self.tunnels[0]
        if path == "/accounts/A/cfd_tunnel/TUN":
            return {"status": "healthy", "connections": [{}, {}]}
        if path.startswith("/zones/Z/dns_records") and method == "GET":
            return list(self.dns.values())
        if path == "/zones/Z/dns_records" and method == "POST":
            self.dns[body["name"]] = {**body, "id": self._id()}
            return {}
        if path.startswith("/zones/Z/dns_records/"):
            rid = path.rsplit("/", 1)[1]
            name = next(n for n, r in self.dns.items() if r["id"] == rid)
            if method == "DELETE":
                del self.dns[name]
            else:
                self.dns[name] = {**body, "id": rid}
            return {}
        if path == "/accounts/A/access/apps" and method == "GET":
            return self.apps
        if path == "/accounts/A/access/apps" and method == "POST":
            a = {**body, "id": "APP", "aud": "AUD123"}
            self.apps.append(a)
            return a
        if path.startswith("/accounts/A/access/apps/APP/policies"):
            if method == "GET":
                return self.policies.get("APP", [])
            if method == "POST":
                self.policies.setdefault("APP", []).append({**body, "id": "P1"})
            else:
                self.policies["APP"] = [{**body, "id": "P1"}]
            return {}
        if path == "/accounts/A/access/apps/APP" and method == "DELETE":
            self.apps = []
            self.calls.append(("DELETED-WHEN-INGRESS-PROTECTED", str("access" in json.dumps(self.ingress[0]))))
            return {}
        if path == "/accounts/A/access/apps/APP" and method == "PUT":
            return {**body, "id": "APP", "aud": "AUD123"}
        raise AssertionError(f"unexpected {method} {path}")


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setattr(cfm, "TUNNEL_DIR", tmp_path / "tunnel")
    monkeypatch.setattr(cfm, "ROUTES", tmp_path / "routes.json")
    (tmp_path / "routes.json").write_text(json.dumps({
        "shop": {"hosts": ["shop.example.uz"], "upstream": "mk-app-shop-1:8000"},
        "site": {"hosts": ["site.example.uz", "www.customer.com"], "upstream": "mk-app-site-1:8000"},
    }))
    return tmp_path


def test_token_format_checked_before_any_call():
    with pytest.raises(CFError):
        CF("bad token; rm -rf", requester=lambda *a: None)


def test_ingress_panel_first_with_access_and_404_last():
    routes = {"shop": {"hosts": ["shop.d.uz"], "upstream": "x:8000"}}
    ing = build_ingress("d.uz", routes, "myteam.cloudflareaccess.com", "AUD", "shop")
    assert ing[0]["hostname"] == "panel.d.uz"
    acc = ing[0]["originRequest"]["access"]
    assert acc == {"required": True, "teamName": "myteam", "audTag": ["AUD"]}
    assert ing[-1] == {"service": "http_status:404"}
    root = next(r for r in ing if r.get("hostname") == "d.uz")
    assert root["originRequest"]["httpHostHeader"] == "shop.d.uz"
    assert all(r["service"] == "http://localhost:8088" for r in ing[2:-1])
    assert hosts_of(ing) == ["panel.d.uz", "hooks.d.uz", "shop.d.uz", "d.uz"]


def test_root_app_ignored_when_unknown():
    ing = build_ingress("d.uz", {}, "t.cloudflareaccess.com", "AUD", "missing")
    assert hosts_of(ing) == ["panel.d.uz", "hooks.d.uz"]


def test_setup_end_to_end_and_secrets_private(env):
    api = FakeAPI()
    out = cfm.setup(TOKEN, "example.uz", ["Admin@Example.com"], root_app="site", requester=api)
    assert out["configured"]
    assert set(api.dns) == {"panel.example.uz", "hooks.example.uz", "shop.example.uz", "site.example.uz", "example.uz"}
    assert "www.customer.com" not in api.dns  # outside the zone: never touched
    assert all(r["proxied"] and r["content"] == "TUN.cfargotunnel.com" and r["comment"] == "itc-host" for r in api.dns.values())
    assert api.apps[0]["session_duration"] == "168h"
    assert api.policies["APP"][0]["include"] == [{"email": {"email": "admin@example.com"}}]
    priv = env / "tunnel" / "private"
    assert stat.S_IMODE(os.stat(priv).st_mode) == 0o700
    assert (priv / "tunnel.env").read_text() == "TUNNEL_TOKEN=tunnel-secret-token\n"
    assert stat.S_IMODE(os.stat(priv / "api_token").st_mode) == 0o600
    state = (env / "tunnel" / "state.json").read_text()
    assert TOKEN not in state and "tunnel-secret-token" not in state


def test_setup_is_idempotent(env):
    api = FakeAPI()
    cfm.setup(TOKEN, "example.uz", ["a@b.uz"], requester=api)
    cfm.setup(TOKEN, "example.uz", ["a@b.uz"], requester=api)
    assert len(api.tunnels) == 1 and len(api.apps) == 1 and len(api.policies["APP"]) == 1


def test_replace_token_keeps_settings_and_tunnel(env):
    api = FakeAPI(access=False)
    cfm.setup(TOKEN, "example.uz", [], sites=[{"host": "panel.example.uz", "page": "panel"}], requester=api)
    cfm.set_sites([{"host": "panel.example.uz", "page": "panel"}], "panel.example.uz", requester=api)
    cfm.set_hosting({"hooks_host": "gh.example.uz", "root_app": "shop", "aliases": {"shop": ["www.shop.uz"]}}, requester=api)
    with pytest.raises(CFError):  # a bad token never replaces the working one
        cfm.replace_token("bad token!", requester=api)
    with pytest.raises(CFError, match="ko'rmaydi"):
        cfm.replace_token("n" * 40, requester=FakeAPI(zone_found=False))
    assert cfm._read_secret("api_token") == TOKEN
    new = "n" * 40
    out = cfm.replace_token(new, "Other.uz", requester=api)
    assert out["configured"] and not out["account_changed"]
    st = cfm.load_state()
    assert cfm._read_secret("api_token") == new and st["domain"] == "other.uz" and st["token_at"]
    assert st["sites"] == [{"host": "panel.example.uz", "page": "panel"}] and st["login_host"] == "panel.example.uz"
    assert st["hooks_host"] == "gh.example.uz" and st["root_app"] == "shop" and st["aliases"] == {"shop": ["www.shop.uz"]}
    # the same tunnel, looked up by its original name, not a second one for the new domain — and renamed after it
    assert ("GET", "/accounts/A/cfd_tunnel?name=itc-host-example.uz&is_deleted=false") in api.calls[-30:]
    assert len(api.tunnels) == 1 and st["tunnel_name"] == api.tunnels[0]["name"] == "itc-host-other.uz"


class OnlyZones(FakeAPI):
    """A token that sees only some domains (another Cloudflare account)."""

    def __init__(self, visible, fail_ingress=False, **kw):
        super().__init__(**kw)
        self.visible, self.fail_ingress = set(visible), fail_ingress

    def __call__(self, method, path, body):
        if path.startswith("/zones?name="):
            self.calls.append((method, path))
            return [{"id": "Z", "account": {"id": "A"}}] if path.split("=", 1)[1] in self.visible else []
        if self.fail_ingress and path.endswith("/configurations"):
            raise CFError("Cloudflare: 500: boom")
        return super().__call__(method, path, body)


def test_replace_token_to_another_domain_moves_or_refuses(env):
    old = FakeAPI(access=False)
    cfm.setup(TOKEN, "example.uz", [], sites=[{"host": "panel.example.uz", "page": "panel"},
                                              {"host": "dev.example.uz", "page": "developer"}], requester=old)
    cfm.set_sites([{"host": "panel.example.uz", "page": "panel"}, {"host": "dev.example.uz", "page": "developer"}],
                  "panel.example.uz", requester=old)
    cfm.set_hosting({"hooks_host": "gh.example.uz", "aliases": {"shop": ["www.example.uz"]}}, requester=old)
    before = cfm.load_state()
    new = "n" * 40
    # the new token can't see the old domain: refused up front, nothing written
    with pytest.raises(CFError, match="ko'rmaydi: dev.example.uz, example.uz, gh.example.uz, panel.example.uz, www.example.uz"):
        cfm.replace_token(new, "itc-host.uz", requester=OnlyZones({"itc-host.uz"}, access=False))
    assert cfm._read_secret("api_token") == TOKEN and cfm.load_state() == before
    # a failure after the checks puts the old token, tunnel credentials, state and routes back
    moved = []
    with pytest.raises(CFError, match="boom"):
        cfm.replace_token(new, "itc-host.uz", "example.uz", rehost=lambda f: moved.append(f("shop")),
                          requester=OnlyZones({"itc-host.uz"}, fail_ingress=True, access=False))
    assert cfm._read_secret("api_token") == TOKEN and cfm.load_state() == before
    assert moved == [["shop.itc-host.uz", "www.itc-host.uz"], ["shop.example.uz", "www.example.uz"]]
    # moving: every host on example.uz goes onto itc-host.uz
    out = cfm.replace_token(new, "itc-host.uz", "https://Example.uz/", requester=OnlyZones({"itc-host.uz"}, access=False))
    st = cfm.load_state()
    assert out["login_host"] == "panel.itc-host.uz" and cfm._read_secret("api_token") == new
    assert st["sites"] == [{"host": "panel.itc-host.uz", "page": "panel"}, {"host": "dev.itc-host.uz", "page": "developer"}]
    assert st["login_host"] == "panel.itc-host.uz" and st["hooks_host"] == "gh.itc-host.uz"
    assert st["aliases"] == {"shop": ["www.itc-host.uz"]} and cfm.apps_domain(st) == "itc-host.uz"
    assert st["domain"] == "itc-host.uz" and st["tunnel_name"] == "itc-host-itc-host.uz"
    # the panel can live on the main domain itself
    out = cfm.replace_token(new, "itc-host.uz", login_to="itc-host.uz", requester=OnlyZones({"itc-host.uz"}, access=False))
    st = cfm.load_state()
    assert st["login_host"] == "itc-host.uz" and st["sites"][0] == {"host": "itc-host.uz", "page": "panel"}
    assert "itc-host.uz" in hosts_of(cfm.build_ingress(st["domain"], {}, "", "", None, sites=st["sites"]))
    with pytest.raises(CFError, match="band"):
        cfm.replace_token(new, "itc-host.uz", login_to="gh.itc-host.uz", requester=OnlyZones({"itc-host.uz"}, access=False))


def test_sync_removes_only_own_records_and_never_overwrites_foreign(env):
    api = FakeAPI()
    api.dns["shop.example.uz"] = {"id": "foreign", "name": "shop.example.uz", "content": "1.2.3.4", "comment": ""}
    cfm.setup(TOKEN, "example.uz", ["a@b.uz"], requester=api)
    assert api.dns["shop.example.uz"]["content"] == "1.2.3.4"  # someone else's
    (env / "routes.json").write_text(json.dumps({}))
    out = cfm.sync(requester=api)
    assert "site.example.uz" in out["dns"]["removed"]
    assert "shop.example.uz" in api.dns  # foreign record stays
    assert set(api.dns) == {"panel.example.uz", "hooks.example.uz", "shop.example.uz"}


def test_parked_bare_domain_is_reported_not_overwritten(env):
    """A registrar's A record on the bare domain: the panel can't take it until the owner deletes it."""
    api = FakeAPI(access=False)
    cfm.setup(TOKEN, "example.uz", [], sites=[], requester=api)
    api.dns["example.uz"] = {"id": "parked", "name": "example.uz", "type": "A", "content": "5.6.7.8", "comment": ""}
    out = cfm.set_sites([{"host": "example.uz", "page": "panel"}], "example.uz", requester=api)
    assert out["dns"]["skipped"] == ["example.uz"] and api.dns["example.uz"]["content"] == "5.6.7.8"
    # the owner removed it in Cloudflare; the mail records left on the name don't block the CNAME
    api.dns["example.uz"] = {"id": "mx", "name": "example.uz", "type": "MX", "content": "mail.example.uz", "comment": ""}
    out = cfm.sync(requester=api)
    assert "example.uz" in out["dns"]["created"] and api.dns["example.uz"]["comment"] == "itc-host"


def test_setup_errors_are_clear(env):
    with pytest.raises(CFError, match="topilmadi"):
        cfm.setup(TOKEN, "example.uz", ["a@b.uz"], requester=FakeAPI(zone_found=False))
    with pytest.raises(CFError, match="Zero Trust"):
        cfm.setup(TOKEN, "example.uz", ["a@b.uz"], requester=FakeAPI(access=False))
    with pytest.raises(CFError, match="email"):
        cfm.setup(TOKEN, "example.uz", ["not-an-email"], requester=FakeAPI())
    assert not (env / "tunnel" / "private" / "api_token").exists()


def test_sync_noop_when_not_configured(env):
    assert cfm.sync(requester=FakeAPI()) == {"configured": False}
    assert cfm.status(requester=FakeAPI()) == {"configured": False}


def test_status_reports_connections(env):
    api = FakeAPI()
    cfm.setup(TOKEN, "example.uz", ["a@b.uz"], requester=api)
    st = cfm.status(requester=api)
    assert st["status"] == "healthy" and st["connections"] == 2 and st["panel_host"] == "panel.example.uz"


def test_account_api_tokens_cfat_work(env):
    """Cloudflare's new account-owned tokens are verified under /accounts/<id>, not /user."""
    api = FakeAPI(account_token=True)
    out = cfm.setup("cfat_" + "x" * 48, "example.uz", ["a@b.uz"], requester=api)
    assert out["configured"] and ("GET", "/accounts/A/tokens/verify") in api.calls


def test_panel_cloudflare_step_can_be_switched_off_and_on(env):
    api = FakeAPI()
    cfm.setup(TOKEN, "example.uz", ["boss@gmail.com"], requester=api)
    assert "access" in api.ingress[0]["originRequest"]
    out = cfm.set_panel_access(False, requester=api)
    assert out["panel_access"] is False and api.apps == []
    assert "access" not in api.ingress[0]["originRequest"]  # plain Cockpit login only
    # the token requirement was dropped BEFORE the app was deleted (no window that blocks everyone)
    assert ("DELETED-WHEN-INGRESS-PROTECTED", "False") in api.calls
    assert cfm.status(requester=api)["panel_access"] is False
    cfm.sync(requester=api)  # a later sync (e.g. after a deploy) keeps it off
    assert "access" not in api.ingress[0]["originRequest"]
    cfm.set_panel_access(True, requester=api)
    assert api.apps and api.ingress[0]["originRequest"]["access"]["audTag"] == ["AUD123"]



def test_itc_panel_sites_without_access(env):
    """ITC-HOST panel domains go to the gateway (own GitHub login): no Cloudflare Access, no Cockpit."""
    api = FakeAPI(access=False)  # Zero Trust not even enabled: not needed
    sites = [{"host": "panel.example.uz", "page": "panel"}, {"host": "dev.example.uz", "page": "developer"}]
    out = cfm.setup(TOKEN, "example.uz", [], sites=sites, requester=api)
    assert out["configured"] and api.apps == []
    assert api.ingress[0] == {"hostname": "panel.example.uz", "service": "https://localhost:8443",
                              "originRequest": {"noTLSVerify": True, "httpHostHeader": "panel.example.uz"}}
    assert api.ingress[1]["hostname"] == "dev.example.uz"
    assert not any(r.get("service") == "https://localhost:9090" for r in api.ingress)  # Cockpit stays private
    assert {"panel.example.uz", "dev.example.uz"} <= set(api.dns)
    assert cfm.public_sites() == {"configured": True, "domain": "example.uz", "sites": sites, "login_host": ""}


def test_set_sites_validates_and_login_host(env):
    api = FakeAPI(access=False)
    cfm.setup(TOKEN, "example.uz", [], sites=[], requester=api)
    for bad in ([{"host": "evil.com/x", "page": "panel"}], [{"host": "a.example.uz", "page": "root"}],
                [{"host": "a.example.uz", "page": "panel"}] * 2, "nope"):
        with pytest.raises(CFError):
            cfm.set_sites(bad, requester=api)
    with pytest.raises(CFError, match="kirish domeni"):
        cfm.set_sites([{"host": "d.example.uz", "page": "developer"}], "d.example.uz", requester=api)
    out = cfm.set_sites([{"host": "Panel.Example.uz.", "page": "panel"}], "panel.example.uz", requester=api)
    assert out["sites"] == [{"host": "panel.example.uz", "page": "panel"}] and out["login_host"] == "panel.example.uz"
    cfm.set_sites([], requester=api)
    assert "panel.example.uz" not in api.dns  # our own record is cleaned up when the domain is removed


def test_admin_page_and_login_domain(env):
    api = FakeAPI(access=False)
    cfm.setup(TOKEN, "example.uz", [], sites=[], requester=api)
    out = cfm.set_sites([{"host": "admin.example.uz", "page": "admin"}, {"host": "dev.example.uz", "page": "developer"}],
                        "admin.example.uz", requester=api)
    assert out["login_host"] == "admin.example.uz"
    assert cfm.watch_url(cfm.load_state()) == "https://admin.example.uz/healthz"


def test_hosting_domain_root_and_aliases(env):
    api = FakeAPI(access=False)
    cfm.setup(TOKEN, "example.uz", [], sites=[{"host": "panel.example.uz", "page": "panel"}], requester=api)
    assert cfm.apps_domain() == "example.uz" and cfm.hooks_host(cfm.load_state()) == "hooks.example.uz"
    moved = []
    out = cfm.set_hosting({"apps_domain": "https://Example.uz/", "hooks_host": "gh.example.uz", "root_app": "shop",
                           "aliases": {"shop": ["www.shop.uz", "shop.example.uz"]}},
                          lambda hosts_of: moved.extend((a, hosts_of(a)) for a in ("shop", "site")), requester=api)
    assert out["apps_domain"] == "example.uz" and out["hooks_host"] == "gh.example.uz"
    assert out["aliases"] == {"shop": ["www.shop.uz"]}  # its own address is not an extra domain
    assert moved == [("shop", ["shop.example.uz", "www.shop.uz"]), ("site", ["site.example.uz"])]
    hosts = hosts_of(api.ingress)
    assert "gh.example.uz" in hosts and "hooks.example.uz" not in hosts
    root = next(r for r in api.ingress if r.get("hostname") == "example.uz")
    assert root["originRequest"]["httpHostHeader"] == "shop.example.uz"
    st = cfm.status(requester=api)
    assert st["zones"] == ["example.uz", "shop.uz"] and st["apps_domain"] == "example.uz"
    assert st["target"] == "TUN.cfargotunnel.com"
    for bad in ({"apps_domain": "bad domain"}, {"aliases": {"shop": ["panel.example.uz"]}},
                {"aliases": {"shop": ["x.uz"], "site": ["x.uz"]}}, {"hooks_host": "panel.example.uz"},
                {"aliases": {"site": ["shop.example.uz"]}}, {"aliases": {"shop": ["w.uz"] * 11}}):
        with pytest.raises(CFError):
            cfm.set_hosting(bad, requester=api)

    def broken(_hosts_of):
        raise CFError("Caddy")
    with pytest.raises(CFError):
        cfm.set_hosting({"apps_domain": "shop.uz"}, broken, requester=api)
    assert cfm.apps_domain() == "example.uz"  # a failed route rewrite keeps the old settings
    with pytest.raises(CFError, match="band"):
        cfm.set_sites([{"host": "www.shop.uz", "page": "admin"}], requester=api)
    cfm.forget_app("shop")
    st = cfm.load_state()
    assert st["aliases"] == {} and st["root_app"] is None
    # setup again (new token) keeps the hosting settings
    cfm.setup(TOKEN, "example.uz", [], sites=[{"host": "panel.example.uz", "page": "panel"}], requester=api)
    assert cfm.hooks_host(cfm.load_state()) == "gh.example.uz"


class WatchAPI(FakeAPI):
    """FakeAPI + the Workers/KV endpoints the outage alert uses."""

    def __init__(self, workers=True, **kw):
        super().__init__(access=False, **kw)
        self.workers, self.kv, self.uploads, self.cron = workers, [], [], None
        self.routes: dict = {}

    def __call__(self, method, path, body):
        if "/workers/" in path or "/storage/kv/" in path:
            self.calls.append((method, path))
            if not self.workers:
                raise CFError("Cloudflare: 10000: Authentication error")
            if path.startswith("/accounts/A/storage/kv/namespaces"):
                if method == "POST":
                    self.kv.append({"id": "KV1", "title": body["title"]})
                    return self.kv[-1]
                return self.kv
            if path.endswith("/schedules"):
                self.cron = body
                return {}
            if path.endswith("/workers/routes") and path.startswith("/zones/"):
                routes = self.routes.setdefault(path, [{"id": "u1", "pattern": "mine.example.uz/*", "script": "user-worker"}])
                if method == "POST":
                    routes.append({"id": f"r{len(routes)}", **body})
                    return routes[-1]
                return routes
            if "/workers/routes/" in path and method == "DELETE":
                base, rid = path.rsplit("/", 1)
                self.routes[base] = [r for r in self.routes[base] if r["id"] != rid]
                return {}
            if path.endswith("/subdomain") or method == "DELETE":
                return {}
        return super().__call__(method, path, body)

    def upload(self, acc, script, metadata, code=None):
        self.uploads.append((acc, script, metadata))
        self.code = code
        return {}


BOT = "123456:" + "A" * 35


def test_outage_watch_worker(env):
    api = WatchAPI()
    cfm.setup(TOKEN, "example.uz", [], sites=[{"host": "panel.example.uz", "page": "panel"}], requester=api)
    cfm.set_sites([{"host": "panel.example.uz", "page": "panel"}], "panel.example.uz", requester=api)
    with pytest.raises(CFError, match="bot"):
        cfm.set_watch(True, "nope", [1], requester=api, uploader=api.upload)
    with pytest.raises(CFError, match="Telegram"):
        cfm.set_watch(True, BOT, [], requester=api, uploader=api.upload)
    out = cfm.set_watch(True, BOT, [55, "66", "x"], name="My<b>srv", requester=api, uploader=api.upload)
    assert out["enabled"] and out["url"] == "https://panel.example.uz/healthz" and out["chats"] == 2
    acc, script, meta = api.uploads[-1]
    b = {x["name"]: x for x in meta["bindings"]}
    assert (acc, script) == ("A", "itc-host-watch") and b["KV"]["namespace_id"] == "KV1"
    assert b["BOT_TOKEN"] == {"type": "secret_text", "name": "BOT_TOKEN", "text": BOT}  # encrypted on Cloudflare's side
    assert b["CHATS"]["text"] == "55,66" and b["URL"]["text"] == out["url"] and b["NAME"]["text"] == "Mybsrv"
    assert api.cron == [{"cron": "* * * * *"}]
    raw = (env / "tunnel" / "state.json").read_text()
    assert BOT not in raw and "AAAA" not in raw  # the bot token is never written to our state
    cfm.set_watch(True, BOT, [55], requester=api, uploader=api.upload)
    assert len(api.kv) == 1  # namespace reused
    assert cfm.watch_status()["enabled"] and cfm.watch_status()["target"] == out["url"]
    assert cfm.set_watch(False, requester=api, uploader=api.upload) == {"enabled": False}
    assert ("DELETE", "/accounts/A/workers/scripts/itc-host-watch?force=true") in api.calls


def test_outage_watch_needs_workers_permission_and_a_domain(env):
    api = WatchAPI(workers=False)
    cfm.setup(TOKEN, "example.uz", [], sites=[], requester=api)
    with pytest.raises(CFError, match="domen"):
        cfm.set_watch(True, BOT, [1], requester=api, uploader=api.upload)
    cfm.set_sites([{"host": "dev.example.uz", "page": "developer"}], requester=api)
    with pytest.raises(CFError, match="Workers Scripts"):
        cfm.set_watch(True, BOT, [1], requester=api, uploader=api.upload)


def test_outage_watch_script_shape():
    js = cfm.WATCH_JS
    assert "async scheduled(" in js and "env.KV.put" in js and "env.BOT_TOKEN" in js
    assert js.count("env.KV.put") == 3  # writes only on state changes (free KV: 1000 writes/day)


def test_add_domain_to_cloudflare_and_check_nameservers(monkeypatch):
    ZID = "a" * 32
    made: dict = {}

    def api(method, path, body):
        if method == "POST" and path == "/zones":
            if body["name"] == "taken.uz":
                raise CFError("Cloudflare: 1061: taken.uz already exists")
            made.update(body)
            return {"id": ZID, "name": body["name"], "status": "pending", "plan": {"name": "Free Website"},
                    "name_servers": ["ada.ns.cloudflare.com", "bob.ns.cloudflare.com"], "original_name_servers": ["ns1.ahost.uz"]}
        if path == f"/zones/{ZID}" and method == "GET":
            return {"id": ZID, "name": "new.uz", "status": "active", "account": {"id": "A"}}
        if path == "/zones/" + "b" * 32:
            return {"id": "b" * 32, "account": {"id": "OTHER"}}
        if path.startswith("/zones?account.id=A"):
            return [{"id": ZID, "name": "new.uz", "status": "pending", "name_servers": ["ada.ns.cloudflare.com"]}]
        raise AssertionError((method, path))

    monkeypatch.setattr(cfm, "_read_secret", lambda name: TOKEN)
    monkeypatch.setattr(cfm, "load_state", lambda: {})
    with pytest.raises(CFError, match="avval"):
        cfm.zones(requester=api)
    monkeypatch.setattr(cfm, "load_state", lambda: {"account_id": "A", "domain": "example.uz"})
    z = cfm.add_zone(" https://www.New.uz/ ", requester=api)
    assert made == {"name": "new.uz", "account": {"id": "A"}, "type": "full", "jump_start": True}
    assert z["status"] == "pending" and z["name_servers"][0] == "ada.ns.cloudflare.com" and z["plan"] == "Free Website"
    with pytest.raises(CFError, match="allaqachon"):
        cfm.add_zone("taken.uz", requester=api)
    with pytest.raises(CFError, match="noto'g'ri"):
        cfm.add_zone("not a domain", requester=api)
    assert cfm.zones(requester=api)["zones"][0]["name"] == "new.uz"
    assert cfm.check_zone(ZID, requester=api)["status"] == "active"
    with pytest.raises(CFError):
        cfm.check_zone("b" * 32, requester=api)  # another account's zone
    with pytest.raises(CFError):
        cfm.check_zone("../x", requester=api)


def test_outage_page_only_on_project_hosts(env):
    api = WatchAPI()
    cfm.setup(TOKEN, "example.uz", [], sites=[{"host": "example.uz", "page": "panel"}], requester=api)
    st = cfm.load_state()
    st["hosts"] = ["example.uz", "kafe.example.uz", "bot.example.uz", "mine.example.uz", cfm.hooks_host(st)]
    cfm.save_state(st)
    out = cfm.set_outage(True, requester=api, uploader=api.upload)
    assert api.uploads[-1][1] == "itc-host-outage" and "Vaqtinchalik server muammosi" in api.code
    pats = {r["pattern"]: r for rs in api.routes.values() for r in rs if r["script"] == "itc-host-outage"}
    # never the panel or the webhook host; a route another Worker owns is left alone
    assert set(pats) == {"kafe.example.uz/*", "bot.example.uz/*"} and out["skipped"] == ["mine.example.uz/*"]
    assert all(r["request_limit_fail_open"] for r in pats.values())  # past the free limit sites still open
    assert out["enabled"] and cfm.outage_status()["hosts"] == ["bot.example.uz", "kafe.example.uz", "mine.example.uz"]
    st = cfm.load_state()
    st["hosts"].remove("bot.example.uz")
    cfm.save_state(st)
    cfm.set_outage(True, requester=api, uploader=api.upload)  # resync drops the gone project
    assert {r["pattern"] for rs in api.routes.values() for r in rs if r["script"] == "itc-host-outage"} == {"kafe.example.uz/*"}
    off = cfm.set_outage(False, requester=api, uploader=api.upload)
    assert not off["enabled"] and not [r for rs in api.routes.values() for r in rs if r["script"] == "itc-host-outage"]
    assert any(r["script"] == "user-worker" for rs in api.routes.values() for r in rs)


def test_outage_script_shape():
    js = cfm.OUTAGE_JS
    assert "r.status === 530" in js and "status: 503" in js and "retry-after" in js
    assert "server_unavailable" in js and "fetch(req)" in js
