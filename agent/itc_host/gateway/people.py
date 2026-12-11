"""Who may log in besides the owner, which projects they see, and who did what.

The owners (bosh super adminlar: mirkomilcoder and Xusanbek0039) come from
ITC_ALLOWED_GITHUB_IDS and are never stored here. Each can do everything, but
neither can manage the other (no removing, demoting or signing each other out). Developers are added by the owner from the panel by GitHub login; the
numeric GitHub id is what counts (logins can be renamed and re-registered).
"""

from __future__ import annotations

import sqlite3
import time
from pathlib import Path

MEMBER_ROLES = ("view", "deploy", "owner")  # ordered: each includes the ones before
LIMITS = {"cpu_pct": (10, 400), "mem_mb": (128, 16384), "disk_gb": (1, 200)}
DEFAULT_LIMITS = {"cpu_pct": 100, "mem_mb": 1024, "disk_gb": 5}
# panel staff: a super admin can do everything except manage super admins; an admin only what perms allow
LEVELS = ("super", "admin")
PERMS = ("projects", "monitoring", "developers", "domains", "terminal", "files", "bot", "audit", "sessions")
DEFAULT_ADMIN_PERMS = ("projects", "monitoring")


def clean_perms(raw) -> list[str]:
    if not isinstance(raw, (list, tuple)):
        return list(DEFAULT_ADMIN_PERMS)
    return [p for p in PERMS if p in raw]


class People:
    def __init__(self, path: Path, now=time.time):
        self.now = now
        self.on_log = None  # (gh_id, action, ts, target) for every successful action — the community activity graph
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(str(path), isolation_level=None, check_same_thread=False)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.executescript(
            "CREATE TABLE IF NOT EXISTS developers (gh_id INTEGER PRIMARY KEY, login TEXT, name TEXT, avatar TEXT,"
            " added_by TEXT, added_at INTEGER, last_login INTEGER, cpu_pct INTEGER, mem_mb INTEGER, disk_gb INTEGER,"
            " disabled INTEGER DEFAULT 0);"
            "CREATE TABLE IF NOT EXISTS env_access (app TEXT PRIMARY KEY, allow INTEGER NOT NULL DEFAULT 0,"
            " members INTEGER NOT NULL DEFAULT 0);"
            "CREATE TABLE IF NOT EXISTS members (app TEXT, gh_id INTEGER, role TEXT, added_at INTEGER,"
            " PRIMARY KEY (app, gh_id));"
            "CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, gh_id INTEGER,"
            " login TEXT, action TEXT, target TEXT, detail TEXT, ip TEXT, ok INTEGER);"
            "CREATE INDEX IF NOT EXISTS audit_ts ON audit(ts);"
            "CREATE TABLE IF NOT EXISTS admins (gh_id INTEGER PRIMARY KEY, login TEXT, name TEXT, avatar TEXT,"
            " added_by TEXT, added_at INTEGER, last_login INTEGER);"
        )
        cols = {r[1] for r in self.db.execute("PRAGMA table_info(admins)")}
        env_cols = {r[1] for r in self.db.execute("PRAGMA table_info(env_access)")}
        if "members" not in env_cols:  # made before collaborators got their own switch
            self.db.execute("ALTER TABLE env_access ADD COLUMN members INTEGER NOT NULL DEFAULT 0")
        if "level" not in cols:  # rows from before admin levels were super admins
            self.db.execute("ALTER TABLE admins ADD COLUMN level TEXT DEFAULT 'super'")
        if "perms" not in cols:
            self.db.execute("ALTER TABLE admins ADD COLUMN perms TEXT DEFAULT ''")
        try:
            path.chmod(0o600)
        except OSError:
            pass

    # ---- panel staff: super admins and admins (the owner itself lives in gateway.env)

    def is_admin(self, gh_id: int) -> bool:
        return self.db.execute("SELECT 1 FROM admins WHERE gh_id=?", (gh_id,)).fetchone() is not None

    def staff(self, gh_id: int) -> tuple[str, frozenset[str]] | None:
        """(level, perms) of a super admin / admin, else None."""
        r = self.db.execute("SELECT level, perms FROM admins WHERE gh_id=?", (gh_id,)).fetchone()
        if r is None:
            return None
        level = r[0] if r[0] in LEVELS else "super"
        return level, frozenset(PERMS) if level == "super" else frozenset(p for p in (r[1] or "").split(",") if p in PERMS)

    def add_admin(self, gh_id: int, login: str, name: str, avatar: str, by: str,
                  level: str = "super", perms=None) -> None:
        level = level if level in LEVELS else "super"
        self.db.execute("DELETE FROM developers WHERE gh_id=?", (gh_id,))  # promoted: no longer a developer
        self.db.execute("INSERT OR REPLACE INTO admins (gh_id, login, name, avatar, added_by, added_at, level, perms)"
                        " VALUES (?,?,?,?,?,?,?,?)", (gh_id, login, name, avatar, by, int(self.now()), level,
                                                       ",".join(clean_perms(perms)) if level == "admin" else ""))

    def set_admin(self, gh_id: int, level: str | None = None, perms=None) -> bool:
        if not self.is_admin(gh_id):
            return False
        if level in LEVELS:
            self.db.execute("UPDATE admins SET level=? WHERE gh_id=?", (level, gh_id))
        if perms is not None:
            self.db.execute("UPDATE admins SET perms=? WHERE gh_id=?", (",".join(clean_perms(perms)), gh_id))
        return True

    def remove_admin(self, gh_id: int) -> bool:
        return self.db.execute("DELETE FROM admins WHERE gh_id=?", (gh_id,)).rowcount > 0

    def admins(self, level: str | None = None) -> list[dict]:
        cols = ("gh_id", "login", "name", "avatar", "added_by", "added_at", "last_login", "level", "perms")
        out = []
        for r in self.db.execute(f"SELECT {', '.join(cols)} FROM admins ORDER BY added_at").fetchall():
            d = dict(zip(cols, r))
            d["level"] = d["level"] if d["level"] in LEVELS else "super"
            d["perms"] = list(PERMS) if d["level"] == "super" else [p for p in (d["perms"] or "").split(",") if p in PERMS]
            if level is None or d["level"] == level:
                out.append(d)
        return out

    def admin_seen(self, gh_id: int, login: str, name: str, avatar: str) -> None:
        self.db.execute("UPDATE admins SET login=?, name=?, avatar=?, last_login=? WHERE gh_id=?",
                        (login, name, avatar, int(self.now()), gh_id))

    # ---- developers

    def is_developer(self, gh_id: int) -> bool:
        row = self.db.execute("SELECT disabled FROM developers WHERE gh_id=?", (gh_id,)).fetchone()
        return bool(row) and not row[0]

    def add(self, gh_id: int, login: str, name: str, avatar: str, by: str, limits: dict | None = None) -> None:
        lim = {**DEFAULT_LIMITS, **clean_limits(limits or {})}
        self.db.execute(
            "INSERT INTO developers (gh_id, login, name, avatar, added_by, added_at, cpu_pct, mem_mb, disk_gb, disabled)"
            " VALUES (?,?,?,?,?,?,?,?,?,0) ON CONFLICT(gh_id) DO UPDATE SET login=excluded.login, disabled=0",
            (gh_id, login, name, avatar, by, int(self.now()), lim["cpu_pct"], lim["mem_mb"], lim["disk_gb"]),
        )

    def update(self, gh_id: int, limits: dict | None = None, disabled: bool | None = None) -> bool:
        if not self.db.execute("SELECT 1 FROM developers WHERE gh_id=?", (gh_id,)).fetchone():
            return False
        for k, v in clean_limits(limits or {}).items():
            self.db.execute(f"UPDATE developers SET {k}=? WHERE gh_id=?", (v, gh_id))  # k is from LIMITS only
        if disabled is not None:
            self.db.execute("UPDATE developers SET disabled=? WHERE gh_id=?", (int(disabled), gh_id))
        return True

    def remove(self, gh_id: int) -> bool:
        cur = self.db.execute("DELETE FROM developers WHERE gh_id=?", (gh_id,))
        self.db.execute("DELETE FROM members WHERE gh_id=?", (gh_id,))
        return cur.rowcount > 0

    def seen(self, gh_id: int, login: str, name: str, avatar: str) -> None:
        self.db.execute("UPDATE developers SET login=?, name=?, avatar=?, last_login=? WHERE gh_id=?",
                        (login, name, avatar, int(self.now()), gh_id))

    def get(self, gh_id: int) -> dict | None:
        return next((d for d in self.developers() if d["gh_id"] == gh_id), None)

    def developers(self) -> list[dict]:
        cols = ("gh_id", "login", "name", "avatar", "added_by", "added_at", "last_login", "cpu_pct", "mem_mb",
                "disk_gb", "disabled")
        rows = self.db.execute(f"SELECT {', '.join(cols)} FROM developers ORDER BY added_at").fetchall()
        out = []
        for r in rows:
            d = dict(zip(cols, r))
            d["disabled"] = bool(d["disabled"])
            d["projects"] = self.projects_of(d["gh_id"])
            out.append(d)
        return out

    # ---- project sharing (like GitHub collaborators)

    def share(self, app: str, gh_id: int, role: str) -> None:
        if role not in MEMBER_ROLES:
            raise ValueError("role")
        self.db.execute("INSERT INTO members VALUES (?,?,?,?) ON CONFLICT(app, gh_id) DO UPDATE SET role=excluded.role",
                        (app, gh_id, role, int(self.now())))

    def forget_app(self, app: str) -> None:
        """The project was deleted: a future project with the same name must not inherit its members."""
        self.db.execute("DELETE FROM members WHERE app=?", (app,))
        self.db.execute("DELETE FROM env_access WHERE app=?", (app,))

    # ---- may admins see a developer's project variables? (the owner decides; private by default)

    def env_access(self, app: str) -> dict[str, bool]:
        """Who besides the owner may see the project's variables: {"admins": …, "members": …}, both off by default."""
        r = self.db.execute("SELECT allow, members FROM env_access WHERE app=?", (app,)).fetchone()
        return {"admins": bool(r and r[0]), "members": bool(r and r[1])}

    def env_admin_allowed(self, app: str) -> bool:
        return self.env_access(app)["admins"]

    def set_env_access(self, app: str, admins: bool | None = None, members: bool | None = None) -> dict[str, bool]:
        cur = self.env_access(app)
        if admins is not None:
            cur["admins"] = bool(admins)
        if members is not None:
            cur["members"] = bool(members)
        self.db.execute("INSERT INTO env_access (app, allow, members) VALUES (?,?,?) ON CONFLICT(app) DO UPDATE SET"
                        " allow=excluded.allow, members=excluded.members", (app, int(cur["admins"]), int(cur["members"])))
        return cur

    def set_env_admin(self, app: str, allow: bool) -> None:
        self.set_env_access(app, admins=allow)

    def unshare(self, app: str, gh_id: int) -> None:
        self.db.execute("DELETE FROM members WHERE app=? AND gh_id=?", (app, gh_id))

    def role_in(self, app: str, gh_id: int) -> str | None:
        row = self.db.execute("SELECT role FROM members WHERE app=? AND gh_id=?", (app, gh_id)).fetchone()
        return row[0] if row else None

    def projects_of(self, gh_id: int) -> dict[str, str]:
        return dict(self.db.execute("SELECT app, role FROM members WHERE gh_id=? ORDER BY app", (gh_id,)).fetchall())

    def app_owners(self) -> dict[str, tuple[int, str]]:
        """Developer owners of services: {app: (gh_id, login)}."""
        rows = self.db.execute("SELECT m.app, m.gh_id, d.login FROM members m LEFT JOIN developers d USING (gh_id)"
                               " WHERE m.role='owner'").fetchall()
        return {r[0]: (r[1], r[2] or "") for r in rows}

    def members_of(self, app: str) -> list[dict]:
        rows = self.db.execute(
            "SELECT m.gh_id, d.login, d.avatar, m.role FROM members m LEFT JOIN developers d USING (gh_id)"
            " WHERE m.app=? ORDER BY d.login", (app,)).fetchall()
        return [dict(zip(("gh_id", "login", "avatar", "role"), r)) for r in rows]

    # ---- audit

    def log(self, gh_id: int, login: str, action: str, target: str = "", detail: str = "", ip: str = "",
            ok: bool = True) -> None:
        self.db.execute("INSERT INTO audit (ts, gh_id, login, action, target, detail, ip, ok) VALUES (?,?,?,?,?,?,?,?)",
                        (int(self.now()), gh_id, login, action[:60], target[:200], detail[:500], ip[:64], int(ok)))
        self.db.execute("DELETE FROM audit WHERE ts < ?", (int(self.now()) - 180 * 86400,))
        if ok and self.on_log is not None:
            self.on_log(gh_id, action, self.now(), target)

    def audit_since(self, since: int, actions: tuple[str, ...] = (), failed: bool = False, n: int = 50) -> list[dict]:
        """Audit rows newer than `since`: of some actions, or only the refused / failed ones."""
        cols = ("id", "ts", "gh_id", "login", "action", "target", "detail", "ip", "ok")
        q, args = f"SELECT {', '.join(cols)} FROM audit WHERE ts >= ?", [int(since)]
        if actions:
            q += f" AND action IN ({','.join('?' * len(actions))})"
            args += list(actions)
        if failed:
            q += " AND ok = 0"
        q += " ORDER BY id DESC LIMIT ?"
        args.append(max(1, min(n, 1000)))
        return [{**dict(zip(cols, r)), "ok": bool(r[8])} for r in self.db.execute(q, args).fetchall()]

    def audit(self, n: int = 200, login: str = "", gh_id: int | None = None) -> list[dict]:
        cols = ("id", "ts", "gh_id", "login", "action", "target", "detail", "ip", "ok")
        q, args = f"SELECT {', '.join(cols)} FROM audit", []
        if gh_id is not None:
            q += " WHERE gh_id=?"
            args.append(gh_id)
        elif login:
            q += " WHERE login=?"
            args.append(login)
        q += " ORDER BY id DESC LIMIT ?"
        args.append(max(1, min(n, 1000)))
        return [{**dict(zip(cols, r)), "ok": bool(r[8])} for r in self.db.execute(q, args).fetchall()]


def clean_limits(raw: dict) -> dict:
    out = {}
    for k, (lo, hi) in LIMITS.items():
        if k in raw and raw[k] is not None:
            v = int(raw[k])
            if not lo <= v <= hi:
                raise ValueError(k)
            out[k] = v
    return out
