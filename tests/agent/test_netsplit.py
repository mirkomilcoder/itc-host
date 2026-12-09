"""v3: one Docker network per service. A fake `docker` keeps state in memory."""

import json
import subprocess

import pytest

from itc_host.paas import dbs, engine, netsplit


class FakeDocker:
    def __init__(self):
        self.nets = {"mirkomil": {"internal": False, "members": set(), "labels": {}}}
        self.containers = {}  # name -> {"labels": {}, "running": bool, "nets": set()}
        self.volumes = set()
        self.calls = []

    def add(self, name, labels, nets=("mirkomil",), running=True):
        self.containers[name] = {"labels": dict(labels), "running": running, "nets": set(nets)}
        for n in nets:
            self.nets[n]["members"].add(name)

    def __call__(self, argv, timeout=60):
        self.calls.append(argv)
        a = argv[1:]
        ok = lambda out="": subprocess.CompletedProcess(argv, 0, out, "")  # noqa: E731
        bad = lambda err="": subprocess.CompletedProcess(argv, 1, "", err)  # noqa: E731
        if a[:2] == ["network", "inspect"]:
            net = a[-1]
            if net not in self.nets:
                return bad("No such network")
            return ok(" ".join(sorted(self.nets[net]["members"])) + " ")
        if a[:2] == ["network", "create"]:
            name = a[-1]
            if name in self.nets:
                return bad("already exists")
            labels = dict(x.split("=", 1) for i, x in enumerate(a) if i and a[i - 1] == "--label")
            self.nets[name] = {"internal": "--internal" in a, "members": set(), "labels": labels}
            return ok()
        if a[:2] == ["network", "connect"]:
            net, c = a[-2], a[-1]
            if self.containers[c].get("mode_gone"):
                return bad("Error response from daemon: could not find a network matching network mode mirkomil: network mirkomil not found")
            if c in self.nets[net]["members"]:
                return bad(f"endpoint with name {c} already exists in network {net}")
            self.nets[net]["members"].add(c)
            self.containers[c]["nets"].add(net)
            return ok()
        if a[:2] == ["network", "disconnect"]:
            net, c = a[-2], a[-1]
            self.nets[net]["members"].discard(c)
            self.containers[c]["nets"].discard(net)
            return ok()
        if a[:2] == ["network", "rm"]:
            self.nets.pop(a[-1], None)
            return ok()
        if a[:2] == ["network", "ls"]:
            key = a[a.index("--filter") + 1].split("=", 1)[1]
            return ok("\n".join(n for n, v in self.nets.items() if key in v["labels"]))
        if a[:2] == ["ps", "-a"]:
            key = a[a.index("--filter") + 1].split("=", 1)[1]
            rows = [f"{n}\t{c['labels'][key]}" for n, c in self.containers.items() if key in c["labels"]]
            return ok("\n".join(rows))
        if a[0] == "inspect":
            c = self.containers.get(a[-1])
            if not c:
                return bad("No such object")
            return ok("true" if c["running"] else "false") if "-f" in a else ok("[]")
        if a[0] == "create":
            name = a[a.index("--name") + 1]
            net = a[a.index("--network") + 1]
            self.add(name, {}, nets=(net,), running=False)
            return ok()
        if a[0] == "start":
            self.containers[a[-1]]["running"] = True
            return ok()
        if a[:2] == ["rm", "-f"]:
            c = self.containers.pop(a[-1], None)
            for n in (c or {}).get("nets", ()):
                self.nets[n]["members"].discard(a[-1])
            return ok()
        if a[:2] == ["volume", "inspect"]:
            return ok() if a[-1] in self.volumes else bad()
        return ok()


@pytest.fixture
def docker(monkeypatch, tmp_path):
    d = FakeDocker()
    for mod in (engine, dbs, netsplit):
        monkeypatch.setattr(mod, "quiet", d)
    monkeypatch.setattr(engine, "APPS", tmp_path / "apps")
    monkeypatch.setattr(engine, "PROXY", tmp_path / "proxy")
    monkeypatch.setattr(dbs, "DBS", tmp_path / "dbs")
    monkeypatch.setattr(engine.time, "sleep", lambda s: None)
    monkeypatch.setattr(engine, "write_caddyfile", lambda routes: None)
    return d


def _db(tmp_path, name, attached, container=None):
    d = tmp_path / "dbs" / name
    d.mkdir(parents=True)
    meta = {"name": name, "kind": "postgres", "attached": attached}
    if container:
        meta["container"] = container
    (d / "meta.json").write_text(json.dumps(meta))


def test_split_isolates_services_and_keeps_db_reachable_only_from_its_services(docker, tmp_path):
    for app in ("shop", "blog"):
        (tmp_path / "apps" / app).mkdir(parents=True)
    docker.add("mk-proxy", {"mirkomil.role": "proxy"})
    docker.add("mk-shop-abc", {"mirkomil.app": "shop"})
    docker.add("mk-shop-old", {"mirkomil.app": "shop"}, running=False)
    docker.add("itc-blog-def", {"itc-host.app": "blog"})
    docker.add("mk-db-shopdb", {"mirkomil.db": "shopdb"})
    _db(tmp_path, "shopdb", ["shop"])

    rep = netsplit.run(log=lambda s: None)

    nets = docker.nets
    assert "mirkomil" not in nets  # emptied and removed
    assert nets["itc-net-shop"]["members"] == {"mk-shop-abc", "mk-shop-old", "itc-proxy", "mk-db-shopdb"}
    assert nets["itc-net-blog"]["members"] == {"itc-blog-def", "itc-proxy"}  # blog can't see shop's database
    assert nets["itc-dbnet-shopdb"]["internal"] and nets["itc-dbnet-shopdb"]["members"] == {"mk-db-shopdb"}
    assert "mk-proxy" not in docker.containers and docker.containers["itc-proxy"]["running"]
    assert rep["apps"] == 2 and rep["dbs"] == 1


def test_split_is_idempotent(docker, tmp_path):
    (tmp_path / "apps" / "shop").mkdir(parents=True)
    docker.add("mk-shop-abc", {"mirkomil.app": "shop"})
    netsplit.run(log=lambda s: None)
    before = {k: set(v["members"]) for k, v in docker.nets.items()}
    netsplit.run(log=lambda s: None)
    assert {k: set(v["members"]) for k, v in docker.nets.items()} == before


def test_nothing_leaves_the_shared_network_when_a_step_fails(docker, tmp_path, monkeypatch):
    docker.add("mk-shop-abc", {"mirkomil.app": "shop"})
    real = docker.__call__

    def failing(argv, timeout=60):
        if argv[1:3] == ["network", "create"]:
            return subprocess.CompletedProcess(argv, 1, "", "could not find an available address pool")
        return real(argv, timeout)

    for mod in (engine, dbs, netsplit):
        monkeypatch.setattr(mod, "quiet", failing)
    with pytest.raises(engine.DeployError):
        netsplit.run(log=lambda s: None)
    assert docker.nets["mirkomil"]["members"] == {"mk-shop-abc"}


def test_new_names_and_legacy_names(docker, tmp_path):
    assert engine.container_name("shop", "20261209-101010-ab12") == "itc-shop-101010ab12"
    assert engine.volume_name("shop") == "itc-vol-shop"
    docker.volumes.add("mk-vol-shop")
    assert engine.volume_name("shop") == "mk-vol-shop"  # old disk keeps its data
    assert dbs.container("newdb") == "itc-db-newdb"
    _db(tmp_path, "olddb", [])
    assert dbs.container("olddb") == "mk-db-olddb" and dbs.volume("olddb") == "mk-db-olddb-data"
    _db(tmp_path, "made", [], container="itc-db-made")
    assert dbs.container("made") == "itc-db-made"


def test_old_and_new_images_are_both_valid_specs():
    base = {"app": "shop", "repo": "", "branch": "main", "port": 8000, "mem_mb": 256, "cpus": 0.5,
            "deploy_id": "20261209-101010-ab12"}
    for img in ("itc-host/app-shop:20261126-120000-ab12", "mirkomil/app-shop:20261126-120000-ab12"):
        assert engine.validate_spec({**base, "image": img})["image"] == img
    with pytest.raises(engine.DeployError):
        engine.validate_spec({**base, "image": "evil/app-shop:20261126-120000-ab12"})


# ---------------------------------------------------------------- daily cleanup

def test_cleanup_keeps_newest_images_in_use_and_drops_deleted_services():
    from itc_host.paas.cleanup import plan_images
    now = __import__("time").mktime((2026, 12, 9, 12, 0, 0, 0, 0, -1))
    img = lambda repo, tag, iid, created="2026-12-08 10:00:00": {  # noqa: E731
        "Repository": repo, "Tag": tag, "ID": iid, "CreatedAt": created + " +0500 +05"}
    images = [
        img("itc-host/app-shop", "20261201-100000-aaaa", "s1"),
        img("itc-host/app-shop", "20261202-100000-bbbb", "s2"),
        img("mirkomil/app-shop", "20261130-100000-cccc", "s0"),   # pre-v3 name, oldest
        img("itc-host/app-shop", "20261203-100000-dddd", "s3"),
        img("itc-host/app-shop", "20261204-100000-eeee", "s4"),
        img("itc-host/app-gone", "20261204-100000-ffff", "g1"),   # service deleted
        img("node", "22-alpine", "n1", "2020-01-01 00:00:00"),    # old unused base image
        img("python", "3.13-slim", "p1", "2026-12-08 00:00:00"),  # recent base image: kept
        img("postgres", "17.6-alpine", "db", "2020-01-01 00:00:00"),
        img("<none>", "<none>", "x1"),
    ]
    in_use = {"s1", "db"}  # an old deploy still has a (stopped) container; the database
    out = plan_images(images, in_use, {"shop"}, now)
    assert sorted(out) == sorted(["mirkomil/app-shop:20261130-100000-cccc", "itc-host/app-gone:20261204-100000-ffff",
                                  "node:22-alpine"])


def test_split_skips_a_stopped_copy_left_on_the_removed_shared_network(docker, tmp_path):
    """Seen on a server: a second run, after the first removed "mirkomil", met an old stopped copy
    whose network mode still names it. Docker refuses to attach it; the migration goes on without it."""
    (tmp_path / "apps" / "anna").mkdir(parents=True)
    docker.add("itc-anna-new", {"itc-host.app": "anna"})
    docker.add("mk-anna-old", {"mirkomil.app": "anna"}, running=False)
    docker.containers["mk-anna-old"]["mode_gone"] = True

    rep = netsplit.run(log=lambda s: None)

    assert docker.nets["itc-net-anna"]["members"] == {"itc-anna-new", "itc-proxy"}
    assert rep["apps"] == 1 and rep["skipped"] == 1


def test_split_asks_for_a_redeploy_when_a_running_container_is_stuck_on_the_removed_network(docker, tmp_path):
    """Seen on the server with v3.0.10: the live container itself still names "mirkomil". The rest is
    migrated; the service is reported for a redeploy (a new container on its own network)."""
    for app in ("anna", "shop"):
        (tmp_path / "apps" / app).mkdir(parents=True)
    docker.add("mk-anna-live", {"mirkomil.app": "anna"}, nets=())
    docker.containers["mk-anna-live"]["mode_gone"] = True
    docker.add("itc-shop-1", {"itc-host.app": "shop"})

    rep = netsplit.run(log=lambda s: None)

    assert rep["redeploy"] == ["anna"]
    assert docker.nets["itc-net-shop"]["members"] == {"itc-shop-1", "itc-proxy"}


def test_split_still_fails_on_other_errors_for_a_running_container(docker, tmp_path, monkeypatch):
    (tmp_path / "apps" / "shop").mkdir(parents=True)
    docker.add("itc-shop-1", {"itc-host.app": "shop"})
    real = docker.__call__

    def broken(argv, timeout=60):
        if argv[1:3] == ["network", "connect"] and argv[-1] == "itc-shop-1":
            import subprocess
            return subprocess.CompletedProcess(argv, 1, "", "Error response from daemon: something else")
        return real(argv, timeout)
    for mod in (engine, netsplit):
        monkeypatch.setattr(mod, "quiet", broken)
    with pytest.raises(engine.DeployError):
        netsplit.run(log=lambda s: None)
