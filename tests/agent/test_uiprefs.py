"""Console look & feel preferences: stored per person, validated, isolated, CSRF-protected."""

import sqlite3

import pytest

from itc_host.gateway.uiprefs import DEFAULTS, UiPrefs, clean

aiohttp = pytest.importorskip("aiohttp")
from itc_host.gateway import app as gw  # noqa: E402
from test_gateway_http import ORIGIN, login, run  # noqa: E402


def test_clean_drops_unknown_keys_and_values():
    assert clean({"theme": "light", "ui": "nope", "x": 1, "lang": "uz"}) == {"theme": "light", "lang": "uz"}
    assert clean({"density": ["compact"]}) == {}  # unhashable junk must not crash


def test_store_defaults_merge_and_isolation():
    st = UiPrefs(sqlite3.connect(":memory:"))
    assert st.get(1) == DEFAULTS
    assert st.set(1, {"ui": "orbit", "evil": "x"})["ui"] == "orbit"
    assert st.set(1, {"theme": "light"}) == {**DEFAULTS, "ui": "orbit", "theme": "light"}
    assert st.get(2) == DEFAULTS  # another person is untouched


def test_prefs_endpoint(tmp_path):
    async def s(app, c):
        tok, csrf = login(app)
        ck, hd = {gw.COOKIE: tok}, {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}
        assert (await c.get("/api/me/prefs")).status == 401
        r = await c.get("/api/me/prefs", cookies=ck)
        assert (await r.json())["prefs"] == DEFAULTS
        assert (await c.post("/api/me/prefs", cookies=ck, json={"ui": "dock"})).status == 403  # no CSRF
        r = await c.post("/api/me/prefs", cookies=ck, headers=hd, json={"ui": "dock", "theme": "bogus"})
        assert (await r.json())["prefs"] == {**DEFAULTS, "ui": "dock"}
        r = await c.post("/api/me/prefs", cookies=ck, headers=hd, data="[1]")
        assert r.status == 400
    run(tmp_path, s)
