"""Owner's web terminal: server password on every open, one-time tickets, rate limit."""
import asyncio

import pytest

pytest.importorskip("aiohttp")
from aiohttp.test_utils import TestClient, TestServer  # noqa: E402

from mirkomil.gateway import app as gw  # noqa: E402
from mirkomil.gateway import pamauth  # noqa: E402
from test_gateway_http import ORIGIN, login, make_cfg  # noqa: E402

WS = {"Upgrade": "websocket", "Connection": "Upgrade", "Origin": ORIGIN, "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ=="}


def run(tmp_path, monkeypatch, scenario, good="s3cret"):
    monkeypatch.setattr(gw, "check_password", lambda pw, user=None: pw == good)

    async def main():
        app = gw.build_app(make_cfg(tmp_path))
        async with TestClient(TestServer(app)) as client:
            await scenario(app, client)
    asyncio.run(main())


def test_ticket_is_one_time_and_bound_to_session():
    t = pamauth.TermTickets(ttl=60)
    tok = t.issue("42:a")
    assert not t.take(tok, "42:b")  # another session: refused, and the ticket is spent
    assert not t.take(tok, "42:a")
    tok = t.issue("42:a")
    assert t.take(tok, "42:a") and not t.take(tok, "42:a")


def test_ticket_expires():
    now = [0.0]
    t = pamauth.TermTickets(ttl=60, now=lambda: now[0])
    tok = t.issue("k")
    now[0] = 61
    assert not t.take(tok, "k")


def test_check_password_rejects_junk_without_pam():
    assert not pamauth.check_password("")
    assert not pamauth.check_password("a\x00b")
    assert not pamauth.check_password("x" * 1000)


def test_terminal_needs_password(tmp_path, monkeypatch):
    async def s(app, c):
        tok, csrf = login(app)
        ck = {gw.COOKIE: tok}
        h = {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}
        r = await c.get("/api/terminal", cookies=ck, headers=WS)
        assert r.status == 403 and (await r.json())["error"] == "password"
        r = await c.post("/api/terminal/unlock", cookies=ck, headers=h, json={"password": "wrong"})
        assert r.status == 403
        r = await c.post("/api/terminal/unlock", cookies=ck, headers={"Origin": ORIGIN}, json={"password": "s3cret"})
        assert r.status == 403  # no CSRF header
        r = await c.post("/api/terminal/unlock", cookies=ck, headers=h, json={"password": "s3cret"})
        assert r.status == 200 and r.headers["Cache-Control"] == "no-store"
        ticket = (await r.json())["ticket"]
        assert not app[gw.K_TERM_TICKETS].take("forged", f"42:{csrf}")
        assert app[gw.K_TERM_TICKETS].take(ticket, f"42:{csrf}")  # valid once for this session
        rows = app[gw.K_PEOPLE].db.execute("SELECT action, ok, detail FROM audit WHERE action='terminal.unlock'").fetchall()
        assert [r[1] for r in rows] == [0, 1] and all("s3cret" not in (r[2] or "") and "wrong" not in (r[2] or "") for r in rows)
    run(tmp_path, monkeypatch, s)


def test_unlock_is_rate_limited(tmp_path, monkeypatch):
    async def s(app, c):
        tok, csrf = login(app)
        h = {"Origin": ORIGIN, gw.CSRF_HEADER: csrf}
        codes = [(await c.post("/api/terminal/unlock", cookies={gw.COOKIE: tok}, headers=h, json={"password": "no"})).status for _ in range(6)]
        assert codes == [403] * 5 + [429]
        r = await c.post("/api/terminal/unlock", cookies={gw.COOKIE: tok}, headers=h, json={"password": "s3cret"})
        assert r.status == 429  # even the right password waits
    run(tmp_path, monkeypatch, s)
