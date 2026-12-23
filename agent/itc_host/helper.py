"""itc-helper — the ONLY component that runs as root.

Listens on /run/itc-host/helper.sock (root:itc-host 0660) and accepts one JSON
request per connection from the "itc-host" user (Guardian) or root:

    {"verb": "ufw.status", "args": {}}  →  {"ok": true, "out": "..."}

Each verb maps to a FIXED argv built from validated arguments. There is no
generic "run command" verb and never a shell.
"""

from __future__ import annotations

import json
import logging
import os
import pwd
import re
import socket
import socketserver
import subprocess
import time
from pathlib import Path
from typing import Any, Callable

from .auth import peer_uid

log = logging.getLogger("itc_host.helper")

SOCKET = Path(os.environ.get("MK_HELPER_SOCKET", "/run/itc-host/helper.sock"))
UNIT_RE = re.compile(r"^[a-zA-Z0-9@._-]{1,200}\.service$")
JAIL_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")
DEV_RE = re.compile(r"^/dev/(sd[a-z]|nvme\d+n\d+|vd[a-z])$")

# Units Guardian may restart automatically (extended per app in M5).
RESTARTABLE_SYSTEM_UNITS = {"tailscaled.service", "cloudflared.service", "docker.service",
                            "fail2ban.service", "systemd-resolved.service", "ssh.service"}


class VerbError(Exception):
    pass


def _run(argv: list[str], timeout: int = 60) -> str:
    p = subprocess.run(argv, capture_output=True, text=True, timeout=timeout, check=False)
    if p.returncode != 0:
        raise VerbError((p.stderr or p.stdout or f"exit {p.returncode}").strip()[:2000])
    return p.stdout


def _unit(args: dict[str, Any]) -> str:
    u = str(args.get("unit", ""))
    if not UNIT_RE.match(u):
        raise VerbError("invalid unit name")
    return u


def v_ufw_status(_a: dict[str, Any]) -> Any:
    return _run(["ufw", "status", "verbose"])


def v_fail2ban_status(a: dict[str, Any]) -> Any:
    jail = a.get("jail")
    if jail is None:
        return _run(["fail2ban-client", "status"])
    if not JAIL_RE.match(str(jail)):
        raise VerbError("invalid jail")
    return _run(["fail2ban-client", "status", "--", str(jail)])


def v_docker_ps(_a: dict[str, Any]) -> Any:
    out = _run(["docker", "ps", "--all", "--no-trunc", "--format", "{{json .}}"])
    return [json.loads(l) for l in out.splitlines() if l.strip()]


def v_smart_health(a: dict[str, Any]) -> Any:
    dev = str(a.get("device", ""))
    if not DEV_RE.match(dev):
        raise VerbError("invalid device")
    p = subprocess.run(["smartctl", "--json", "-H", "-A", "--", dev], capture_output=True, text=True, timeout=60)
    try:
        return json.loads(p.stdout)
    except ValueError:
        raise VerbError("smartctl gave no JSON")


def v_unit_restart(a: dict[str, Any]) -> Any:
    u = _unit(a)
    if u not in RESTARTABLE_SYSTEM_UNITS and not u.startswith("itc-"):
        raise VerbError("unit is not restartable by Guardian")
    _run(["systemctl", "restart", "--", u])
    return "restarted"


SIZE_RE = re.compile(r"^[1-9][0-9]{0,4}[MG]$")


def v_apt_clean(_a: dict[str, Any]) -> Any:
    _run(["apt-get", "clean"])
    return "apt cache cleaned"


def v_journal_vacuum(a: dict[str, Any]) -> Any:
    size = str(a.get("size", "500M"))
    if not SIZE_RE.match(size):
        raise VerbError("invalid size")
    return _run(["journalctl", f"--vacuum-size={size}"]).strip()[-300:] or "journal vacuumed"


def v_docker_prune(_a: dict[str, Any]) -> Any:
    # Dangling images + build cache only. NEVER volumes, never running containers' images.
    if not Path("/usr/bin/docker").exists():
        return "docker not installed"
    out = _run(["docker", "image", "prune", "--force"], timeout=300)
    out += _run(["docker", "builder", "prune", "--force"], timeout=300)
    return out.strip()[-300:]


def v_network_restart(_a: dict[str, Any]) -> Any:
    for unit in ("systemd-networkd.service", "NetworkManager.service"):
        state = subprocess.run(["systemctl", "is-active", unit], capture_output=True, text=True).stdout.strip()
        if state == "active":
            _run(["systemctl", "restart", "--", unit])
            return f"restarted {unit}"
    raise VerbError("no known network service is active")


def v_system_reboot(a: dict[str, Any]) -> Any:
    reason = re.sub(r"[^\w .,:+-]", "", str(a.get("reason", "guardian")))[:120]
    subprocess.run(["logger", "-t", "itc-host-panel", "--", f"guardian system.reboot {reason}"], check=False)
    # +1 minute: gives Guardian time to send the Telegram alert first
    _run(["shutdown", "--reboot", "+1", f"ITC-HOST Guardian: {reason}"])
    return "reboot scheduled in 1 minute"


INSTALLER = "/opt/itc-host/src/installer/main.sh"


def run_installer_job(name: str, only: str, env: dict[str, str], timeout: int = 300) -> str:
    """
    Run the installer (fixed path, fixed arguments) as a one-off systemd unit.

    The helper itself is sandboxed (ProtectSystem=full: /etc and /usr are
    read-only), so it cannot rewrite configuration directly. Instead systemd
    starts the installer — the single place that writes managed files — with
    validated values passed as environment variables (env wins over
    config.env in the installer, and save_config() persists them).
    """
    argv = ["systemd-run", f"--unit=itc-job-{name}", "--wait", "--pipe", "--collect", "--quiet",
            "--setenv=MK_NONINTERACTIVE=1", "--setenv=MK_PREFLIGHT_QUICK=1", "--setenv=MK_DEFER_COCKPIT_RESTART=1"]
    argv += [f"--setenv={k}={v}" for k, v in env.items()]
    argv += ["/bin/bash", INSTALLER, "--repair", "--only", only]  # the copied tree may lose the exec bit
    p = subprocess.run(argv, capture_output=True, text=True, timeout=timeout, check=False)
    if p.returncode != 0:
        raise VerbError((p.stderr or p.stdout).strip()[-800:] or f"installer exit {p.returncode}")
    return "applied"


def v_identity_apply(a: dict[str, Any]) -> Any:
    from .config import valid_brand, valid_domain
    brand, domain = str(a.get("brand", "")), str(a.get("domain", ""))
    if not valid_brand(brand) or not valid_domain(domain):
        raise VerbError("invalid brand or domain")
    # only saves config.env (00 and 99 always run): the Cockpit modules would put Cockpit back
    return run_installer_job("identity", "99", {"MK_BRAND_NAME": brand, "MK_DOMAIN": domain})


# ---------------------------------------------------------------- PaaS apps

CONTAINER_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$")


def _app(a: dict[str, Any]) -> str:
    from .paas.engine import APP_RE
    app = str(a.get("app", ""))
    if not APP_RE.match(app):
        raise VerbError("invalid app name")
    return app


def _current(app: str) -> dict[str, Any]:
    from .paas.engine import app_dir
    try:
        return json.loads((app_dir(app) / "current.json").read_text())
    except (OSError, ValueError):
        raise VerbError("app is not deployed yet")


DEPLOY_MAX_S = 3600  # a deploy job running longer than this is stopped (SIGTERM → it undoes itself)
STALE_GRACE_S = 30  # status.json is written by the job itself: give a just-started unit time to show up


def deploy_unit(app: str, deploy_id: str) -> str:
    return f"itc-deploy-{app}-{deploy_id[-4:]}.service"


def _active_deploy_units() -> set[str]:
    out = subprocess.run(["systemctl", "list-units", "--state=activating,active,deactivating", "--no-legend",
                          "--plain", "itc-deploy-*"], capture_output=True, text=True, timeout=30).stdout
    return {line.split()[0] for line in out.splitlines() if line.split()}


def reap_stale_deploys(apps: list[str] | None = None) -> list[str]:
    """A deploy whose job is gone (server restart, OOM kill, update of the agent) would show «BUILD» forever
    and block auto-deploy and webhooks. Close such statuses; the running version was never touched by a
    job that died before the switch, and one that died after it already wrote current.json."""
    from .paas import engine
    names = apps if apps is not None else [d.name for d in engine.APPS.iterdir() if engine.APP_RE.match(d.name)] \
        if engine.APPS.is_dir() else []
    active = None
    closed = []
    now = int(time.time())
    for app in names:
        ddir = engine.app_dir(app) / "deploys"
        try:
            ids = sorted((x.name for x in ddir.iterdir() if engine.DEPLOY_RE.match(x.name)), reverse=True)[:30]
        except OSError:
            continue
        for did in ids:
            f = ddir / did / "status.json"
            try:
                st = json.loads(f.read_text())
            except (OSError, ValueError):
                continue
            if st.get("state") != "running" or now - int(st.get("started") or 0) < STALE_GRACE_S:
                continue
            if active is None:
                active = _active_deploy_units()
            if deploy_unit(app, did) in active:
                continue
            st.update(state="failed", finished=now,
                      error="deploy jarayoni kutilmaganda to'xtadi (server qayta ishga tushgan yoki xotira yetmagan "
                            "bo'lishi mumkin) — qayta Deploy bosing")
            engine.write_shared(f, json.dumps(st))
            try:
                with open(ddir / did / "log", "a", encoding="utf-8") as lf:
                    lf.write("\n✗ Deploy jarayoni kutilmaganda to'xtadi — holat yopildi\n")
            except OSError:
                pass
            closed.append(f"{app}/{did}")
    return closed


def v_app_deploy_reap(_a: dict[str, Any]) -> Any:
    return reap_stale_deploys()


def v_app_deploy(a: dict[str, Any]) -> Any:
    """Validate, write the spec, start the deploy as its own low-priority systemd job."""
    from .paas import engine
    a = dict(a, deploy_id=engine.new_deploy_id())
    try:
        spec = engine.validate_spec(a)
    except engine.DeployError as e:
        raise VerbError(str(e))
    reap_stale_deploys([spec["app"]])
    running = subprocess.run(["systemctl", "list-units", "--state=activating,active", "--no-legend", "--plain",
                              f"itc-deploy-{spec['app']}-*"], capture_output=True, text=True).stdout.strip()
    if running:
        raise VerbError("bu ilova uchun deploy allaqachon davom etmoqda")
    ddir = engine.ensure_dir(engine.app_dir(spec["app"]) / "deploys" / spec["deploy_id"])
    engine.ensure_dir(engine.app_dir(spec["app"]) / "deploys")
    engine.write_shared(ddir / "spec.json", json.dumps(spec))
    unit = deploy_unit(spec["app"], spec["deploy_id"])
    _run(["systemd-run", f"--unit={unit}", "--collect", "--no-block", "--quiet",
          f"--property=RuntimeMaxSec={DEPLOY_MAX_S}", "--property=KillMode=mixed", "--property=TimeoutStopSec=120",
          "--property=Nice=10", "--property=CPUWeight=50", "--property=IOWeight=50",
          "--setenv=PYTHONPATH=/opt/itc-host/src/agent", "--setenv=PYTHONDONTWRITEBYTECODE=1",
          "/usr/bin/python3", "-m", "itc_host", "deploy", str(ddir / "spec.json")])
    return {"deploy_id": spec["deploy_id"]}


def v_app_deploy_cancel(a: dict[str, Any]) -> Any:
    """Stop a running deploy: SIGTERM to the job's main process. The job itself undoes what it started
    (the old version keeps running). Once traffic has moved to the new version it finishes instead."""
    from .paas import engine
    app, did = _app(a), str(a.get("deploy_id", ""))
    if not engine.DEPLOY_RE.match(did):
        raise VerbError("deploy id noto'g'ri")
    ddir = engine.app_dir(app) / "deploys" / did

    def status() -> dict[str, Any]:
        try:
            return json.loads((ddir / "status.json").read_text())
        except (OSError, ValueError):
            raise VerbError("deploy topilmadi")

    st = status()
    if st.get("state") != "running":
        raise VerbError("bu deploy allaqachon tugagan")
    if st.get("step") == "switch":
        raise VerbError("deploy oxirgi bosqichda (trafik yangi versiyaga o'tmoqda) — bir necha soniyada o'zi tugaydi")
    by = re.sub(r"[^A-Za-z0-9_.-]", "", str(a.get("by", "")))[:40]
    unit = deploy_unit(app, did)
    active = subprocess.run(["systemctl", "is-active", unit], capture_output=True, text=True).stdout.strip()
    engine.write_shared(ddir / "cancel.json", json.dumps({"by": by, "ts": int(time.time())}))
    if active in ("active", "activating", "reloading"):
        _run(["systemctl", "kill", "--kill-whom=main", "--signal=SIGTERM", unit])
        return {"state": "cancelling"}
    # no job behind it (killed, or the server restarted mid-deploy): the status is stale — close it
    st = status()
    if st.get("state") != "running":
        return {"state": st.get("state")}
    st.update(state="cancelled", finished=int(time.time()),
              error=f"deploy to'xtatildi (@{by})" if by else "deploy to'xtatildi")
    engine.write_shared(ddir / "status.json", json.dumps(st))
    return {"state": "cancelled"}


def v_app_env_set(a: dict[str, Any]) -> Any:
    """Replace env: new values from `env`, plus existing values for keys listed in `keep`."""
    from .paas import engine
    app = _app(a)
    env, keep = a.get("env") or {}, a.get("keep") or []
    if not isinstance(env, dict) or not isinstance(keep, list):
        raise VerbError("bad env")
    old = engine.read_env(app)
    new = {str(k): str(v) for k, v in env.items()}
    # keep the file's order: existing keys stay where they were, new ones go last
    merged = {k: new.get(k, v) for k, v in old.items() if k in new or k in keep}
    merged.update({k: v for k, v in new.items() if k not in merged})
    try:
        engine.write_env(app, merged)
    except engine.DeployError as e:
        raise VerbError(str(e))
    return engine.read_env_keys(app)


def v_app_env_keys(a: dict[str, Any]) -> Any:
    from .paas import engine
    return engine.read_env_keys(_app(a))


def v_app_env_get(a: dict[str, Any]) -> Any:
    """Values for the env editor. Guardian checks per-app access and logs every read."""
    from .paas import engine
    return engine.read_env(_app(a))


SWAP_STEPS = ("start", "health", "switch")  # a deploy is starting the new container / moving traffic


def _swapping(app: str) -> bool:
    """A live deploy of this app is past the build and swapping containers right now."""
    from .paas import engine
    ddir = engine.app_dir(app) / "deploys"
    try:
        ids = sorted((x.name for x in ddir.iterdir() if engine.DEPLOY_RE.match(x.name)), reverse=True)[:3]
    except OSError:
        return False
    for did in ids:
        try:
            st = json.loads((ddir / did / "status.json").read_text())
        except (OSError, ValueError):
            continue
        if st.get("state") == "running" and st.get("step") in SWAP_STEPS and deploy_unit(app, did) in _active_deploy_units():
            return True
    return False


def v_app_control(a: dict[str, Any]) -> Any:
    app, op = _app(a), str(a.get("op", ""))
    if op not in ("start", "stop", "restart"):
        raise VerbError("op: start | stop | restart")
    # starting the old container while a deploy brings up the new one would run a bot (or a disk) twice
    if op in ("start", "restart") and _swapping(app):
        raise VerbError("deploy hozir versiyalarni almashtirmoqda — bir necha soniyadan keyin qayta urinib ko'ring")
    _run(["docker", op, _current(app)["container"]], timeout=90)
    return op


def v_app_logs(a: dict[str, Any]) -> Any:
    app = _app(a)
    lines = max(10, min(2000, int(a.get("lines") or 200)))
    p = subprocess.run(["docker", "logs", "--tail", str(lines), "--timestamps", _current(app)["container"]],
                       capture_output=True, text=True, timeout=30)
    return (p.stdout + p.stderr)[-300_000:]


def v_app_files(a: dict[str, Any]) -> Any:
    """List a folder or read one file of the project's code (op: list | read)."""
    from .paas import files
    app, op, path = _app(a), str(a.get("op", "")), str(a.get("path", ""))
    try:
        if op == "list":
            return {**files.list_dir(app, path), "local_edits": files.has_local_edits(app)}
        if op == "read":
            return files.read_file(app, path)
    except (files.FileError, OSError) as e:
        raise VerbError(str(e) if isinstance(e, files.FileError) else "faylni o'qib bo'lmadi")
    raise VerbError("op: list | read")


def v_app_files_write(a: dict[str, Any]) -> Any:
    from .paas import files
    app, content = _app(a), a.get("content")
    if not isinstance(content, str):
        raise VerbError("content kerak")
    try:
        return files.write_file(app, str(a.get("path", "")), content)
    except (files.FileError, OSError) as e:
        raise VerbError(str(e) if isinstance(e, files.FileError) else "faylni yozib bo'lmadi")


def v_tunnel_analytics(a: dict[str, Any]) -> Any:
    """One project's traffic from Cloudflare analytics, filtered by its own hostnames (the token stays here)."""
    from . import analytics
    app = _app(a)
    return _cf_call(lambda: analytics.analytics(app, str(a.get("range") or "24h")))


def v_app_seo(a: dict[str, Any]) -> Any:
    """Search engine ownership files the proxy serves for a project: op get / set."""
    from .paas import engine
    app = _app(a)
    op = str(a.get("op") or "get")
    if op == "get":
        return {"google": engine.seo_files(app)}
    if op == "set":
        files = a.get("google")
        if not isinstance(files, list):
            raise VerbError("google: ro'yxat kerak")
        try:
            return {"google": engine.set_seo_files(app, [str(f) for f in files])}
        except engine.DeployError as e:
            raise VerbError(str(e))
    raise VerbError("op: get / set")


def v_app_primary(a: dict[str, Any]) -> Any:
    """The project's main address (browsers on its other addresses are sent there): op get / set."""
    from .paas import engine
    app = _app(a)
    op = str(a.get("op") or "get")
    if op == "get":
        hosts = (engine.load_routes().get(app) or {}).get("hosts") or []
        return {"primary": engine.primary_of(app, hosts)}
    if op == "set":
        host = str(a.get("host") or "").strip().lower()[:253] or None
        try:
            return {"primary": engine.set_primary(app, host)}
        except engine.DeployError as e:
            raise VerbError(str(e))
    raise VerbError("op: get / set")


def v_app_https(a: dict[str, Any]) -> Any:
    """Pages opened over http:// move to https:// (301): op get / set."""
    from .paas import engine
    app = _app(a)
    op = str(a.get("op") or "get")
    if op == "get":
        return {"https": app not in engine.load_https_off()}
    if op == "set":
        if not isinstance(a.get("enabled"), bool):
            raise VerbError("enabled: true yoki false")
        try:
            return {"https": engine.set_https(app, a["enabled"])}
        except engine.DeployError as e:
            raise VerbError(str(e))
    raise VerbError("op: get / set")


def v_app_delete(a: dict[str, Any]) -> Any:
    from .paas import engine
    app = _app(a)
    # a deploy still running would bring the container and the route back after the delete: stop it first
    for unit in sorted(_active_deploy_units()):
        if unit.startswith(f"itc-deploy-{app}-") and re.fullmatch(r"[a-f0-9]{4}\.service", unit[len(f"itc-deploy-{app}-"):]):
            subprocess.run(["systemctl", "stop", unit], capture_output=True, timeout=180)
    for name in engine.app_containers(app):
        subprocess.run(["docker", "rm", "-f", name], capture_output=True, timeout=60)
    from .paas.netsplit import drop_app_network
    drop_app_network(app)
    from . import cloudflare
    cloudflare.forget_app(app)
    engine.drop_seo(app)
    engine.drop_primary(app)
    engine.drop_https(app)
    if app in engine.load_routes():
        engine.set_route(app, None, None)
        sync_tunnel_quietly()
    for t in engine.app_images(app):
        subprocess.run(["docker", "image", "rm", t], capture_output=True, timeout=60)
    # the service is deleted for good (typed confirmation): its disk goes with it
    subprocess.run(["docker", "volume", "rm", engine.volume_name(app)], capture_output=True, timeout=120)
    import shutil
    shutil.rmtree(engine.app_dir(app), ignore_errors=True)
    return "deleted"


def v_app_stats(_a: dict[str, Any]) -> Any:
    """CPU / memory per ITC-HOST container (one docker stats snapshot)."""
    p = subprocess.run(["docker", "stats", "--no-stream", "--format", "{{json .}}"], capture_output=True, text=True, timeout=30)
    out = {}
    for line in p.stdout.splitlines():
        try:
            s = json.loads(line)
        except ValueError:
            continue
        if s.get("Name", "").startswith(("itc-", "mk-")):
            out[s["Name"]] = {"cpu": s.get("CPUPerc"), "mem": s.get("MemUsage"), "memPerc": s.get("MemPerc")}
    return out


def v_docker_container(a: dict[str, Any]) -> Any:
    name, op = str(a.get("name", "")), str(a.get("op", ""))
    if not CONTAINER_RE.match(name) or op not in ("start", "stop", "restart"):
        raise VerbError("invalid container or op")
    _run(["docker", op, "--", name], timeout=90)
    return op


def v_docker_logs(a: dict[str, Any]) -> Any:
    name = str(a.get("name", ""))
    if not CONTAINER_RE.match(name):
        raise VerbError("invalid container")
    lines = max(10, min(2000, int(a.get("lines") or 200)))
    p = subprocess.run(["docker", "logs", "--tail", str(lines), "--timestamps", "--", name], capture_output=True, text=True, timeout=30)
    return (p.stdout + p.stderr)[-300_000:]


def _paas_call(fn: Callable[[], Any]) -> Any:
    from .paas.engine import DeployError
    try:
        return fn()
    except DeployError as e:
        raise VerbError(str(e))


def v_app_deploykey(a: dict[str, Any]) -> Any:
    from .paas import engine
    app = _app(a)
    if not engine.app_dir(app).exists():
        raise VerbError("app not found")
    return {"public_key": _paas_call(lambda: engine.deploy_key(app))}


def v_app_remote_head(a: dict[str, Any]) -> Any:
    from .paas import engine
    app, repo, branch = _app(a), str(a.get("repo", "")), str(a.get("branch", ""))
    if not engine.REPO_RE.match(repo) or not engine.BRANCH_RE.match(branch):
        raise VerbError("invalid repo or branch")
    return {"sha": _paas_call(lambda: engine.remote_head(app, repo, branch))}


def v_app_changed(a: dict[str, Any]) -> Any:
    """Files changed between two commits of the branch (watch paths). A treeless mirror — commits and
    trees, never file contents — lives in the app's root-only private folder and is only fetched into."""
    from .paas import engine
    app, repo, branch = _app(a), str(a.get("repo", "")), str(a.get("branch", ""))
    base, head = str(a.get("base", "")), str(a.get("head", ""))
    if not engine.REPO_RE.match(repo) or not engine.BRANCH_RE.match(branch):
        raise VerbError("invalid repo or branch")
    if not engine.SHA_RE.match(base) or not engine.SHA_RE.match(head):
        raise VerbError("invalid commit")
    mirror = engine.private_dir(app) / "mirror.git"
    env = {**os.environ, **_paas_call(lambda: engine.git_env(app, repo))}
    git = ["git", *engine.GIT_SAFE, "-C", str(mirror)]
    if not (mirror / "HEAD").is_file():
        _run(["git", "init", "-q", "--bare", str(mirror)])
    r = subprocess.run([*git, "fetch", "-q", "--no-tags", "--filter=blob:none", "--", repo,
                        f"+refs/heads/{branch}:refs/heads/{branch}"], capture_output=True, text=True, timeout=300, env=env)
    if r.returncode != 0:
        raise VerbError("git fetch: " + r.stderr.strip()[-200:])
    r = subprocess.run([*git, "diff", "--name-only", "--no-renames", "-z", base, head],
                       capture_output=True, text=True, timeout=120, env=env)
    if r.returncode != 0:
        raise VerbError("git diff: " + r.stderr.strip()[-200:])
    files = [f for f in r.stdout.split("\0") if f]
    return {"files": files[:5000], "more": len(files) > 5000}


def v_app_health(_a: dict[str, Any]) -> Any:
    """State of every deployed app's live container, for Guardian's "service stopped" alerts."""
    from .paas import engine
    live: dict[str, str] = {}
    try:
        dirs = list(engine.APPS.iterdir())
    except OSError:
        return {}
    for d in dirs:
        if not engine.APP_RE.match(d.name):
            continue
        try:
            name = json.loads((d / "current.json").read_text()).get("container", "")
        except (OSError, ValueError):
            continue
        if CONTAINER_RE.match(name or ""):
            live[name] = d.name
    out: dict[str, Any] = {app: {"container": c, "status": "missing"} for c, app in live.items()}
    if not live:
        return out
    p = subprocess.run(["docker", "inspect", "-f", "{{.Name}}|{{.State.Status}}|{{.RestartCount}}|{{.State.ExitCode}}|{{.State.OOMKilled}}",
                        "--", *live], capture_output=True, text=True, timeout=60)
    for line in p.stdout.splitlines():
        parts = line.strip().lstrip("/").split("|")
        if len(parts) == 5 and parts[0] in live:
            out[live[parts[0]]] = {"container": parts[0], "status": parts[1], "restarts": int(parts[2] or 0),
                                   "exit": int(parts[3] or 0), "oom": parts[4] == "true"}
    return out


def v_app_volume(a: dict[str, Any]) -> Any:
    """Size of the app's disk (bytes used), or exists=false before the first deploy with a disk."""
    from .paas import engine
    vol = engine.volume_name(_app(a))
    r = subprocess.run(["docker", "volume", "inspect", "-f", "{{.Mountpoint}}", vol], capture_output=True, text=True, timeout=30)
    path = r.stdout.strip()
    if r.returncode != 0 or not path.startswith("/var/lib/docker/volumes/"):
        return {"exists": False}
    du = subprocess.run(["du", "-sb", "--", path], capture_output=True, text=True, timeout=30)
    size = du.stdout.split()[0] if du.stdout.split() else ""
    return {"exists": True, "bytes": int(size) if size.isdigit() else None}


def v_db_create(a: dict[str, Any]) -> Any:
    from .paas import dbs
    by = re.sub(r"[^a-z0-9_.-]", "", str(a.get("by", "?")))[:32]
    return _paas_call(lambda: dbs.create(str(a.get("name", "")), str(a.get("kind", "")), int(a.get("mem_mb") or 256), by))


def v_db_list(_a: dict[str, Any]) -> Any:
    from .paas import dbs
    return dbs.list_all()


def v_db_attach(a: dict[str, Any]) -> Any:
    from .paas import dbs
    app = _app(a)
    var = a.get("var") or None
    return _paas_call(lambda: dbs.attach(str(a.get("name", "")), app, str(var) if var else None))


def v_db_credentials(a: dict[str, Any]) -> Any:
    from .paas import dbs
    return _paas_call(lambda: dbs.credentials(str(a.get("name", ""))))


def v_db_query(a: dict[str, Any]) -> Any:
    from .paas import dbs
    return _paas_call(lambda: dbs.query(str(a.get("name", "")), str(a.get("text", ""))))


def v_app_sqlite(a: dict[str, Any]) -> Any:
    from .paas import sqlite
    return _paas_call(lambda: sqlite.inspect(_app(a), tables=a.get("tables", True) is not False))


def v_app_sqlite_query(a: dict[str, Any]) -> Any:
    from .paas import sqlite
    app, path = _app(a), str(a.get("path", ""))
    if not path.startswith("/") or len(path) > 500:
        raise VerbError("invalid path")
    return _paas_call(lambda: sqlite.query(app, path, str(a.get("sql", ""))))


def v_db_restart(a: dict[str, Any]) -> Any:
    from .paas import dbs
    return _paas_call(lambda: dbs.restart(str(a.get("name", ""))))


def v_db_delete(a: dict[str, Any]) -> Any:
    from .paas import dbs
    return _paas_call(lambda: dbs.delete(str(a.get("name", "")), bool(a.get("drop_data"))))


# ---------------------------------------------------------------- Cloudflare Tunnel

def _cf_call(fn: Callable[[], Any]) -> Any:
    from .cloudflare import CFError
    try:
        return fn()
    except CFError as e:
        raise VerbError(str(e))


def _tunnel_restart() -> None:
    subprocess.run(["systemctl", "restart", "itc-tunnel.service"], capture_output=True, timeout=60, check=False)


def v_tunnel_setup(a: dict[str, Any]) -> Any:
    """Token (new or the stored one) + admin emails → tunnel, Access app, routes, DNS; then (re)start cloudflared."""
    from . import cloudflare
    from .config import valid_domain
    from .paas.engine import APP_RE
    domain = str(a.get("domain", ""))
    if not valid_domain(domain):
        raise VerbError("invalid domain")
    token = str(a.get("token") or "").strip()
    if not token:
        try:
            token = cloudflare._read_secret("api_token")
        except OSError:
            raise VerbError("Cloudflare API token kerak")
    emails = a.get("emails")
    if not isinstance(emails, list):
        raise VerbError("emails: list expected")
    root = a.get("root_app") or None
    if root is not None and not APP_RE.match(str(root)):
        raise VerbError("invalid root app")
    sites = a.get("sites")  # None = keep; list = ITC-HOST panel domains (GitHub login, no Access step)
    out = _cf_call(lambda: cloudflare.setup(token, domain, [str(e) for e in emails], str(root) if root else None,
                                            sites=sites))
    _tunnel_restart()
    return out


def v_tunnel_token(a: dict[str, Any]) -> Any:
    """Replace the Cloudflare API token (and optionally the main domain), keeping every domain setting."""
    from . import cloudflare
    token = str(a.get("token") or "").strip()
    if not token:
        raise VerbError("Cloudflare API token kerak")
    from .paas import engine

    def rehost(hosts_of: Callable[[str], list[str]]) -> None:
        try:
            engine.rehost_routes(hosts_of)
        except engine.DeployError as e:
            raise cloudflare.CFError(str(e))
    out = _cf_call(lambda: cloudflare.replace_token(token, str(a.get("domain") or ""), str(a.get("move_from") or ""),
                                                    rehost=rehost, login_to=str(a.get("login_to") or "")))
    # a few seconds later: the panel may be talking through this very tunnel, so let the answer get out first
    import threading
    threading.Timer(3.0, _tunnel_restart).start()
    return out


def v_tunnel_sites(a: dict[str, Any]) -> Any:
    """Which domain opens which ITC-HOST page (+ the login domain); routes and DNS follow."""
    from . import cloudflare
    return _cf_call(lambda: cloudflare.set_sites(a.get("sites"), str(a.get("login_host") or "")))


def v_tunnel_hosting(a: dict[str, Any]) -> Any:
    """Projects' domain, webhook host, root project and per-project extra domains; live projects move at once."""
    from . import cloudflare
    from .paas import engine

    def rehost(hosts_of: Callable[[str], list[str]]) -> None:
        try:
            engine.rehost_routes(hosts_of)
        except engine.DeployError as e:
            raise cloudflare.CFError(str(e))
    return _cf_call(lambda: cloudflare.set_hosting(a, rehost))


def v_tunnel_custom(a: dict[str, Any]) -> Any:
    """A project owner's own domains (Cloudflare for SaaS): op list / add / check / remove."""
    from . import cloudflare
    from .paas import engine
    op = str(a.get("op") or "list")
    app = a.get("app")
    if app is not None and not engine.APP_RE.match(str(app)):
        raise VerbError("invalid app")

    def rehost(hosts_of: Callable[[str], list[str]]) -> None:
        try:
            engine.rehost_routes(hosts_of)
        except engine.DeployError as e:
            raise cloudflare.CFError(str(e))
    if op == "list":
        out = _cf_call(lambda: cloudflare.custom_list(str(app) if app else None, bool(a.get("refresh"))))
        if out.get("released"):  # unfinished claims dropped: their hosts leave the routes and the tunnel
            _cf_call(lambda: rehost(lambda x: cloudflare.app_hosts(x, cloudflare.apps_domain())))
            sync_tunnel_quietly()
        return out
    if not app:
        raise VerbError("app kerak")
    if op == "add":
        return _cf_call(lambda: cloudflare.custom_add(str(app), a.get("host"), str(a.get("by") or ""), rehost=rehost))
    if op == "check":
        return _cf_call(lambda: cloudflare.custom_check(str(app), a.get("host")))
    if op == "remove":
        remove = cloudflare.alias_remove if cloudflare.is_alias(str(app), a.get("host")) else cloudflare.custom_remove
        return _cf_call(lambda: remove(str(app), a.get("host"), rehost=rehost))
    raise VerbError("op: list / add / check / remove")


def v_tunnel_public(_a: dict[str, Any]) -> Any:
    from . import cloudflare
    return cloudflare.public_sites()


def v_tunnel_watch(a: dict[str, Any]) -> Any:
    """Outage alert Worker on/off; the panel gateway passes its bot token and the admins' chat ids."""
    from . import cloudflare
    if a.get("enabled") is None:
        return cloudflare.watch_status()
    return _cf_call(lambda: cloudflare.set_watch(bool(a.get("enabled")), str(a.get("bot_token") or ""),
                                                 a.get("chats"), str(a.get("name") or "ITC-HOST")))


def v_tunnel_outage(a: dict[str, Any]) -> Any:
    """Outage page in front of every project address; no "enabled" = just the status."""
    from . import cloudflare
    if a.get("enabled") is None:
        return cloudflare.outage_status()
    return _cf_call(lambda: cloudflare.set_outage(bool(a.get("enabled"))))


def v_tunnel_access(a: dict[str, Any]) -> Any:
    from . import cloudflare
    return _cf_call(lambda: cloudflare.set_panel_access(bool(a.get("enabled"))))


def v_tunnel_zones(a: dict[str, Any]) -> Any:
    """Domains in the Cloudflare account: list, add (Cloudflare's "Add a domain"), re-check nameservers."""
    from . import cloudflare
    op = a.get("op") or "list"
    if op == "add":
        return _cf_call(lambda: cloudflare.add_zone(str(a.get("name") or ""), bool(a.get("scan", True))))
    if op == "check":
        return _cf_call(lambda: cloudflare.check_zone(str(a.get("id") or "")))
    return _cf_call(cloudflare.zones)


def v_tunnel_sync(_a: dict[str, Any]) -> Any:
    from . import cloudflare
    return _cf_call(cloudflare.sync)


def v_tunnel_status(_a: dict[str, Any]) -> Any:
    from . import cloudflare
    out = _cf_call(cloudflare.status)
    p = subprocess.run(["systemctl", "is-active", "itc-tunnel.service"], capture_output=True, text=True, timeout=10)
    out["service"] = p.stdout.strip() or "unknown"
    return out


def sync_tunnel_quietly() -> str:
    """Called after a route change; never fails the caller (the tunnel may not be configured)."""
    from . import cloudflare
    try:
        r = cloudflare.sync()
        return "ok" if r.get("configured") else "off"
    except Exception as e:  # noqa: BLE001 — best effort, reported in the deploy log
        log.warning("tunnel sync failed: %s", e)
        return f"xato: {e}"


# ---------------------------------------------------------------- panel users

def _users_call(fn: Callable[[], Any]) -> Any:
    from .users import UserError
    try:
        return fn()
    except UserError as e:
        raise VerbError(str(e))


def v_user_list(_a: dict[str, Any]) -> Any:
    from . import users
    return users.list_users()


def v_user_create(a: dict[str, Any]) -> Any:
    from . import users
    return _users_call(lambda: users.create(str(a.get("user", "")), str(a.get("role", "")), str(a.get("name", ""))))


def v_user_role(a: dict[str, Any]) -> Any:
    from . import users
    return _users_call(lambda: users.set_role(str(a.get("user", "")), str(a.get("role", ""))))


def v_user_lock(a: dict[str, Any]) -> Any:
    from . import users
    return _users_call(lambda: users.set_locked(str(a.get("user", "")), bool(a.get("locked"))))


def v_user_password(a: dict[str, Any]) -> Any:
    from . import users
    return {"password": _users_call(lambda: users.reset_password(str(a.get("user", ""))))}


def v_user_groups(a: dict[str, Any]) -> Any:
    from . import users
    groups = a.get("groups")
    if not isinstance(groups, list):
        raise VerbError("groups: list expected")
    return _users_call(lambda: users.set_groups(str(a.get("user", "")), [str(g) for g in groups]))


def v_user_delete(a: dict[str, Any]) -> Any:
    from . import users
    return _users_call(lambda: users.delete(str(a.get("user", ""))))


VERBS: dict[str, Callable[[dict[str, Any]], Any]] = {
    "user.list": v_user_list,
    "user.create": v_user_create,
    "user.role": v_user_role,
    "user.lock": v_user_lock,
    "user.password": v_user_password,
    "user.delete": v_user_delete,
    "user.groups": v_user_groups,
    "tunnel.setup": v_tunnel_setup,
    "tunnel.sync": v_tunnel_sync,
    "tunnel.zones": v_tunnel_zones,
    "tunnel.access": v_tunnel_access,
    "tunnel.status": v_tunnel_status,
    "tunnel.sites": v_tunnel_sites,
    "tunnel.public": v_tunnel_public,
    "tunnel.hosting": v_tunnel_hosting,
    "tunnel.custom": v_tunnel_custom,
    "tunnel.token": v_tunnel_token,
    "tunnel.watch": v_tunnel_watch,
    "tunnel.outage": v_tunnel_outage,
    "tunnel.analytics": v_tunnel_analytics,
    "app.deploykey": v_app_deploykey,
    "app.remote_head": v_app_remote_head,
    "app.changed": v_app_changed,
    "app.health": v_app_health,
    "app.volume": v_app_volume,
    "db.create": v_db_create,
    "db.list": v_db_list,
    "db.attach": v_db_attach,
    "db.delete": v_db_delete,
    "db.restart": v_db_restart,
    "db.credentials": v_db_credentials,
    "db.query": v_db_query,
    "app.sqlite": v_app_sqlite,
    "app.sqlite.query": v_app_sqlite_query,
    "app.deploy": v_app_deploy,
    "app.deploy.cancel": v_app_deploy_cancel,
    "app.deploy.reap": v_app_deploy_reap,
    "app.env.set": v_app_env_set,
    "app.env.keys": v_app_env_keys,
    "app.env.get": v_app_env_get,
    "app.control": v_app_control,
    "app.logs": v_app_logs,
    "app.delete": v_app_delete,
    "app.files": v_app_files,
    "app.files.write": v_app_files_write,
    "app.seo": v_app_seo,
    "app.primary": v_app_primary,
    "app.https": v_app_https,
    "app.stats": v_app_stats,
    "docker.container": v_docker_container,
    "docker.logs": v_docker_logs,
    "identity.apply": v_identity_apply,
    "apt.clean": v_apt_clean,
    "journal.vacuum": v_journal_vacuum,
    "docker.prune": v_docker_prune,
    "network.restart": v_network_restart,
    "system.reboot": v_system_reboot,
    "ufw.status": v_ufw_status,
    "fail2ban.status": v_fail2ban_status,
    "docker.ps": v_docker_ps,
    "smart.health": v_smart_health,
    "unit.restart": v_unit_restart,
}


def allowed_uids() -> set[int]:
    uids = {0}
    try:
        uids.add(pwd.getpwnam("itc-host").pw_uid)
    except KeyError:
        pass
    return uids


def handle_request(raw: bytes, uid: int, allowed: set[int]) -> dict[str, Any]:
    if uid not in allowed:
        return {"ok": False, "error": "forbidden"}
    try:
        req = json.loads(raw)
        verb, args = str(req["verb"]), req.get("args") or {}
        if not isinstance(args, dict):
            raise ValueError
    except (ValueError, KeyError, TypeError):
        return {"ok": False, "error": "bad request"}
    fn = VERBS.get(verb)
    if fn is None:
        return {"ok": False, "error": f"unknown verb {verb}"}
    try:
        out = fn(args)
        log.info("verb %s ok (uid %d)", verb, uid)
        return {"ok": True, "out": out}
    except (VerbError, subprocess.TimeoutExpired, FileNotFoundError) as e:
        log.warning("verb %s failed (uid %d): %s", verb, uid, e)
        return {"ok": False, "error": str(e)}
    except Exception as e:  # always answer: a dropped connection hides the real cause
        log.exception("verb %s crashed (uid %d)", verb, uid)
        return {"ok": False, "error": f"internal error: {type(e).__name__}: {e}"[:500]}


class _Handler(socketserver.StreamRequestHandler):
    def handle(self) -> None:
        raw = self.rfile.readline(1024 * 1024)  # an edited project file can be up to 192 KB
        resp = handle_request(raw, peer_uid(self.request), self.server.allowed)  # type: ignore[attr-defined]
        self.wfile.write(json.dumps(resp).encode() + b"\n")


class _Server(socketserver.ThreadingUnixStreamServer):
    daemon_threads = True
    allowed: set[int] = set()


def serve() -> None:
    SOCKET.parent.mkdir(parents=True, exist_ok=True)
    try:
        SOCKET.unlink()
    except FileNotFoundError:
        pass
    srv = _Server(str(SOCKET), _Handler)
    srv.allowed = allowed_uids()
    try:
        gid = pwd.getpwnam("itc-host").pw_gid
        os.chown(SOCKET, 0, gid)
    except KeyError:
        gid = 0
    os.chmod(SOCKET, 0o660)
    log.info("helper listening on %s", SOCKET)
    srv.serve_forever()


def call(verb: str, args: dict[str, Any] | None = None, timeout: float = 90) -> Any:
    """Client side (used by Guardian). Raises VerbError on failure."""
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
        s.settimeout(timeout)
        s.connect(str(SOCKET))
        s.sendall(json.dumps({"verb": verb, "args": args or {}}).encode() + b"\n")
        data = b""
        while not data.endswith(b"\n"):
            chunk = s.recv(65536)
            if not chunk:
                break
            data += chunk
    resp = json.loads(data or b"{}")
    if not resp.get("ok"):
        raise VerbError(resp.get("error", "helper error"))
    return resp.get("out")
