"""Guardian API endpoints for apps (PaaS) and Docker.

Guardian (user "itc-host") owns the app list in SQLite and enforces roles;
everything that touches Docker or root-owned files is a helper verb.
Deploy status/logs are read straight from the group-readable job files.

Roles: viewer = read · developer = create / deploy / control / env · admin = delete + raw Docker.
Per-app access: admins see every app; developers and viewers only the apps they
created or were assigned on the Users page (table app_members). Others get 404 —
an app's existence isn't revealed.
"""

from __future__ import annotations

import asyncio
import json
import time
from pathlib import Path
from typing import Any

from .. import helper
from ..api import HttpError
from ..auth import Peer
from .detect import framework_of, site_mode
from .engine import APP_RE, APPS, DEPLOY_RE, ENV_KEY_RE, REPO_RE, BRANCH_RE

SCHEMA = """
CREATE TABLE IF NOT EXISTS apps (
  name TEXT PRIMARY KEY, repo TEXT NOT NULL, branch TEXT NOT NULL, type TEXT,
  port INTEGER NOT NULL DEFAULT 0, mem_mb INTEGER NOT NULL DEFAULT 512, cpus REAL NOT NULL DEFAULT 1.0,
  created_by TEXT, created_at INTEGER
);
"""

TYPES = (None, "dockerfile", "django", "fastapi", "flask", "bot", "node", "spa", "static")
# what every deploy (panel button, auto-deploy, webhook) passes from the apps row to the helper
DEPLOY_KEYS = ("repo", "branch", "type", "port", "mem_mb", "cpus", "public", "root_dir", "node_version", "volume", "health_path")


# per-service keys in the kv table ("<key>:<service>"), cleared when the service is deleted
APP_KV_KEYS = ("cancel_skip", "deploy_seen", "hook_log", "hook_pending", "svc_manual_stop", "svc_state", "uptime", "watch_skip")


def deploy_args(row: dict[str, Any]) -> dict[str, Any]:
    return {k: row.get(k) for k in DEPLOY_KEYS}


def _read_json(p: Path) -> dict[str, Any] | None:
    try:
        return json.loads(p.read_text())
    except (OSError, ValueError):
        return None


_FW: dict[str, str | None] = {}


def _current(app: dict[str, Any]) -> dict[str, Any]:
    """current.json, plus the framework for deploys made before it was recorded (read once per deploy)."""
    cur = _read_json(APPS / app["name"] / "current.json") or {}
    if cur and "framework" not in cur:
        key = f"{app['name']}/{cur.get('deploy_id')}"
        if key not in _FW:
            try:
                _FW[key] = framework_of(APPS / app["name"] / "src" / (app.get("root_dir") or ""))
            except OSError:
                _FW[key] = None
        cur["framework"] = _FW[key]
    return cur


def hosting(state: Any) -> tuple[str, str, dict[str, list[str]]]:
    """(projects' domain, scheme, extra domains per project): the super admin's Cloudflare hosting
    settings once a tunnel is connected, else the server's own name over plain http (local only)."""
    from ..cloudflare import apps_domain, load_state
    st = load_state()
    if not st.get("tunnel_id"):
        return state.cfg.domain, "http", {}
    extra: dict[str, list[str]] = {k: list(v) for k, v in (st.get("aliases") or {}).items()}
    for host, c in sorted((st.get("custom") or {}).items()):  # the owner's own domains, once they are live
        if c.get("status") == "active" and c.get("app"):
            extra.setdefault(c["app"], []).append(host)
    return apps_domain(st), "https", extra


def site_info(state: Any, name: str, web: bool) -> dict[str, Any]:
    domain, scheme, aliases = hosting(state)
    if not web:
        return {"url": None, "domains": []}
    return {"url": f"{scheme}://{name}.{domain}", "domains": [f"{name}.{domain}", *aliases.get(name, [])]}


def deploys_of(app: str, limit: int = 20) -> list[dict[str, Any]]:
    d = APPS / app / "deploys"
    try:
        ids = sorted((x.name for x in d.iterdir() if DEPLOY_RE.match(x.name)), reverse=True)[:limit]
    except OSError:
        return []
    return [s for s in (_read_json(d / i / "status.json") for i in ids) if s]


def _validate_settings(b: dict[str, Any], partial: bool = False) -> dict[str, Any]:
    out: dict[str, Any] = {}
    if not partial or "repo" in b:
        out["repo"] = str(b.get("repo", "")).strip()
        if not REPO_RE.match(out["repo"]):
            raise HttpError(400, "repo: https://github.com/<egasi>/<repo> ko'rinishida bo'lsin (hozircha ochiq repolar)")
    if not partial or "branch" in b:
        out["branch"] = str(b.get("branch") or "main").strip()
        if not BRANCH_RE.match(out["branch"]):
            raise HttpError(400, "branch nomi noto'g'ri")
    if "type" in b or not partial:
        t = b.get("type") or None
        if t not in TYPES:
            raise HttpError(400, "tur noto'g'ri")
        out["type"] = t
    for key, lo, hi, cast in (("port", 0, 65535, int), ("mem_mb", 64, 16384, int), ("cpus", 0.1, 16, float)):
        if key in b or not partial:
            try:
                v = cast(b.get(key) if b.get(key) is not None else {"port": 0, "mem_mb": 512, "cpus": 0.5}[key])
            except (TypeError, ValueError):
                raise HttpError(400, f"{key} noto'g'ri")
            if not lo <= v <= hi:
                raise HttpError(400, f"{key}: {lo}–{hi}")
            out[key] = v
    if "autodeploy" in b:
        out["autodeploy"] = 1 if b.get("autodeploy") else 0
    if "root_dir" in b:
        from .detect import valid_root_dir
        out["root_dir"] = str(b.get("root_dir") or "").strip().strip("/")
        if not valid_root_dir(out["root_dir"]):
            raise HttpError(400, "papka nomi noto'g'ri (masalan: bot yoki apps/web)")
    if "node_version" in b:
        from .detect import NODE_VERSIONS
        out["node_version"] = str(b.get("node_version") or "")
        if out["node_version"] and out["node_version"] not in tuple(str(v) for v in NODE_VERSIONS):
            raise HttpError(400, "Node versiyasi: " + ", ".join(str(v) for v in NODE_VERSIONS))
    if "public" in b:
        # None = default for the type; web frameworks are always public (detect.is_public)
        out["public"] = None if b.get("public") is None else (1 if b.get("public") else 0)
    if "volume" in b:
        from .engine import valid_volume
        out["volume"] = str(b.get("volume") or "").strip().rstrip("/")
        if not valid_volume(out["volume"]):
            raise HttpError(400, "disk papkasi noto'g'ri: masalan /data (tizim papkalari — /etc, /usr, /proc … — mumkin emas)")
    if "health_path" in b:
        from .engine import HEALTH_PATH_RE
        out["health_path"] = str(b.get("health_path") or "").strip()
        if out["health_path"] and not HEALTH_PATH_RE.match(out["health_path"]):
            raise HttpError(400, "health yo'li noto'g'ri: masalan /health")
    if "watch_paths" in b:
        from . import watch
        try:
            out["watch_paths"] = "\n".join(watch.parse(b.get("watch_paths") or ""))
        except ValueError as e:
            raise HttpError(400, f"kuzatiladigan papka noto'g'ri: {e} (masalan backend/ yoki worker/**)")
    return out


AUTODEPLOY_EVERY_S = 60  # git ls-remote per app: cheap; a push shows up within a minute
DOMAINS_LIMIT_CHECK = "domains:limit"  # the event the super admins hear about when own domains near the free limit
METRICS_RANGES = ("6h", "24h", "7d", "30d")
METRICS_TTL_S = 60.0  # Cloudflare's analytics lag a minute anyway; one query per project and range a minute
STATS_TTL_S = 10.0  # CPU/RAM per container in the app list: one `docker stats` per 10 s for everyone
HOOKED_POLL_S = 600  # an app whose webhook works is polled every 10 min instead of every minute
_polled: dict[str, float] = {}


NO_EDIT_AUTODEPLOY = ("GitHub'dan avto-deploy yoqilgan: keyingi push tahrirni o'chirib yuboradi. "
                      "Tahrirlash uchun Sozlamalarda avto-deployni o'chiring yoki o'zgarishni GitHub'ga push qiling.")


def watch_skips(state: Any, a: dict[str, Any], base: str, head: str, files: list[str] | None = None) -> bool:
    """True when the app has watch paths and nothing changed since `base` touches them (the commit is
    then remembered, so it isn't checked again). Anything unclear deploys, as before watch paths."""
    from . import watch
    try:
        pats = watch.parse(a.get("watch_paths") or "")
    except ValueError:
        return False
    if not pats or not base or base == head:
        return False
    if files is None:
        try:
            res = helper.call("app.changed", {"app": a["name"], "repo": a["repo"], "branch": a["branch"],
                                              "base": base, "head": head}, timeout=330)
        except Exception:
            return False
        if res.get("more"):
            return False
        files = [str(f) for f in res.get("files") or []]
    if watch.should_deploy(pats, files):
        return False
    state.db.put(f"watch_skip:{a['name']}", {"sha": head, "ts": int(time.time()), "files": len(files)})
    return True


def autodeploy_tick(state: Any) -> list[str]:
    """
    Auto-deploy (runs in Guardian's loop, blocking → executor): for each app
    with autodeploy on, ask the helper for the branch's latest commit and start
    a deploy when it differs from the last successful one and touches the app's
    watch paths. Returns started apps.
    """
    started = []
    now = time.time()
    rows = state.db.conn.execute("SELECT * FROM apps WHERE autodeploy = 1").fetchall()
    for row in rows:
        a = dict(row)
        if a.get("hook_secret") and now - _polled.get(a["name"], 0) < HOOKED_POLL_S and any(
                d.get("result") != "rejected" and now - int(d.get("ts") or 0) < 7 * 86400
                for d in state.db.get(f"hook_log:{a['name']}", []) or []):
            continue  # GitHub's webhook delivers pushes: polling is only a rare fallback
        _polled[a["name"]] = now
        deps = deploys_of(a["name"], 10)
        if any(d.get("state") == "running" for d in deps):
            continue
        last_ok = next((d for d in deps if d.get("state") == "success" and d.get("commit_sha")), None)
        last_any = deps[0] if deps else None
        try:
            sha = helper.call("app.remote_head", {"app": a["name"], "repo": a["repo"], "branch": a["branch"]}, timeout=90)["sha"]
        except Exception:
            continue  # network blip / auth problem: try again next round
        if last_ok and last_ok["commit_sha"] == sha:
            continue
        # don't retry the same broken commit forever
        if last_any and last_any.get("state") == "failed" and last_any.get("commit_sha") == sha:
            continue
        # a deploy someone stopped is not started again for the same commit — only a new push deploys
        if last_any and last_any.get("state") == "cancelled":
            skip = state.db.get(f"cancel_skip:{a['name']}") or {}
            if skip.get("id") != last_any.get("id"):  # stopped before the clone: the head it was for is this one
                skip = {"id": last_any.get("id"), "sha": last_any.get("commit_sha") or sha}
                state.db.put(f"cancel_skip:{a['name']}", skip)
            if skip.get("sha") == sha:
                continue
        if (state.db.get(f"watch_skip:{a['name']}") or {}).get("sha") == sha:
            continue
        if last_ok and watch_skips(state, a, last_ok["commit_sha"], sha):
            continue
        try:
            res = helper.call("app.deploy", {**deploy_args(a), "app": a["name"], "domain": hosting(state)[0], "by": "auto"}, timeout=60)
        except Exception:
            continue
        state.db.add_event("action", "info", f"Avto-deploy: {a['name']} (yangi commit {sha[:7]})", res.get("deploy_id", ""),
                           check_id=f"app:{a['name']}", actor="guardian")
        started.append(a["name"])
    return started


SERVICES_EVERY_S = 60
_SIZE = {"b": 1 / 1048576, "kib": 1 / 1024, "kb": 1 / 1000, "mib": 1.0, "mb": 1.0, "gib": 1024.0, "gb": 1000.0}


def parse_stats(s: dict[str, Any] | None) -> tuple[float | None, float | None]:
    """docker stats strings ("12.5%", "96.3MiB / 256MiB") -> (cpu percent, memory MB)."""
    import re
    if not s:
        return None, None
    cpu = mem = None
    try:
        cpu = float(str(s.get("cpu") or "").rstrip("%"))
    except ValueError:
        pass
    m = re.match(r"\s*([\d.]+)\s*([KMG]?i?B)", str(s.get("mem") or ""), re.I)
    if m:
        mem = round(float(m.group(1)) * _SIZE.get(m.group(2).lower(), 1.0), 1)
    return cpu, mem


def sample_apps(state: Any) -> None:
    """One CPU / RAM point per running service per minute, for the project's observability charts."""
    try:
        stats = helper.call("app.stats", {}, timeout=40) or {}
    except Exception:
        return
    rows = {}
    for (name,) in state.db.conn.execute("SELECT name FROM apps").fetchall():
        cont = _current({"name": name}).get("container")
        if cont and cont in stats:
            rows[name] = parse_stats(stats[cont])
    if rows:
        state.db.add_app_samples(int(time.time()), rows)
CRASH_REPEAT_S = 1800  # a crash loop is reported again at most every 30 minutes
UPTIME_DAYS = 40  # how many days of up / total checks each service keeps (the 30-day uptime and its streak)


def _today() -> str:
    return time.strftime("%Y-%m-%d", time.localtime())


def note_uptime(db: Any, name: str, up: bool) -> None:
    """One check of a deployed service: was it running? A service stopped from the panel is not counted."""
    doc = db.get(f"uptime:{name}") or {}
    day = _today()
    u, t = doc.get(day, [0, 0])
    doc[day] = [u + int(up), t + 1]
    if len(doc) > UPTIME_DAYS:
        for k in sorted(doc)[:-UPTIME_DAYS]:
            doc.pop(k, None)
    db.put(f"uptime:{name}", doc)


def uptime_of(db: Any, name: str) -> dict[str, Any] | None:
    """Share of checks the service was up over the last 30 days, and how many whole days in a row (up to
    yesterday, plus today when it is clean so far) it never went down. None before the first check."""
    doc = db.get(f"uptime:{name}") or {}
    if not doc:
        return None
    days = sorted(doc)[-30:]
    up = sum(doc[d][0] for d in days)
    total = sum(doc[d][1] for d in days)
    streak = 0
    for d in reversed(sorted(doc)):
        u, t = doc[d]
        if t and u == t:
            streak += 1
        elif d == _today():
            continue  # today is not over: a dip today breaks the streak only from tomorrow on
        else:
            break
    return {"pct": round(100.0 * up / total, 2) if total else None, "clean_days": streak, "days": len(days)}


def services_tick(state: Any) -> None:
    """
    A service's people hear about it (Telegram, through the event log — the bot
    sends app:<name> events to whoever is on the service and wants alerts):
    a finished deploy, a container that stopped by itself or keeps crashing,
    and when it runs again. A stop from the panel is not a problem.
    """
    db = state.db
    sample_apps(state)
    names = [r[0] for r in db.conn.execute("SELECT name FROM apps").fetchall()]
    try:  # deploys whose job died would show «BUILD» forever and block auto-deploy / webhooks
        helper.call("app.deploy.reap", {}, timeout=60)
    except Exception:
        pass
    deploying = set()
    for n in names:
        deps = deploys_of(n, 1)
        d = deps[0] if deps else None
        if not d:
            continue
        if d.get("state") == "running":
            deploying.add(n)
            continue
        seen = db.get(f"deploy_seen:{n}")
        if seen == d.get("id"):
            continue
        db.put(f"deploy_seen:{n}", d.get("id"))
        if seen is None:
            continue  # first look (e.g. right after an update): no replay of old deploys
        if d.get("state") == "failed":
            db.add_event("action", "warn", f"Deploy xato bilan tugadi: {n}", str(d.get("error") or "")[:400],
                         check_id=f"app:{n}", actor="guardian")
        elif d.get("state") == "success":
            db.add_event("action", "info", f"Deploy tugadi: {n}", str(d.get("commit") or "")[:200],
                         check_id=f"app:{n}", actor="guardian")
        elif d.get("state") == "cancelled":
            db.add_event("action", "info", f"Deploy to'xtatildi: {n}", str(d.get("error") or "")[:200],
                         check_id=f"app:{n}", actor="guardian")
    try:
        health = helper.call("app.health", {}, timeout=70)
    except Exception:
        return
    now = int(time.time())
    for n in names:
        h = health.get(n)
        if not h or n in deploying:
            continue  # not deployed yet, or its containers are being swapped right now
        prev = db.get(f"svc_state:{n}") or {}
        running = h.get("status") == "running"
        if running:
            db.conn.execute("DELETE FROM kv WHERE k = ?", (f"svc_manual_stop:{n}",))
        manual = db.get(f"svc_manual_stop:{n}") is not None
        down = not running and not manual
        same = prev.get("container") == h.get("container")
        if prev and same and running and int(h.get("restarts") or 0) > int(prev.get("restarts") or 0) \
                and now - int(prev.get("crash_ts") or 0) > CRASH_REPEAT_S:
            db.add_event("action", "warn", f"Servis xato bilan to'xtadi va qayta ishga tushdi: {n}",
                         "xotira (RAM) yetmadi" if h.get("oom") else f"chiqish kodi {h.get('exit')} — servis loglarini ko'ring",
                         check_id=f"app:{n}", actor="guardian")
            prev["crash_ts"] = now
        if prev and down and not prev.get("down"):
            why = {"missing": "konteyner topilmadi", "restarting": "qayta-qayta yiqilmoqda"}.get(str(h.get("status")), "")
            if h.get("oom"):
                why = "xotira (RAM) yetmadi"
            db.add_event("action", "crit", f"Servis ishlamay qoldi: {n}",
                         why or f"holat: {h.get('status')}, chiqish kodi {h.get('exit')} — servis loglarini ko'ring",
                         check_id=f"app:{n}", actor="guardian")
        elif prev.get("down") and not down and running:
            db.add_event("action", "info", f"Servis yana ishlayapti: {n}", check_id=f"app:{n}", actor="guardian")
        if not manual:
            note_uptime(db, n, running)
        db.put(f"svc_state:{n}", {"container": h.get("container"), "restarts": int(h.get("restarts") or 0),
                                  "down": down, "crash_ts": prev.get("crash_ts", 0)})


# Values that are settings, not secrets: masking them would hide every "INFO", "true" or "8000" in a log
# (LOG_LEVEL=INFO turned each log line's level into ••••••) and protect nothing.
PLAIN_VALUES = frozenset((
    "true false yes no on off none null enabled disabled "
    "debug info warn warning error critical fatal trace notice "
    "production prod development dev staging stage test testing local live sandbox mock demo "
    "json text http https utf-8 utc"
).split())


def maskable(v: str) -> bool:
    """Whether a variable's value is hidden in logs: 4+ characters, not a plain setting word and not a short
    number such as a port (a long number can be a PIN, a password or a chat id: it stays hidden)."""
    w = v.strip()
    return len(w) >= 4 and w.lower() not in PLAIN_VALUES and not (len(w) <= 5 and w.replace(".", "", 1).isdigit())


def _validate_env(env: Any) -> dict[str, str]:
    if env is None:
        return {}
    if not isinstance(env, dict) or len(env) > 100:
        raise HttpError(400, "env: obyekt (ko'pi bilan 100 ta kalit)")
    out = {}
    for k, v in env.items():
        k, v = str(k), str(v)
        if not ENV_KEY_RE.match(k) or k == "PORT":
            raise HttpError(400, f"env kaliti noto'g'ri: {k}")
        if "\n" in v or "\r" in v or len(v) > 8192:
            raise HttpError(400, f"env qiymati noto'g'ri: {k}")
        out[k] = v
    return out


def register(api: Any, state: Any) -> None:
    db = state.db
    db.conn.executescript(SCHEMA)
    # migration: auto-deploy flag (added after the first release of the apps table)
    cols = {r[1] for r in db.conn.execute("PRAGMA table_info(apps)").fetchall()}
    if "autodeploy" not in cols:
        db.conn.execute("ALTER TABLE apps ADD COLUMN autodeploy INTEGER NOT NULL DEFAULT 0")
    if "public" not in cols:  # NULL = default for the app type
        db.conn.execute("ALTER TABLE apps ADD COLUMN public INTEGER")
    if "hook_secret" not in cols:  # GitHub webhook secret (NULL = webhook off)
        db.conn.execute("ALTER TABLE apps ADD COLUMN hook_secret TEXT")
    if "root_dir" not in cols:  # project folder inside the repo ("" = root / automatic)
        db.conn.execute("ALTER TABLE apps ADD COLUMN root_dir TEXT NOT NULL DEFAULT ''")
    if "node_version" not in cols:  # Node major to build with ("" = from the project)
        db.conn.execute("ALTER TABLE apps ADD COLUMN node_version TEXT NOT NULL DEFAULT ''")
    if "secret_keys" not in cols:  # JSON list: variables whose value is never shown again, only replaced
        db.conn.execute("ALTER TABLE apps ADD COLUMN secret_keys TEXT NOT NULL DEFAULT '[]'")
    for col in ("volume", "health_path", "watch_paths"):  # disk mount folder, health path, watch patterns ("" = off)
        if col not in cols:
            db.conn.execute(f"ALTER TABLE apps ADD COLUMN {col} TEXT NOT NULL DEFAULT ''")
    loop_call = lambda fn: asyncio.get_running_loop().run_in_executor(None, fn)  # noqa: E731

    async def h(verb: str, args: dict[str, Any] | None = None, timeout: float = 120) -> Any:
        try:
            return await loop_call(lambda: helper.call(verb, args or {}, timeout=timeout))
        except helper.VerbError as e:
            raise HttpError(400, str(e))
        except OSError:
            raise HttpError(503, "root helper ishlamayapti")

    db.conn.execute("CREATE TABLE IF NOT EXISTS app_members (app TEXT NOT NULL, user TEXT NOT NULL, PRIMARY KEY (app, user))")

    def can_see(p: Peer, app: dict[str, Any]) -> bool:
        if p.role == "admin" or app.get("created_by") == p.user:
            return True
        return db.conn.execute("SELECT 1 FROM app_members WHERE app = ? AND user = ?", (app["name"], p.user)).fetchone() is not None

    def get_app(name: str, p: Peer | None = None) -> dict[str, Any]:
        if not APP_RE.match(name or ""):
            raise HttpError(400, "ilova nomi noto'g'ri")
        row = db.conn.execute("SELECT * FROM apps WHERE name = ?", (name,)).fetchone()
        if not row or (p is not None and not can_see(p, dict(row))):
            raise HttpError(404, "ilova topilmadi")
        return dict(row)

    def secrets_of(a: dict[str, Any]) -> set[str]:
        try:
            v = json.loads(a.get("secret_keys") or "[]")
            return {k for k in v if isinstance(k, str)} if isinstance(v, list) else set()
        except ValueError:
            return set()

    def mark_secret(keys: list[dict[str, Any]], secret: set[str]) -> list[dict[str, Any]]:
        return [{**k, "secret": k.get("key") in secret} for k in keys]

    async def redact(app: str, text: str) -> str:
        """Logs for someone the owner keeps out of the variables (the gateway asks with redact=…):
        every variable's value becomes ••••••."""
        if not text:
            return text
        env = await h("app.env.get", {"app": app})
        for v in sorted({str(v) for v in env.values() if maskable(str(v))}, key=len, reverse=True):
            text = text.replace(v, "••••••")
        return text

    async def start_deploy(app: dict[str, Any], by: str, image: str | None = None, local: bool = False) -> Any:
        res = await h("app.deploy", {**deploy_args(app), "app": app["name"], "domain": hosting(state)[0], "by": by,
                                     "image": image, "local": local})
        title = (f"Rollback boshlandi: {app['name']}" if image else f"Deploy (tahrirlangan kod): {app['name']}" if local
                 else f"Deploy boshlandi: {app['name']}")
        db.add_event("action", "info", title, res.get("deploy_id", ""), check_id=f"app:{app['name']}", actor=by)
        return res

    # `docker stats` samples every container for ~2 s: every open page polls the app list, so all of
    # them share one snapshot per STATS_TTL_S instead of starting their own
    stats_cache: dict[str, Any] = {"t": -STATS_TTL_S, "v": {}}
    stats_lock = asyncio.Lock()
    disk_cache: dict[str, tuple[float, Any]] = {}

    async def container_stats() -> dict[str, Any]:
        async with stats_lock:
            if time.monotonic() - stats_cache["t"] >= STATS_TTL_S:
                try:
                    stats_cache["v"] = await loop_call(lambda: helper.call("app.stats", {}, timeout=40))
                except Exception:
                    pass  # keep the last snapshot
                stats_cache["t"] = time.monotonic()
        return stats_cache["v"]

    def health_of(name: str) -> str | None:
        """up | down | stopped (by hand), None before the guardian has seen the container."""
        sv = db.get(f"svc_state:{name}")
        return None if sv is None else "stopped" if db.get(f"svc_manual_stop:{name}") is not None \
            else "down" if sv.get("down") else "up"

    @api.route("GET", "/v1/apps")
    async def list_apps(p: Peer, _q: dict[str, str], _b: Any) -> Any:
        stats = await container_stats()
        out = []
        for row in db.conn.execute("SELECT * FROM apps ORDER BY name").fetchall():
            a = dict(row)
            if not can_see(p, a):
                continue
            cur = _current(a)
            deps = deploys_of(a["name"], 1)
            a["hook"] = bool(a.pop("hook_secret", None))
            a.pop("secret_keys", None)
            a["site_mode"] = site_mode(cur.get("type") or a.get("type"))
            health = health_of(a["name"])
            a.update(current=cur, last_deploy=deps[0] if deps else None, **site_info(state, a["name"], bool(cur.get("web"))),
                     stats=stats.get(cur.get("container", ""), None), health=health, uptime=uptime_of(db, a["name"]))
            out.append(a)
        return {"apps": out, "domain": hosting(state)[0]}

    @api.route("POST", "/v1/apps", role="developer")
    async def create_app(p: Peer, _q: dict[str, str], b: Any) -> Any:
        if not isinstance(b, dict):
            raise HttpError(400, "JSON object expected")
        name = str(b.get("name", "")).strip()
        if not APP_RE.match(name):
            raise HttpError(400, "nom: 3–32 belgi, kichik lotin harflari, raqamlar va '-', harf bilan boshlansin")
        if db.conn.execute("SELECT 1 FROM apps WHERE name = ?", (name,)).fetchone():
            raise HttpError(400, "bu nomli ilova allaqachon bor")
        s = _validate_settings(b)
        env = _validate_env(b.get("env"))
        await h("app.env.set", {"app": name, "env": env, "keep": []})
        extra = _validate_settings({k: b[k] for k in ("public", "root_dir") if k in b}, partial=True)
        auto = 0 if b.get("autodeploy") is False else 1  # new projects follow their branch by default
        db.conn.execute("INSERT INTO apps (name, repo, branch, type, port, mem_mb, cpus, public, root_dir, created_by, created_at, autodeploy) "
                        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                        (name, s["repo"], s["branch"], s["type"], s["port"], s["mem_mb"], s["cpus"], extra.get("public"),
                         extra.get("root_dir", ""), p.user, int(time.time()), auto))
        db.add_event("action", "info", f"Yangi ilova: {name}", s["repo"], check_id=f"app:{name}", actor=p.user)
        if b.get("deploy") is False:  # a private repo: the panel adds the deploy key first, then deploys
            return {"app": name, "deploy": None}
        return await start_deploy(get_app(name, p), p.user)

    @api.route("GET", "/v1/apps/{name}")
    async def app_detail(p: Peer, q: dict[str, str], _b: Any) -> Any:
        a = get_app(q["name"], p)
        keys = await h("app.env.keys", {"app": a["name"]})
        cur = _current(a)
        a["hook"] = bool(a.pop("hook_secret", None))
        if a.get("volume") or cur.get("volume"):
            # `du` walks the whole disk and this page refreshes every few seconds: once a minute is plenty
            hit = disk_cache.get(a["name"])
            if not hit or time.monotonic() - hit[0] > 60:
                try:
                    hit = disk_cache[a["name"]] = (time.monotonic(), await h("app.volume", {"app": a["name"]}, timeout=45))
                except HttpError:
                    hit = (0.0, None)
            a["disk"] = hit[1]
        a["watch_skip"] = db.get(f"watch_skip:{a['name']}")
        sec = secrets_of(a)
        a.pop("secret_keys", None)
        return {**a, "current": cur, "deploys": deploys_of(a["name"]), "env": mark_secret(keys, sec),
                "health": health_of(a["name"]),
                "local_edits": (APPS / a["name"] / "local-edits").exists(),  # a plain deploy would drop them
                "site_mode": site_mode(cur.get("type") or a.get("type")),
                **site_info(state, a["name"], bool(cur.get("web")))}

    @api.route("POST", "/v1/apps/{name}/settings", role="developer")
    async def app_settings(p: Peer, q: dict[str, str], b: Any) -> Any:
        a = get_app(q["name"], p)
        s = _validate_settings(b if isinstance(b, dict) else {}, partial=True)
        if s:
            sets = ", ".join(f"{k} = ?" for k in s)
            db.conn.execute(f"UPDATE apps SET {sets} WHERE name = ?", (*s.values(), a["name"]))  # keys are fixed names
            db.add_event("action", "info", f"Ilova sozlamalari o'zgardi: {a['name']}", ", ".join(s), check_id=f"app:{a['name']}", actor=p.user)
        out = get_app(a["name"], p)
        out["hook"] = bool(out.pop("hook_secret", None))  # the secret only via /webhook/reveal
        return out

    @api.route("POST", "/v1/apps/{name}/deploy", role="developer")
    async def redeploy(p: Peer, q: dict[str, str], b: Any) -> Any:
        a = get_app(q["name"], p)
        local = bool((b or {}).get("local")) if isinstance(b, dict) else False
        if local and a.get("autodeploy"):
            raise HttpError(409, NO_EDIT_AUTODEPLOY)
        return await start_deploy(a, p.user, local=local)

    # ---- the project's code, edited in the panel (only while auto-deploy from GitHub is off)

    @api.route("GET", "/v1/apps/{name}/metrics")
    async def app_metrics(p: Peer, q: dict[str, str], _b: Any) -> Any:
        """CPU (% of a core) and memory (MB) over 15m / 1h / 6h / 24h / 7d, one point a minute at most."""
        a = get_app(q["name"], p)
        ranges = {"15m": 900, "1h": 3600, "6h": 6 * 3600, "24h": 86400, "7d": 7 * 86400}
        rng = q.get("range", "1h")
        if rng not in ranges:
            raise HttpError(400, "range: 15m | 1h | 6h | 24h | 7d")
        since = int(time.time()) - ranges[rng]
        return {"range": rng, "limit_mb": a.get("mem_mb"), "cpus": a.get("cpus"), **db.app_history(a["name"], since, 15 if rng == "15m" else 120)}

    @api.route("GET", "/v1/apps/{name}/files")
    async def files_list(p: Peer, q: dict[str, str], _b: Any) -> Any:
        a = get_app(q["name"], p)
        res = await h("app.files", {"app": a["name"], "op": "list", "path": q.get("path", "")})
        return {**res, "editable": not a.get("autodeploy")}

    @api.route("GET", "/v1/apps/{name}/file")
    async def file_read(p: Peer, q: dict[str, str], _b: Any) -> Any:
        a = get_app(q["name"], p)
        return await h("app.files", {"app": a["name"], "op": "read", "path": q.get("path", "")})

    @api.route("POST", "/v1/apps/{name}/files", role="developer")
    async def file_write(p: Peer, q: dict[str, str], b: Any) -> Any:
        a = get_app(q["name"], p)
        if a.get("autodeploy"):
            raise HttpError(409, NO_EDIT_AUTODEPLOY)
        if not isinstance(b, dict) or not isinstance(b.get("path"), str) or not isinstance(b.get("content"), str):
            raise HttpError(400, "path va content kerak")
        res = await h("app.files.write", {"app": a["name"], "path": b["path"], "content": b["content"]})
        db.add_event("action", "info", f"Fayl tahrirlandi: {a['name']}/{res.get('path', '')}", check_id=f"app:{a['name']}", actor=p.user)
        return res

    @api.route("POST", "/v1/apps/{name}/rollback", role="developer")
    async def rollback(p: Peer, q: dict[str, str], b: Any) -> Any:
        a = get_app(q["name"], p)
        did = str((b or {}).get("deploy_id", ""))
        st = _read_json(APPS / a["name"] / "deploys" / did / "status.json") if DEPLOY_RE.match(did) else None
        if not st or st.get("state") != "success" or not st.get("image"):
            raise HttpError(400, "bu deploy'ga qaytib bo'lmaydi (muvaffaqiyatli bo'lmagan yoki obraz o'chirilgan)")
        return await start_deploy(a, p.user, image=st["image"])

    @api.route("GET", "/v1/apps/{name}/deploys/{id}")
    async def deploy_log(p: Peer, q: dict[str, str], _b: Any) -> Any:
        a = get_app(q["name"], p)
        if not DEPLOY_RE.match(q["id"]):
            raise HttpError(400, "deploy id noto'g'ri")
        d = APPS / a["name"] / "deploys" / q["id"]
        st = _read_json(d / "status.json")
        if not st:
            raise HttpError(404, "deploy topilmadi")
        offset = max(0, int(q.get("offset", "0") or 0))
        try:
            with open(d / "log", "rb") as f:
                f.seek(offset)
                chunk = f.read(256_000)
        except OSError:
            chunk = b""
        text = chunk.decode("utf-8", "replace")
        if q.get("redact") == "1":
            text = await redact(a["name"], text)
        return {"status": st, "text": text, "next": offset + len(chunk)}

    @api.route("POST", "/v1/apps/{name}/deploys/{id}/cancel", role="developer")
    async def cancel_deploy(p: Peer, q: dict[str, str], _b: Any) -> Any:
        """Stop a running deploy; the version that was running before keeps running."""
        a = get_app(q["name"], p)
        if not DEPLOY_RE.match(q["id"]):
            raise HttpError(400, "deploy id noto'g'ri")
        return await h("app.deploy.cancel", {"app": a["name"], "deploy_id": q["id"], "by": p.user}, timeout=30)

    @api.route("POST", "/v1/apps/{name}/control", role="developer")
    async def control(p: Peer, q: dict[str, str], b: Any) -> Any:
        a = get_app(q["name"], p)
        op = str((b or {}).get("op", ""))
        res = await h("app.control", {"app": a["name"], "op": op})
        if op == "stop":  # stopped on purpose: no "service stopped" alert
            db.put(f"svc_manual_stop:{a['name']}", {"by": p.user, "ts": int(time.time())})
        db.add_event("action", "info", f"Ilova {op}: {a['name']}", check_id=f"app:{a['name']}", actor=p.user)
        return {"result": res}

    @api.route("GET", "/v1/apps/{name}/logs")
    async def logs(p: Peer, q: dict[str, str], _b: Any) -> Any:
        a = get_app(q["name"], p)
        text = await h("app.logs", {"app": a["name"], "lines": int(q.get("lines", "300") or 300)})
        return {"text": await redact(a["name"], text) if q.get("redact") == "1" else text}

    @api.route("POST", "/v1/apps/{name}/env", role="developer")
    async def set_env(p: Peer, q: dict[str, str], b: Any) -> Any:
        a = get_app(q["name"], p)
        b = b if isinstance(b, dict) else {}
        keep = [k for k in (b.get("keep") or []) if isinstance(k, str) and ENV_KEY_RE.match(k)]
        env = _validate_env(b.get("env"))
        before = {e["key"] for e in await h("app.env.keys", {"app": a["name"]})}
        keys = await h("app.env.set", {"app": a["name"], "env": env, "keep": keep})
        after = {e["key"] for e in keys}
        # secret = sealed: its value is never revealed again, only replaced (a full list, or the old one kept)
        want = b.get("secret")
        sec = ({k for k in want if isinstance(k, str)} if isinstance(want, list) else secrets_of(a)) & after
        db.conn.execute("UPDATE apps SET secret_keys = ? WHERE name = ?", (json.dumps(sorted(sec)), a["name"]))
        # which keys changed — never the values
        detail = "; ".join(x for x in (
            f"o'zgardi: {', '.join(sorted(set(env) & before))}" if set(env) & before else "",
            f"qo'shildi: {', '.join(sorted(after - before))}" if after - before else "",
            f"o'chirildi: {', '.join(sorted(before - after))}" if before - after else "",
        ) if x) or "o'zgarish yo'q"
        db.add_event("action", "info", f"Env o'zgaruvchilari yangilandi: {a['name']}", detail,
                     check_id=f"app:{a['name']}", actor=p.user)
        return {"env": mark_secret(keys, sec)}

    @api.route("POST", "/v1/apps/{name}/env/reveal", role="developer")
    async def reveal_env(p: Peer, q: dict[str, str], _b: Any) -> Any:
        """Current values for the env editor: only for users who may use this app; every read is logged."""
        a = get_app(q["name"], p)
        env = await h("app.env.get", {"app": a["name"]})
        db.add_event("action", "warn", f"Env qiymatlari ko'rildi: {a['name']}", f"{len(env)} ta kalit",
                     check_id=f"app:{a['name']}", actor=p.user)
        sec = secrets_of(a)
        return {"env": [{"key": k, "value": None if k in sec else v, "secret": k in sec} for k, v in env.items()]}

    # ---- GitHub webhook (push → deploy) ----

    def hook_url(name: str) -> str | None:
        """Public URL through the Cloudflare Tunnel; None until a domain is connected."""
        from ..cloudflare import hooks_host, load_state
        st = load_state()
        return f"https://{hooks_host(st)}/github/{name}" if st.get("tunnel_id") and st.get("domain") else None

    def hook_info(a: dict[str, Any]) -> dict[str, Any]:
        return {"enabled": bool(a.get("hook_secret")), "url": hook_url(a["name"]),
                "deliveries": db.get(f"hook_log:{a['name']}", []), "pending": db.get(f"hook_pending:{a['name']}")}

    @api.route("GET", "/v1/apps/{name}/webhook")
    async def webhook_get(p: Peer, q: dict[str, str], _b: Any) -> Any:
        return hook_info(get_app(q["name"], p))

    @api.route("POST", "/v1/apps/{name}/webhook", role="developer")
    async def webhook_set(p: Peer, q: dict[str, str], b: Any) -> Any:
        """{"enabled": true} creates a secret (shown once here), {"rotate": true} replaces it, false turns it off."""
        from .hooks import new_secret
        a = get_app(q["name"], p)
        b = b if isinstance(b, dict) else {}
        secret = None
        if b.get("enabled") is False:
            db.conn.execute("UPDATE apps SET hook_secret = NULL WHERE name = ?", (a["name"],))
            db.add_event("action", "info", f"Webhook o'chirildi: {a['name']}", check_id=f"app:{a['name']}", actor=p.user)
        elif b.get("rotate") or not a.get("hook_secret"):
            secret = new_secret()
            db.conn.execute("UPDATE apps SET hook_secret = ? WHERE name = ?", (secret, a["name"]))
            db.add_event("action", "info", f"Webhook {'kaliti yangilandi' if a.get('hook_secret') else 'yoqildi'}: {a['name']}",
                         check_id=f"app:{a['name']}", actor=p.user)
        out = hook_info(get_app(a["name"], p))
        if secret:
            out["secret"] = secret
        return out

    @api.route("POST", "/v1/apps/{name}/webhook/reveal", role="developer")
    async def webhook_reveal(p: Peer, q: dict[str, str], _b: Any) -> Any:
        a = get_app(q["name"], p)
        if not a.get("hook_secret"):
            raise HttpError(400, "webhook yoqilmagan")
        db.add_event("action", "warn", f"Webhook kaliti ko'rildi: {a['name']}", check_id=f"app:{a['name']}", actor=p.user)
        return {"secret": a["hook_secret"]}

    # ---- the owner's own domains (Cloudflare for SaaS; see cloudflare.custom_add)

    @api.route("GET", "/v1/apps/{name}/domains")
    async def domains_get(p: Peer, q: dict[str, str], _b: Any) -> Any:
        a = get_app(q["name"], p)
        return await h("tunnel.custom", {"op": "list", "app": a["name"], "refresh": q.get("refresh") == "1"}, timeout=90)

    @api.route("POST", "/v1/apps/{name}/domains", role="developer")
    async def domains_add(p: Peer, q: dict[str, str], b: Any) -> Any:
        a = get_app(q["name"], p)
        host = str((b or {}).get("host") or "")[:260] if isinstance(b, dict) else ""
        res = await h("tunnel.custom", {"op": "add", "app": a["name"], "host": host, "by": p.user}, timeout=180)
        if not res.get("existing"):
            db.add_event("action", "info", f"Domen ulandi: {res['domain']['host']} → {a['name']}",
                         "DNS: CNAME → " + str(res["domain"].get("target") or ""), check_id=f"app:{a['name']}", actor=p.user)
        if res.get("warn"):  # once per crossing; the bot sends it to the super admins
            n, top = int(res.get("total") or 0), int(res.get("max") or 0)
            db.add_event("problem", "warn", f"O'z domenlari {n} taga yetdi ({top} tadan)",
                         f"Serverda {n} ta o'z domeni ulangan. Cloudflare {top} tagacha bepul; undan keyin har biri "
                         f"oyiga pul turadi, panel esa {top} tadan ortig'ini ulamaydi. Keraksiz domenlarni loyihalarning "
                         "Domenlar bo'limidan o'chirish mumkin.", check_id=DOMAINS_LIMIT_CHECK, actor="tunnel")
        return res

    @api.route("POST", "/v1/apps/{name}/domains/check", role="developer")
    async def domains_check(p: Peer, q: dict[str, str], b: Any) -> Any:
        a = get_app(q["name"], p)
        host = str((b or {}).get("host") or "")[:260] if isinstance(b, dict) else ""
        return await h("tunnel.custom", {"op": "check", "app": a["name"], "host": host}, timeout=60)

    @api.route("POST", "/v1/apps/{name}/domains/remove", role="developer")
    async def domains_remove(p: Peer, q: dict[str, str], b: Any) -> Any:
        a = get_app(q["name"], p)
        host = str((b or {}).get("host") or "")[:260] if isinstance(b, dict) else ""
        res = await h("tunnel.custom", {"op": "remove", "app": a["name"], "host": host}, timeout=180)
        db.add_event("action", "info", f"Domen uzildi: {res['removed']} ({a['name']})", check_id=f"app:{a['name']}", actor=p.user)
        return res

    # ---- the main address: browsers that open any other address of the project are sent there (301)

    @api.route("GET", "/v1/apps/{name}/primary")
    async def primary_get(p: Peer, q: dict[str, str], _b: Any) -> Any:
        a = get_app(q["name"], p)
        return await h("app.primary", {"app": a["name"], "op": "get"}, timeout=30)

    @api.route("POST", "/v1/apps/{name}/primary", role="developer")
    async def primary_set(p: Peer, q: dict[str, str], b: Any) -> Any:
        """{host}: one of the project's working addresses; empty — no redirect. An own domain counts
        only once Cloudflare says it is active (a pending one would send visitors to an error page)."""
        from .. import cloudflare
        a = get_app(q["name"], p)
        host = str((b or {}).get("host") or "").strip().lower()[:253] if isinstance(b, dict) else ""
        if host:
            st = cloudflare.load_state()
            mine = (st.get("custom") or {}).get(host) or {}
            if mine and (mine.get("app") != a["name"] or mine.get("status") != "active"):
                raise HttpError(400, "bu domen hali faol emas: avval DNS'ni sozlang va tekshiring")
        res = await h("app.primary", {"app": a["name"], "op": "set", "host": host}, timeout=60)
        main = res.get("primary")
        db.add_event("action", "info",
                     f"Asosiy manzil: {main} ({a['name']})" if main else f"Asosiy manzil olib tashlandi ({a['name']})",
                     "Brauzerda boshqa manzillar ochilsa shu manzilga o'tadi" if main else "",
                     check_id=f"app:{a['name']}", actor=p.user)
        return res

    # ---- always HTTPS: pages opened over http:// move to https:// (on by default)

    @api.route("GET", "/v1/apps/{name}/https")
    async def https_get(p: Peer, q: dict[str, str], _b: Any) -> Any:
        a = get_app(q["name"], p)
        return await h("app.https", {"app": a["name"], "op": "get"}, timeout=30)

    @api.route("POST", "/v1/apps/{name}/https", role="developer")
    async def https_set(p: Peer, q: dict[str, str], b: Any) -> Any:
        a = get_app(q["name"], p)
        on = b.get("enabled") if isinstance(b, dict) else None
        if not isinstance(on, bool):
            raise HttpError(400, "enabled: true yoki false")
        res = await h("app.https", {"app": a["name"], "op": "set", "enabled": on}, timeout=60)
        did = "yoqildi" if on else "o'chirildi"
        db.add_event("action", "info", f"Doim HTTPS {did} ({a['name']})",
                     "http:// bilan ochilgan sahifalar https:// ga o'tadi" if on else "", check_id=f"app:{a['name']}", actor=p.user)
        return res

    # ---- Metrika: the project's traffic from Cloudflare analytics (counted by its own hostnames only)

    metrics_cache: dict[tuple[str, str], tuple[float, Any]] = {}

    @api.route("GET", "/v1/apps/{name}/traffic")
    async def traffic(p: Peer, q: dict[str, str], _b: Any) -> Any:
        a = get_app(q["name"], p)
        rng = q.get("range") or "24h"
        if rng not in METRICS_RANGES:
            raise HttpError(400, "vaqt oralig'i: " + ", ".join(METRICS_RANGES))
        key = (a["name"], rng)
        hit = metrics_cache.get(key)
        if hit and time.time() - hit[0] < METRICS_TTL_S and q.get("fresh") != "1":
            return hit[1]
        res = await h("tunnel.analytics", {"app": a["name"], "range": rng}, timeout=90)
        if len(metrics_cache) > 500:
            metrics_cache.clear()
        metrics_cache[key] = (time.time(), res)
        return res

    # ---- Google Search: the ownership file the router serves, and a readiness check

    def seo_host(a: dict[str, Any]) -> str:
        from .. import cloudflare
        st = cloudflare.load_state()
        dom = cloudflare.apps_domain(st)
        if not dom:
            raise HttpError(400, "server hali domenga ulanmagan")
        active = {x for x, c in (st.get("custom") or {}).items() if c.get("app") == a["name"] and c.get("status") == "active"}
        hosts = cloudflare.app_hosts(a["name"], dom, st)
        pending = set(cloudflare.custom_of(a["name"], st)) - active
        return next((x for x in hosts[1:] if x not in pending), hosts[0])  # their own domain when it works

    @api.route("GET", "/v1/apps/{name}/seo")
    async def seo_get(p: Peer, q: dict[str, str], _b: Any) -> Any:
        a = get_app(q["name"], p)
        files = (await h("app.seo", {"app": a["name"], "op": "get"}, timeout=30)).get("google") or []
        host = seo_host(a)
        return {"google": files, "host": host, "url": f"https://{host}/", "live": a.get("status") == "running"}

    @api.route("POST", "/v1/apps/{name}/seo", role="developer")
    async def seo_set(p: Peer, q: dict[str, str], b: Any) -> Any:
        from . import seo
        a = get_app(q["name"], p)
        b = b if isinstance(b, dict) else {}
        cur = (await h("app.seo", {"app": a["name"], "op": "get"}, timeout=30)).get("google") or []
        if "remove" in b:
            files = [f for f in cur if f != str(b.get("remove"))]
        else:
            try:
                code = seo.parse_code(b.get("code"))
            except seo.CodeError as e:
                raise HttpError(400, str(e))
            files = [*cur, code] if code not in cur else cur
        res = await h("app.seo", {"app": a["name"], "op": "set", "google": files}, timeout=60)
        if files != cur:
            what = "qo'shildi" if len(files) > len(cur) else "olib tashlandi"
            db.add_event("action", "info", f"Google tasdiqlash fayli {what}: {a['name']}",
                         check_id=f"app:{a['name']}", actor=p.user)
        return res

    @api.route("POST", "/v1/apps/{name}/seo/check", role="developer")
    async def seo_check(p: Peer, q: dict[str, str], _b: Any) -> Any:
        from . import seo
        a = get_app(q["name"], p)
        files = (await h("app.seo", {"app": a["name"], "op": "get"}, timeout=30)).get("google") or []
        host = seo_host(a)
        return await loop_call(lambda: seo.check(host, files))

    @api.route("POST", "/v1/apps/{name}/delete", role="admin")
    async def delete(p: Peer, q: dict[str, str], b: Any) -> Any:
        a = get_app(q["name"], p)
        if str((b or {}).get("confirm", "")) != a["name"]:
            raise HttpError(400, "tasdiqlash uchun ilova nomini yozing")
        await h("app.delete", {"app": a["name"]}, timeout=300)
        db.conn.execute("DELETE FROM apps WHERE name = ?", (a["name"],))
        db.conn.execute("DELETE FROM app_members WHERE app = ?", (a["name"],))
        # its alerts, webhook queue and skip marks must not carry over to a new service with the same name
        db.conn.executemany("DELETE FROM kv WHERE k = ?", [(f"{k}:{a['name']}",) for k in APP_KV_KEYS])
        db.add_event("action", "warn", f"Ilova o'chirildi: {a['name']}", check_id=f"app:{a['name']}", actor=p.user)
        return {"deleted": a["name"]}

    @api.route("POST", "/v1/apps/{name}/deploykey", role="developer")
    async def deploykey(p: Peer, q: dict[str, str], _b: Any) -> Any:
        """Create (once) and return the PUBLIC deploy key; the private key never leaves the server."""
        a = get_app(q["name"], p)
        res = await h("app.deploykey", {"app": a["name"]})
        db.add_event("action", "info", f"Deploy kaliti: {a['name']}", check_id=f"app:{a['name']}", actor=p.user)
        return res

    # ---- managed databases ----

    @api.route("GET", "/v1/databases")
    async def dbs_list(p: Peer, _q: dict[str, str], _b: Any) -> Any:
        return {"databases": await h("db.list")}

    @api.route("POST", "/v1/databases", role="developer")
    async def dbs_create(p: Peer, _q: dict[str, str], b: Any) -> Any:
        b = b if isinstance(b, dict) else {}
        kind = str(b.get("kind", ""))
        if kind not in ("postgres", "mongodb", "redis"):
            raise HttpError(400, "tur: postgres, mongodb yoki redis")
        res = await h("db.create", {"name": str(b.get("name", "")), "kind": kind, "mem_mb": int(b.get("mem_mb") or 256), "by": p.user}, timeout=400)
        db.add_event("action", "info", f"Yangi baza: {res['name']} ({kind})", actor=p.user)
        return res

    @api.route("POST", "/v1/databases/{name}/attach", role="developer")
    async def dbs_attach(p: Peer, q: dict[str, str], b: Any) -> Any:
        b = b if isinstance(b, dict) else {}
        app = get_app(str(b.get("app", "")), p)["name"]
        res = await h("db.attach", {"name": q["name"], "app": app, "var": b.get("var") or None})
        db.add_event("action", "info", f"Baza ulandi: {q['name']} → {app} ({res['var']})", check_id=f"app:{app}", actor=p.user)
        return res

    @api.route("GET", "/v1/databases/{name}/credentials", role="admin")
    async def dbs_credentials(p: Peer, q: dict[str, str], _b: Any) -> Any:
        res = await h("db.credentials", {"name": q["name"]})
        db.add_event("action", "warn", f"Baza paroli ko'rildi: {q['name']}", actor=p.user)
        return res

    @api.route("POST", "/v1/databases/{name}/query", role="admin")
    async def dbs_query(p: Peer, q: dict[str, str], b: Any) -> Any:
        b = b if isinstance(b, dict) else {}
        return await h("db.query", {"name": q["name"], "text": str(b.get("text", ""))}, timeout=60)

    @api.route("POST", "/v1/databases/{name}/restart", role="developer")
    async def dbs_restart(p: Peer, q: dict[str, str], _b: Any) -> Any:
        res = await h("db.restart", {"name": q["name"]}, timeout=180)
        db.add_event("action", "info", f"Baza qayta ishga tushirildi: {q['name']}", actor=p.user)
        return res

    @api.route("GET", "/v1/apps/{name}/sqlite")
    async def app_sqlite(p: Peer, q: dict[str, str], _b: Any) -> Any:
        a = get_app(q["name"], p)
        return await h("app.sqlite", {"app": a["name"], "tables": q.get("tables") != "0"}, timeout=300)

    @api.route("POST", "/v1/apps/{name}/sqlite/query", role="developer")
    async def app_sqlite_query(p: Peer, q: dict[str, str], b: Any) -> Any:
        a = get_app(q["name"], p)
        b = b if isinstance(b, dict) else {}
        return await h("app.sqlite.query", {"app": a["name"], "path": str(b.get("path", "")), "sql": str(b.get("sql", ""))}, timeout=120)

    @api.route("POST", "/v1/databases/{name}/delete", role="admin")
    async def dbs_delete(p: Peer, q: dict[str, str], b: Any) -> Any:
        b = b if isinstance(b, dict) else {}
        if str(b.get("confirm", "")) != q["name"]:
            raise HttpError(400, "tasdiqlash uchun baza nomini yozing")
        res = await h("db.delete", {"name": q["name"], "drop_data": bool(b.get("drop_data"))}, timeout=300)
        db.add_event("action", "warn", f"Baza o'chirildi: {q['name']} — {res}", actor=p.user)
        return {"result": res}

    # ---- raw Docker (admin) ----

    @api.route("GET", "/v1/docker/containers", role="admin")
    async def containers(p: Peer, _q: dict[str, str], _b: Any) -> Any:
        return {"containers": await h("docker.ps"), "stats": await container_stats()}

    @api.route("POST", "/v1/docker/container", role="admin")
    async def container_op(p: Peer, _q: dict[str, str], b: Any) -> Any:
        b = b if isinstance(b, dict) else {}
        res = await h("docker.container", {"name": str(b.get("name", "")), "op": str(b.get("op", ""))})
        db.add_event("action", "info", f"Docker {b.get('op')}: {b.get('name')}", actor=p.user)
        return {"result": res}

    @api.route("GET", "/v1/docker/logs", role="admin")
    async def container_logs(p: Peer, q: dict[str, str], _b: Any) -> Any:
        text = await h("docker.logs", {"name": q.get("name", ""), "lines": int(q.get("lines", "300") or 300)})
        if q.get("redact"):  # an app's container, for an admin its owner keeps out of the variables
            text = await redact(get_app(q["redact"])["name"], text)
        return {"text": text}

    @api.route("POST", "/v1/docker/prune", role="admin")
    async def prune(p: Peer, _q: dict[str, str], _b: Any) -> Any:
        res = await h("docker.prune", {}, timeout=600)
        db.add_event("action", "info", "Docker tozalandi (eski obrazlar, build kesh)", str(res)[:300], actor=p.user)
        return {"result": res}

    # ---- public access: Cloudflare Tunnel + Access (admin) ----

    @api.route("GET", "/v1/tunnel", role="admin")
    async def tunnel_status(p: Peer, _q: dict[str, str], _b: Any) -> Any:
        return await h("tunnel.status", timeout=40)

    @api.route("POST", "/v1/tunnel/setup", role="admin")
    async def tunnel_setup(p: Peer, _q: dict[str, str], b: Any) -> Any:
        """The API token passes through to the root helper and is stored root-only; it is never logged or returned."""
        b = b if isinstance(b, dict) else {}
        emails = b.get("emails") or []
        sites = b.get("sites")
        if not isinstance(emails, list) or len(emails) > 50 or (not emails and not isinstance(sites, list)):
            raise HttpError(400, "kamida bitta email kerak")
        root = b.get("root_app") or None
        if root is not None:
            root = get_app(str(root))["name"]
        domain = str(b.get("domain") or state.cfg.domain).strip().lower()
        res = await h("tunnel.setup", {"token": str(b.get("token") or ""), "domain": domain,
                                       "emails": [str(e) for e in emails], "root_app": root, "sites": sites}, timeout=180)
        db.add_event("action", "info", f"Cloudflare Tunnel sozlandi: {domain}",
                     f"domenlar: {', '.join(s.get('host', '') for s in (sites or []) if isinstance(s, dict))}", actor=p.user)
        return res

    @api.route("GET", "/v1/tunnel/sites", role="admin")
    async def tunnel_sites_get(p: Peer, _q: dict[str, str], _b: Any) -> Any:
        """Cheap (no Cloudflare call): the panel gateway polls this to learn its public hosts."""
        return await h("tunnel.public", timeout=15)

    @api.route("POST", "/v1/tunnel/sites", role="admin")
    async def tunnel_sites_set(p: Peer, _q: dict[str, str], b: Any) -> Any:
        b = b if isinstance(b, dict) else {}
        res = await h("tunnel.sites", {"sites": b.get("sites"), "login_host": str(b.get("login_host") or "")}, timeout=180)
        db.add_event("action", "info", "Domenlar sozlandi",
                     ", ".join(f"{s['host']}→{s['page']}" for s in res.get("sites", [])), actor=p.user)
        return res

    @api.route("POST", "/v1/tunnel/token", role="admin")
    async def tunnel_token(p: Peer, _q: dict[str, str], b: Any) -> Any:
        """New Cloudflare API token (never logged or returned); domains and settings stay as they are."""
        b = b if isinstance(b, dict) else {}
        token = str(b.get("token") or "").strip()
        if not token:
            raise HttpError(400, "token kerak")
        res = await h("tunnel.token", {"token": token, "domain": str(b.get("domain") or ""),
                                       "move_from": str(b.get("move_from") or ""),
                                       "login_to": str(b.get("login_to") or "")}, timeout=240)
        db.add_event("action", "warn" if res.get("account_changed") else "info",
                     "Cloudflare API token almashtirildi" + (" (boshqa akkaunt)" if res.get("account_changed") else ""),
                     f"domenlar {b.get('move_from')} → {b.get('domain')}" if b.get("move_from") else "", actor=p.user)
        return res

    @api.route("POST", "/v1/tunnel/hosting", role="admin")
    async def tunnel_hosting(p: Peer, _q: dict[str, str], b: Any) -> Any:
        """Where projects live: <name>.<apps_domain>, the webhook host, the root project and extra domains."""
        b = b if isinstance(b, dict) else {}
        root = b.get("root_app") or None
        if root is not None:
            root = get_app(str(root))["name"]
        aliases = b.get("aliases") or {}
        if not isinstance(aliases, dict):
            raise HttpError(400, "aliases: obyekt kerak")
        for name in aliases:
            get_app(str(name))
        res = await h("tunnel.hosting", {"apps_domain": str(b.get("apps_domain") or ""),
                                         "hooks_host": str(b.get("hooks_host") or ""),
                                         "root_app": root, "aliases": aliases}, timeout=180)
        db.add_event("action", "info", f"Hosting domeni: {res.get('apps_domain')}",
                     f"webhook: {res.get('hooks_host')}, asosiy: {res.get('root_app') or '-'}, "
                     f"qo'shimcha: {sum(len(v) for v in res.get('aliases', {}).values())} ta", actor=p.user)
        return res

    @api.route("GET", "/v1/tunnel/watch", role="admin")
    async def tunnel_watch_get(p: Peer, _q: dict[str, str], _b: Any) -> Any:
        return await h("tunnel.watch", {}, timeout=15)

    @api.route("POST", "/v1/tunnel/watch", role="admin")
    async def tunnel_watch_set(p: Peer, _q: dict[str, str], b: Any) -> Any:
        """Outage alert Worker (called by the panel gateway, which adds the bot token and chat ids)."""
        b = b if isinstance(b, dict) else {}
        on = bool(b.get("enabled"))
        res = await h("tunnel.watch", {"enabled": on, "bot_token": str(b.get("bot_token") or ""),
                                       "chats": b.get("chats") or [], "name": str(b.get("name") or "ITC-HOST")}, timeout=120)
        db.add_event("action", "info", "Uzilish ogohlantirishi " + ("yoqildi" if on else "o'chirildi"), "", actor=p.user)
        return res

    @api.route("GET", "/v1/tunnel/outage", role="admin")
    async def tunnel_outage_get(p: Peer, _q: dict[str, str], _b: Any) -> Any:
        return await h("tunnel.outage", {}, timeout=15)

    @api.route("POST", "/v1/tunnel/outage", role="admin")
    async def tunnel_outage_set(p: Peer, _q: dict[str, str], b: Any) -> Any:
        """Outage page in front of every project address (shown only when the server can't be reached)."""
        on = bool((b or {}).get("enabled"))
        res = await h("tunnel.outage", {"enabled": on}, timeout=180)
        db.add_event("action", "info", "Uzilish sahifasi " + ("yoqildi" if on else "o'chirildi"),
                     f"{res.get('routes', 0)} ta manzil", actor=p.user)
        return res

    @api.route("POST", "/v1/tunnel/access", role="admin")
    async def tunnel_access(p: Peer, _q: dict[str, str], b: Any) -> Any:
        """Cloudflare Access step in front of the panel on/off (panel setting "2FA")."""
        on = bool((b or {}).get("enabled"))
        res = await h("tunnel.access", {"enabled": on}, timeout=120)
        db.add_event("action", "info" if on else "warn",
                     f"Panel himoyasi (Cloudflare 2FA) {'yoqildi' if on else 'o‘chirildi'}", actor=p.user)
        return res

    @api.route("GET", "/v1/tunnel/zones", role="admin")
    async def tunnel_zones(p: Peer, _q: dict[str, str], _b: Any) -> Any:
        return await h("tunnel.zones", {"op": "list"}, timeout=40)

    @api.route("POST", "/v1/tunnel/zones", role="admin")
    async def tunnel_zone_add(p: Peer, _q: dict[str, str], b: Any) -> Any:
        b = b if isinstance(b, dict) else {}
        res = await h("tunnel.zones", {"op": "add", "name": str(b.get("name") or ""), "scan": b.get("scan", True) is not False}, timeout=60)
        db.add_event("action", "info", f"Cloudflare'ga domen qo'shildi: {res.get('name')}",
                     "nameserverlar: " + ", ".join(res.get("name_servers") or []), actor=p.user)
        return res

    @api.route("POST", "/v1/tunnel/zones/{id}/check", role="admin")
    async def tunnel_zone_check(p: Peer, q: dict[str, str], _b: Any) -> Any:
        return await h("tunnel.zones", {"op": "check", "id": q["id"]}, timeout=40)

    @api.route("POST", "/v1/tunnel/sync", role="admin")
    async def tunnel_sync(p: Peer, _q: dict[str, str], _b: Any) -> Any:
        res = await h("tunnel.sync", timeout=120)
        db.add_event("action", "info", "Cloudflare: DNS va marshrutlar sinxronlandi", actor=p.user)
        return res
