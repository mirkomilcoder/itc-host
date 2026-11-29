"""Small, dependency-free security helpers (unit-tested in tests/agent/test_gateway.py)."""

from __future__ import annotations

import base64
import hashlib
import hmac
import os
import secrets
import time
from pathlib import Path


class RateLimiter:
    """At most `limit` hits per `window` seconds per key (sliding log)."""

    def __init__(self, limit: int, window: float, now=time.monotonic):
        self.limit, self.window, self.now = limit, window, now
        self.hits: dict[str, list[float]] = {}

    def allow(self, key: str) -> bool:
        t = self.now()
        log = [x for x in self.hits.get(key, []) if t - x < self.window]
        if len(log) >= self.limit:
            self.hits[key] = log
            return False
        log.append(t)
        self.hits[key] = log
        if len(self.hits) > 10_000:  # don't grow forever under a flood of addresses
            self.hits = {k: v for k, v in self.hits.items() if v and t - v[-1] < self.window}
        return True


class OAuthStates:
    """One-time OAuth `state` values with their PKCE verifier, valid for `ttl` seconds."""

    def __init__(self, ttl: float = 600, cap: int = 200, now=time.monotonic):
        self.ttl, self.cap, self.now = ttl, cap, now
        self.items: dict[str, tuple[str, float, dict]] = {}

    def new(self, meta: dict | None = None) -> tuple[str, str, str]:
        t = self.now()
        self.items = {k: v for k, v in self.items.items() if t - v[1] < self.ttl}
        if len(self.items) >= self.cap:
            oldest = min(self.items, key=lambda k: self.items[k][1])
            del self.items[oldest]
        state = secrets.token_urlsafe(32)
        verifier = secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        self.items[state] = (verifier, t, dict(meta or {}))
        return state, verifier, challenge

    def take(self, state: str | None) -> str | None:
        """Return the verifier and forget the state (single use)."""
        got = self.take_meta(state)
        return got[0] if got else None

    def take_meta(self, state: str | None) -> tuple[str, dict] | None:
        """(verifier, meta) once; None if unknown or expired."""
        if not state:
            return None
        for key in list(self.items):
            if hmac.compare_digest(key, state):
                verifier, born, meta = self.items.pop(key)
                return (verifier, meta) if self.now() - born < self.ttl else None
        return None


def safe_equal(a: str | None, b: str | None) -> bool:
    return bool(a) and bool(b) and hmac.compare_digest(str(a), str(b))


def resolve_inside(roots: tuple[Path, ...], raw: str) -> Path | None:
    """Resolve `raw` (absolute) and return it only if it stays inside one of `roots`.

    Symlinks are resolved first, so a link pointing outside the roots is refused.
    """
    if not raw or "\x00" in raw or not raw.startswith("/"):
        return None
    try:
        p = Path(os.path.realpath(raw))
    except (OSError, ValueError):
        return None
    for root in roots:
        r = Path(os.path.realpath(root))
        if p == r or r in p.parents:
            return p
    return None
