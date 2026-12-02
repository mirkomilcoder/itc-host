"""Watch paths: a push deploys a service only when it touches that service's files.

Two services from one repo (a backend in backend/, a worker in worker/) both
follow `main`; without watch paths every push rebuilds both. Patterns are
gitignore-like, one per line:

    backend/          everything under backend/
    worker/**         the same
    *.py              any .py file, in any folder
    !docs/**          …except these

A file counts when the last pattern it matches is not a "!" one. No patterns =
every push deploys (the old behaviour). Pure functions — the git diff itself
is a helper verb.
"""

from __future__ import annotations

import fnmatch
import re

MAX_PATTERNS = 20
PATTERN_RE = re.compile(r"^!?[A-Za-z0-9._*?\[\]{}/-]{1,200}$")


def parse(text: str | list[str]) -> list[str]:
    """Patterns from the setting (newline/comma separated text or a list); invalid ones raise ValueError."""
    items = text if isinstance(text, list) else re.split(r"[\n,]", str(text or ""))
    out = []
    for raw in items:
        p = str(raw).strip()
        if not p or p.startswith("#"):
            continue
        if not PATTERN_RE.match(p) or ".." in p.split("/"):
            raise ValueError(p)
        out.append(p)
    if len(out) > MAX_PATTERNS:
        raise ValueError(f"{MAX_PATTERNS} tadan ko'p")
    return out


def _hit(pattern: str, path: str) -> bool:
    pat = pattern.lstrip("/")
    if pat.endswith("/"):
        return path.startswith(pat)
    if pat.endswith("/**"):
        return path.startswith(pat[:-2])
    if "/" not in pat:  # a bare name or glob: a file or folder of that name anywhere
        return any(fnmatch.fnmatchcase(part, pat) for part in path.split("/"))
    if any(c in pat for c in "*?["):
        return fnmatch.fnmatchcase(path, pat)
    return path == pat or path.startswith(pat + "/")  # a plain folder or file


def matches(patterns: list[str], path: str) -> bool:
    """The last pattern that matches decides (gitignore-like)."""
    hit = False
    for p in patterns:
        neg = p.startswith("!")
        if _hit(p[1:] if neg else p, path):
            hit = not neg
    return hit


def should_deploy(patterns: list[str], changed: list[str]) -> bool:
    return not patterns or any(matches(patterns, f) for f in changed)
