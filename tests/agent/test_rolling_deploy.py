"""A site with a disk stays online through a deploy when its Dockerfile says two versions may overlap."""
import json
import signal
import subprocess

import pytest

from itc_host.paas import engine, sqlite

OLD_IMAGE = "itc-host/app-shop:20261208-140000-aaaa"
SPEC = {"app": "shop", "repo": "https://github.com/acme/shop", "branch": "main", "deploy_id": "20261208-150000-ab12",
        "by": "ali", "image": OLD_IMAGE, "volume": "/data", "health_path": "/health"}
OLD, NEW = "itc-shop-140000aaaa", "itc-shop-150000ab12"


@pytest.fixture
def run(tmp_path, monkeypatch):
    """deploy() against a fake docker; returns the order of what touched the containers and the route."""
    monkeypatch.setattr(engine, "APPS", tmp_path)
    before = signal.getsignal(signal.SIGTERM)

    def go(new_label="true", old_label="true", free=4000, healthy=True, web=True):
        app = tmp_path / "shop"
        (app / "deploys" / "20261208-140000-aaaa").mkdir(parents=True, exist_ok=True)
        (app / "deploys" / "20261208-140000-aaaa" / "status.json").write_text(
            json.dumps({"type": "dockerfile", "port": 8080, "site_auto": web, "site_reason": ""}))
        (app / "current.json").write_text(json.dumps({"container": OLD}))
        (tmp_path / "spec.json").write_text(json.dumps(SPEC))
        steps = []

        def quiet(argv, timeout=60, **_k):
            out = ""
            if argv[1:3] == ["image", "inspect"]:
                out = new_label
            elif argv[1:3] == ["container", "inspect"]:
                out = old_label
            elif argv[1] in ("stop", "start", "rm") and argv[-1] in (OLD, NEW):
                steps.append((argv[1], argv[-1]))
            return subprocess.CompletedProcess(argv, 0, out, "")

        def created(job, spec, image, port, web, env, hosts=None):
            steps.append(("env", env.get("ITC_ROLLING", "")))
            return NEW

        monkeypatch.setattr(engine, "quiet", quiet)
        monkeypatch.setattr(engine, "sh", lambda job, argv, **_k: steps.append((argv[1], argv[-1])) or "")
        monkeypatch.setattr(engine, "create_container", created)
        for name in ("ensure_proxy", "prepare_volume", "prune_images"):
            monkeypatch.setattr(engine, name, lambda *a, **k: None)
        monkeypatch.setattr(engine, "healthy", lambda *a, **k: steps.append(("health", NEW)) or healthy)
        monkeypatch.setattr(engine, "load_routes", lambda: {"shop": {}})
        monkeypatch.setattr(engine, "set_route", lambda *a, **k: steps.append(("route", NEW)))
        monkeypatch.setattr(engine, "app_containers", lambda app: [OLD, NEW])
        monkeypatch.setattr(engine, "free_mb", lambda: free)
        monkeypatch.setattr(engine.time, "sleep", lambda s: steps.append(("wait", s)))
        monkeypatch.setattr(sqlite, "live_container", lambda app: OLD)
        monkeypatch.setattr(sqlite, "carry", lambda *a, **k: 0)
        code = engine.deploy(tmp_path / "spec.json")
        return code, steps, (app / "deploys" / SPEC["deploy_id"] / "log").read_text()

    yield go
    signal.signal(signal.SIGTERM, before)


def test_old_version_serves_until_the_new_one_is_healthy(run):
    code, steps, log = run()
    assert code == 0 and "uzilishsiz yangilash" in log
    assert steps == [("env", "1"), ("start", NEW), ("health", NEW), ("route", NEW),
                     ("wait", engine.ROLLING_HANDOVER_S), ("stop", OLD), ("rm", OLD)]


@pytest.mark.parametrize("case", [{"new_label": ""}, {"old_label": "<no value>"}, {"free": 300}])
def test_a_disk_is_never_shared_without_the_promise_or_the_memory(run, case):
    code, steps, log = run(**case)
    assert code == 0 and steps.index(("stop", OLD)) < steps.index(("start", NEW))
    assert ("wait", engine.ROLLING_HANDOVER_S) not in steps
    assert ("xotira yetmaydi" in log) == ("free" in case)


def test_a_worker_is_never_doubled(run):
    _, steps, _ = run(web=False)
    assert steps.index(("stop", OLD)) < steps.index(("start", NEW)) and ("env", "1") not in steps


def test_a_broken_version_never_touches_the_running_one(run):
    code, steps, _ = run(healthy=False)
    assert code == 1
    assert ("stop", OLD) not in steps and ("rm", OLD) not in steps and ("route", NEW) not in steps
    assert ("rm", NEW) in steps


def test_label_and_memory_are_read(monkeypatch):
    seen = []
    monkeypatch.setattr(engine, "quiet", lambda argv, timeout=60: seen.append(argv) or
                        subprocess.CompletedProcess(argv, 0, "true\n", ""))
    assert engine.is_rolling("image", "x") and seen[0][:3] == ["docker", "image", "inspect"]
    monkeypatch.setattr(engine, "quiet", lambda argv, timeout=60: subprocess.CompletedProcess(argv, 1, "true", ""))
    assert not engine.is_rolling("container", "gone")
    assert engine.free_mb() is None or engine.free_mb() > 0
