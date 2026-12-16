import pytest

from itc_host.paas.engine import DeployError, render_caddyfile, validate_spec, new_deploy_id, ENV_KEY_RE

BASE = {"app": "shop", "repo": "https://github.com/acme/shop", "branch": "main", "deploy_id": "20261126-120000-ab12",
        "domain": "itc-host.uz", "mem_mb": 512, "cpus": 1}


def test_valid_spec_normalises():
    s = validate_spec(BASE)
    assert s["app"] == "shop" and s["port"] == 0 and s["type"] is None and s["by"] == "?"


@pytest.mark.parametrize("field,value", [
    ("app", "Shop"), ("app", "a"), ("app", "-x-"), ("app", "x" * 40), ("app", "a;b"),
    ("repo", "git@evil.com:acme/shop.git"), ("repo", "https://evil.com/acme/shop"),
    ("repo", "https://github.com/acme/shop/../x"), ("repo", "file:///etc"),
    ("branch", "--upload-pack=x"), ("branch", "a..b"),
    ("type", "compose"), ("mem_mb", 10), ("cpus", 99), ("deploy_id", "x"),
])
def test_bad_spec_rejected(field, value):
    with pytest.raises(DeployError):
        validate_spec({**BASE, field: value})


def test_rollback_image_must_be_ours():
    assert validate_spec({**BASE, "repo": "", "image": "itc-host/app-shop:20261126-120000-ab12"})["image"]
    with pytest.raises(DeployError):
        validate_spec({**BASE, "image": "evil/root:latest"})


def test_deploy_ids_are_valid_and_unique():
    ids = {new_deploy_id() for _ in range(50)}
    assert len(ids) > 40
    for i in ids:
        validate_spec({**BASE, "deploy_id": i})


def test_caddyfile_routes_and_default():
    text = render_caddyfile({"shop": {"hosts": ["shop.itc-host.uz"], "upstream": "mk-shop-abc:8000"}})
    assert "http://shop.itc-host.uz {" in text
    assert "reverse_proxy mk-shop-abc:8000" in text
    assert "auto_https off" in text and ":80 {" in text
    # cloudflared's X-Forwarded-Proto: https reaches the app (Django's SECURE_SSL_REDIRECT would loop otherwise)
    assert "trusted_proxies static private_ranges" in text


def test_env_keys():
    assert ENV_KEY_RE.match("DATABASE_URL") and ENV_KEY_RE.match("_x")
    assert not ENV_KEY_RE.match("1BAD") and not ENV_KEY_RE.match("A-B") and not ENV_KEY_RE.match("A B")


def test_pick_port_prefers_app_ports_over_admin_ports():
    from itc_host.paas.engine import pick_port
    assert pick_port([80, 443, 2019, 8000]) == 8000   # caddy base image + our EXPOSE
    assert pick_port([443, 2019, 80]) == 80
    assert pick_port([3000]) == 3000
    assert pick_port([443, 2019]) is None
    assert pick_port([]) is None


def test_a_site_is_told_its_own_addresses():
    from itc_host.paas.engine import host_vars
    hosts = ["shop.itc-host.uz", "shop.uz"]
    v = host_vars(hosts, django=False)
    assert v["ITC_HOSTS"] == "shop.itc-host.uz,shop.uz" and v["ITC_PUBLIC_URL"] == "https://shop.itc-host.uz"
    assert v["RENDER_EXTERNAL_HOSTNAME"] == v["RAILWAY_PUBLIC_DOMAIN"] == "shop.itc-host.uz"
    assert "DJANGO_ALLOWED_HOSTS" not in v  # only Django gets its settings' names
    d = host_vars(hosts, django=True)
    assert d["DJANGO_ALLOWED_HOSTS"] == d["ALLOWED_HOSTS"] == "shop.itc-host.uz,shop.uz"
    assert d["DJANGO_CSRF_TRUSTED_ORIGINS"] == d["CSRF_TRUSTED_ORIGINS"] == "https://shop.itc-host.uz,https://shop.uz"
    assert host_vars(hosts, django=True, scheme="http")["CSRF_TRUSTED_ORIGINS"].startswith("http://shop.itc-host.uz,")
    assert host_vars([], django=True) == {}  # not a site: nothing to say


def test_an_allowed_hosts_variable_without_the_site_is_flagged():
    from itc_host.paas.engine import stale_hosts
    hosts = ["shop-2.itc-host.uz"]
    assert stale_hosts({"DJANGO_ALLOWED_HOSTS": "shop.itc-host.uz"}, hosts) == ["DJANGO_ALLOWED_HOSTS"]
    assert stale_hosts({"ALLOWED_HOSTS": ""}, hosts) == ["ALLOWED_HOSTS"]
    for ok in ("shop-2.itc-host.uz", "a.uz, SHOP-2.itc-host.uz", "a.uz shop-2.itc-host.uz", "*", ".itc-host.uz"):
        assert stale_hosts({"DJANGO_ALLOWED_HOSTS": ok}, hosts) == [], ok
    assert stale_hosts({}, hosts) == [] and stale_hosts({"DJANGO_ALLOWED_HOSTS": "x.uz"}, []) == []


def test_health_check_asks_with_the_sites_address(monkeypatch):
    import subprocess
    from itc_host.paas import engine
    calls = []

    def fake_quiet(argv, timeout=60):
        calls.append(argv)
        out = "true 0" if argv[1] == "inspect" else ""
        return subprocess.CompletedProcess(argv, 0, out, "  HTTP/1.1 200 OK\n" if argv[1] == "exec" else "")
    monkeypatch.setattr(engine, "quiet", fake_quiet)
    monkeypatch.setattr(engine, "_scheme", lambda: "https")

    class J:
        def log(self, _m): pass
    assert engine.healthy(J(), "itc-shop-1", 8000, True, host="shop.itc-host.uz")
    wget = next(a for a in calls if a[1] == "exec")
    assert wget[-1] == "http://itc-shop-1:8000/"
    assert ["--header", "Host: shop.itc-host.uz", "--header", "X-Forwarded-Proto: https"] == wget[-5:-1]
    calls.clear()
    assert engine.healthy(J(), "itc-shop-1", 8000, True)
    assert "--header" not in next(a for a in calls if a[1] == "exec")
