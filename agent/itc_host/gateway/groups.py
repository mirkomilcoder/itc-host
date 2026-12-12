"""Projects (Render-style): a named group of services, split into environments.

A project holds one or more environments ("Production", "Staging", …); each
service (an app) sits in at most one environment, or nowhere ("ungrouped").
Grouping is pure bookkeeping in people.db — it never touches containers, so
deleting a project or an environment only ungroups its services.
"""

from __future__ import annotations

import sqlite3
import time

NAME_MAX = 40
ENVS_MAX = 10
DEV_MAX_GROUPS = 20


def clean_name(raw: object) -> str | None:
    """1–40 printable characters (Uzbek letters, spaces, '-', '_' …); None if not usable."""
    s = " ".join(str(raw or "").split())
    if not s or len(s) > NAME_MAX or any(not c.isprintable() for c in s):
        return None
    return s


class Groups:
    def __init__(self, db: sqlite3.Connection, now=time.time):
        self.db, self.now = db, now
        db.executescript(
            "CREATE TABLE IF NOT EXISTS projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,"
            " created_by INTEGER, created_login TEXT, created_at INTEGER);"
            "CREATE TABLE IF NOT EXISTS project_envs (id INTEGER PRIMARY KEY AUTOINCREMENT, project INTEGER NOT NULL,"
            " name TEXT NOT NULL, created_at INTEGER);"
            "CREATE TABLE IF NOT EXISTS project_apps (app TEXT PRIMARY KEY, env INTEGER NOT NULL);"
            # a managed database lives in a project too (Railway: on the same board as its services)
            "CREATE TABLE IF NOT EXISTS project_dbs (db TEXT PRIMARY KEY, env INTEGER NOT NULL);"
            # who created each service (the agent only sees the gateway, not the GitHub user)
            "CREATE TABLE IF NOT EXISTS app_creators (app TEXT PRIMARY KEY, gh_id INTEGER, login TEXT, created_at INTEGER);"
            # and who created each managed database (its password is theirs to see)
            "CREATE TABLE IF NOT EXISTS db_creators (db TEXT PRIMARY KEY, gh_id INTEGER, login TEXT, created_at INTEGER);"
        )
        # public = everyone on the server sees it in Explore; secret (the default, as before) = only its owner and staff
        cols = {r[1] for r in db.execute("PRAGMA table_info(projects)")}
        if "visibility" not in cols:
            db.execute("ALTER TABLE projects ADD COLUMN visibility TEXT NOT NULL DEFAULT 'secret'")
        if "description" not in cols:
            db.execute("ALTER TABLE projects ADD COLUMN description TEXT NOT NULL DEFAULT ''")

    # ---- read

    def get(self, pid: int) -> dict | None:
        row = self.db.execute("SELECT id, name, created_by, created_login, created_at, visibility, description"
                              " FROM projects WHERE id=?", (pid,)).fetchone()
        if not row:
            return None
        p = dict(zip(("id", "name", "created_by", "created_login", "created_at", "visibility", "description"), row))
        p["envs"] = []
        for eid, ename, eat in self.db.execute(
                "SELECT id, name, created_at FROM project_envs WHERE project=? ORDER BY id", (pid,)).fetchall():
            apps = [r[0] for r in self.db.execute("SELECT app FROM project_apps WHERE env=? ORDER BY app", (eid,))]
            dbs = [r[0] for r in self.db.execute("SELECT db FROM project_dbs WHERE env=? ORDER BY db", (eid,))]
            p["envs"].append({"id": eid, "name": ename, "created_at": eat, "apps": apps, "dbs": dbs})
        return p

    def all(self) -> list[dict]:
        ids = [r[0] for r in self.db.execute("SELECT id FROM projects ORDER BY created_at DESC, id DESC")]
        return [p for p in (self.get(i) for i in ids) if p]

    def env(self, eid: int) -> tuple[int, str] | None:
        row = self.db.execute("SELECT project, name FROM project_envs WHERE id=?", (eid,)).fetchone()
        return (row[0], row[1]) if row else None

    def app_env(self, app: str) -> int | None:
        """The environment a service sits in, if any."""
        row = self.db.execute("SELECT env FROM project_apps WHERE app=?", (app,)).fetchone()
        return row[0] if row else None

    def created_by(self, gh_id: int) -> int:
        return self.db.execute("SELECT COUNT(*) FROM projects WHERE created_by=?", (gh_id,)).fetchone()[0]

    # ---- write

    def create(self, name: str, env_name: str, gh_id: int, login: str, visibility: str = "secret",
               description: str = "") -> int:
        t = int(self.now())
        pid = self.db.execute("INSERT INTO projects (name, created_by, created_login, created_at, visibility, description)"
                              " VALUES (?,?,?,?,?,?)", (name, gh_id, login, t, visibility, description)).lastrowid
        self.db.execute("INSERT INTO project_envs (project, name, created_at) VALUES (?,?,?)", (pid, env_name, t))
        return pid

    def set_visibility(self, pid: int, visibility: str) -> None:
        self.db.execute("UPDATE projects SET visibility=? WHERE id=?", (visibility, pid))

    def set_description(self, pid: int, description: str) -> None:
        self.db.execute("UPDATE projects SET description=? WHERE id=?", (description, pid))

    def public(self) -> list[dict]:
        ids = [r[0] for r in self.db.execute("SELECT id FROM projects WHERE visibility='public' ORDER BY created_at DESC")]
        return [p for p in (self.get(i) for i in ids) if p]

    def rename(self, pid: int, name: str) -> None:
        self.db.execute("UPDATE projects SET name=? WHERE id=?", (name, pid))

    def delete(self, pid: int) -> None:
        """Services stay — they only become ungrouped."""
        for t in ("project_apps", "project_dbs"):
            self.db.execute(f"DELETE FROM {t} WHERE env IN (SELECT id FROM project_envs WHERE project=?)", (pid,))
        self.db.execute("DELETE FROM project_envs WHERE project=?", (pid,))
        self.db.execute("DELETE FROM projects WHERE id=?", (pid,))

    def add_env(self, pid: int, name: str) -> int | None:
        n = self.db.execute("SELECT COUNT(*) FROM project_envs WHERE project=?", (pid,)).fetchone()[0]
        if n >= ENVS_MAX:
            return None
        return self.db.execute("INSERT INTO project_envs (project, name, created_at) VALUES (?,?,?)",
                               (pid, name, int(self.now()))).lastrowid

    def rename_env(self, eid: int, name: str) -> None:
        self.db.execute("UPDATE project_envs SET name=? WHERE id=?", (name, eid))

    def delete_env(self, eid: int) -> bool:
        """The last environment of a project can't go (a project always has one)."""
        found = self.env(eid)
        if not found:
            return False
        if self.db.execute("SELECT COUNT(*) FROM project_envs WHERE project=?", (found[0],)).fetchone()[0] <= 1:
            return False
        self.db.execute("DELETE FROM project_apps WHERE env=?", (eid,))
        self.db.execute("DELETE FROM project_dbs WHERE env=?", (eid,))
        self.db.execute("DELETE FROM project_envs WHERE id=?", (eid,))
        return True

    def place(self, app: str, eid: int | None) -> None:
        """Put a service into an environment (it leaves any other), or ungroup it with None."""
        if eid is None:
            self.db.execute("DELETE FROM project_apps WHERE app=?", (app,))
        else:
            self.db.execute("INSERT INTO project_apps VALUES (?,?) ON CONFLICT(app) DO UPDATE SET env=excluded.env",
                            (app, eid))

    def place_db(self, name: str, eid: int | None) -> None:
        """Put a database into an environment, or take it out of every project with None."""
        if eid is None:
            self.db.execute("DELETE FROM project_dbs WHERE db=?", (name,))
        else:
            self.db.execute("INSERT INTO project_dbs VALUES (?,?) ON CONFLICT(db) DO UPDATE SET env=excluded.env",
                            (name, eid))

    def forget_app(self, app: str) -> None:
        self.place(app, None)
        self.db.execute("DELETE FROM app_creators WHERE app=?", (app,))

    # ---- who created a service

    def set_creator(self, app: str, gh_id: int, login: str) -> None:
        self.db.execute("INSERT OR REPLACE INTO app_creators VALUES (?,?,?,?)", (app, gh_id, login, int(self.now())))

    def creators(self) -> dict[str, tuple[int, str]]:
        return {r[0]: (r[1], r[2]) for r in self.db.execute("SELECT app, gh_id, login FROM app_creators")}

    def set_db_creator(self, name: str, gh_id: int, login: str) -> None:
        self.db.execute("INSERT OR REPLACE INTO db_creators VALUES (?,?,?,?)", (name, gh_id, login, int(self.now())))

    def db_creators(self) -> dict[str, tuple[int, str]]:
        return {r[0]: (r[1], r[2]) for r in self.db.execute("SELECT db, gh_id, login FROM db_creators")}

    def db_env(self, name: str) -> int | None:
        row = self.db.execute("SELECT env FROM project_dbs WHERE db=?", (name,)).fetchone()
        return row[0] if row else None

    def forget_db(self, name: str) -> None:
        self.place_db(name, None)
        self.db.execute("DELETE FROM db_creators WHERE db=?", (name,))
