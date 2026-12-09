from pathlib import Path

from itc_host.gateway.config import load, read_env_file
from itc_host.gateway.guard import OAuthStates, RateLimiter, resolve_inside, safe_equal
from itc_host.gateway.sessions import SessionStore


class Clock:
    def __init__(self, t=1000.0):
        self.t = t

    def __call__(self):
        return self.t


def test_session_lifecycle(tmp_path):
    clk = Clock()
    s = SessionStore(tmp_path / "s.db", idle=100, max_age=1000, now=clk)
    tok = s.create(42, "mirkomilcoder", "Mirkomil", "", "100.1.1.1", "ua")
    got = s.get(tok)
    assert got and got.gh_id == 42 and got.login == "mirkomilcoder" and len(got.csrf) > 20
    assert s.get("nope") is None and s.get(None) is None and s.get("x" * 500) is None
    # the database never stores the raw token
    raw = (tmp_path / "s.db").read_bytes()
    assert tok.encode() not in raw


def test_session_idle_and_absolute_expiry(tmp_path):
    clk = Clock()
    s = SessionStore(tmp_path / "s.db", idle=100, max_age=1000, now=clk)
    tok = s.create(1, "a", "a", "", "", "")
    clk.t += 99
    assert s.get(tok)  # still alive, last_seen refreshed
    clk.t += 101
    assert s.get(tok) is None  # idle too long
    tok = s.create(1, "a", "a", "", "", "")
    for _ in range(12):  # keep it busy, but max_age still wins
        clk.t += 90
        s.get(tok)
    assert s.get(tok) is None


def test_session_logout_all(tmp_path):
    s = SessionStore(tmp_path / "s.db", idle=100, max_age=1000)
    a, b = s.create(7, "x", "x", "", "", ""), s.create(7, "x", "x", "", "", "")
    s.delete_user(7)
    assert s.get(a) is None and s.get(b) is None


def test_oauth_state_single_use_and_ttl():
    clk = Clock()
    st = OAuthStates(ttl=600, now=clk)
    state, verifier, challenge = st.new()
    assert challenge and challenge != verifier and "=" not in challenge
    assert st.take(state) == verifier
    assert st.take(state) is None  # single use
    state2, _, _ = st.new()
    clk.t += 601
    assert st.take(state2) is None
    assert st.take(None) is None and st.take("forged") is None


def test_rate_limiter():
    clk = Clock()
    rl = RateLimiter(limit=3, window=60, now=clk)
    assert all(rl.allow("ip") for _ in range(3))
    assert not rl.allow("ip")
    assert rl.allow("other")
    clk.t += 61
    assert rl.allow("ip")


def test_safe_equal():
    assert safe_equal("abc", "abc")
    assert not safe_equal("abc", "abd")
    assert not safe_equal("", "") and not safe_equal(None, "x")


def test_resolve_inside(tmp_path):
    root = tmp_path / "home"
    (root / "proj").mkdir(parents=True)
    (tmp_path / "secret").write_text("x")
    (root / "escape").symlink_to(tmp_path / "secret")
    roots = (root,)
    assert resolve_inside(roots, str(root / "proj")) == (root / "proj").resolve()
    assert resolve_inside(roots, str(root)) == root.resolve()
    assert resolve_inside(roots, str(root / ".." / "secret")) is None
    assert resolve_inside(roots, str(root / "escape")) is None  # symlink out of the root
    assert resolve_inside(roots, "relative/path") is None
    assert resolve_inside(roots, "/etc/shadow") is None
    assert resolve_inside(roots, str(root) + "\x00x") is None
    assert resolve_inside((tmp_path / "ho",), str(root)) is None  # prefix, not parent


def test_config(tmp_path):
    f = tmp_path / "gateway.env"
    f.write_text(
        '# comment\nITC_PUBLIC_URL="https://server.tail193139.ts.net:8443/"\nITC_LISTEN="0.0.0.0:8443"\n'
        'GITHUB_CLIENT_ID="abc"\nGITHUB_CLIENT_SECRET="def"\nITC_ALLOWED_GITHUB_IDS="123, 456"\n'
        'ITC_TELEGRAM_URL="https://t.me/mirkomilcoder"\nITC_FS_ROOTS="/home/server:/opt"\n'
    )
    assert read_env_file(f)["GITHUB_CLIENT_ID"] == "abc"
    c = load(f)
    assert c.origin == "https://server.tail193139.ts.net:8443"
    assert c.redirect_uri == "https://server.tail193139.ts.net:8443/auth/github/callback"
    assert c.allowed_ids == frozenset({123, 456}) and c.oauth_ready
    assert c.fs_roots == (Path("/home/server"), Path("/opt"))
    assert c.listen_port == 8443


def test_config_not_ready_without_allowlist(tmp_path):
    f = tmp_path / "gateway.env"
    f.write_text('GITHUB_CLIENT_ID="abc"\nGITHUB_CLIENT_SECRET="def"\n')
    assert not load(f).oauth_ready
    assert not load(tmp_path / "missing.env").oauth_ready


def test_sessions_can_be_ended_one_by_one_or_all_but_mine(tmp_path):
    from itc_host.gateway.sessions import SessionStore
    st = SessionStore(tmp_path / "s.db", idle=3600, max_age=86400)
    mine = st.create(1, "boss", "", "", "1.1.1.1", "ff")
    theirs = st.create(2, "dev", "", "", "2.2.2.2", "chrome")
    other = st.create(3, "dev2", "", "", "3.3.3.3", "safari")
    rows = {r["login"]: r for r in st.active(mine)}
    assert rows["boss"]["current"] and not rows["dev"]["current"]
    assert all(len(r["sid"]) == 16 and theirs not in r["sid"] for r in rows.values())  # never the token
    assert not st.revoke(rows["boss"]["sid"], mine)  # not your own session this way
    assert not st.revoke("nothex!!nothex!!", mine) and not st.revoke("abc", mine)
    assert st.owner_of(rows["dev"]["sid"]) == 2
    assert st.revoke(rows["dev"]["sid"], mine) and st.get(theirs) is None and st.get(other) is not None
    assert st.end_all(mine) == 1 and st.get(other) is None and st.get(mine) is not None
