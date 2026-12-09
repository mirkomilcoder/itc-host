"""Which hostnames this gateway answers to, and what each one serves.

  - the Tailscale name (ITC_PUBLIC_URL): the full panel, never public;
  - public domains the super admin chose (Cloudflare Tunnel): "panel" (admins and developers),
    "admin" (super admins only) or "developer" (developers only).

Any other Host is refused, so a request can never pick its own origin. The list
comes from the agent (/v1/tunnel/sites) and is cached on disk, so a restart does
not depend on the agent being up.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

HOST_RE = re.compile(r"^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")
PAGES = ("panel", "admin", "developer")
LOGIN_PAGES = ("panel", "admin")


@dataclass(frozen=True)
class Site:
    origin: str   # https://host[:port] — what the browser's Origin header must be
    page: str     # "panel" | "admin" | "developer"
    public: bool  # reached through Cloudflare (internet), not Tailscale


class Sites:
    def __init__(self, own_origin: str, cache: Path | None = None):
        self.own = own_origin
        self.own_host = urlsplit(own_origin).netloc.lower()
        self.cache = cache
        self.hosts: dict[str, str] = {}
        self.login_host = ""
        if cache:
            try:
                self.apply(json.loads(cache.read_text()), save=False)
            except (OSError, ValueError):
                pass

    def apply(self, doc: dict, save: bool = True) -> None:
        hosts = {}
        for s in (doc or {}).get("sites") or []:
            h, p = str(s.get("host", "")).lower(), str(s.get("page", ""))
            if HOST_RE.match(h) and p in PAGES and h != self.own_host:
                hosts[h] = p
        login = str((doc or {}).get("login_host") or "").lower()
        self.hosts, self.login_host = hosts, login if hosts.get(login) in LOGIN_PAGES else ""
        if save and self.cache:
            try:
                self.cache.write_text(json.dumps({"sites": [{"host": h, "page": p} for h, p in hosts.items()],
                                                  "login_host": self.login_host}))
            except OSError:
                pass

    def of(self, host_header: str) -> Site | None:
        h = (host_header or "").lower()
        # loopback = the server itself (health checks); cloudflared always sends the public name instead
        if h == self.own_host or h.rsplit(":", 1)[0] in ("127.0.0.1", "localhost", "[::1]"):
            return Site(self.own, "panel", False)
        if h in self.hosts:
            return Site("https://" + h, self.hosts[h], True)
        return None

    def page_of_origin(self, origin: str) -> str | None:
        if origin == self.own:
            return "panel"
        u = urlsplit(origin)
        return self.hosts.get(u.netloc) if u.scheme == "https" and not u.port else None

    def origin_for(self, role: str) -> str:
        """Where this role's own panel is: a public domain that serves it, else the Tailscale name."""
        fits = ("admin", "panel") if role == "admin" else ("developer", "panel")
        for want in fits:
            for h, p in self.hosts.items():
                if p == want:
                    return "https://" + h
        return self.own

    @property
    def login_origin(self) -> str:
        """Where GitHub sends users back: one OAuth App serves every domain (the others hand off)."""
        return "https://" + self.login_host if self.login_host else self.own
