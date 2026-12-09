"""Stopping a running deploy, and closing deploys whose job died (they showed «BUILD» forever)."""
import json
import os
import signal
import subprocess
import time

import pytest

from itc_host import helper
from itc_host.paas import api_apps, engine

SPEC = {"app": "shop", "repo": "https://github.com/acme/shop", "branch": "main", "deploy_id": "20261208-150000-ab12",
        "by": "ali"}


@pytest.fixture
def apps(tmp_path, monkeypatch):
    monkeypatch.setattr(engine, "APPS", tmp_path)
    monkeypatch.setattr(api_apps, "APPS", tmp_path)
    old = signal.getsignal(signal.SIGTERM)
    yield tmp_path
    signal.signal(signal.SIGTERM, old)  # deploy() installs its own handler


def _status(root, did, state, started=None, step="build", sha=""):
    d = root / "shop" / "deploys" / did
    d.mkdir(parents=True, exist_ok=True)
    (d / "status.json").write_text(json.dumps({"id": did, "app": "shop", "state": state, "step": step,
                                               "started": started or int(time.time()) - 600, "commit_sha": sha}))
    (d / "log").write_text("")
    return d


def test_cancel_during_build_stops_cleanly_and_keeps_the_old_version(apps, monkeypatch):
    (apps / "shop").mkdir()
    (apps / "shop" / "current.json").write_text("{}")  # an older version is live
    spec = apps / "spec.json"
    spec.write_text(json.dumps(SPEC))
    docker = []
    monkeypatch.setattr(engine, "quiet", lambda argv, timeout=60: docker.append(argv) or
                        subprocess.CompletedProcess(argv, 0, "", ""))

    def clone(job, argv, **_k):  # someone presses «To'xtatish» while the code is being cloned
        (job.dir / "cancel.json").write_text(json.dumps({"by": "vali"}))
        os.kill(os.getpid(), signal.SIGTERM)
        time.sleep(5)
        pytest.fail("SIGTERM did not stop the deploy")

    monkeypatch.setattr(engine, "sh", clone)
    assert engine.deploy(spec) == 1
    st = json.loads((apps / "shop" / "deploys" / SPEC["deploy_id"] / "status.json").read_text())
    assert st["state"] == "cancelled" and "@vali" in st["error"]
    log = (apps / "shop" / "deploys" / SPEC["deploy_id"] / "log").read_text()
    assert "eski versiya ishlashda davom etadi" in log
    assert not any(a[:2] == ["docker", "start"] for a in docker)  # nothing was swapped


def test_sh_kills_the_child_when_interrupted():
    started = time.monotonic()
    with pytest.raises(engine.DeployError, match="vaqt tugadi"):
        engine.sh(None, ["sh", "-c", "while true; do echo x; sleep 0.1; done"], timeout=1)
    assert time.monotonic() - started < 5


def test_cancel_verb_signals_a_live_job(apps, monkeypatch):
    d = _status(apps, SPEC["deploy_id"], "running")
    ran = []
    monkeypatch.setattr(helper.subprocess, "run", lambda argv, **k: subprocess.CompletedProcess(argv, 0, "active\n", ""))
    monkeypatch.setattr(helper, "_run", lambda argv, timeout=60: ran.append(argv) or "")
    assert helper.v_app_deploy_cancel({"app": "shop", "deploy_id": SPEC["deploy_id"], "by": "ali"}) == {"state": "cancelling"}
    assert ran == [["systemctl", "kill", "--kill-whom=main", "--signal=SIGTERM", "itc-deploy-shop-ab12.service"]]
    assert json.loads((d / "cancel.json").read_text())["by"] == "ali"


def test_cancel_verb_closes_a_deploy_whose_job_is_gone(apps, monkeypatch):
    d = _status(apps, SPEC["deploy_id"], "running")
    monkeypatch.setattr(helper.subprocess, "run", lambda argv, **k: subprocess.CompletedProcess(argv, 3, "inactive\n", ""))
    assert helper.v_app_deploy_cancel({"app": "shop", "deploy_id": SPEC["deploy_id"], "by": "ali"}) == {"state": "cancelled"}
    assert json.loads((d / "status.json").read_text())["state"] == "cancelled"


def test_cancel_refused_when_finished_or_switching(apps):
    _status(apps, SPEC["deploy_id"], "success")
    with pytest.raises(helper.VerbError, match="tugagan"):
        helper.v_app_deploy_cancel({"app": "shop", "deploy_id": SPEC["deploy_id"]})
    _status(apps, SPEC["deploy_id"], "running", step="switch")
    with pytest.raises(helper.VerbError, match="oxirgi bosqich"):
        helper.v_app_deploy_cancel({"app": "shop", "deploy_id": SPEC["deploy_id"]})
    with pytest.raises(helper.VerbError):
        helper.v_app_deploy_cancel({"app": "shop", "deploy_id": "../../etc"})


def test_reaper_closes_only_dead_jobs(apps, monkeypatch):
    dead = _status(apps, "20261208-140000-dead", "running")
    live = _status(apps, "20261208-150000-1111", "running")
    fresh = _status(apps, "20261208-150500-2222", "running", started=int(time.time()))
    done = _status(apps, "20261208-130000-0000", "success")
    monkeypatch.setattr(helper, "_active_deploy_units", lambda: {"itc-deploy-shop-1111.service"})
    assert helper.reap_stale_deploys() == ["shop/20261208-140000-dead"]
    state = lambda d: json.loads((d / "status.json").read_text())["state"]  # noqa: E731
    assert (state(dead), state(live), state(fresh), state(done)) == ("failed", "running", "running", "success")


class _DB:
    def __init__(self):
        self.kv = {}

    def get(self, k, default=None):
        return self.kv.get(k, default)

    def put(self, k, v):
        self.kv[k] = v

    def add_event(self, *a, **k):
        pass


def test_autodeploy_does_not_restart_a_stopped_commit(apps, monkeypatch):
    import sqlite3
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    conn.execute("CREATE TABLE apps (name TEXT, repo TEXT, branch TEXT, autodeploy INTEGER, hook_secret TEXT, "
                 "type TEXT, port INTEGER, mem_mb INTEGER, cpus REAL, public INTEGER, root_dir TEXT, node_version TEXT,"
                 " volume TEXT, health_path TEXT, watch_paths TEXT)")
    conn.execute("INSERT INTO apps (name, repo, branch, autodeploy) VALUES ('shop', 'https://github.com/a/s', 'main', 1)")
    db = _DB()
    db.conn = conn
    state = type("S", (), {"db": db, "cfg": type("C", (), {"domain": "d.uz"})()})()
    head = {"sha": "c" * 40}
    calls = []

    def call(verb, args, timeout=0):
        calls.append(verb)
        return head if verb == "app.remote_head" else {"deploy_id": "x"}

    monkeypatch.setattr(api_apps.helper, "call", call)
    monkeypatch.setattr(api_apps, "hosting", lambda s: ("d.uz", "http", {}))
    _status(apps, "20261208-100000-aaaa", "success", sha="a" * 40)
    _status(apps, "20261208-110000-bbbb", "cancelled")  # stopped during the clone: no sha recorded
    api_apps._polled.clear()
    assert api_apps.autodeploy_tick(state) == []
    head["sha"] = "d" * 40  # a new push deploys again
    api_apps._polled.clear()
    assert api_apps.autodeploy_tick(state) == ["shop"]


def test_no_restart_while_a_deploy_swaps_containers(apps, monkeypatch):
    _status(apps, SPEC["deploy_id"], "running", step="health")
    (apps / "shop" / "current.json").write_text(json.dumps({"container": "mk-shop-old"}))
    ran = []
    monkeypatch.setattr(helper, "_run", lambda argv, timeout=60: ran.append(argv) or "")
    monkeypatch.setattr(helper, "_active_deploy_units", lambda: {"itc-deploy-shop-ab12.service"})
    with pytest.raises(helper.VerbError, match="almashtirmoqda"):
        helper.v_app_control({"app": "shop", "op": "restart"})
    helper.v_app_control({"app": "shop", "op": "stop"})  # stopping is always allowed
    _status(apps, SPEC["deploy_id"], "running", step="build")  # still building: the live one may restart
    helper.v_app_control({"app": "shop", "op": "restart"})
    assert ran == [["docker", "stop", "mk-shop-old"], ["docker", "restart", "mk-shop-old"]]


def test_delete_stops_a_running_deploy_first(apps, monkeypatch):
    calls = []
    monkeypatch.setattr(helper, "_active_deploy_units", lambda: {"itc-deploy-shop-ab12.service", "itc-deploy-shop-x-cd34.service"})
    monkeypatch.setattr(helper.subprocess, "run", lambda argv, **k: calls.append(argv) or subprocess.CompletedProcess(argv, 0, "", ""))
    monkeypatch.setattr(engine, "app_containers", lambda app: [])
    monkeypatch.setattr(engine, "load_routes", lambda: {})
    monkeypatch.setattr(helper, "sync_tunnel_quietly", lambda: "off")
    import itc_host.cloudflare as cf
    monkeypatch.setattr(cf, "forget_app", lambda app: None)
    assert helper.v_app_delete({"app": "shop"}) == "deleted"
    assert ["systemctl", "stop", "itc-deploy-shop-ab12.service"] in calls
    assert ["systemctl", "stop", "itc-deploy-shop-x-cd34.service"] not in calls  # another service «shop-x»
