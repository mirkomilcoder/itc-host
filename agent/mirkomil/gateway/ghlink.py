"""GitHub connections: a user's own `repo`-scoped token, kept on the server (0600) and never sent to the browser.

Separate from login, which only asks for `read:user`: connecting is opt-in, from the profile or the new-service page,
and lets the panel list the user's repositories (private ones too) and add a read-only deploy key for them.
"""

from __future__ import annotations

import json
import os
import time
from pathlib import Path


class GitHubLinks:
    def __init__(self, path: Path):
        self.path = path
        try:
            self.data: dict[str, dict] = json.loads(path.read_text())
        except (OSError, ValueError):
            self.data = {}

    def _save(self) -> None:
        tmp = self.path.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(self.data, f)
        tmp.replace(self.path)

    def set(self, gh_id: int, token: str, login: str, scopes: str) -> None:
        self.data[str(gh_id)] = {"token": token, "login": login, "scopes": scopes, "at": int(time.time())}
        self._save()

    def token(self, gh_id: int) -> str | None:
        return (self.data.get(str(gh_id)) or {}).get("token")

    def public(self, gh_id: int) -> dict | None:
        """What the panel may show about the link: never the token."""
        d = self.data.get(str(gh_id))
        return {"login": d["login"], "scopes": d["scopes"], "at": d["at"]} if d else None

    def drop(self, gh_id: int) -> str | None:
        d = self.data.pop(str(gh_id), None)
        if d:
            self._save()
        return (d or {}).get("token")
