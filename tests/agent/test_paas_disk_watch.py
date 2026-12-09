"""Persistent disks, watch paths, health paths, version variables and service alerts."""

import hashlib
import hmac
import json
import sqlite3

import pytest

from itc_host.api import HttpError
from itc_host.paas import api_apps, hooks, watch
from itc_host.paas.detect import DetectError, find_root
from itc_host.paas.engine import DeployError, git_vars, valid_volume, validate_spec

BASE = {"app": "shop", "repo": "https://github.com/acme/shop", "branch": "main", "deploy_id": "20261202-120000-ab12",
        "domain": "itc-host.uz", "mem_mb": 512, "cpus": 1}


# ---------------------------------------------------------------- disk + health path in the deploy spec

@pytest.mark.parametrize("path", ["/data", "/app/storage", "/home/node/.sessions", "/var/lib/app", "/srv/x_1.2"])
def test_disk_folder_accepted(path):
    assert valid_volume(path) and validate_spec({**BASE, "volume": path + "/"})["volume"] == path


@pytest.mark.parametrize("path", ["data", "/etc", "/etc/x", "/proc/1", "/usr/local", "/var/run/docker.sock", "/run",
                                  "/data/../etc", "/a b", "/x,dst=/etc", "/x;rm", "/d/./e", "//etc"])
def test_disk_folder_refused(path):
    assert not valid_volume(path)
    with pytest.raises(DeployError):
        validate_spec({**BASE, "volume": path})


def test_health_path_validated():
    assert validate_spec({**BASE, "health_path": "/health"})["health_path"] == "/health"
    assert validate_spec(BASE)["health_path"] == "" and validate_spec(BASE)["volume"] == ""
    for bad in ("health", "/h?x=1", "/h x", "http://evil/"):
        with pytest.raises(DeployError):
            validate_spec({**BASE, "health_path": bad})


def test_version_variables_only_from_clean_values():
    v = git_vars("a" * 40, "main", "20261202-120000-ab12")
    assert v["GIT_COMMIT"] == v["RAILWAY_GIT_COMMIT_SHA"] == v["RENDER_GIT_COMMIT"] == "a" * 40
    assert v["GIT_BRANCH"] == "main" and v["ITC_DEPLOY_ID"] == "20261202-120000-ab12"
    junk = git_vars("not-a-sha\n", "--x\nY=1", "20261202-120000-ab12")
    assert "GIT_COMMIT" not in junk and "GIT_BRANCH" not in junk


def test_settings_check_disk_health_and_watch_paths():
    s = api_apps._validate_settings({"volume": "/data/", "health_path": "/health", "watch_paths": "backend/\n\n!docs/**\n"}, partial=True)
    assert s == {"volume": "/data", "health_path": "/health", "watch_paths": "backend/\n!docs/**"}
    assert api_apps._validate_settings({"watch_paths": ["worker/**", "*.py"]}, partial=True)["watch_paths"] == "worker/**\n*.py"
    for bad in ({"volume": "/etc"}, {"health_path": "x"}, {"watch_paths": "../secret"}, {"watch_paths": "a b"},
                {"watch_paths": [f"d{i}/" for i in range(21)]}):
        with pytest.raises(HttpError):
            api_apps._validate_settings(bad, partial=True)


# ---------------------------------------------------------------- watch paths

@pytest.mark.parametrize("patterns,path,hit", [
    (["backend/"], "backend/app.py", True), (["backend/"], "backend2/app.py", False),
    (["backend/**"], "backend/a/b.py", True), (["backend"], "backend/x", True), (["backend"], "backendx", False),
    (["*.py"], "deep/dir/x.py", True), (["*.py"], "x.js", False),
    (["apps/*/src/*.ts"], "apps/web/src/a.ts", True),
    (["backend/", "!backend/docs/**"], "backend/docs/a.md", False),
    (["backend/", "!backend/docs/**"], "backend/main.py", True),
    (["!docs/**", "docs/keep.md"], "docs/keep.md", True),
])
def test_watch_matching(patterns, path, hit):
    assert watch.matches(patterns, path) is hit


def test_no_watch_paths_means_every_push():
    assert watch.should_deploy([], ["anything"]) and not watch.should_deploy(["backend/"], ["worker/w.py"])


class _State:
    def __init__(self, extra_cols=True):
        self.events = []
        kv: dict = {}
        conn = sqlite3.connect(":memory:")
        conn.row_factory = sqlite3.Row
        conn.executescript(api_apps.SCHEMA)
        conn.execute("CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT)")
        for col in ("autodeploy INTEGER NOT NULL DEFAULT 1", "public INTEGER", "hook_secret TEXT", "root_dir TEXT DEFAULT ''",
                    "node_version TEXT DEFAULT ''", "volume TEXT DEFAULT ''", "health_path TEXT DEFAULT ''", "watch_paths TEXT DEFAULT ''"):
            conn.execute(f"ALTER TABLE apps ADD COLUMN {col}")
        conn.execute("INSERT INTO apps (name, repo, branch, hook_secret, watch_paths) VALUES "
                     "('worker', 'https://github.com/a/erp', 'main', ?, 'worker/')", ("s" * 48,))
        ev = self.events

        class DB:
            def get(self, k, d=None):
                r = conn.execute("SELECT v FROM kv WHERE k = ?", (k,)).fetchone()
                return json.loads(r[0]) if r else d

            def put(self, k, v):
                conn.execute("INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)", (k, json.dumps(v)))

            def add_event(self, kind, sev, title, detail="", **k):
                ev.append((sev, title, detail))
        self.db = DB()
        self.db.conn = conn
        self.cfg = type("C", (), {"domain": "itc-host.uz"})()


def _status(tmp_path, app, did, state, sha="", **extra):
    d = tmp_path / app / "deploys" / did
    d.mkdir(parents=True, exist_ok=True)
    (d / "status.json").write_text(json.dumps({"id": did, "state": state, "commit_sha": sha, **extra}))


def test_autodeploy_skips_a_push_outside_the_watch_paths(tmp_path, monkeypatch):
    monkeypatch.setattr(api_apps, "APPS", tmp_path)
    calls = []

    def fake(verb, args, timeout=0):
        calls.append(verb)
        if verb == "app.remote_head":
            return {"sha": "b" * 40}
        if verb == "app.changed":
            assert args["base"] == "a" * 40 and args["head"] == "b" * 40
            return {"files": ["backend/api.py"], "more": False}
        return {"deploy_id": "20261202-130000-ffff"}

    monkeypatch.setattr(api_apps.helper, "call", fake)
    st = _State()
    _status(tmp_path, "worker", "20261202-110000-aaaa", "success", "a" * 40)
    assert api_apps.autodeploy_tick(st) == []
    assert calls == ["app.remote_head", "app.changed"]
    calls.clear()  # the skipped commit is remembered: no second diff for it
    assert api_apps.autodeploy_tick(st) == [] and calls == ["app.remote_head"]


def test_autodeploy_deploys_when_the_watch_paths_change_or_the_diff_fails(tmp_path, monkeypatch):
    monkeypatch.setattr(api_apps, "APPS", tmp_path)
    answer = {"v": {"files": ["worker/bot.py"], "more": False}}

    def fake(verb, args, timeout=0):
        if verb == "app.remote_head":
            return {"sha": "b" * 40}
        if verb == "app.changed":
            if isinstance(answer["v"], Exception):
                raise answer["v"]
            return answer["v"]
        assert args["volume"] == "" and "health_path" in args  # every deploy carries the new settings
        return {"deploy_id": "20261202-130000-ffff"}

    monkeypatch.setattr(api_apps.helper, "call", fake)
    _status(tmp_path, "worker", "20261202-110000-aaaa", "success", "a" * 40)
    assert api_apps.autodeploy_tick(_State()) == ["worker"]
    answer["v"] = OSError("network")
    assert api_apps.autodeploy_tick(_State()) == ["worker"]  # can't tell → deploy, as before


def _sig(body):
    return "sha256=" + hmac.new(b"s" * 48, body, hashlib.sha256).hexdigest()


def test_webhook_skips_a_push_outside_the_watch_paths(monkeypatch):
    started = []
    monkeypatch.setattr(hooks, "start_deploy_sync", lambda state, row, by: started.append(row["name"]) or "20261202-130000-abcd")
    monkeypatch.setattr(hooks, "deploy_running", lambda app: False)
    st = _State()

    def push(files, forced=False):
        return json.dumps({"ref": "refs/heads/main", "before": "a" * 40, "after": "b" * 40, "forced": forced,
                           "head_commit": {"message": ""}, "commits": [{"modified": files}]}).encode()

    body = push(["backend/api.py"])
    assert hooks.handle_delivery(st, "worker", "push", _sig(body), body) == (202, {"skipped": "b" * 40})
    assert st.db.get("hook_log:worker")[0]["result"] == "skipped" and started == []
    body = push(["worker/bot.py"])
    assert hooks.handle_delivery(st, "worker", "push", _sig(body), body)[1] == {"deploy_id": "20261202-130000-abcd"}
    body = push(["backend/api.py"], forced=True)
    assert "deploy_id" in hooks.handle_delivery(st, "worker", "push", _sig(body), body)[1]
    assert started == ["worker", "worker"]


# ---------------------------------------------------------------- "service stopped" / deploy result alerts

def test_service_alerts(tmp_path, monkeypatch):
    monkeypatch.setattr(api_apps, "APPS", tmp_path)
    health = {"worker": {"container": "mk-worker-1", "status": "running", "restarts": 0, "exit": 0, "oom": False}}
    monkeypatch.setattr(api_apps.helper, "call", lambda verb, args, timeout=0: health)
    st = _State()
    _status(tmp_path, "worker", "20261202-110000-aaaa", "success", "a" * 40)
    api_apps.services_tick(st)
    assert st.events == []  # first look: a baseline, no replay

    _status(tmp_path, "worker", "20261202-120000-bbbb", "failed", error="build xato")
    api_apps.services_tick(st)
    assert st.events[-1][:2] == ("warn", "Deploy xato bilan tugadi: worker")

    health["worker"] = {**health["worker"], "status": "exited", "exit": 137, "oom": True}
    api_apps.services_tick(st)
    assert st.events[-1][:3] == ("crit", "Servis ishlamay qoldi: worker", "xotira (RAM) yetmadi")
    n = len(st.events)
    api_apps.services_tick(st)
    assert len(st.events) == n  # told once, not every minute

    health["worker"] = {**health["worker"], "status": "running", "oom": False}
    api_apps.services_tick(st)
    assert st.events[-1][1] == "Servis yana ishlayapti: worker"

    st.db.put("svc_manual_stop:worker", {"by": "ali"})  # stopped from the panel: not a problem
    health["worker"] = {**health["worker"], "status": "exited"}
    n = len(st.events)
    api_apps.services_tick(st)
    assert len(st.events) == n


def test_no_alert_while_a_deploy_swaps_containers(tmp_path, monkeypatch):
    monkeypatch.setattr(api_apps, "APPS", tmp_path)
    health = {"worker": {"container": "mk-worker-1", "status": "running", "restarts": 0}}
    monkeypatch.setattr(api_apps.helper, "call", lambda verb, args, timeout=0: health)
    st = _State()
    api_apps.services_tick(st)
    _status(tmp_path, "worker", "20261202-120000-bbbb", "running")
    health["worker"] = {"container": "mk-worker-1", "status": "exited", "restarts": 0}
    api_apps.services_tick(st)
    assert st.events == []


# ---------------------------------------------------------------- monorepo folders

def _files(root, files):
    for name, text in files.items():
        p = root / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text)


def test_project_two_levels_down_is_found(tmp_path):
    _files(tmp_path, {"README.md": "x", "apps/web/requirements.txt": "flask\n"})
    assert find_root(tmp_path) == ("apps/web", "loyiha «apps/web/» papkasida topildi")


def test_nothing_found_names_the_folder_setting(tmp_path):
    _files(tmp_path, {"README.md": "x", "docs/a.md": "y"})
    with pytest.raises(DetectError, match="«Papka»"):
        find_root(tmp_path)
