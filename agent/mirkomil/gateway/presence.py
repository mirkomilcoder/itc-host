"""Who has the panel open right now — pushed live to admins.

Every open panel tab keeps one WebSocket (/api/presence). A user is online while
at least one of their tabs is connected; closing the tab, logging out or losing
the network (heartbeat) takes them offline within seconds. Only admins receive
the list; a developer's socket only reports itself.
"""

from __future__ import annotations

import json
import time


class Presence:
    def __init__(self, now=time.time):
        self.now = now
        self.tabs: dict[int, int] = {}        # gh_id -> open tabs
        self.seen: dict[int, int] = {}        # gh_id -> last time online
        self.watchers: set = set()            # admin sockets

    def online(self) -> list[int]:
        return sorted(i for i, n in self.tabs.items() if n > 0)

    def snapshot(self) -> str:
        return json.dumps({"t": "presence", "online": self.online(), "seen": {str(k): v for k, v in self.seen.items()}})

    def join(self, gh_id: int) -> bool:
        """True when the user just came online."""
        self.tabs[gh_id] = self.tabs.get(gh_id, 0) + 1
        self.seen[gh_id] = int(self.now())
        return self.tabs[gh_id] == 1

    def leave(self, gh_id: int) -> bool:
        """True when the user's last tab closed."""
        n = self.tabs.get(gh_id, 0) - 1
        self.seen[gh_id] = int(self.now())
        if n <= 0:
            self.tabs.pop(gh_id, None)
            return True
        self.tabs[gh_id] = n
        return False

    async def broadcast(self) -> None:
        msg = self.snapshot()
        for ws in list(self.watchers):
            try:
                await ws.send_str(msg)
            except Exception:  # noqa: BLE001 — a dead socket is cleaned up by its own handler
                self.watchers.discard(ws)
