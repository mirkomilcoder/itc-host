"""«Qila olmayapman, admin qilsin»: a user asks the server's admins to do a step for their project.

Requests live in the People database (one small table) and reach the super admins through the Telegram bot.
Each user has a few requests an hour, and an open request for the same project and topic is not sent twice.
"""

from __future__ import annotations

import sqlite3
import time
from typing import Any

TOPICS = {
    "google": "Google qidiruvga chiqarish",
    "metrics": "Metrika / Cloudflare",
    "domain": "Domen ulash",
    "other": "Boshqa",
}
MAX_TEXT = 1000
STATUSES = ("open", "done")


class Helpdesk:
    def __init__(self, db: sqlite3.Connection, now=time.time):
        self.db, self.now = db, now
        self.db.execute(
            "CREATE TABLE IF NOT EXISTS help_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER,"
            " gh_id INTEGER, login TEXT, name TEXT, app TEXT, topic TEXT, text TEXT,"
            " status TEXT NOT NULL DEFAULT 'open', done_by TEXT DEFAULT '', done_at INTEGER DEFAULT 0)")
        self.db.execute("CREATE INDEX IF NOT EXISTS help_requests_status ON help_requests(status, ts)")

    @staticmethod
    def _row(r: sqlite3.Row | tuple) -> dict[str, Any]:
        keys = ("id", "ts", "gh_id", "login", "name", "app", "topic", "text", "status", "done_by", "done_at")
        d = dict(zip(keys, r))
        d["topic_title"] = TOPICS.get(d["topic"], d["topic"])
        return d

    def open_for(self, gh_id: int, app: str, topic: str) -> dict[str, Any] | None:
        r = self.db.execute("SELECT id, ts, gh_id, login, name, app, topic, text, status, done_by, done_at FROM help_requests"
                            " WHERE gh_id=? AND app=? AND topic=? AND status='open' ORDER BY id DESC LIMIT 1",
                            (gh_id, app, topic)).fetchone()
        return self._row(r) if r else None

    def add(self, gh_id: int, login: str, name: str, app: str, topic: str, text: str) -> tuple[dict[str, Any], bool]:
        """(request, created). An open one for the same project and topic is returned instead of a copy."""
        if topic not in TOPICS:
            raise ValueError("topic")
        same = self.open_for(gh_id, app, topic)
        if same:
            return same, False
        text = " ".join(str(text or "").split())[:MAX_TEXT]
        cur = self.db.execute("INSERT INTO help_requests (ts, gh_id, login, name, app, topic, text) VALUES (?,?,?,?,?,?,?)",
                              (int(self.now()), gh_id, login, name, app, topic, text))
        return self.get(int(cur.lastrowid or 0)) or {}, True

    def get(self, rid: int) -> dict[str, Any] | None:
        r = self.db.execute("SELECT id, ts, gh_id, login, name, app, topic, text, status, done_by, done_at FROM help_requests"
                            " WHERE id=?", (rid,)).fetchone()
        return self._row(r) if r else None

    def mine(self, gh_id: int, app: str = "", limit: int = 20) -> list[dict[str, Any]]:
        q = ("SELECT id, ts, gh_id, login, name, app, topic, text, status, done_by, done_at FROM help_requests WHERE gh_id=?"
             + (" AND app=?" if app else "") + " ORDER BY id DESC LIMIT ?")
        args: tuple = (gh_id, app, limit) if app else (gh_id, limit)
        return [self._row(r) for r in self.db.execute(q, args)]

    def all(self, status: str = "", limit: int = 200) -> list[dict[str, Any]]:
        if status and status not in STATUSES:
            raise ValueError("status")
        q = ("SELECT id, ts, gh_id, login, name, app, topic, text, status, done_by, done_at FROM help_requests"
             + (" WHERE status=?" if status else "") + " ORDER BY status='done', id DESC LIMIT ?")
        args: tuple = (status, limit) if status else (limit,)
        return [self._row(r) for r in self.db.execute(q, args)]

    def set_status(self, rid: int, status: str, by: str) -> dict[str, Any] | None:
        if status not in STATUSES:
            raise ValueError("status")
        done = status == "done"
        self.db.execute("UPDATE help_requests SET status=?, done_by=?, done_at=? WHERE id=?",
                        (status, by if done else "", int(self.now()) if done else 0, rid))
        return self.get(rid)

    def open_count(self) -> int:
        return int(self.db.execute("SELECT COUNT(*) FROM help_requests WHERE status='open'").fetchone()[0])
