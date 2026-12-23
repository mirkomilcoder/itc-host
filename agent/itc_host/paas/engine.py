"""Deploy engine (runs as root, started by the helper as a systemd job).

    python3 -m itc_host deploy /var/lib/itc-host/apps/<app>/deploys/<id>/spec.json

Steps: clone → detect → Dockerfile → build → run new container → health
check → switch the Caddy route → stop the previous container. A failure at
any step leaves the previously running version untouched. A service with a
disk (volume) or a worker never runs twice at once: its old container stops
just before the new one starts and comes back if the new one fails. A site
whose Dockerfile says it is safe to overlap (LABEL itc-host.rolling="true")
keeps serving through the deploy even with a disk.

Layout (root:itc-host, so Guardian can read status/logs but not secrets):
    /var/lib/itc-host/apps/<app>/            0750
        env                                  0600 root  (secrets, --env-file)
        src/                                 0700 root  (git checkout)
        current.json                         0640       (running deploy)
        deploys/<id>/spec.json|status.json|log  0640
    /var/lib/itc-host/proxy/Caddyfile, routes.json
"""

from __future__ import annotations

import base64
import grp
import json
import os
import re
import shutil
import signal
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from .detect import (NODE_VERSIONS, PUBLIC_ENV_RE, SUPPORTED, DetectError, detect, find_root, framework_of, is_public,
                     valid_root_dir)

APPS = Path(os.environ.get("MK_APPS_DIR", "/var/lib/itc-host/apps"))
PROXY = Path(os.environ.get("MK_PROXY_DIR", "/var/lib/itc-host/proxy"))
TEMPLATES = Path(os.environ.get("MK_TEMPLATES", "/opt/itc-host/src/paas/templates"))

# Every service gets its own Docker network: services of different people can't reach each other.
# The proxy joins every service network; a database joins the networks of the services it is attached to.
EDGE_NETWORK = "itc-edge"           # the proxy's own network (publishes 127.0.0.1:8088)
LEGACY_NETWORK = "mirkomil"         # the one shared network before v3; `itc_host netsplit` empties it
PROXY_NAME = "itc-proxy"
LEGACY_PROXY_NAME = "mk-proxy"
LABEL = "itc-host"                  # docker label prefix: itc-host.app, itc-host.deploy, ...
LEGACY_LABEL = "mirkomil"           # containers and images made before v3
IMAGE_REPO = "itc-host/app-"
LEGACY_IMAGE_REPO = "mirkomil/app-"
PROXY_IMAGE = "caddy:2.10.2-alpine"
PROXY_BIND = "127.0.0.1:8088"  # public traffic arrives via Cloudflare Tunnel (M6), never a public port

APP_RE = re.compile(r"^[a-z][a-z0-9-]{1,30}[a-z0-9]$")
# public: https://github.com/owner/repo · private (deploy key): git@github.com:owner/repo.git
REPO_RE = re.compile(r"^(https://(github\.com|gitlab\.com|codeberg\.org)/|git@(github\.com|gitlab\.com|codeberg\.org):)"
                     r"[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}?(\.git)?$")
SSH_HOST_RE = re.compile(r"^git@([a-z.]+):")
# Pinned host keys (GitHub publishes these); other hosts are trusted on first use per app.
KNOWN_HOSTS = Path(os.environ.get("MK_KNOWN_HOSTS", "/opt/itc-host/src/paas/known_hosts"))
BRANCH_RE = re.compile(r"^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,100}$")
DEPLOY_RE = re.compile(r"^[0-9]{8}-[0-9]{6}-[a-f0-9]{4}$")
ENV_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
RESERVED_ENV = {"PORT"}
# health check path: "" = any HTTP answer on "/", else this path must answer 2xx/3xx
HEALTH_PATH_RE = re.compile(r"^/[A-Za-z0-9._~/-]{0,200}$")
# persistent disk: a Docker named volume (never a host path) mounted at this folder in the container
VOLUME_RE = re.compile(r"^/[A-Za-z0-9._-]{1,100}(/[A-Za-z0-9._-]{1,100}){0,5}$")
# a disk over these would hide or replace the system inside the container
NO_VOLUME_AT = ("/bin", "/boot", "/dev", "/etc", "/lib", "/lib32", "/lib64", "/libx32", "/proc", "/run", "/sbin",
                "/sys", "/usr", "/var/run")
SHA_RE = re.compile(r"^[0-9a-f]{40}$")


def valid_volume(path: str) -> bool:
    """A mount folder: absolute, no '..', not a system folder (or inside one)."""
    if not path:
        return True
    if not VOLUME_RE.match(path) or any(p in (".", "..") for p in path.split("/")[1:]):
        return False
    return not any(path == d or path.startswith(d + "/") for d in NO_VOLUME_AT)


def volume_name(app: str) -> str:
    """The service's disk. Disks made before v3 keep their old name (their data lives there)."""
    legacy = f"mk-vol-{app}"
    return legacy if quiet(["docker", "volume", "inspect", legacy]).returncode == 0 else f"itc-vol-{app}"


def app_network(app: str) -> str:
    return f"itc-net-{app}"


def ensure_network(name: str, app: str = "", internal: bool = False) -> None:
    if quiet(["docker", "network", "inspect", name]).returncode == 0:
        return
    argv = ["docker", "network", "create", "--label", f"{LABEL}.role=network"]
    if app:
        argv += ["--label", f"{LABEL}.app={app}"]
    if internal:
        argv.append("--internal")  # no way out to the internet or the host
    r = quiet([*argv, name])
    if r.returncode != 0 and "already exists" not in r.stderr:
        raise DeployError("tarmoq yaratilmadi: " + r.stderr.strip()[-200:])


def connect(network: str, container: str, alias: str = "") -> None:
    """Idempotent `docker network connect`."""
    argv = ["docker", "network", "connect"] + (["--alias", alias] if alias else []) + [network, container]
    r = quiet(argv)
    if r.returncode != 0 and "already exists" not in r.stderr and "already attached" not in r.stderr:
        raise DeployError(f"{container} → {network}: " + r.stderr.strip()[-200:])


def ensure_app_network(app: str) -> str:
    """The service's own network, with the proxy in it (so the proxy can reach the service and nobody else can)."""
    net = app_network(app)
    ensure_network(net, app)
    if quiet(["docker", "inspect", "-f", "{{.State.Status}}", PROXY_NAME]).returncode == 0:
        connect(net, PROXY_NAME)
    return net


def app_networks() -> list[str]:
    r = quiet(["docker", "network", "ls", "--filter", f"label={LABEL}.app", "--format", "{{.Name}}"])
    return sorted(n for n in r.stdout.split() if n.startswith("itc-net-"))


def app_images(app: str) -> list[str]:
    """repo:tag of every image built for the service, old (mirkomil/app-*) and new."""
    out = []
    for repo in (IMAGE_REPO, LEGACY_IMAGE_REPO):
        r = quiet(["docker", "image", "ls", f"{repo}{app}", "--format", "{{.Repository}}:{{.Tag}}"])
        out += [x for x in r.stdout.split() if x and not x.endswith(":<none>")]
    return out

# Hardening applied to every app container.
RUN_HARDENING = [
    "--security-opt", "no-new-privileges:true",
    "--cap-drop", "NET_RAW", "--cap-drop", "MKNOD", "--cap-drop", "AUDIT_WRITE",
    "--cap-drop", "SYS_CHROOT", "--cap-drop", "SETFCAP",
    "--pids-limit", "512",
    "--log-driver", "local", "--log-opt", "max-size=10m", "--log-opt", "max-file=3",
]
PROXY_BASIC = ["--security-opt", "no-new-privileges:true", "--log-driver", "local",
               "--log-opt", "max-size=10m", "--log-opt", "max-file=3"]
# The proxy needs to bind :80 inside its container and nothing else.
PROXY_HARDENING = [
    "--security-opt", "no-new-privileges:true", "--cap-drop", "ALL", "--cap-add", "NET_BIND_SERVICE",
    "--read-only", "--tmpfs", "/tmp", "--tmpfs", "/config", "--tmpfs", "/data",
    "--pids-limit", "256", "--memory", "256m",
    "--log-driver", "local", "--log-opt", "max-size=10m", "--log-opt", "max-file=3",
]


class DeployError(Exception):
    pass


class DeployCancelled(DeployError):
    """A user pressed «To'xtatish» (the helper sends SIGTERM to the job) — or the server is shutting down."""


# ---------------------------------------------------------------- validation

def validate_spec(s: dict[str, Any]) -> dict[str, Any]:
    """Everything that reaches argv or a file is checked here (helper calls it too)."""
    out = {
        "app": str(s.get("app", "")),
        "repo": str(s.get("repo", "")),
        "branch": str(s.get("branch", "main")),
        "type": s.get("type") or None,
        "port": int(s.get("port") or 0),
        "mem_mb": int(s.get("mem_mb") or 512),
        "cpus": float(s.get("cpus") or 1.0),
        "domain": str(s.get("domain", "")),
        "deploy_id": str(s.get("deploy_id", "")),
        "by": re.sub(r"[^a-z0-9_.-]", "", str(s.get("by", "?")))[:32] or "?",
        "image": s.get("image") or None,  # rollback: reuse an existing image
        # publish as a site: None = default for the type (see detect.is_public)
        "public": None if s.get("public") is None else bool(s.get("public")),
        # project folder inside the repo (monorepo); "" = repo root or found automatically
        "root_dir": str(s.get("root_dir") or "").strip().strip("/"),
        # build from the code edited in the panel (apps/<app>/src) instead of a fresh clone
        "local": bool(s.get("local")),
        # Node major to build with; "" = from the project (.nvmrc, engines.node, render.yaml)
        "node_version": str(s.get("node_version") or ""),
        # persistent disk mount folder ("" = none) and the path the health check asks ("" = any answer on /)
        "volume": str(s.get("volume") or "").strip().rstrip("/"),
        "health_path": str(s.get("health_path") or "").strip(),
    }
    if not valid_volume(out["volume"]):
        raise DeployError("disk papkasi noto'g'ri: masalan /data (tizim papkalari — /etc, /usr, /proc … — mumkin emas)")
    if out["health_path"] and not HEALTH_PATH_RE.match(out["health_path"]):
        raise DeployError("health yo'li noto'g'ri: masalan /health")
    if out["node_version"] and out["node_version"] not in tuple(str(v) for v in NODE_VERSIONS):
        raise DeployError("Node versiyasi: " + ", ".join(str(v) for v in NODE_VERSIONS))
    if not valid_root_dir(out["root_dir"]):
        raise DeployError("papka nomi noto'g'ri (masalan: bot yoki apps/web)")
    if not APP_RE.match(out["app"]):
        raise DeployError("ilova nomi: 3–32 belgi, kichik harf/raqam/chiziqcha, harf bilan boshlansin")
    if not out["image"] and not REPO_RE.match(out["repo"]):
        raise DeployError("repo: https://github.com/<egasi>/<repo> ko'rinishida bo'lsin")
    if not BRANCH_RE.match(out["branch"]):
        raise DeployError("branch nomi noto'g'ri")
    if out["type"] is not None and out["type"] not in SUPPORTED:
        raise DeployError("tur noto'g'ri")
    if not (0 <= out["port"] <= 65535):
        raise DeployError("port noto'g'ri")
    if not (64 <= out["mem_mb"] <= 16384):
        raise DeployError("RAM: 64–16384 MB")
    if not (0.1 <= out["cpus"] <= 16):
        raise DeployError("CPU: 0.1–16")
    if not DEPLOY_RE.match(out["deploy_id"]):
        raise DeployError("deploy id noto'g'ri")
    if out["image"] and not re.match(r"^(itc-host|mirkomil)/app-[a-z0-9-]+:[0-9]{8}-[0-9]{6}-[a-f0-9]{4}$", out["image"]):
        raise DeployError("image noto'g'ri")
    return out


def new_deploy_id() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S-") + os.urandom(2).hex()


# ---------------------------------------------------------------- files

def _itc_host_gid() -> int:
    try:
        return grp.getgrnam("itc-host").gr_gid
    except KeyError:
        return 0


def ensure_dir(p: Path, mode: int = 0o750) -> Path:
    p.mkdir(parents=True, exist_ok=True)
    os.chmod(p, mode)
    if os.geteuid() == 0:
        os.chown(p, 0, _itc_host_gid())
    return p


def write_shared(p: Path, text: str) -> None:
    """Group-readable by Guardian (root:itc-host 0640), atomic."""
    tmp = p.with_name(p.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.chmod(tmp, 0o640)
    if os.geteuid() == 0:
        os.chown(tmp, 0, _itc_host_gid())
    os.replace(tmp, p)


def app_dir(app: str) -> Path:
    return APPS / app


def write_env(app: str, env: dict[str, str]) -> None:
    lines = []
    for k, v in env.items():
        if not ENV_KEY_RE.match(k) or k in RESERVED_ENV:
            raise DeployError(f"env kaliti noto'g'ri: {k}")
        if "\n" in v or "\r" in v or len(v) > 8192:
            raise DeployError(f"env qiymati noto'g'ri: {k}")
        lines.append(f"{k}={v}")
    ensure_dir(app_dir(app))
    p = app_dir(app) / "env"
    tmp = p.with_name("env.tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + ("\n" if lines else ""))
    os.replace(tmp, p)


def read_env_keys(app: str) -> list[dict[str, Any]]:
    """Keys + value length only: secret values never leave this process."""
    p = app_dir(app) / "env"
    if not p.exists():
        return []
    out = []
    for line in p.read_text(encoding="utf-8").splitlines():
        k, _, v = line.partition("=")
        if k:
            out.append({"key": k, "length": len(v)})
    return out


def read_env(app: str) -> dict[str, str]:
    p = app_dir(app) / "env"
    if not p.exists():
        return {}
    return dict(l.split("=", 1) for l in p.read_text(encoding="utf-8").splitlines() if "=" in l)


# ---------------------------------------------------------------- git (public + deploy keys)

GIT_SAFE = ["-c", "core.hooksPath=/dev/null", "-c", "protocol.file.allow=never", "-c", "protocol.ext.allow=never"]


def private_dir(app: str) -> Path:
    """Root-only (0700): deploy key, per-app known_hosts. Guardian cannot read it."""
    p = app_dir(app) / "private"
    p.mkdir(parents=True, exist_ok=True)
    os.chmod(p, 0o700)
    return p


def deploy_key(app: str) -> str:
    """Create (once) an ed25519 deploy key for the app; return the PUBLIC key only."""
    key = private_dir(app) / "deploy_key"
    if not key.exists():
        r = quiet(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", f"itc-host-{app}", "-f", str(key)])
        if r.returncode != 0:
            raise DeployError("deploy kalit yaratib bo'lmadi: " + r.stderr.strip()[-200:])
        os.chmod(key, 0o600)
    return (key.with_suffix(".pub")).read_text().strip()


def git_env(app: str, repo: str) -> dict[str, str]:
    env = {"GIT_TERMINAL_PROMPT": "0", "GIT_ASKPASS": "/bin/false", "GIT_CONFIG_NOSYSTEM": "1"}
    m = SSH_HOST_RE.match(repo)
    if m:
        key = private_dir(app) / "deploy_key"
        if not key.exists():
            raise DeployError("bu private repo uchun avval deploy kalitini yarating va GitHub'ga qo'shing")
        host = m.group(1)
        app_kh = private_dir(app) / "known_hosts"
        # github.com: only the pinned key is accepted; others: trust on first use, then pinned per app
        strict = "yes" if host == "github.com" else "accept-new"
        env["GIT_SSH_COMMAND"] = (f"ssh -i {key} -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking={strict} "
                                  f"-o UserKnownHostsFile='{KNOWN_HOSTS} {app_kh}' -o ConnectTimeout=20")
    return env


def remote_head(app: str, repo: str, branch: str) -> str:
    """Latest commit SHA of the branch on the remote (for auto-deploy), without cloning."""
    r = subprocess.run(["git", *GIT_SAFE, "ls-remote", "--", repo, f"refs/heads/{branch}"],
                       capture_output=True, text=True, timeout=60, env={**os.environ, **git_env(app, repo)}, check=False)
    if r.returncode != 0:
        raise DeployError("repo'ga ulanib bo'lmadi: " + r.stderr.strip()[-200:])
    sha = r.stdout.split()[0] if r.stdout.split() else ""
    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise DeployError(f"branch topilmadi: {branch}")
    return sha


# ---------------------------------------------------------------- job log / status

class Job:
    def __init__(self, spec: dict[str, Any]):
        self.spec = spec
        self.dir = ensure_dir(app_dir(spec["app"]) / "deploys" / spec["deploy_id"])
        self.log_path = self.dir / "log"
        self.status: dict[str, Any] = {"id": spec["deploy_id"], "app": spec["app"], "by": spec["by"],
                                       "state": "running", "step": "start", "started": int(time.time()),
                                       "branch": spec.get("branch", ""), "rollback": bool(spec.get("image")),
                                       "local": bool(spec.get("local"))}
        # SIGTERM stops the deploy only until traffic moves to the new version (see deploy())
        self.cancellable = True
        write_shared(self.log_path, "")
        self.save()

    def save(self) -> None:
        write_shared(self.dir / "status.json", json.dumps(self.status))

    def step(self, name: str, title: str) -> None:
        self.status["step"] = name
        self.save()
        self.log(f"\n==> {title}")

    def log(self, text: str) -> None:
        with open(self.log_path, "a", encoding="utf-8") as f:
            f.write(text.rstrip("\n") + "\n")

    def finish(self, state: str, **extra: Any) -> None:
        self.status.update(state=state, finished=int(time.time()), **extra)
        self.save()


def with_commands(dockerfile: str, commands: dict[str, str], shell: str) -> str:
    """Replace the template's CMD with the Procfile's processes (web first) or start.sh.
    Several processes run side by side; if one stops, the container stops and Docker restarts it."""
    procs = [commands[k] for k in sorted(commands, key=lambda k: (k != "web", k))]
    if len(procs) == 1:
        script = f"exec {procs[0]}"
    elif shell == "bash":
        script = " & ".join(procs) + " & wait -n; exit 1"
    else:
        script = " & ".join(procs) + " & wait"
    body = re.sub(r"^CMD .*$\n?", "", dockerfile, flags=re.M).rstrip("\n")
    return body + "\n" + "CMD " + json.dumps([shell, "-c", script]) + "\n"


def refresh_checkout(job: Job, src: Path, repo: str, branch: str, env: dict[str, str]) -> bool:
    """A redeploy of the same repo: fetch only the new commit into the existing checkout instead of cloning the
    whole repo again (much faster for big repos). False = no usable checkout, so the caller clones afresh."""
    if src.is_symlink() or not (src / ".git").is_dir():
        return False
    origin = quiet(["git", "-C", str(src), "config", "--get", "remote.origin.url"]).stdout.strip()
    if origin != repo:
        return False
    out = sh(job, ["git", *GIT_SAFE, "-C", str(src), "fetch", "--depth", "1", "--no-tags", "--no-recurse-submodules",
                   "origin", f"+refs/heads/{branch}:refs/remotes/origin/{branch}"], timeout=600, env=env, check=False)
    if "fatal:" in out or "error:" in out:
        job.log("yangilab bo'lmadi, kod qaytadan to'liq yuklanadi")
        return False
    for argv in (["checkout", "-q", "-f", "-B", branch, f"origin/{branch}"], ["reset", "-q", "--hard", f"origin/{branch}"],
                 ["clean", "-q", "-ffdx"]):
        if quiet(["git", *GIT_SAFE, "-C", str(src), *argv]).returncode != 0:
            return False
    # keep the folder small: only the newest commit is needed
    quiet(["git", "-C", str(src), "reflog", "expire", "--expire=now", "--all"])
    quiet(["git", "-C", str(src), "gc", "-q", "--prune=now"], timeout=120)
    job.log("kod yangilandi (faqat yangi commit yuklandi)")
    return True


def clone_error(out: str, repo: str, branch: str) -> str:
    """Turn git's clone failure into advice the user can act on."""
    # GitHub answers 401 for both missing and private repos, so we can't tell them apart
    if "could not read Username" in out or "Repository not found" in out or "terminal prompts disabled" in out:
        ssh =SSH_HOST_RE.match(repo) is None and re.sub(r"^https://([^/]+)/(.+?)(\.git)?$", r"git@\1:\2.git", repo)
        return ("repo topilmadi yoki yopiq (private). Manzilni tekshiring (katta-kichik harf, '-' va '_' farqi muhim)."
                + (f" Yopiq bo'lsa: manzilni {ssh} ga o'zgartiring va loyihadagi «Deploy kaliti»ni GitHub → Settings → "
                   "Deploy keys'ga qo'shing." if ssh else ""))
    if "Permission denied (publickey)" in out:
        return "GitHub deploy kalitini qabul qilmadi: loyihadagi «Deploy kaliti»ni repo → Settings → Deploy keys'ga qo'shing."
    if "Remote branch" in out and "not found" in out:
        return f"'{branch}' branch'i repoda yo'q — sozlamalarda to'g'ri branch nomini kiriting (masalan main yoki master)."
    if "Could not resolve host" in out or "Failed to connect" in out:
        return "GitHub'ga ulanib bo'lmadi — server internetini tekshiring."
    return "kodni yuklab bo'lmadi (git clone) — logni ko'ring"


def sh(job: Job | None, argv: list[str], timeout: int = 600, env: dict[str, str] | None = None, check: bool = True) -> str:
    """Run argv (never a shell), streaming output into the job log."""
    if job:
        job.log("$ " + " ".join(argv))
    p = subprocess.Popen(argv, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                         env={**os.environ, **(env or {})})
    out_lines: list[str] = []
    deadline = time.monotonic() + timeout
    assert p.stdout is not None
    try:
        for line in p.stdout:
            out_lines.append(line)
            if job:
                job.log(line)
            if time.monotonic() > deadline:
                raise DeployError(f"vaqt tugadi ({timeout}s): {argv[0]}")
    except BaseException:  # timeout or a cancel: the child (git clone, docker build …) stops with us
        p.kill()
        p.wait()
        raise
    rc = p.wait()
    if check and rc != 0:
        raise DeployError(f"{argv[0]} {argv[1] if len(argv) > 1 else ''} xato bilan tugadi (kod {rc})")
    return "".join(out_lines)


def quiet(argv: list[str], timeout: int = 60) -> subprocess.CompletedProcess[str]:
    return subprocess.run(argv, capture_output=True, text=True, timeout=timeout, check=False)


# ---------------------------------------------------------------- proxy (Caddy)

def ensure_proxy() -> None:
    ensure_network(EDGE_NETWORK)
    ensure_dir(PROXY, 0o755)
    if not (PROXY / "Caddyfile").exists():
        write_caddyfile({})
    state = quiet(["docker", "inspect", "-f", "{{.State.Running}}", PROXY_NAME]).stdout.strip()
    if state != "true":
        err = ""
        # the locked-down proxy first; if this Docker/kernel refuses it, the plain one (sites stay up either way)
        for hardening in (PROXY_HARDENING, PROXY_BASIC):
            quiet(["docker", "rm", "-f", PROXY_NAME])
            r = quiet(["docker", "create", "--name", PROXY_NAME, "--network", EDGE_NETWORK, "--restart", "unless-stopped",
                       "-p", f"{PROXY_BIND}:80", "-v", f"{PROXY}:/etc/caddy:ro", *hardening,
                       "--label", f"{LABEL}.role=proxy", PROXY_IMAGE], timeout=300)
            if r.returncode != 0:
                err = r.stderr.strip()[-300:]
                continue
            for net in app_networks():
                connect(net, PROXY_NAME)
            quiet(["docker", "stop", "-t", "5", LEGACY_PROXY_NAME])  # frees 127.0.0.1:8088 (pre-v3 proxy)
            r = quiet(["docker", "start", PROXY_NAME], timeout=120)
            time.sleep(2)
            if r.returncode == 0 and quiet(["docker", "inspect", "-f", "{{.State.Running}}", PROXY_NAME]).stdout.strip() == "true":
                quiet(["docker", "rm", "-f", LEGACY_PROXY_NAME])
                return
            err = (r.stderr or quiet(["docker", "logs", "--tail", "5", PROXY_NAME]).stderr).strip()[-300:]
        quiet(["docker", "rm", "-f", PROXY_NAME])
        quiet(["docker", "start", LEGACY_PROXY_NAME])  # the old proxy (if any) serves the sites again
        raise DeployError("proxy (Caddy) ishga tushmadi: " + err)


def load_routes() -> dict[str, Any]:
    try:
        return json.loads((PROXY / "routes.json").read_text())
    except (OSError, ValueError):
        return {}


# Search engine ownership files (Google Search Console "HTML file" method): the panel serves them for the
# project, so its owner never has to add a file to the code. Only this exact name shape is ever served.
GOOGLE_FILE_RE = re.compile(r"^google[0-9a-f]{16}\.html$")
SEO_MAX_FILES = 5


def load_seo() -> dict[str, Any]:
    try:
        v = json.loads((PROXY / "seo.json").read_text())
        return v if isinstance(v, dict) else {}
    except (OSError, ValueError):
        return {}


def seo_files(app: str, seo: dict[str, Any] | None = None) -> list[str]:
    seo = load_seo() if seo is None else seo
    return [f for f in ((seo.get(app) or {}).get("google") or []) if isinstance(f, str) and GOOGLE_FILE_RE.match(f)]


# The project's main address: visitors who open any other of its addresses in a browser are sent there
# (301). Only top-level browser page loads move (GET/HEAD with Sec-Fetch-Mode: navigate): webhooks,
# payment callbacks, API calls and bots keep reaching the app on every address it has.
HOST_RE = re.compile(r"^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")


def load_primary() -> dict[str, str]:
    try:
        v = json.loads((PROXY / "primary.json").read_text())
        return {str(k): str(h) for k, h in v.items()} if isinstance(v, dict) else {}
    except (OSError, ValueError, AttributeError):
        return {}


def _write_primary(primary: dict[str, str]) -> None:
    ensure_dir(PROXY, 0o755)
    (PROXY / "primary.json").write_text(json.dumps(primary, indent=2), encoding="utf-8")


def primary_of(app: str, hosts: list[str], primary: dict[str, str] | None = None) -> str | None:
    """The main address while it is still one of the project's addresses (a removed domain stops counting)."""
    host = (load_primary() if primary is None else primary).get(app)
    return host if host and host in hosts and HOST_RE.match(host) else None


# Always HTTPS: a page opened over http:// moves to https:// (301). On for every project unless its owner
# turns it off. The visitor's scheme comes from Cloudflare's own Cf-Visitor header, so a request that is
# already https can never loop, and without Cloudflare (local network, no certificate) nothing changes.
# Only GET/HEAD move: a POST (webhook, payment callback) would lose its body on a redirect.


def load_https_off() -> set[str]:
    try:
        v = json.loads((PROXY / "https_off.json").read_text())
        return {str(a) for a in v} if isinstance(v, list) else set()
    except (OSError, ValueError):
        return set()


def _write_https_off(off: set[str]) -> None:
    ensure_dir(PROXY, 0o755)
    (PROXY / "https_off.json").write_text(json.dumps(sorted(off)), encoding="utf-8")


def render_caddyfile(
    routes: dict[str, Any], seo: dict[str, Any] | None = None, primary: dict[str, str] | None = None,
    https_off: set[str] | None = None,
) -> str:
    # cloudflared (the only way in from outside) reaches this router over the Docker bridge: trust the
    # X-Forwarded-Proto/-For it sends, so apps see "https" and the visitor's address, not Caddy's own "http"
    out = ["# Generated by ITC Host PaaS — do not edit", "{", "\tadmin localhost:2019", "\tauto_https off",
           "\tservers {", "\t\ttrusted_proxies static private_ranges", "\t}", "}", ""]
    for app, r in sorted(routes.items()):
        hosts = " ".join(f"http://{h}" for h in r["hosts"])
        out.append(f"{hosts} {{")
        if app not in (https_off or set()):
            out += ["\t@plain_http {", "\t\tmethod GET HEAD", '\t\theader Cf-Visitor `*"scheme":"http"*`',
                    "\t\tnot path /.well-known/*", "\t}", "\tredir @plain_http https://{host}{uri} 301"]
        for f in seo_files(app, seo or {}):
            out.append(f'\trespond /{f} "google-site-verification: {f}" 200')
        main = primary_of(app, r["hosts"], primary or {})
        if main and len(r["hosts"]) > 1:
            out += ["\t@other_page {", "\t\tmethod GET HEAD", "\t\theader Sec-Fetch-Mode navigate",
                    f"\t\tnot host {main}", "\t}", f"\tredir @other_page https://{main}{{uri}} 301"]
        out += [f"\treverse_proxy {r['upstream']}", "}", ""]
    out += [":80 {", '\trespond "ITC Host: bu manzilda ilova yo\'q" 404', "}", ""]
    return "\n".join(out)


def write_caddyfile(routes: dict[str, Any]) -> None:
    ensure_dir(PROXY, 0o755)
    (PROXY / "Caddyfile").write_text(render_caddyfile(routes, load_seo(), load_primary(), load_https_off()), encoding="utf-8")
    (PROXY / "routes.json").write_text(json.dumps(routes, indent=2), encoding="utf-8")


def _write_seo(seo: dict[str, Any]) -> None:
    ensure_dir(PROXY, 0o755)
    (PROXY / "seo.json").write_text(json.dumps(seo, indent=2), encoding="utf-8")


def set_seo_files(app: str, files: list[str]) -> list[str]:
    """Replace a project's verification files and reload Caddy; the old list comes back if Caddy says no."""
    clean = list(dict.fromkeys(str(f).strip() for f in files))
    if any(not GOOGLE_FILE_RE.match(f) for f in clean):
        raise DeployError("fayl nomi noto'g'ri: Google beradigan nom google + 16 belgi + .html bo'ladi")
    if len(clean) > SEO_MAX_FILES:
        raise DeployError(f"bitta loyiha uchun ko'pi bilan {SEO_MAX_FILES} ta tasdiqlash fayli")
    old = load_seo()
    seo = {k: v for k, v in old.items() if k != app}
    if clean:
        seo[app] = {"google": clean}
    _write_seo(seo)
    routes = load_routes()
    if app in routes:
        try:
            _apply_routes(routes)
        except DeployError:
            _write_seo(old)
            raise
    return clean


def set_primary(app: str, host: str | None) -> str | None:
    """Make one of the project's addresses its main one (None: no redirect) and reload Caddy; the old
    choice comes back if Caddy says no."""
    old = load_primary()
    new = {k: v for k, v in old.items() if k != app}
    if host:
        host = host.strip().lower()
        hosts = (load_routes().get(app) or {}).get("hosts") or []
        if not HOST_RE.match(host) or host not in hosts:
            raise DeployError("bu manzil loyihaning manzillari orasida yo'q")
        new[app] = host
    _write_primary(new)
    routes = load_routes()
    if app in routes:
        try:
            _apply_routes(routes)
        except DeployError:
            _write_primary(old)
            raise
    return new.get(app)


def set_https(app: str, enabled: bool) -> bool:
    """Always HTTPS on/off for a project and reload Caddy; the old choice comes back if Caddy says no."""
    old = load_https_off()
    _write_https_off(old - {app} if enabled else old | {app})
    routes = load_routes()
    if app in routes:
        try:
            _apply_routes(routes)
        except DeployError:
            _write_https_off(old)
            raise
    return enabled


def drop_https(app: str) -> None:
    """The project is gone: a new one with the same name starts with the default (on)."""
    off = load_https_off()
    if app in off:
        _write_https_off(off - {app})


def drop_primary(app: str) -> None:
    """The project is gone: forget its main address (no reload — its route goes in the same step)."""
    primary = load_primary()
    if app in primary:
        primary.pop(app)
        _write_primary(primary)


def drop_seo(app: str) -> None:
    """The project is gone: forget its files (no reload — its route goes in the same step)."""
    seo = load_seo()
    if app in seo:
        seo.pop(app)
        _write_seo(seo)


def set_route(app: str, hosts: list[str] | None, upstream: str | None) -> None:
    """Add/replace (or remove when hosts is None) a route and reload Caddy; roll back on failure."""
    routes = load_routes()
    if hosts is None:
        routes.pop(app, None)
    else:
        routes[app] = {"hosts": hosts, "upstream": upstream}
    _apply_routes(routes)


def rehost_routes(hosts_of: Callable[[str], list[str]]) -> None:
    """Hosting domain or a project's extra domains changed: every live project gets its new addresses."""
    routes = load_routes()
    new = {app: {**r, "hosts": hosts_of(app)} for app, r in routes.items()}
    if new != routes:
        _apply_routes(new)


def _apply_routes(routes: dict[str, Any]) -> None:
    old_file = (PROXY / "Caddyfile").read_text() if (PROXY / "Caddyfile").exists() else None
    old_routes = load_routes()
    write_caddyfile(routes)
    r = quiet(["docker", "exec", PROXY_NAME, "caddy", "reload", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"])
    if r.returncode != 0:
        if old_file is not None:
            (PROXY / "Caddyfile").write_text(old_file)
            (PROXY / "routes.json").write_text(json.dumps(old_routes, indent=2))
        raise DeployError("Caddy konfiguratsiyasi qabul qilinmadi: " + r.stderr.strip()[-300:])


# ---------------------------------------------------------------- containers

def _scheme() -> str:
    """https once the Cloudflare Tunnel is set up (Cloudflare terminates TLS), else http (local only)."""
    return "https" if Path("/var/lib/itc-host/tunnel/private/tunnel.env").exists() else "http"


def container_name(app: str, deploy_id: str) -> str:
    return f"itc-{app}-{deploy_id[-11:].replace('-', '')}"


def app_containers(app: str) -> list[str]:
    out: list[str] = []
    for label in (LABEL, LEGACY_LABEL):
        r = quiet(["docker", "ps", "-a", "--filter", f"label={label}.app={app}", "--format", "{{.Names}}"])
        out += [n for n in r.stdout.split() if n and n not in out]
    return out


# Typical app ports first; admin/TLS ports that base images also EXPOSE
# (e.g. caddy: 80, 443, 2019) must not win just by sorting first.
PREFERRED_PORTS = (8000, 8080, 3000, 5000, 80, 8888, 4000, 9000)
NOT_APP_PORTS = {443, 2019, 9229}


def pick_port(exposed: list[int]) -> int | None:
    for p in PREFERRED_PORTS:
        if p in exposed:
            return p
    rest = sorted(p for p in exposed if p not in NOT_APP_PORTS)
    return rest[0] if rest else None


def image_port(image: str) -> int | None:
    r = quiet(["docker", "image", "inspect", "-f", "{{json .Config.ExposedPorts}}", image])
    try:
        ports = json.loads(r.stdout or "null") or {}
    except ValueError:
        return None
    return pick_port([int(m.group(1)) for k in ports if (m := re.match(r"^(\d+)/tcp$", k))])


ROLLING_LABEL = "itc-host.rolling"   # LABEL in the project's Dockerfile: two copies may run side by side
ROLLING_MIN_MB = 700                 # free RAM needed to run the old and the new version together
ROLLING_HANDOVER_S = 15              # after the switch the old version finishes what it started


def is_rolling(kind: str, name: str) -> bool:
    """Does this image or container (kind) say that it may overlap with another version of itself?"""
    r = quiet(["docker", kind, "inspect", "-f", '{{index .Config.Labels "' + ROLLING_LABEL + '"}}', name])
    return r.returncode == 0 and r.stdout.strip().lower() == "true"


def free_mb() -> int | None:
    try:
        text = Path("/proc/meminfo").read_text()
    except OSError:
        return None
    m = re.search(r"^MemAvailable:\s+(\d+) kB", text, re.M)
    return int(m.group(1)) // 1024 if m else None


def git_vars(sha: str, branch: str, deploy_id: str) -> dict[str, str]:
    """What the running app may know about its own version (/health can show it). Railway's and Render's
    names too, so a project moved from there works unchanged."""
    out = {"ITC_DEPLOY_ID": deploy_id}
    if BRANCH_RE.match(branch or ""):
        out["GIT_BRANCH"] = branch
    if SHA_RE.match(sha or ""):
        out.update(GIT_COMMIT=sha, RAILWAY_GIT_COMMIT_SHA=sha, RENDER_GIT_COMMIT=sha)
    return out


# Django refuses a Host it was not told about (400, or a bare 500 when DEBUG is off), and a form POST from an
# origin it does not trust: the usual names projects read these from, filled in with the site's own addresses
DJANGO_HOST_VARS = ("DJANGO_ALLOWED_HOSTS", "ALLOWED_HOSTS")
DJANGO_ORIGIN_VARS = ("DJANGO_CSRF_TRUSTED_ORIGINS", "CSRF_TRUSTED_ORIGINS")


def host_vars(hosts: list[str], django: bool, scheme: str = "https") -> dict[str, str]:
    """A site's own addresses (comma-separated, its subdomain first), so it needs no variable that only repeats
    them. Render's and Railway's names too, which many settings files already read."""
    if not hosts:
        return {}
    out = {"ITC_HOSTS": ",".join(hosts), "ITC_PUBLIC_URL": f"{scheme}://{hosts[0]}",
           "RENDER_EXTERNAL_HOSTNAME": hosts[0], "RAILWAY_PUBLIC_DOMAIN": hosts[0]}
    if django:
        out.update(dict.fromkeys(DJANGO_HOST_VARS, ",".join(hosts)))
        out.update(dict.fromkeys(DJANGO_ORIGIN_VARS, ",".join(f"{scheme}://{h}" for h in hosts)))
    return out


def stale_hosts(own: dict[str, str], hosts: list[str]) -> list[str]:
    """The user's own ALLOWED_HOSTS-style variables that leave out the site's address (an old domain, say)."""
    if not hosts:
        return []
    out = []
    for k in DJANGO_HOST_VARS:
        items = [x.strip().lower() for x in re.split(r"[,\s]+", own.get(k, "")) if x.strip()]
        if k in own and not any(x == "*" or x == hosts[0] or (x.startswith(".") and hosts[0].endswith(x))
                                for x in items):
            out.append(k)
    return out


def prepare_volume(job: Job, app: str, image: str, path: str) -> None:
    """The service's disk: created once, kept across deploys and rollbacks; writable by the image's user."""
    vol = volume_name(app)
    if quiet(["docker", "volume", "inspect", vol]).returncode != 0:
        r = quiet(["docker", "volume", "create", "--label", f"itc-host.app={app}", "--label", "itc-host.role=volume", vol])
        if r.returncode != 0:
            raise DeployError("disk yaratib bo'lmadi: " + r.stderr.strip()[-200:])
        job.log(f"disk yaratildi: {vol}")
    workdir = quiet(["docker", "image", "inspect", "-f", "{{.Config.WorkingDir}}", image]).stdout.strip()
    if workdir and (workdir == path or workdir.startswith(path + "/")):
        raise DeployError(f"disk ({path}) kod papkasi ({workdir}) ustiga ulanmaydi — keyingi deploylarda yangi kod "
                          "ko'rinmay qoladi. Alohida papka tanlang, masalan /data")
    user = quiet(["docker", "image", "inspect", "-f", "{{.Config.User}}", image]).stdout.strip()
    if user in ("", "0", "root", "0:0", "root:root"):
        return
    # the user as numbers: asked inside the image as that user itself (no network, no capabilities)
    probe = ["docker", "run", "--rm", "--network", "none", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true",
             "--user", user, "--entrypoint", "id", image]
    uid, gid = quiet([*probe, "-u"]).stdout.strip(), quiet([*probe, "-g"]).stdout.strip()
    if not (uid.isdigit() and gid.isdigit()):
        m = re.fullmatch(r"(\d+)(?::(\d+))?", user)
        if not m:
            job.log(f"disk: «{user}» foydalanuvchisining raqamini aniqlab bo'lmadi — papka egasi o'zgartirilmadi")
            return
        uid, gid = m.group(1), m.group(2) or m.group(1)
    # only the top folder, with our own pinned image (never the app's binaries as root)
    r = quiet(["docker", "run", "--rm", "--network", "none", "--cap-drop", "ALL", "--cap-add", "CHOWN",
               "--security-opt", "no-new-privileges:true", "--user", "0", "--entrypoint", "chown",
               "--mount", f"type=volume,src={vol},dst=/v", PROXY_IMAGE, f"{uid}:{gid}", "/v"], timeout=120)
    if r.returncode != 0:
        job.log("disk: papka egasini o'zgartirib bo'lmadi: " + r.stderr.strip()[-200:])


def create_container(job: Job, spec: dict[str, Any], image: str, port: int, web: bool, git: dict[str, str],
                     hosts: list[str] | None = None) -> str:
    """Created, not started: the old container's SQLite files move in before the app opens them."""
    hosts = hosts or []
    name = container_name(spec["app"], spec["deploy_id"])
    quiet(["docker", "rm", "-f", name])
    net = ensure_app_network(spec["app"])
    argv = ["docker", "create", "--name", name, "--network", net, "--restart", "unless-stopped",
            "--memory", f"{spec['mem_mb']}m", "--memory-swap", f"{spec['mem_mb']}m", "--cpus", str(spec["cpus"]),
            "--label", f"itc-host.app={spec['app']}", "--label", f"itc-host.deploy={spec['deploy_id']}",
            *RUN_HARDENING]
    env_file = app_dir(spec["app"]) / "env"
    if env_file.exists():
        argv += ["--env-file", str(env_file)]
    own = read_env(spec["app"])
    for k, v in git.items():
        if k not in own:  # a variable the user set wins
            argv += ["-e", f"{k}={v}"]
    for k in stale_hosts(own, hosts):
        job.log(f"diqqat: {k} = «{own[k]}» — saytning manzili ({hosts[0]}) unda yo'q, Django so'rovlarni rad etadi "
                "(400/500). Bu o'zgaruvchini o'chiring (ITC-HOST o'zi to'g'ri qiymatni beradi) yoki manzilni qo'shing.")
    if web:
        argv += ["-e", f"PORT={port}"]
    if spec["volume"]:
        argv += ["--mount", f"type=volume,src={volume_name(spec['app'])},dst={spec['volume']}"]
    argv.append(image)
    sh(job, argv, timeout=120)
    return name


def healthy(job: Job, name: str, port: int, web: bool, path: str = "", wait_s: int = 60, host: str = "") -> bool:
    """Web: any HTTP answer on / — or, with a health path, a 2xx/3xx from it. Worker: still running after 15 s.
    With the site's address, asked the way a visitor's request arrives: an app that checks the Host header
    (Django's ALLOWED_HOSTS) answers the check as it answers its visitors."""
    url = f"http://{name}:{port}{path or '/'}"
    headers = ["--header", f"Host: {host}", "--header", f"X-Forwarded-Proto: {_scheme()}"] if host else []
    deadline = time.monotonic() + (wait_s if web else 15)
    last = ""
    while time.monotonic() < deadline:
        st = quiet(["docker", "inspect", "-f", "{{.State.Running}} {{.RestartCount}}", name]).stdout.split()
        if st and (st[0] != "true" or (len(st) > 1 and st[1] != "0")):
            job.log(f"konteyner to'xtadi yoki qayta ishga tushdi: {' '.join(st)}")
            return False
        if web:
            r = quiet(["docker", "exec", PROXY_NAME, "wget", "-q", "-S", "-O", "/dev/null", "-T", "3", *headers, url])
            codes = re.findall(r"HTTP/\d(?:\.\d)?\s+(\d{3})", r.stdout + r.stderr)
            if codes and (not path or int(codes[-1]) < 400):
                job.log(f"health: {url} javob berdi ({codes[-1]})")
                return True
            last = codes[-1] if codes else last
        time.sleep(2)
    if web:
        job.log(f"health: {wait_s}s ichida {url} " + (f"{last} qaytardi (2xx/3xx kutilgan)." if last else "HTTP javob bermadi.")
                + f"\n  Sayt 0.0.0.0 manzilida va PORT muhit o'zgaruvchisidagi portda ({port}) tinglashi kerak.\n"
                f"  Bu sayt bo'lmasa (masalan polling bot), loyiha sozlamalarida «Sayt sifatida ochish» → Yo'q.")
        return False
    job.log("health: bot 15 soniya barqaror ishladi")
    return True


KEEP_DEPLOYS = 30  # history (status + log) per app; the panel lists 20


def prune_images(app: str, keep: int = 3) -> None:
    """After a good deploy: the last `keep` images (rollback), the last KEEP_DEPLOYS deploy folders, and
    no build cache untouched for 3 days — recent layers stay, so the next build is still fast."""
    images = sorted((ref for ref in app_images(app) if DEPLOY_RE.match(ref.rsplit(":", 1)[-1])),
                    key=lambda ref: ref.rsplit(":", 1)[-1])
    for ref in images[:-keep]:
        quiet(["docker", "image", "rm", ref])
    d = app_dir(app) / "deploys"
    old = sorted(x.name for x in d.iterdir() if DEPLOY_RE.match(x.name) and not x.is_symlink())[:-KEEP_DEPLOYS]
    for name in old:
        shutil.rmtree(d / name, ignore_errors=True)
    quiet(["docker", "builder", "prune", "-f", "--filter", "until=72h"], timeout=300)


# ---------------------------------------------------------------- the deploy job

def cancel_reason(job: Job) -> str:
    """Who stopped it: the helper writes cancel.json before it signals the job; none = the server stopped it."""
    try:
        by = json.loads((job.dir / "cancel.json").read_text()).get("by") or ""
    except (OSError, ValueError):
        return "deploy tizim tomonidan to'xtatildi (1 soatlik vaqt chegarasi tugadi yoki server qayta ishga tushmoqda)"
    by = re.sub(r"[^A-Za-z0-9_.-]", "", str(by))[:40]
    return f"deploy to'xtatildi (@{by})" if by else "deploy to'xtatildi"


def deploy(spec_path: Path) -> int:
    spec = validate_spec(json.loads(Path(spec_path).read_text()))
    job = Job(spec)
    app, did = spec["app"], spec["deploy_id"]
    adir = app_dir(app)
    has_prev = (adir / "current.json").is_file()  # a first deploy has nothing to fall back to
    stopped_old: tuple[str, str] | None = None  # (old, new) while the old version is stopped for this deploy
    new_container: str | None = None  # created for this deploy, not serving traffic yet

    def on_term(_sig: int, _frame: Any) -> None:
        # Until the switch nothing has changed for users: stop here and undo. After it, finishing is safer.
        if job.cancellable:
            job.cancellable = False
            raise DeployCancelled(cancel_reason(job))
        job.log("to'xtatish so'rovi keldi, lekin trafik allaqachon yangi versiyada — deploy oxirigacha tugatiladi")

    signal.signal(signal.SIGTERM, on_term)
    try:
        image = spec["image"]
        commit = ""
        if image:
            job.step("rollback", f"Oldingi versiyaga qaytish: {image}")
            prev = json.loads((adir / "deploys" / image.split(":")[1] / "status.json").read_text())
            det_type, port = prev.get("type", "dockerfile"), int(prev.get("port") or 8000)
            fw = prev.get("framework")
            site_auto, site_reason = prev.get("site_auto"), prev.get("site_reason", "")
            web = is_public(det_type, spec["public"], site_auto)
            commit = prev.get("commit", "")
            if prev.get("commit_sha"):
                job.status["commit_sha"] = prev["commit_sha"]
        else:
            src = adir / "src"
            if spec["local"]:
                job.step("clone", "Paneldagi tahrirlangan koddan (GitHub'dan yuklanmaydi)")
                if not (src / ".git").is_dir() or src.is_symlink():
                    raise DeployError("tahrirlangan kod topilmadi — GitHub'dan oddiy deploy qiling")
                base = quiet(["git", "-C", str(src), "log", "-1", "--format=%h"]).stdout.strip()[:12]
                commit = f"{base} + paneldagi tahrirlar"
                job.status["base_sha"] = quiet(["git", "-C", str(src), "rev-parse", "HEAD"]).stdout.strip()[:40]
            else:
                job.step("clone", f"Kod yuklanmoqda: {spec['repo']} ({spec['branch']})")
                (adir / "local-edits").unlink(missing_ok=True)
                genv = git_env(app, spec["repo"])
                if not refresh_checkout(job, src, spec["repo"], spec["branch"], genv):
                    shutil.rmtree(src, ignore_errors=True)
                    out = sh(job, ["git", *GIT_SAFE, "clone", "--depth", "1", "--single-branch", "--branch", spec["branch"],
                                   "--no-recurse-submodules", "--", spec["repo"], str(src)], timeout=600, env=genv, check=False)
                    if not (src / ".git").is_dir():
                        raise DeployError(clone_error(out, spec["repo"], spec["branch"]))
                os.chmod(src, 0o700)
                commit = quiet(["git", "-C", str(src), "log", "-1", "--format=%h %s"]).stdout.strip()[:200]
                job.status["commit_sha"] = quiet(["git", "-C", str(src), "rev-parse", "HEAD"]).stdout.strip()[:40]
            job.log(f"commit: {commit}")

            job.step("detect", "Loyiha turi aniqlanmoqda")
            rd = spec["root_dir"]
            if not rd:
                try:
                    rd, why = find_root(src)
                except DetectError as e:
                    raise DeployError(str(e))
                if why:
                    job.log(why)
            ctx = (src / rd).resolve() if rd else src
            if not ctx.is_dir() or not ctx.is_relative_to(src.resolve()):
                raise DeployError(f"«{rd}» papkasi repoda yo'q")
            job.status["root_dir"] = rd
            try:
                d = detect(ctx, spec["type"], node=spec["node_version"], repo_root=src)
            except DetectError as e:
                raise DeployError(str(e) + ("" if rd else " (loyiha ichki papkada bo'lsa, sozlamalarda «Papka»ni kiriting)"))
            det_type, site_auto, site_reason = d.type, d.site, d.site_reason
            try:
                fw = framework_of(ctx)
            except OSError:
                fw = None
            web = is_public(d.type, spec["public"], site_auto)
            job.log(f"tur: {d.type}" + (f" ({d.note})" if d.note else ""))
        how = ("siz tanlagansiz" if spec["public"] is not None and det_type not in ("django", "fastapi", "flask", "static")
               else site_reason or "turiga qarab")
        job.log("sayt: " + (f"ha — {app}.{spec['domain']}" if web else "yo'q — ichki ishlaydi, tashqaridan ochilmaydi")
                + f" ({how})")
        if not image:
            # frontends bake VITE_* / NEXT_PUBLIC_* … in at build time: those (public by design) go to docker build
            public_env = {k: v for k, v in read_env(app).items() if PUBLIC_ENV_RE.match(k)}
            if not (ctx / ".dockerignore").exists():
                shutil.copy(TEMPLATES / "dockerignore", ctx / ".dockerignore")
            dockerfile = ctx / "Dockerfile"
            if d.type != "dockerfile":
                text = (TEMPLATES / f"{d.type}.Dockerfile").read_text()
                for k, v in d.vars.items():
                    text = text.replace("{{" + k + "}}", v)
                if d.commands:
                    text = with_commands(text, d.commands, "sh" if d.type == "node" else "bash")
                    job.log("ishga tushirish: " + " | ".join(f"{k}: {v}" for k, v in d.commands.items()))
                text = text.replace("{{BUILD_ARGS}}", "\n".join(f"ARG {k}" for k in sorted(public_env)))
                if "{{GUNICORN_CONF}}" in text:  # shipped as base64: no quoting games inside the Dockerfile
                    text = text.replace("{{GUNICORN_CONF}}", base64.b64encode((TEMPLATES / "gunicorn_conf.py").read_bytes()).decode())
                if "PY" in d.vars:
                    job.log(f"python: {d.vars['PY']}")
                if "NODE" in d.vars:
                    job.log(f"node: {d.vars['NODE']} ({d.node_why}) · paketlar: {d.manager}")
                    if d.vars.get("BUILD", "true") != "true":
                        job.log(f"build: {d.vars['BUILD']}")
                if public_env:
                    job.log("build vaqtidagi o'zgaruvchilar: " + ", ".join(sorted(public_env)))
                dockerfile = job.dir / "Dockerfile"
                dockerfile.write_text(text)

            job.step("build", "Docker obraz yig'ilmoqda (bir necha daqiqa olishi mumkin)")
            image = f"itc-host/app-{app}:{did}"
            build_args = [x for k, v in sorted(public_env.items()) for x in ("--build-arg", f"{k}={v}")]
            sha = job.status.get("commit_sha") or job.status.get("base_sha") or ""
            if SHA_RE.match(sha):  # a Dockerfile with `ARG GIT_COMMIT` can bake the version in
                build_args += ["--build-arg", f"GIT_COMMIT={sha}"]
            sh(job, ["docker", "build", "-t", image, "-f", str(dockerfile), *build_args,
                     "--label", f"itc-host.app={app}", "--label", f"itc-host.deploy={did}", str(ctx)],
               timeout=1800, env={"DOCKER_BUILDKIT": "1"})
            # our templates always listen on 8000; a repo's own Dockerfile: its EXPOSEd port
            port = spec["port"] or (8000 if d.type != "dockerfile" else image_port(image)) or 8000

        job.status.update(type=det_type, framework=fw, web=web, port=port, commit=commit, image=image,
                          site_auto=site_auto, site_reason=site_reason)
        job.save()

        job.step("proxy", "Ichki router (Caddy) tekshirilmoqda")
        ensure_proxy()

        job.step("start", "Yangi versiya ishga tushirilmoqda")
        if spec["volume"]:
            prepare_volume(job, app, image, spec["volume"])
            job.log(f"disk: {volume_name(app)} → {spec['volume']} (deploylar orasida saqlanadi)")
        sha = job.status.get("commit_sha") or job.status.get("base_sha") or ""
        hosts: list[str] = []
        if web and spec["domain"]:
            from ..cloudflare import app_hosts
            hosts = app_hosts(app, spec["domain"])
        django = "django" in (det_type, fw)
        platform = {**git_vars(sha, spec["branch"], did), **host_vars(hosts, django, _scheme())}
        can_roll = web and is_rolling("image", image)
        if can_roll:
            platform["ITC_ROLLING"] = "1"  # the app may take its time to stop: its successor already serves
        if hosts:
            mine = set(read_env(app))
            given = [k for k in host_vars(hosts, django) if k not in mine]
            if given:
                job.log(f"sayt manzillari ({', '.join(hosts)}) ilovaga berildi: " + ", ".join(given)
                        + " — o'zingiz shu nomli o'zgaruvchi qo'ysangiz, sizniki ishlatiladi")
        name = create_container(job, spec, image, port, web, platform, hosts)
        new_container = name
        from . import sqlite
        old = sqlite.live_container(app)
        if old and old != name:
            try:
                sqlite.carry(job.log, old, name, skip=spec["volume"])
            except (OSError, subprocess.SubprocessError) as e:
                job.log(f"SQLite fayllarini ko'chirib bo'lmadi: {e}")
        # A disk (Telegram sessions, uploads …) or a worker must never run twice at once: two copies would
        # write the same files or answer the same messages. The old one stops first and comes back on failure.
        # A site without a disk keeps serving until the new version passes its health check.
        # So does a site with a disk when both versions declare that they may overlap (ROLLING_LABEL).
        stop_first = bool(old and old != name and (spec["volume"] or not web))
        rolling = False
        if old and stop_first and can_roll and is_rolling("container", old):
            free = free_mb()
            if free is not None and free < ROLLING_MIN_MB:
                job.log(f"uzilishsiz yangilash uchun xotira yetmaydi ({free} MB bo'sh, {ROLLING_MIN_MB} MB kerak)")
            else:
                rolling, stop_first = True, False
                job.log("uzilishsiz yangilash: eski versiya yangisi tayyor bo'lguncha ishlab turadi")
        if stop_first:
            job.log(f"eski versiya to'xtatilmoqda ({'disk bitta konteynerda ishlaydi' if spec['volume'] else 'worker ikki nusxada ishlamaydi'})")
            stopped_old = (old, name)  # set first: a cancel during the stop still brings the old one back
            quiet(["docker", "stop", "-t", "20", old], timeout=60)
        sh(job, ["docker", "start", name], timeout=120)

        job.step("health", "Sog'liq tekshiruvi")
        if not healthy(job, name, port, web, spec["health_path"], wait_s=120 if spec["health_path"] else 60,
                       host=hosts[0] if hosts else ""):
            r = quiet(["docker", "logs", "--tail", "40", name])
            logs = r.stdout + r.stderr
            job.log("--- konteyner loglari ---\n" + logs)
            quiet(["docker", "rm", "-f", name])
            new_container = None
            raise DeployError(
                "yangi versiya sog'liq tekshiruvidan o'tmadi — eski versiya ishlashda davom etadi" if has_prev else
                "ilova ishga tushmadi (bu birinchi deploy — qaytadigan avvalgi versiya yo'q). Yuqoridagi konteyner "
                "loglarida sababini ko'ring: ko'pincha port (ilova 0.0.0.0:$PORT da tinglashi kerak), "
                "yetishmayotgan paket yoki .env o'zgaruvchisi")

        job.cancellable = False  # from here on the deploy always finishes (no half-switched routes)
        job.step("switch", "Trafik yangi versiyaga o'tkazilmoqda")
        if hosts:
            set_route(app, hosts, f"{name}:{port}")
        elif app in load_routes():
            set_route(app, None, None)  # no longer a site: unpublish
        stopped_old = None  # traffic is on the new version: no way back from here
        new_container = None
        rest = [c for c in app_containers(app) if c != name]
        if old in rest and not stop_first:
            # requests already on their way to the old version finish there; a rolling app also hands its
            # bots and background work over to the new version and finishes the answers it has started
            time.sleep(ROLLING_HANDOVER_S if rolling else 2)
            quiet(["docker", "stop", "-t", "35" if rolling else "15", old], timeout=60)
        for c in rest:
            quiet(["docker", "rm", "-f", c])
        write_shared(adir / "current.json", json.dumps({"deploy_id": did, "container": name, "image": image,
                                                        "port": port, "web": web, "type": det_type, "framework": fw,
                                                        "volume": spec["volume"], "commit_sha": sha}))
        prune_images(app)
        if spec["domain"]:
            from ..helper import sync_tunnel_quietly
            tun = sync_tunnel_quietly()
            if tun != "off":
                job.log(f"Cloudflare Tunnel (DNS + marshrut): {tun}")
        job.finish("success", url=f"{_scheme()}://{app}.{spec['domain']}" if web and spec["domain"] else "")
        job.log("\n✓ Deploy muvaffaqiyatli tugadi")
        return 0
    except Exception as e:  # report every failure in the job status
        job.cancellable = False  # a second SIGTERM must not interrupt the clean-up below
        if stopped_old:  # the old version was stopped for this deploy: it runs again, the new one goes
            quiet(["docker", "rm", "-f", stopped_old[1]], timeout=60)
            back = quiet(["docker", "start", stopped_old[0]], timeout=60).returncode == 0
            job.log("eski versiya qayta ishga tushirildi" if back else "eski versiyani qayta ishga tushirib bo'lmadi!")
        elif new_container:  # created (maybe started) but never served traffic
            quiet(["docker", "rm", "-f", new_container], timeout=60)
        if isinstance(e, DeployCancelled):
            job.log(f"\n■ {str(e)[:1].upper()}{str(e)[1:]}" + (" — eski versiya ishlashda davom etadi" if has_prev else ""))
            job.finish("cancelled", error=str(e)[:500])
            return 1
        job.log(f"\n✗ Xato: {e}")
        if not has_prev and not str(e).startswith("ilova ishga tushmadi"):
            job.log("Bu loyihaning birinchi deployi edi — hali ishlab turgan versiya yo'q. Xatoni tuzatib, qayta Deploy bosing.")
        job.finish("failed", error=str(e)[:500])
        return 1
