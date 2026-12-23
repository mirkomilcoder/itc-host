"""Always HTTPS (http:// pages move to https://) and taking an extra domain off a project."""

import json

import pytest

from itc_host import cloudflare as cfm
from itc_host import helper
from itc_host.cloudflare import CFError
from itc_host.paas import engine

from test_cloudflare import TOKEN
from test_custom_domains import SaaS, rehoster

HOSTS = ["mizan.itc-host.uz", "mizanai.uz"]


@pytest.fixture
def proxy(tmp_path, monkeypatch):
    monkeypatch.setattr(engine, "PROXY", tmp_path / "proxy")
    monkeypatch.setattr(engine, "_apply_routes", engine.write_caddyfile)
    engine.write_caddyfile({"mizan": {"hosts": HOSTS, "upstream": "u:1"}, "shop": {"hosts": ["shop.itc-host.uz"], "upstream": "u:2"}})
    return tmp_path / "proxy" / "Caddyfile"


def test_https_is_on_for_every_project_and_can_be_turned_off(proxy):
    assert proxy.read_text().count("redir @plain_http https://{host}{uri} 301") == 2
    assert helper.v_app_https({"app": "mizan"}) == {"https": True}
    assert helper.v_app_https({"app": "mizan", "op": "set", "enabled": False}) == {"https": False}
    text = proxy.read_text()
    assert text.count("@plain_http {") == 1 and "@plain_http" in text[text.index("http://shop.itc-host.uz"):]
    engine.drop_https("mizan")  # deleted project: the next one with this name starts with the default
    assert helper.v_app_https({"app": "mizan"}) == {"https": True}
    with pytest.raises(helper.VerbError):
        helper.v_app_https({"app": "mizan", "op": "set", "enabled": "no"})


def test_failed_reload_restores_the_https_choice(proxy, monkeypatch):
    def boom(_routes):
        raise engine.DeployError("no")

    monkeypatch.setattr(engine, "_apply_routes", boom)
    with pytest.raises(engine.DeployError):
        engine.set_https("mizan", False)
    assert engine.load_https_off() == set()


@pytest.fixture
def cf(tmp_path, monkeypatch):
    monkeypatch.setattr(cfm, "TUNNEL_DIR", tmp_path / "tunnel")
    monkeypatch.setattr(cfm, "ROUTES", tmp_path / "routes.json")
    (tmp_path / "routes.json").write_text(json.dumps({
        "shop": {"hosts": ["shop.example.uz"], "upstream": "a:1"}, "blog": {"hosts": ["blog.example.uz"], "upstream": "b:1"}}))
    api = SaaS()
    cfm.setup(TOKEN, "example.uz", [], sites=[{"host": "panel.example.uz", "page": "panel"}], requester=api)
    cfm.set_hosting({"aliases": {"shop": ["shop.uz", "menu.example.uz"]}}, rehoster(None), requester=api)
    return api


def test_extra_domain_leaves_the_project(cf):
    assert "menu.example.uz" in cf.dns and cfm.is_alias("shop", "https://Menu.Example.uz/")
    assert cfm.alias_remove("shop", "menu.example.uz", requester=cf, rehost=rehoster(None)) == {"removed": "menu.example.uz"}
    assert json.loads(cfm.ROUTES.read_text())["shop"]["hosts"] == ["shop.example.uz", "shop.uz"]
    assert "menu.example.uz" not in {r.get("hostname") for r in cf.ingress} and "menu.example.uz" not in cf.dns
    assert "shop.example.uz" in cf.dns and "shop.uz" in {r.get("hostname") for r in cf.ingress}
    cfm.alias_remove("shop", "shop.uz", requester=cf, rehost=rehoster(None))
    assert cfm.load_state()["aliases"] == {} and "shop.uz" not in {r.get("hostname") for r in cf.ingress}


def test_only_the_projects_own_extra_domain(cf):
    for app, host in (("blog", "shop.uz"), ("shop", "shop.example.uz"), ("shop", "panel.example.uz"), ("shop", "")):
        with pytest.raises(CFError, match="ulanmagan"):
            cfm.alias_remove(app, host, requester=cf)
    assert cfm.load_state()["aliases"] == {"shop": ["shop.uz", "menu.example.uz"]}


def test_failed_reload_keeps_the_domain(cf):
    def boom(_hosts_of):
        raise CFError("caddy")

    with pytest.raises(CFError, match="caddy"):
        cfm.alias_remove("shop", "shop.uz", requester=cf, rehost=boom)
    assert cfm.load_state()["aliases"] == {"shop": ["shop.uz", "menu.example.uz"]}


def test_helper_picks_the_right_removal(monkeypatch):
    seen = []
    monkeypatch.setattr(cfm, "is_alias", lambda _app, host: host == "extra.uz")
    monkeypatch.setattr(cfm, "alias_remove", lambda app, host, rehost: seen.append(("alias", app, host)) or {"removed": host})
    monkeypatch.setattr(cfm, "custom_remove", lambda app, host, rehost: seen.append(("own", app, host)) or {"removed": host})
    for host in ("extra.uz", "www.mine.com"):
        assert helper.v_tunnel_custom({"op": "remove", "app": "shop", "host": host}) == {"removed": host}
    assert seen == [("alias", "shop", "extra.uz"), ("own", "shop", "www.mine.com")]
