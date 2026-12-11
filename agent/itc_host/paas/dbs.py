"""Managed databases: one-click PostgreSQL / MongoDB / Redis containers (runs as root via the helper).

    container  mk-db-<name>          its own app networks only — no host port, ever
    volume     mk-db-<name>-data     survives restarts/upgrades; deleted only on explicit request
    secrets    /var/lib/itc-host/dbs/<name>/private/      root 0700 dir (password, pg.env, mongo.env, redis.conf)
    meta       /var/lib/itc-host/dbs/<name>/meta.json     root:itc-host 0640 (no secrets)

Attaching a database to an app writes DATABASE_URL / REDIS_URL into the
app's root-only env file (MONGODB_URI for MongoDB); the password never travels to the browser.
"""

from __future__ import annotations

import json
import os
import re
import secrets
import shutil
import subprocess
import time
from pathlib import Path
from typing import Any

from .engine import (LABEL, DeployError, app_dir, connect, ensure_app_network, ensure_dir, ensure_network, quiet, read_env,
                     write_env, write_shared)

DBS = Path(os.environ.get("MK_DBS_DIR", "/var/lib/itc-host/dbs"))
DB_RE = re.compile(r"^[a-z][a-z0-9-]{1,30}[a-z0-9]$")

KINDS: dict[str, dict[str, Any]] = {
    "postgres": {"image": "postgres:17.6-alpine", "port": 5432, "var": "DATABASE_URL"},
    "redis": {"image": "redis:7.4.6-alpine", "port": 6379, "var": "REDIS_URL"},
    "mongodb": {"image": "mongo:8.0", "port": 27017, "var": "MONGODB_URI", "min_mb": 256},
}
KIND_ERR = "tur: postgres, mongodb yoki redis"


def mongo_cache_gb(mem_mb: int) -> str:
    """WiredTiger's cache inside the container's limit (its default, half of the host's RAM, would OOM)."""
    return f"{max(0.25, round((int(mem_mb) - 256) / 2048, 2)):.2f}"

HARDENING = ["--security-opt", "no-new-privileges:true", "--cap-drop", "NET_RAW", "--cap-drop", "MKNOD",
             "--cap-drop", "AUDIT_WRITE", "--cap-drop", "SETFCAP", "--pids-limit", "512",
             "--log-driver", "local", "--log-opt", "max-size=10m", "--log-opt", "max-file=3"]


def _dir(name: str) -> Path:
    return DBS / name


def _meta(name: str) -> dict[str, Any]:
    try:
        return json.loads((_dir(name) / "meta.json").read_text())
    except (OSError, ValueError):
        return {}


def container(name: str) -> str:
    """itc-db-<name>; a database made before v3 keeps mk-db-<name> (it is in the services' DATABASE_URL)."""
    if not (_dir(name) / "meta.json").exists():
        return f"itc-db-{name}"
    return _meta(name).get("container") or f"mk-db-{name}"


def volume(name: str) -> str:
    if not (_dir(name) / "meta.json").exists():
        return f"itc-db-{name}-data"
    return _meta(name).get("volume") or f"mk-db-{name}-data"


def db_network(name: str) -> str:
    """The database's own network: internal (no internet, no host), nobody else in it."""
    return f"itc-dbnet-{name}"


def _check(name: str) -> None:
    if not DB_RE.match(name or ""):
        raise DeployError("baza nomi: 3–32 belgi, kichik harf/raqam/chiziqcha, harf bilan boshlansin")


def _private(name: str) -> Path:
    """Root-only directory: Guardian (group itc-host) can read meta.json but never this."""
    p = _dir(name) / "private"
    p.mkdir(parents=True, exist_ok=True)
    os.chmod(p, 0o700)
    return p


def _secret(name: str) -> dict[str, str]:
    try:
        return json.loads((_private(name) / "secret.json").read_text())
    except (OSError, ValueError):
        raise DeployError("baza topilmadi")


def url(name: str) -> str:
    """Connection string reachable from app containers (same internal network)."""
    meta = json.loads((_dir(name) / "meta.json").read_text())
    s = _secret(name)
    host, port = container(name), KINDS[meta["kind"]]["port"]
    if meta["kind"] == "postgres":
        return f"postgresql://{s['user']}:{s['password']}@{host}:{port}/{s['db']}"
    if meta["kind"] == "mongodb":
        return f"mongodb://{s['user']}:{s['password']}@{host}:{port}/{s['db']}?authSource=admin"
    # explicit "default" user: with an empty username ("redis://:pw@") some clients
    # (redis-cli 7) send AUTH "" pw and get WRONGPASS
    return f"redis://default:{s['password']}@{host}:{port}/0"


def create(name: str, kind: str, mem_mb: int, by: str) -> dict[str, Any]:
    _check(name)
    if kind not in KINDS:
        raise DeployError(KIND_ERR)
    low = KINDS[kind].get("min_mb", 64)
    if not low <= int(mem_mb) <= 8192:
        raise DeployError(f"RAM: {low}–8192 MB")
    if (_dir(name) / "meta.json").exists():
        raise DeployError("bu nomli baza allaqachon bor")
    k = KINDS[kind]
    # a half-made database from an earlier failed try (container left, no meta): clear it so the name works again
    quiet(["docker", "rm", "-f", container(name)], timeout=60)
    d = ensure_dir(_dir(name))
    priv = _private(name)
    # url-safe random secrets (no characters that need escaping in a URL)
    sec = {"user": "app", "db": name.replace("-", "_"), "password": secrets.token_urlsafe(32)}
    fd = os.open(priv / "secret.json", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(sec, f)

    ensure_network(db_network(name), internal=True)
    cname, vname = container(name), volume(name)
    argv = ["docker", "run", "-d", "--name", cname, "--network", db_network(name), "--restart", "unless-stopped",
            "--memory", f"{mem_mb}m", "--memory-swap", f"{mem_mb}m",
            "--label", f"{LABEL}.db={name}", "--label", f"{LABEL}.dbkind={kind}", *HARDENING]
    if kind == "postgres":
        # env-file keeps the password off the process list
        envf = priv / "pg.env"
        fd = os.open(envf, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(f"POSTGRES_USER={sec['user']}\nPOSTGRES_DB={sec['db']}\nPOSTGRES_PASSWORD={sec['password']}\n")
        argv += ["--env-file", str(envf), "-v", f"{vname}:/var/lib/postgresql/data", k["image"]]
    elif kind == "mongodb":
        # the image's entrypoint makes the root user from these on the first start; env-file keeps them off argv
        envf = priv / "mongo.env"
        fd = os.open(envf, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(f"MONGO_INITDB_ROOT_USERNAME={sec['user']}\nMONGO_INITDB_ROOT_PASSWORD={sec['password']}\n"
                    f"MONGO_INITDB_DATABASE={sec['db']}\n")
        argv += ["--env-file", str(envf), "-v", f"{vname}:/data/db", k["image"],
                 "mongod", "--bind_ip_all", "--wiredTigerCacheSizeGB", mongo_cache_gb(mem_mb)]
    else:
        # redis: password via a root-only config file mounted read-only
        conf = priv / "redis.conf"
        fd = os.open(conf, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o644)
        with os.fdopen(fd, "w") as f:
            f.write(f"requirepass {sec['password']}\nappendonly yes\nprotected-mode yes\n")
        # file readable by redis (uid 999) through the bind mount; on the host the
        # private/ directory (0700 root) still keeps everyone else out
        os.chmod(conf, 0o644)
        argv += ["-v", f"{vname}:/data", "-v", f"{conf}:/usr/local/etc/redis/redis.conf:ro",
                 k["image"], "redis-server", "/usr/local/etc/redis/redis.conf"]
    r = quiet(argv, timeout=300)
    if r.returncode != 0:
        shutil.rmtree(d, ignore_errors=True)
        raise DeployError("baza ishga tushmadi: " + r.stderr.strip()[-300:])
    meta = {"name": name, "kind": kind, "image": k["image"], "mem_mb": int(mem_mb), "created_by": by,
            "created_at": int(time.time()), "attached": [], "container": cname, "volume": vname}
    write_shared(d / "meta.json", json.dumps(meta))
    return meta


def list_all() -> list[dict[str, Any]]:
    out = []
    try:
        names = sorted(p.name for p in DBS.iterdir() if DB_RE.match(p.name))
    except OSError:
        return out
    for n in names:
        try:
            meta = json.loads((_dir(n) / "meta.json").read_text())
        except (OSError, ValueError):
            continue
        st = quiet(["docker", "inspect", "-f", "{{.State.Status}}", container(n)]).stdout.strip() or "missing"
        meta["state"] = st
        meta["host"] = container(n)
        meta["port"] = KINDS[meta["kind"]]["port"]
        out.append(meta)
    return out


def attach(name: str, app: str, var: str | None = None) -> dict[str, Any]:
    """Put the connection string into the app's env (takes effect on next deploy/restart)."""
    _check(name)
    meta = json.loads((_dir(name) / "meta.json").read_text())
    var = var or KINDS[meta["kind"]]["var"]
    if not re.match(r"^[A-Z_][A-Z0-9_]{0,63}$", var):
        raise DeployError("o'zgaruvchi nomi noto'g'ri")
    if not (app_dir(app)).exists():
        raise DeployError("ilova topilmadi")
    # the service's network gets the database (under its own name): only attached services can reach it
    connect(ensure_app_network(app), container(name))
    env = read_env(app)
    env[var] = url(name)
    write_env(app, env)
    if app not in meta["attached"]:
        meta["attached"].append(app)
        write_shared(_dir(name) / "meta.json", json.dumps(meta))
    return {"app": app, "var": var}


def credentials(name: str) -> dict[str, Any]:
    """Everything needed to connect, password included (shown only to the database's own people)."""
    _check(name)
    try:
        meta = json.loads((_dir(name) / "meta.json").read_text())
    except (OSError, ValueError):
        raise DeployError("baza topilmadi")
    s = _secret(name)
    out = {"kind": meta["kind"], "host": container(name), "port": KINDS[meta["kind"]]["port"],
           "password": s["password"], "url": url(name), "var": KINDS[meta["kind"]]["var"]}
    if meta["kind"] in ("postgres", "mongodb"):
        out |= {"user": s["user"], "database": s["db"]}
    else:
        out |= {"user": "default", "database": "0"}
    return out


QUERY_MAX = 20_000  # characters of SQL / commands
OUT_MAX = 200_000   # bytes of output shown


def query(name: str, text: str) -> dict[str, Any]:
    """Run SQL (Postgres), mongosh JavaScript (MongoDB) or commands (Redis) inside the database's own container, as its own user —
    it reaches only this database. Text goes in on stdin, so nothing lands on the process list."""
    _check(name)
    if not text.strip() or len(text) > QUERY_MAX:
        raise DeployError("so'rov bo'sh yoki juda uzun")
    try:
        meta = json.loads((_dir(name) / "meta.json").read_text())
    except (OSError, ValueError):
        raise DeployError("baza topilmadi")
    if meta["kind"] == "postgres":
        s = _secret(name)
        argv = ["docker", "exec", "-i", container(name), "psql", "-X", "-v", "ON_ERROR_STOP=1", "--pset", "pager=off",
                "-U", s["user"], "-d", s["db"]]
    elif meta["kind"] == "mongodb":
        # mongosh reads the script on stdin; it logs in from the container's own env first,
        # so the password is on no command line (ours or the container's)
        text = ('db.getSiblingDB("admin").auth(process.env.MONGO_INITDB_ROOT_USERNAME, '
                'process.env.MONGO_INITDB_ROOT_PASSWORD);\n'
                'db = db.getSiblingDB(process.env.MONGO_INITDB_DATABASE);\n' + text)
        argv = ["docker", "exec", "-i", container(name), "mongosh", "--quiet", "--norc"]
    else:
        # the password comes from the config file inside the container, never from our argv
        argv = ["docker", "exec", "-i", container(name), "sh", "-c",
                "REDISCLI_AUTH=$(sed -n 's/^requirepass //p' /usr/local/etc/redis/redis.conf) exec redis-cli --no-raw"]
    t0 = time.monotonic()
    try:
        r = subprocess.run(argv, input=text, capture_output=True, text=True, timeout=30, check=False)
    except subprocess.TimeoutExpired:
        raise DeployError("so'rov 30 soniyadan oshdi va to'xtatildi")
    out = r.stdout + ("\n" if r.stdout and r.stderr else "") + r.stderr
    return {"ok": r.returncode == 0, "output": out[:OUT_MAX], "truncated": len(out) > OUT_MAX,
            "ms": int((time.monotonic() - t0) * 1000)}


def restart(name: str) -> dict[str, Any]:
    """Wake a database that stopped (a reboot, out of memory, a crash) or restart a running one that hangs.
    The data volume stays; only the container starts again. Waits until it really runs (up to ~40 s)."""
    _check(name)
    if not (_dir(name) / "meta.json").is_file():
        raise DeployError(f"{name}: bunday baza yo'q")
    cname = container(name)
    st = quiet(["docker", "inspect", "-f", "{{.State.Status}}", cname]).stdout.strip()
    if not st:
        raise DeployError(f"{name}: konteyner topilmadi — administratorga murojaat qiling")
    verb = "restart" if st == "running" else "start"
    r = quiet(["docker", verb, cname], timeout=120)
    if r.returncode != 0:
        raise DeployError(f"{name}: ishga tushmadi — {(r.stderr or r.stdout).strip()[:300]}")
    for _ in range(40):
        st = quiet(["docker", "inspect", "-f", "{{.State.Status}} {{.State.Restarting}}", cname]).stdout.split()
        if st[:2] == ["running", "false"]:
            break
        time.sleep(1)
    else:
        raise DeployError(f"{name}: konteyner ishga tushdi, lekin barqaror emas — loglarni ko'ring")
    return {"name": name, "state": "running", "was": "running" if verb == "restart" else "stopped"}


def delete(name: str, drop_data: bool) -> str:
    _check(name)
    quiet(["docker", "rm", "-f", container(name)], timeout=120)
    quiet(["docker", "network", "rm", db_network(name)], timeout=60)
    if drop_data:
        quiet(["docker", "volume", "rm", volume(name)], timeout=120)
    shutil.rmtree(_dir(name), ignore_errors=True)
    return "deleted" + (" (data too)" if drop_data else " (data volume kept)")
