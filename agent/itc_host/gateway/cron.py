"""Scheduled jobs (Render "Cron Jobs"): a shell command run inside a service's container on a schedule.

Jobs live in people.db. A loop wakes every 20 s and starts each enabled job whose 5-field cron
expression matches the current minute (server local time) — once per minute at most. The command
runs through itc-appshell's --run mode (docker exec, no tty, 10 minute limit); the gateway decides
who may add a job to which service, exactly like the service terminal.
"""

from __future__ import annotations

import asyncio
import logging
import re
import sqlite3
import time
from typing import Awaitable, Callable

log = logging.getLogger("itc.gateway.cron")

JOBS_MAX = 20            # per service
CMD_MAX = 500
OUT_MAX = 4000           # kept output (tail)
RUN_TIMEOUT = 600
_FIELDS = ((0, 59), (0, 23), (1, 31), (1, 12), (0, 6))
_PART = re.compile(r"^(\*|\d{1,2}(-\d{1,2})?)(/\d{1,2})?$")


def parse(expr: str) -> list[set[int]] | None:
    """'*/15 9-18 * * 1-5' → one set of allowed values per field; None if not a valid expression."""
    parts = str(expr or "").split()
    if len(parts) != 5:
        return None
    out: list[set[int]] = []
    for raw, (lo, hi) in zip(parts, _FIELDS):
        vals: set[int] = set()
        for p in raw.split(","):
            if not _PART.match(p):
                return None
            rng, _, step = p.partition("/")
            k = int(step) if step else 1
            if k < 1:
                return None
            if rng == "*":
                a, b = lo, hi
            else:
                a_s, _, b_s = rng.partition("-")
                a, b = int(a_s), int(b_s or a_s)
            if a < lo or b > hi or a > b:
                return None
            vals.update(range(a, b + 1, k))
        out.append(vals)
    return out


def matches(fields: list[set[int]], t: time.struct_time) -> bool:
    dow = (t.tm_wday + 1) % 7  # cron: 0 = Sunday
    return (t.tm_min in fields[0] and t.tm_hour in fields[1] and t.tm_mday in fields[2]
            and t.tm_mon in fields[3] and dow in fields[4])


def next_run(expr: str, now: float | None = None) -> int | None:
    """The next minute (unix time) the expression fires, looking up to 35 days ahead."""
    f = parse(expr)
    if not f:
        return None
    t = int((now if now is not None else time.time()) // 60 + 1) * 60
    for _ in range(35 * 24 * 60):
        if matches(f, time.localtime(t)):
            return t
        t += 60
    return None


Runner = Callable[[str, str], Awaitable[tuple[int, str]]]
Notify = Callable[[dict, int, str], Awaitable[None]]


class Cron:
    def __init__(self, db: sqlite3.Connection, now=time.time):
        self.db, self.now = db, now
        db.execute("CREATE TABLE IF NOT EXISTS cron_jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, app TEXT NOT NULL,"
                   " name TEXT NOT NULL, cmd TEXT NOT NULL, schedule TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,"
                   " created_by INTEGER, created_login TEXT, created_at INTEGER,"
                   " last_at INTEGER, last_code INTEGER, last_ms INTEGER, last_out TEXT, running INTEGER NOT NULL DEFAULT 0)")
        db.execute("UPDATE cron_jobs SET running=0")  # a restart ends whatever was running
        self._fired: dict[int, int] = {}

    _COLS = "id, app, name, cmd, schedule, enabled, created_by, created_login, created_at, last_at, last_code, last_ms, last_out, running"

    def _row(self, r: tuple) -> dict:
        d = dict(zip([c.strip() for c in self._COLS.split(",")], r))
        d["enabled"], d["running"] = bool(d["enabled"]), bool(d["running"])
        d["next_at"] = next_run(d["schedule"], self.now()) if d["enabled"] else None
        return d

    def list(self, apps: set[str] | None = None) -> list[dict]:
        rows = [self._row(r) for r in self.db.execute(f"SELECT {self._COLS} FROM cron_jobs ORDER BY app, id")]
        return rows if apps is None else [r for r in rows if r["app"] in apps]

    def get(self, jid: int) -> dict | None:
        r = self.db.execute(f"SELECT {self._COLS} FROM cron_jobs WHERE id=?", (jid,)).fetchone()
        return self._row(r) if r else None

    def add(self, app: str, name: str, cmd: str, schedule: str, gh_id: int, login: str) -> int:
        n = self.db.execute("SELECT COUNT(*) FROM cron_jobs WHERE app=?", (app,)).fetchone()[0]
        if n >= JOBS_MAX:
            raise ValueError("too_many")
        cur = self.db.execute("INSERT INTO cron_jobs (app, name, cmd, schedule, enabled, created_by, created_login, created_at)"
                              " VALUES (?,?,?,?,1,?,?,?)", (app, name, cmd, schedule, gh_id, login, int(self.now())))
        return int(cur.lastrowid)

    def update(self, jid: int, **kw: object) -> None:
        keys = [k for k in ("name", "cmd", "schedule", "enabled") if k in kw]
        if keys:
            self.db.execute(f"UPDATE cron_jobs SET {', '.join(k + '=?' for k in keys)} WHERE id=?",
                            [int(bool(kw[k])) if k == "enabled" else kw[k] for k in keys] + [jid])

    def delete(self, jid: int) -> None:
        self.db.execute("DELETE FROM cron_jobs WHERE id=?", (jid,))

    def forget_app(self, app: str) -> None:
        self.db.execute("DELETE FROM cron_jobs WHERE app=?", (app,))

    async def run(self, jid: int, runner: Runner, notify: Notify | None = None) -> dict | None:
        job = self.get(jid)
        if not job or job["running"]:
            return job
        self.db.execute("UPDATE cron_jobs SET running=1 WHERE id=?", (jid,))
        t0 = time.monotonic()
        try:
            code, out = await runner(job["app"], job["cmd"])
        except Exception as e:  # noqa: BLE001
            code, out = 1, f"ishga tushmadi: {e}"
        ms = int((time.monotonic() - t0) * 1000)
        self.db.execute("UPDATE cron_jobs SET running=0, last_at=?, last_code=?, last_ms=?, last_out=? WHERE id=?",
                        (int(self.now()), code, ms, out[-OUT_MAX:], jid))
        if code != 0 and notify:
            try:
                await notify(job, code, out[-600:])
            except Exception:  # noqa: BLE001
                log.exception("cron notify failed")
        return self.get(jid)

    async def loop(self, runner: Runner, notify: Notify | None = None) -> None:
        tasks: set[asyncio.Task] = set()
        while True:
            try:
                now = self.now()
                minute = int(now // 60)
                t = time.localtime(now)
                for job in self.list():
                    f = parse(job["schedule"])
                    if not job["enabled"] or not f or self._fired.get(job["id"]) == minute or not matches(f, t):
                        continue
                    self._fired[job["id"]] = minute
                    task = asyncio.create_task(self.run(job["id"], runner, notify))
                    tasks.add(task)
                    task.add_done_callback(tasks.discard)
            except Exception:  # noqa: BLE001
                log.exception("cron tick failed")
            await asyncio.sleep(20)
