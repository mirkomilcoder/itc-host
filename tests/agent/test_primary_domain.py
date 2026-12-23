"""The project's main address: browser page loads on its other addresses move there (301); webhooks,
payment callbacks and API calls keep working on every address."""

import asyncio
import json
import sqlite3

import pytest

from itc_host.paas import engine

HOSTS = ["mizan.itc-host.uz", "mizanai.uz", "www.mizanai.uz"]


@pytest.fixture
def proxy(tmp_path, monkeypatch):
    monkeypatch.setattr(engine, "PROXY", tmp_path / "proxy")
    applied = []
    monkeypatch.setattr(engine, "_apply_routes", lambda routes: (applied.append(routes), engine.write_caddyfile(routes)))
    engine.write_caddyfile({"mizan": {"hosts": HOSTS, "upstream": "itc-mizan:8080"}})
    return applied


def caddy(tmp_path) -> str:
    return (tmp_path / "proxy" / "Caddyfile").read_text()


def test_main_address_redirects_only_browser_pages(proxy, tmp_path):
    assert "redir @other_page" not in caddy(tmp_path)
    assert engine.set_primary("mizan", "MizanAI.uz") == "mizanai.uz"
    text = caddy(tmp_path)
    block = text[text.index("http://mizan.itc-host.uz"):text.index("reverse_proxy itc-mizan:8080")]
    assert "method GET HEAD" in block and "header Sec-Fetch-Mode navigate" in block
    assert "not host mizanai.uz" in block and "redir @other_page https://mizanai.uz{uri} 301" in block
    assert proxy  # Caddy reloaded
    assert engine.set_primary("mizan", None) is None
    assert "redir @other_page" not in caddy(tmp_path)


def test_only_the_projects_own_addresses(proxy):
    for bad in ("evil.com", "mizanai.uz/x", "a b.uz", 'x.uz" 200\n}'):
        with pytest.raises(engine.DeployError):
            engine.set_primary("mizan", bad)
    assert engine.load_primary() == {}


def test_removed_domain_stops_redirecting(proxy, tmp_path):
    engine.set_primary("mizan", "mizanai.uz")
    engine._apply_routes({"mizan": {"hosts": ["mizan.itc-host.uz"], "upstream": "itc-mizan:8080"}})
    assert "redir @other_page" not in caddy(tmp_path)
    engine.drop_primary("mizan")
    assert engine.load_primary() == {}


def test_failed_reload_restores_the_choice(tmp_path, monkeypatch):
    monkeypatch.setattr(engine, "PROXY", tmp_path / "proxy")
    engine.write_caddyfile({"mizan": {"hosts": HOSTS, "upstream": "u:1"}})

    def boom(routes):
        raise engine.DeployError("no")

    monkeypatch.setattr(engine, "_apply_routes", boom)
    with pytest.raises(engine.DeployError):
        engine.set_primary("mizan", "mizanai.uz")
    assert engine.load_primary() == {}


def test_api_refuses_a_domain_that_is_not_live_yet(monkeypatch):
    from itc_host import api as api_mod, cloudflare, helper
    from itc_host.auth import Peer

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

    calls = []

    def call(verb, args, timeout=0):
        calls.append((verb, args))
        return {"primary": args.get("host") or None}

    monkeypatch.setattr(helper, "call", call)
    monkeypatch.setattr(cloudflare, "load_state", lambda: {"custom": {
        "mizanai.uz": {"app": "mizan", "status": "active"},
        "new.uz": {"app": "mizan", "status": "pending"},
        "other.uz": {"app": "shop", "status": "active"},
    }})
    api = api_mod.build_api(State())
    State.db.conn.execute("INSERT INTO apps (name, repo, branch, created_by) VALUES ('mizan', 'https://github.com/a/b', 'main', 'boss')")
    admin = Peer(1000, "boss", ("itc-host-admin",), "admin")

    def post(host):
        async def go():
            body = json.dumps({"host": host}).encode()
            reader = asyncio.StreamReader()
            reader.feed_data(f"POST /v1/apps/mizan/primary HTTP/1.1\r\nContent-Length: {len(body)}\r\n\r\n".encode() + body)
            reader.feed_eof()
            return await api._dispatch(admin, reader)
        return asyncio.run(go())

    for bad in ("new.uz", "other.uz"):
        with pytest.raises(api_mod.HttpError, match="faol emas"):
            post(bad)
    assert calls == []  # pending or someone else's domain never reaches the proxy
    post("mizanai.uz")
    assert calls == [("app.primary", {"app": "mizan", "op": "set", "host": "mizanai.uz"})]
    assert any("Asosiy manzil: mizanai.uz" in a[2] for a, _k in events)
