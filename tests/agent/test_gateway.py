from pathlib import Path

from mirkomil.gateway.config import load, read_env_file
from mirkomil.gateway.guard import OAuthStates, RateLimiter, resolve_inside, safe_equal
from mirkomil.gateway.sessions import SessionStore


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
