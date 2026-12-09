"""Gateway settings from /etc/itc-host/gateway.env (root:<admin> 0640)."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

ENV_FILE = Path(os.environ.get("ITC_GATEWAY_ENV", "/etc/itc-host/gateway.env"))
_LINE = re.compile(r'^([A-Z][A-Z0-9_]*)="?(.*?)"?$')


def read_env_file(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return out
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        m = _LINE.match(line)
        if m:
            out[m.group(1)] = m.group(2)
    return out


def _ids(value: str) -> frozenset[int]:
    return frozenset(int(x) for x in re.split(r"[,\s]+", value.strip()) if x.isdigit())


@dataclass(frozen=True)
class Config:
    public_url: str
    listen_host: str = "0.0.0.0"
    listen_port: int = 8443
    tls_cert: str = ""
    tls_key: str = ""
    github_client_id: str = ""
    github_client_secret: str = ""
    allowed_ids: frozenset[int] = frozenset()
    telegram_url: str = ""
    web_root: Path = Path("/usr/share/itc-host/web")
    state_dir: Path = Path("/var/lib/itc-gateway")
    fs_roots: tuple[Path, ...] = field(default_factory=tuple)
    agent_socket: str = "/run/itc-host/api.sock"
    # local socket for the `itc` command in developers' terminals (identity from the kernel, not a cookie)
    dev_socket: str = "/run/itc-gateway/dev.sock"
    idle_timeout: int = 2 * 3600
    max_age: int = 12 * 3600

    @property
    def origin(self) -> str:
        u = urlsplit(self.public_url)
        return f"{u.scheme}://{u.netloc}"

    @property
    def redirect_uri(self) -> str:
        return self.origin + "/auth/github/callback"

    @property
    def oauth_ready(self) -> bool:
        return bool(self.github_client_id and self.github_client_secret and self.allowed_ids)


def load(path: Path = ENV_FILE) -> Config:
    env = read_env_file(path)
    listen = env.get("ITC_LISTEN", "0.0.0.0:8443")
    host, _, port = listen.rpartition(":")
    home = Path.home()
    roots = env.get("ITC_FS_ROOTS", f"{home}:/opt:/srv")
    return Config(
        public_url=env.get("ITC_PUBLIC_URL", "https://localhost:8443").rstrip("/"),
        listen_host=host or "0.0.0.0",
        listen_port=int(port or 8443),
        tls_cert=env.get("ITC_TLS_CERT", ""),
        tls_key=env.get("ITC_TLS_KEY", ""),
        github_client_id=env.get("GITHUB_CLIENT_ID", ""),
        github_client_secret=env.get("GITHUB_CLIENT_SECRET", ""),
        allowed_ids=_ids(env.get("ITC_ALLOWED_GITHUB_IDS", "")),
        telegram_url=env.get("ITC_TELEGRAM_URL", ""),
        web_root=Path(env.get("ITC_WEB_ROOT", "/usr/share/itc-host/web")),
        state_dir=Path(env.get("ITC_STATE", "/var/lib/itc-gateway")),
        fs_roots=tuple(Path(p) for p in roots.split(":") if p),
        dev_socket=env.get("ITC_DEV_SOCKET", "/run/itc-gateway/dev.sock"),
    )
