"""v3 migration: one Docker network per service instead of the one shared network.

Before v3 every service, every database and the proxy sat in one network ("mirkomil"), so a developer's
container could open another developer's database or website directly. After this:

    itc-net-<app>     the service's containers + the proxy + the databases attached to that service
    itc-dbnet-<db>    the database alone (internal: no internet, no host)
    itc-edge          the proxy (publishes 127.0.0.1:8088 for the Cloudflare Tunnel)

Idempotent: safe to run again. Nothing leaves the shared network until everything else has succeeded,
so a failure half-way changes reachability for nobody. Run as root:  python3 -m itc_host netsplit
"""

from __future__ import annotations

import json
from typing import Any, Callable

from . import dbs, engine
from .engine import LABEL, LEGACY_LABEL, LEGACY_NETWORK, connect, ensure_app_network, ensure_network, quiet


def _service_containers() -> dict[str, list[str]]:
    """{app: [container names]} from the itc-host.app label (mirkomil.app before v3)."""
    out: dict[str, list[str]] = {}
    for prefix in (LABEL, LEGACY_LABEL):
        key = f"{prefix}.app"
        r = quiet(["docker", "ps", "-a", "--filter", f"label={key}", "--format", "{{.Names}}\t{{.Label \"" + key + "\"}}"])
        for line in r.stdout.splitlines():
            name, _, app = line.partition("\t")
            if name and engine.APP_RE.match(app):
                names = out.setdefault(app, [])
                if name not in names:
                    names.append(name)
    return out


def _members(network: str) -> list[str]:
    r = quiet(["docker", "network", "inspect", "-f", "{{range .Containers}}{{.Name}} {{end}}", network])
    return r.stdout.split() if r.returncode == 0 else []


def _running(container: str) -> bool:
    r = quiet(["docker", "inspect", "-f", "{{.State.Running}}", container])
    return r.returncode == 0 and r.stdout.strip() == "true"


def run(log: Callable[[str], None] = print) -> dict[str, Any]:
    report: dict[str, Any] = {"apps": 0, "dbs": 0, "left_shared": 0, "skipped": 0, "redeploy": []}
    # 1) every service: its own network, all its containers (current and kept-for-rollback) in it
    for app, names in sorted(_service_containers().items()):
        net = ensure_app_network(app)
        joined = 0
        for n in names:
            try:
                connect(net, n)
                joined += 1
            except engine.DeployError as e:
                if "network mode" not in str(e) and _running(n):
                    raise
                if _running(n):
                    # created on the shared network that a previous run already removed: Docker can't attach
                    # it anywhere, only a new container can be on the service's own network -> redeploy
                    report["redeploy"].append(app)
                    log(f"servis {app}: {n} eski umumiy tarmoqda qolgan — qayta deploy kerak")
                else:
                    # a stopped copy kept from an old deploy: nothing starts it again (rollback redeploys
                    # from the image), so it is left alone instead of failing the whole migration
                    report["skipped"] += 1
                    log(f"servis {app}: to'xtagan eski konteyner {n} o'tkazib yuborildi")
        report["apps"] += 1
        log(f"servis {app}: {net} ({joined} konteyner)")
    # 2) databases: own internal network + the network of every service it is attached to
    for name in sorted(p.name for p in dbs.DBS.iterdir() if dbs.DB_RE.match(p.name)) if dbs.DBS.exists() else []:
        try:
            meta = json.loads((dbs._dir(name) / "meta.json").read_text())
        except (OSError, ValueError):
            continue
        c = dbs.container(name)
        if quiet(["docker", "inspect", c]).returncode != 0:
            log(f"baza {name}: konteyner yo'q ({c}) — o'tkazib yuborildi")
            continue
        ensure_network(dbs.db_network(name), internal=True)
        connect(dbs.db_network(name), c)
        for app in meta.get("attached") or []:
            if engine.app_dir(app).exists():
                connect(ensure_app_network(app), c)
        report["dbs"] += 1
        log(f"baza {name}: {dbs.db_network(name)} + {len(meta.get('attached') or [])} ta servis tarmog'i")
    # 3) the proxy: itc-proxy in itc-edge and every service network (replaces mk-proxy: a second or two)
    engine.ensure_proxy()
    for net in engine.app_networks():
        connect(net, engine.PROXY_NAME)
    # 4) only now: everybody leaves the shared network
    for n in _members(LEGACY_NETWORK):
        r = quiet(["docker", "network", "disconnect", "-f", LEGACY_NETWORK, n])
        if r.returncode == 0:
            report["left_shared"] += 1
    if not _members(LEGACY_NETWORK):
        quiet(["docker", "network", "rm", LEGACY_NETWORK])
    log(f"umumiy tarmoqdan chiqarildi: {report['left_shared']} ta konteyner")
    return report


def drop_app_network(app: str) -> None:
    """A deleted service: its network goes too (the proxy and databases are let go first)."""
    net = engine.app_network(app)
    for n in _members(net):
        quiet(["docker", "network", "disconnect", "-f", net, n])
    quiet(["docker", "network", "rm", net])
