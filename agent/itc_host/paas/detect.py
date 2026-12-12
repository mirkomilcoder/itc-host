"""Detect what kind of app a repository is, and how to run it.

Pure functions over a checked-out directory — no network, no Docker — so the
rules are easy to unit-test. The result picks a Dockerfile template from
paas/templates/ (unless the repo brings its own Dockerfile).
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path

SUPPORTED = ("dockerfile", "django", "fastapi", "flask", "bot", "node", "spa", "static")

# app types that serve HTTP (get a route + health check); bots are workers
WEB_TYPES = {"dockerfile", "django", "fastapi", "flask", "node", "spa", "static"}

# Is the app published as a site (<app>.<domain>)?
#   required — web frameworks exist to serve a site: always public
#   optional — everything else; "auto" decides from the code (detect_site):
#              a bot with a webhook server → site, a polling bot → private,
#              Node with a web server → site, a Dockerfile with EXPOSE → site
SITE_REQUIRED = {"django", "fastapi", "flask", "spa", "static"}
# a Dockerfile's CMD/ENTRYPOINT that serves HTTP even without EXPOSE
DOCKER_WEB_RE = re.compile(r"\$\{?PORT\b|\b(?:uvicorn|gunicorn|hypercorn|daphne|waitress-serve|nginx|caddy|httpd)\b"
                           r"|runserver|http\.server|flask\s+run|next\s+start|\bserve\s+-|--host[= ]0\.0\.0\.0", re.I)
SITE_DEFAULT = {"bot": False, "node": True, "dockerfile": True}


def site_mode(kind: str | None) -> str:
    """'required' | 'optional' | 'auto' (type not known yet)."""
    if kind is None:
        return "auto"
    return "required" if kind in SITE_REQUIRED else "optional"


def is_public(kind: str, public: bool | None, auto: bool | None = None) -> bool:
    """Final decision: required types always; else the user's choice; else what the code showed."""
    if kind in SITE_REQUIRED:
        return True
    if public is not None:
        return bool(public)
    return SITE_DEFAULT.get(kind, True) if auto is None else auto

BOT_LIBS = ("aiogram", "python-telegram-bot", "pytelegrambotapi", "telebot", "pyrogram")
ENTRY_CANDIDATES = ("bot.py", "main.py", "app.py", "run.py", "__main__.py", "src/bot.py", "src/main.py")
MODULE_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$")


class DetectError(Exception):
    """Human-readable (Uzbek) reason why the repo can't be deployed as-is."""


@dataclass
class Detection:
    type: str
    web: bool
    vars: dict[str, str] = field(default_factory=dict)  # template variables
    note: str = ""
    # does the code serve HTTP? (None = can't tell) and why we think so, for the deploy log/UI
    site: bool | None = None
    site_reason: str = ""
    # Procfile processes / start.sh — replace the template's start command
    commands: dict[str, str] = field(default_factory=dict)
    node_why: str = ""
    manager: str = ""


# ---------------------------------------------------------------- "is it a site?" from the code

# a Telegram bot that runs its own HTTP server for webhooks
BOT_WEBHOOK_RE = re.compile(
    r"SimpleRequestHandler|setup_application|TokenBasedRequestHandler|run_webhook|start_webhook"
    r"|web\.run_app|uvicorn\.run|\bFastAPI\(|\bFlask\(|aiohttp\.web|from aiohttp import web")
BOT_POLLING_RE = re.compile(r"start_polling|run_polling|infinity_polling|\.polling\(|idle\(\)")
NODE_WEB_DEPS = ("express", "fastify", "koa", "@hapi/hapi", "hono", "next", "nuxt", "@nestjs/core", "@remix-run/serve",
                 "astro", "@sveltejs/kit", "sirv-cli", "serve", "http-server", "restify", "polka", "socket.io")
NODE_WEB_RE = re.compile(r"\.listen\s*\(|createServer\s*\(|Bun\.serve|Deno\.serve")
NODE_BOT_DEPS = ("telegraf", "grammy", "node-telegram-bot-api", "discord.js", "@whiskeysockets/baileys", "whatsapp-web.js")
SKIP_DIRS = {".git", "node_modules", ".venv", "venv", "env", "__pycache__", "dist", "build", ".next", "site-packages"}


def _code(root: Path, exts: tuple[str, ...], budget: int = 3_000_000, max_files: int = 400) -> str:
    """Source text of the repo (bounded), for pattern checks."""
    out, size, n = [], 0, 0
    for p in sorted(root.rglob("*")):
        if n >= max_files or size >= budget:
            break
        if not p.is_file() or p.suffix not in exts or any(part in SKIP_DIRS for part in p.relative_to(root).parts):
            continue
        t = _read(p, 300_000)
        out.append(t)
        size += len(t)
        n += 1
    return "\n".join(out)


# ---------------------------------------------------------------- start commands, versions, subfolders

PROC_RE = re.compile(r"^([A-Za-z0-9_-]{1,30})\s*:\s*(\S.*)$")
ROOT_DIR_RE = re.compile(r"^[A-Za-z0-9._-]{1,100}(/[A-Za-z0-9._-]{1,100}){0,4}$")


def procfile(root: Path) -> dict[str, str]:
    """Heroku/Railway Procfile: {"web": cmd, "worker": cmd, ...} (release/one-off lines ignored)."""
    out: dict[str, str] = {}
    for line in _read(root / "Procfile", 20_000).splitlines():
        m = PROC_RE.match(line.strip())
        if m and m.group(1) not in ("release", "postdeploy") and len(m.group(2)) <= 1000:
            out[m.group(1)] = m.group(2).strip()
    return out


def start_commands(root: Path) -> dict[str, str]:
    """What to run: the Procfile's processes, else start.sh. Empty = the template's default."""
    procs = procfile(root)
    if procs:
        return procs
    if (root / "start.sh").is_file():
        return {"worker": "bash start.sh"}
    return {}


NODE_VERSIONS = (18, 20, 22, 24)  # images we build with; 22 (LTS) unless the project asks otherwise
NODE_DEFAULT = 22
# a frontend built into static files (Vite, CRA, Angular, Vue CLI, Parcel …): no server of its own
SPA_TOOLS = ("vite", "react-scripts", "@angular/cli", "@vue/cli-service", "parcel", "@rsbuild/core", "@craco/craco")
SPA_DEV_START = re.compile(r"^\s*(vite|react-scripts start|ng serve|vue-cli-service serve|parcel|craco start|rsbuild dev)\b")
# variables a frontend bakes in at build time — public by design, so they may go to `docker build`
PUBLIC_ENV_RE = re.compile(r"^(VITE_|NEXT_PUBLIC_|REACT_APP_|PUBLIC_|NUXT_PUBLIC_|EXPO_PUBLIC_|VUE_APP_)[A-Z0-9_]*$")


def _pkg(root: Path) -> dict:
    try:
        doc = json.loads(_read(root / "package.json") or "{}")
    except ValueError:
        raise DetectError("package.json noto'g'ri JSON.")
    return doc if isinstance(doc, dict) else {}


def _majors_ok(spec: str) -> list[int]:
    """Which of NODE_VERSIONS satisfy an engines/.nvmrc spec: "24.x", ">=18 <21", "^20 || ^22", "lts/*", "v20.11.1"."""
    spec = spec.strip().lower()
    if not spec or spec.startswith("lts") or spec in ("node", "latest", "current", "*"):
        return list(NODE_VERSIONS)
    ok: set[int] = set()
    for alt in spec.split("||"):
        good = set(NODE_VERSIONS)
        parts = re.findall(r"(>=|<=|>|<|\^|~|=)?\s*v?(\d+)(?:\.(?:\d+|x|\*))*", alt)
        if not parts:
            continue
        for op, n in parts:
            n = int(n)
            test = {">=": lambda v: v >= n, ">": lambda v: v > n, "<=": lambda v: v <= n,
                    "<": lambda v: v < n}.get(op, lambda v: v == n)
            good = {v for v in good if test(v)}
        ok |= good
    return sorted(ok)


def render_service(root: Path) -> dict[str, str]:
    """The first web service of a Render blueprint (render.yaml): rootDir, buildCommand, startCommand,
    NODE_VERSION. A small line reader — enough for these keys, no YAML library needed."""
    text = _read(root / "render.yaml", 100_000) or _read(root / "render.yml", 100_000)
    out: dict[str, str] = {}
    in_web, last_key = False, ""
    for line in text.splitlines():
        s = line.split(" #")[0].rstrip()
        m = re.match(r"^\s*-\s*type:\s*(\w+)", s)
        if m:
            if in_web and out:
                break  # the first web service only
            in_web = m.group(1) == "web"
            continue
        if not in_web:
            continue
        m = re.match(r"^\s*(rootDir|buildCommand|startCommand|runtime):\s*(.+)$", s)
        if m:
            out[m.group(1)] = m.group(2).strip().strip("'\"")
            continue
        m = re.match(r"^\s*-?\s*key:\s*(\S+)", s)
        if m:
            last_key = m.group(1).strip("'\"")
            continue
        m = re.match(r"^\s*value:\s*(.+)$", s)
        if m and last_key == "NODE_VERSION":
            out["NODE_VERSION"] = m.group(1).strip().strip("'\"")
    return {k: v for k, v in out.items() if len(v) <= 1000 and "\n" not in v}


def _render_for(root: Path, repo_root: Path | None) -> dict[str, str]:
    """render.yaml's web service, only when it describes this folder (its rootDir is where we build)."""
    base = repo_root or root
    rs = render_service(base)
    try:
        rel = Path(root).resolve().relative_to(Path(base).resolve()).as_posix()
    except ValueError:
        return {}
    return rs if rs.get("rootDir", "").strip("/") == ("" if rel == "." else rel) else {}


def node_version(root: Path, chosen: str = "", repo_root: Path | None = None) -> tuple[str, str]:
    """(major, why): the setting, else .nvmrc / .node-version / package.json engines.node / render.yaml."""
    if chosen:
        return chosen, "sozlamalarda tanlangan"
    rs = _render_for(root, repo_root)
    sources = [(".nvmrc", _read(root / ".nvmrc", 100)), (".node-version", _read(root / ".node-version", 100))]
    eng = (_pkg(root).get("engines") or {}).get("node") if (root / "package.json").is_file() else None
    sources.append(("package.json engines.node", str(eng) if isinstance(eng, str) else ""))
    sources.append(("render.yaml NODE_VERSION", rs.get("NODE_VERSION", "")))
    for name, spec in sources:
        spec = spec.strip().splitlines()[0] if spec.strip() else ""
        if not spec:
            continue
        ok = _majors_ok(spec)
        if not ok:
            return str(max(NODE_VERSIONS)), f"{name}: «{spec}» — eng yangisi ishlatiladi"
        pick = NODE_DEFAULT if NODE_DEFAULT in ok else max(ok)
        return str(pick), f"{name}: «{spec}»"
    return str(NODE_DEFAULT), "standart (LTS)"


def node_install(root: Path) -> tuple[str, str, str]:
    """(install, run-prefix, manager) for the lock file in the repo. A lock file that no longer matches
    package.json does not fail the build: the strict install is tried first, then a normal one."""
    if (root / "pnpm-lock.yaml").is_file():
        return ("(corepack enable 2>/dev/null || npm i -g pnpm) && (pnpm install --frozen-lockfile || "
                "{ echo \">>> pnpm-lock.yaml package.json bilan mos emas — oddiy o'rnatish\"; pnpm install --no-frozen-lockfile; })",
                "pnpm run", "pnpm")
    if (root / "yarn.lock").is_file():
        return ("(corepack enable 2>/dev/null || npm i -g yarn) && (yarn install --frozen-lockfile || "
                "{ echo \">>> yarn.lock package.json bilan mos emas — oddiy o'rnatish\"; yarn install; })", "yarn run", "yarn")
    if (root / "package-lock.json").is_file() or (root / "npm-shrinkwrap.json").is_file():
        return ("npm ci --include=dev --no-audit --no-fund || { echo \">>> package-lock.json package.json bilan mos emas "
                "(yoki boshqa npm versiyasida yaratilgan) — npm install bilan davom etilmoqda\"; "
                "npm install --include=dev --no-audit --no-fund; }", "npm run", "npm")
    return "npm install --include=dev --no-audit --no-fund", "npm run", "npm"


NODE_MANIFESTS = ("package.json", "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", ".npmrc",
                  ".yarnrc", ".yarnrc.yml", "bun.lockb", "bun.lock")
INSTALL_HOOKS = ("preinstall", "install", "postinstall", "prepare")


def node_deps_copy(root: Path) -> str:
    """The Dockerfile lines that bring in only what the install needs, so an unchanged lock file reuses the
    installed node_modules from the build cache instead of installing everything on every deploy.
    Workspaces and install scripts that run project files need the whole project: then it is `COPY . .`."""
    pkg = _pkg(root)
    if pkg.get("workspaces") or (root / "pnpm-workspace.yaml").is_file() or (root / ".yarn").is_dir():
        return "COPY --chown=node:node . ."
    if (pkg.get("prisma") or {}).get("schema") if isinstance(pkg.get("prisma"), dict) else False:
        return "COPY --chown=node:node . ."  # a schema somewhere else: the client's own install step needs it
    # @prisma/client generates itself on install from prisma/schema.prisma, so that folder always comes too
    extra = ["COPY --chown=node:node prisma ./prisma"] if (root / "prisma").is_dir() else []
    for hook in INSTALL_HOOKS:
        cmd = str((pkg.get("scripts") or {}).get(hook) or "").strip()
        if not cmd:
            continue
        if re.fullmatch(r"(npx )?prisma generate( --[\w=./-]+)*", cmd) and (root / "prisma").is_dir():
            extra.append("COPY --chown=node:node prisma ./prisma")
        elif not re.fullmatch(r"(npx )?husky( install)?|husky \|\| true|is-ci \|\| husky( install)?", cmd):
            return "COPY --chown=node:node . ."
    files = [f for f in NODE_MANIFESTS if (root / f).is_file()]
    return "\n".join([f"COPY --chown=node:node {' '.join(files)} ./", *dict.fromkeys(extra)])


def _is_spa(pkg: dict) -> bool:
    deps = {**(pkg.get("dependencies") or {}), **(pkg.get("devDependencies") or {})}
    scripts = pkg.get("scripts") or {}
    if "build" not in scripts or not any(t in deps for t in SPA_TOOLS):
        return False
    servers = [d for d in NODE_WEB_DEPS if d in deps and d not in ("serve", "sirv-cli", "http-server", "socket.io")]
    start = str(scripts.get("start") or "")
    return not servers and (not start or bool(SPA_DEV_START.match(start)) or "vite preview" in start)


def python_version(root: Path) -> str:
    """runtime.txt "python-3.11.7" / .python-version "3.11" → "3.11" (supported 3.9–3.14, default 3.13)."""
    for f in ("runtime.txt", ".python-version"):
        m = re.search(r"(?:python-)?3\.(\d{1,2})", _read(root / f, 200))
        if m and 9 <= int(m.group(1)) <= 14:
            return f"3.{m.group(1)}"
    return "3.13"


def valid_root_dir(d: str) -> bool:
    return d == "" or (ROOT_DIR_RE.match(d) is not None and ".." not in d.split("/"))


def _subdirs(d: Path) -> list[Path]:
    try:
        return sorted(p for p in d.iterdir() if p.is_dir() and not p.is_symlink() and not p.name.startswith(".")
                      and p.name not in SKIP_DIRS)
    except OSError:
        return []


def _projects_in(root: Path) -> list[str]:
    """Folders that are a project themselves: the top level, else one level deeper (apps/web, services/api)."""
    for depth in (1, 2):
        found = []
        for top in _subdirs(root):
            for d in ([top] if depth == 1 else _subdirs(top)):
                try:
                    _guess(d)
                    found.append(d.relative_to(root).as_posix())
                except DetectError:
                    continue
        if found:
            return found
    return []


def find_root(root: Path) -> tuple[str, str]:
    """Monorepo / nested project: if the repo root isn't a project but exactly one
    folder is (top level, else one level deeper), use that folder. Returns (subdir, reason);
    ("", "") = repo root. Several candidates or none: a DetectError that names the «Papka» setting."""
    try:
        _guess(root)
        return "", ""
    except DetectError as e:
        root_err = e
    rd = render_service(root).get("rootDir", "").strip("/")
    if rd and valid_root_dir(rd) and (root / rd).is_dir():
        return rd, f"render.yaml: rootDir «{rd}/»"
    found = [f for f in _projects_in(root) if valid_root_dir(f)]
    if len(found) == 1:
        return found[0], f"loyiha «{found[0]}/» papkasida topildi"
    if len(found) > 1:
        raise DetectError(f"Repoda bir nechta loyiha bor: {', '.join(f + '/' for f in found)}. Har biri alohida servis: "
                          f"servis sozlamalarida «Papka»ni tanlang (masalan {found[0]}), qolganiga yangi servis qo'shing.")
    if not str(root_err).startswith("Loyiha turini aniqlab"):
        raise root_err  # the root has something specific to fix (compose, broken package.json)
    raise DetectError("Repo ildizida ham, ichki papkalarda ham loyiha topilmadi (requirements.txt, package.json, "
                      "Dockerfile yoki index.html yo'q). Loyiha chuqurroq papkada bo'lsa, servis sozlamalarida «Papka»ni "
                      "kiriting (masalan backend yoki apps/web); bo'lmasa Dockerfile qo'shing yoki turini qo'lda tanlang.")


def detect_site(root: Path, kind: str) -> tuple[bool | None, str]:
    """Does this app serve HTTP? Returns (answer, reason in Uzbek)."""
    if kind == "static":
        return True, "statik sayt (index.html)"
    if kind == "spa":
        return True, "frontend — build qilinib statik sayt sifatida ochiladi"
    if kind in SITE_REQUIRED:
        return True, "veb-framework — doim sayt"
    procs = procfile(root) if kind != "dockerfile" else {}
    if "web" in procs:
        return True, "Procfile'da web jarayoni bor"
    if procs:
        return False, f"Procfile'da faqat {', '.join(procs)} — sayt emas"
    if kind == "bot":
        code = _code(root, (".py",))
        hook = BOT_WEBHOOK_RE.search(code)
        if hook:
            return True, f"webhook server topildi ({hook.group(0).strip('(')}) — sayt sifatida ochiladi"
        if BOT_POLLING_RE.search(code):
            return False, "polling bot — Telegram'ga o'zi ulanadi, sayt kerak emas"
        return False, "bot — HTTP server topilmadi"
    if kind == "node":
        try:
            pkg = json.loads(_read(root / "package.json") or "{}")
        except ValueError:
            pkg = {}
        deps = {**pkg.get("dependencies", {}), **pkg.get("devDependencies", {})}
        web = next((d for d in NODE_WEB_DEPS if d in deps), None)
        if web:
            return True, f"veb-server topildi ({web})"
        if NODE_WEB_RE.search(_code(root, (".js", ".mjs", ".cjs", ".ts"))):
            return True, "kodda .listen() / createServer() bor"
        bot = next((d for d in NODE_BOT_DEPS if d in deps), None)
        if bot:
            return False, f"bot ({bot}) — sayt kerak emas"
        return None, ""
    if kind == "dockerfile":
        text = _read(root / "Dockerfile")
        m = re.search(r"^\s*EXPOSE\s+(\d+)", text, re.M | re.I)
        if m:
            return True, f"Dockerfile'da EXPOSE {m.group(1)}"
        # no EXPOSE, but the start command is a web server (uvicorn main:app --port ${PORT:-10000}, ...)
        start = "\n".join(re.findall(r"^\s*(?:CMD|ENTRYPOINT)\b(.*)$", text, re.M | re.I))
        web = DOCKER_WEB_RE.search(start)
        if web:
            return True, f"ishga tushirish buyrug'ida veb-server bor ({web.group(0).strip()})"
        return False, "Dockerfile'da EXPOSE ham, veb-server ham yo'q — fon jarayoni deb hisoblanadi"
    return None, ""


def _read(p: Path, limit: int = 200_000) -> str:
    try:
        return p.read_text(encoding="utf-8", errors="replace")[:limit]
    except OSError:
        return ""


def _requirements(root: Path) -> str:
    """Lower-cased dependency text from requirements*.txt / pyproject.toml."""
    parts = [_read(p) for p in sorted(root.glob("requirements*.txt"))]
    parts.append(_read(root / "pyproject.toml"))
    return "\n".join(parts).lower()


def _python_install(root: Path) -> str:
    if (root / "requirements.txt").is_file():
        return "pip install -r requirements.txt"
    if (root / "pyproject.toml").is_file():
        return "pip install ."
    raise DetectError("Python loyiha topildi, lekin requirements.txt yoki pyproject.toml yo'q.")


def _python_deps(root: Path) -> str:
    """What to COPY before installing: only requirements.txt lets Docker cache the install layer."""
    return "requirements.txt" if (root / "requirements.txt").is_file() else "."


def _find_wsgi(root: Path) -> str:
    """Django: <project>/wsgi.py → '<project>.wsgi'."""
    for p in sorted(root.glob("*/wsgi.py")) + sorted(root.glob("src/*/wsgi.py")):
        rel = p.relative_to(root).with_suffix("")
        parts = [x for x in rel.parts if x != "src"]
        mod = ".".join(parts)
        if MODULE_RE.match(mod):
            return mod
    raise DetectError("Django loyiha: <loyiha>/wsgi.py topilmadi.")


def _find_app_object(root: Path, ctor: str) -> str:
    """FastAPI/Flask: find 'name = FastAPI(' → 'module:name'."""
    rx = re.compile(rf"^([A-Za-z_][A-Za-z0-9_]*)\s*(?::[^=]+)?=\s*{ctor}\(", re.M)
    for cand in ("main.py", "app.py", "app/main.py", "src/main.py", "api/main.py", "server.py", "wsgi.py", "asgi.py"):
        p = root / cand
        m = rx.search(_read(p)) if p.is_file() else None
        if m:
            mod = cand[:-3].replace("/", ".")
            if MODULE_RE.match(mod):
                return f"{mod}:{m.group(1)}"
    raise DetectError(f"{ctor}() bilan yaratilgan ilova obyekti topilmadi (main.py / app.py / app/main.py).")


def _find_entry(root: Path) -> str:
    for cand in ENTRY_CANDIDATES:
        if (root / cand).is_file():
            return cand
    raise DetectError("Bot uchun kirish fayli topilmadi (bot.py, main.py, app.py yoki run.py).")


def detect(root: Path, forced: str | None = None, node: str = "", repo_root: Path | None = None) -> Detection:
    """`forced` lets the user override the guess (still validated); `node` is the chosen Node major
    ("" = from the project); `repo_root` is where render.yaml lives when root is a subfolder."""
    root = Path(root)
    kind = forced or _guess(root)
    if kind not in SUPPORTED:
        raise DetectError(f"Qo'llab-quvvatlanmaydigan tur: {kind}")
    d = _detect(root, kind, repo_root)
    d.site, d.site_reason = detect_site(root, kind)
    if kind in ("django", "fastapi", "flask", "bot"):
        d.vars["PY"] = python_version(root)
    d.commands = start_commands(root) if kind not in ("dockerfile", "spa") else {}
    if kind in ("node", "spa"):
        rs = _render_for(root, repo_root)
        d.vars["NODE"], d.node_why = node_version(root, node, repo_root)
        install, run, d.manager = node_install(root)
        scripts = _pkg(root).get("scripts") or {}
        build = rs.get("buildCommand") or (f"{run} build" if "build" in scripts else "true")
        if rs.get("buildCommand"):
            d.note = (d.note + "; " if d.note else "") + "render.yaml buildCommand"
        d.vars.update(INSTALL=install, BUILD=build, DEPS_COPY=node_deps_copy(root))
        if kind == "node":
            dev = set((_pkg(root).get("devDependencies") or {}))
            start = " ".join([str(scripts.get("start") or ""), *d.commands.values(), rs.get("startCommand", "")])
            # the start command runs a dev tool (ts-node, tsx, nodemon …): keep devDependencies
            keep_dev = d.manager != "npm" or any(re.search(rf"(^|[\s/]){re.escape(x)}\b", start) for x in dev)
            d.vars["PRUNE"] = "true" if keep_dev else "npm prune --omit=dev --no-audit --no-fund"
            if rs.get("startCommand") and not d.commands:
                d.commands = {"web": rs["startCommand"]}
    return d


def _detect(root: Path, kind: str, repo_root: Path | None = None) -> Detection:

    if kind == "dockerfile":
        if not (root / "Dockerfile").is_file():
            raise DetectError("Repoda Dockerfile yo'q.")
        return Detection("dockerfile", web=True, note="Repodagi Dockerfile ishlatiladi")
    if kind == "django":
        return Detection("django", web=True, vars={"INSTALL": _python_install(root), "WSGI": _find_wsgi(root), "DEPS": _python_deps(root)})
    if kind == "fastapi":
        return Detection("fastapi", web=True, vars={"INSTALL": _python_install(root), "ASGI": _find_app_object(root, "FastAPI"), "DEPS": _python_deps(root)})
    if kind == "flask":
        return Detection("flask", web=True, vars={"INSTALL": _python_install(root), "WSGI_APP": _find_app_object(root, "Flask"), "DEPS": _python_deps(root)})
    if kind == "bot":
        entry = _find_entry(root) if not start_commands(root) else "-"
        return Detection("bot", web=False, vars={"INSTALL": _python_install(root), "ENTRY": entry, "DEPS": _python_deps(root)})
    if kind == "node":
        scripts = _pkg(root).get("scripts") or {}
        if "start" not in scripts and not start_commands(root) and not _render_for(root, repo_root).get("startCommand"):
            if _is_spa(_pkg(root)):
                raise DetectError("Bu frontend (Vite/React) — serveri yo'q. Turini «Frontend (SPA)» qiling: "
                                  "build qilinib, statik sayt sifatida ochiladi.")
            raise DetectError('package.json\'da "start" skripti yo\'q (yoki Procfile qo\'shing).')
        return Detection("node", web=True)
    if kind == "spa":
        if not (root / "package.json").is_file():
            raise DetectError("Frontend uchun package.json topilmadi.")
        if "build" not in (_pkg(root).get("scripts") or {}):
            raise DetectError('package.json\'da "build" skripti yo\'q.')
        return Detection("spa", web=True, note="build → statik sayt (SPA)")
    # static
    for d in (".", "public", "dist", "build", "site", "docs"):
        if (root / d / "index.html").is_file():
            return Detection("static", web=True, vars={"STATIC_DIR": d})
    raise DetectError("Statik sayt uchun index.html topilmadi.")


def framework_of(root: Path) -> str | None:
    """What the code is written with, even inside a Dockerfile project — only for the panel's logo."""
    reqs = _requirements(root) + "\n" + _read(root / "Pipfile").lower()
    if (root / "manage.py").is_file() or "django" in reqs:
        return "django"
    if any(lib in reqs for lib in BOT_LIBS):
        return "bot"
    for lib in ("fastapi", "flask"):
        if lib in reqs:
            return lib
    pkg = _read(root / "package.json").lower()
    if pkg:
        for dep, fw in (('"next"', "next"), ('"nuxt"', "nuxt"), ('"@nestjs/core"', "nest"), ('"vue"', "vue"),
                        ('"svelte"', "svelte"), ('"react"', "react"), ('"telegraf"', "bot"), ('"grammy"', "bot")):
            if dep in pkg:
                return fw
        return "node"
    if reqs.strip() or (root / "pyproject.toml").is_file() or any(root.glob("*.py")):
        return "python"
    for f, fw in (("go.mod", "go"), ("Cargo.toml", "rust"), ("composer.json", "php"), ("Gemfile", "ruby"),
                  ("pom.xml", "java"), ("build.gradle", "java")):
        if (root / f).is_file():
            return fw
    if any((root / d / "index.html").is_file() for d in (".", "public", "dist", "build", "site", "docs")):
        return "static"
    return None


def _guess(root: Path) -> str:
    if (root / "Dockerfile").is_file():
        return "dockerfile"
    if any((root / n).is_file() for n in ("docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml")):
        raise DetectError("docker-compose loyihalar keyingi bosqichda qo'shiladi (xavfsizlik tekshiruvi bilan). "
                          "Hozircha Dockerfile qo'shing yoki turini qo'lda tanlang.")
    reqs = _requirements(root)
    if (root / "manage.py").is_file() and "django" in reqs:
        return "django"
    if any(lib in reqs for lib in BOT_LIBS):
        return "bot"
    if "fastapi" in reqs:
        return "fastapi"
    if "flask" in reqs:
        return "flask"
    if (root / "package.json").is_file():
        return "spa" if _is_spa(_pkg(root)) else "node"
    if any((root / d / "index.html").is_file() for d in (".", "public", "dist", "build", "site", "docs")):
        return "static"
    raise DetectError("Loyiha turini aniqlab bo'lmadi. Dockerfile qo'shing yoki turini qo'lda tanlang.")
