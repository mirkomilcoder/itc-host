"""Community: profiles, daily activity and streaks, levels with the perks they unlock, the global chat.

Everything lives in people.db next to the audit log, so a person's activity graph is built from what
they really did on the server (projects, services, deploys, databases) plus, if they connected GitHub,
their commits. Nothing a user types is ever treated as markup: the panel renders it as plain text.
"""

from __future__ import annotations

import json
import re
import sqlite3
import time
from typing import Any

# ---------------------------------------------------------------- levels and perks

# (XP needed, key, name) — a level is reached by doing real work: commits, deploys, projects
LEVELS: tuple[tuple[int, str, str], ...] = (
    (0, "newbie", "Yangi"), (100, "bronze", "Bronza"), (300, "silver", "Kumush"), (700, "gold", "Oltin"),
    (1500, "platinum", "Platina"), (3000, "diamond", "Olmos"), (6000, "legend", "Afsona"),
)
MAX_LEVEL = len(LEVELS)
# XP per unit of work; an active day adds a little so a streak counts for something
XP = {"commit": 4, "deploy": 6, "project": 25, "service": 15, "database": 10}
XP_ACTIVE_DAY = 5

# what each cosmetic needs (level number, 1-based). The web panel draws them; the server only says who may.
BANNERS = {"midnight": 1, "ocean": 1, "sunset": 1, "forest": 2, "aurora": 2, "synthwave": 3, "nebula": 4,
           "stars": 4, "waves": 5, "matrix": 5, "inferno": 6, "prism": 7}
DECORATIONS = {"none": 1, "ring": 2, "pulse": 3, "neon": 3, "orbit": 4, "bloom": 4, "flame": 5, "sakura": 5,
               "aurora": 5, "crown": 6, "hologram": 6, "thunder": 6, "galaxy": 7}
NAME_FX = {"none": 1, "gradient": 3, "toon": 3, "pop": 4, "glow": 5, "chrome": 5, "rainbow": 6}
# full-card effects shown when someone opens the profile (Discord calls these profile effects)
EFFECTS = {"none": 1, "sparkles": 3, "snow": 3, "fireflies": 4, "butterflies": 4, "sakura": 5, "hearts": 5, "koi": 5,
           "crystals": 5, "confetti": 6, "embers": 6, "aurora": 6, "storm": 6, "kitty": 6, "warp": 7, "astronaut": 7,
           "phoenix": 7, "starfall": 7}
# a decorative border around the whole profile card (Discord calls these profile frames)
FRAMES = {"none": 1, "frost": 3, "circuit": 4, "neon": 5, "gilded": 6, "cosmic": 7}
# your own banner picture (a still or an animated GIF / WebP), opened by level like every other cosmetic
CUSTOM_BANNER_LEVEL = 5
BANNER_MAX = 4 * 1024 * 1024
BANNER_TYPES = {"gif": "image/gif", "png": "image/png", "webp": "image/webp", "jpg": "image/jpeg"}
# the "game collection" row of a card: the tools a person builds with (the panel has an icon for each)
STACK = ("python", "node", "typescript", "react", "vue", "go", "rust", "java", "php", "csharp", "docker", "postgres",
         "mysql", "redis", "mongodb", "sqlite", "telegram", "django", "fastapi", "nextjs", "linux", "git")
STACK_MAX = 6
PRESENCE = ("online", "idle", "dnd", "invisible")
ACCENT_LEVEL = 2   # one profile colour
THEME_LEVEL = 4    # a two-colour gradient theme for the whole card
# Every cosmetic opens at its own level, earned by each person's own work. Nobody grants levels, the owner and
# admins included: being an admin is about running the platform and changes nothing on a profile.
STATUS_MAX, EMOJI_MAX, BIO_MAX = 80, 16, 5000
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")

# the audit log already records the work; these actions count as contributions
AUDIT_KINDS = {"project.create": "project", "api.apps": "service", "api.deploy": "deploy",
               "db.create": "database", "api.databases": "database"}

# the live deploy feed: which work shows there (a secret project shows without its name)
FEED_KINDS = {"deploy", "project", "service", "database"}
FEED_KEEP = 2000
NIGHT_HOURS = range(0, 5)  # 00:00-04:59 local time: the night owl badge

# ---------------------------------------------------------------- weekly challenges
# (key, what to do, the measure, goal). Three are picked for each week, the same for everyone.
CHALLENGES: tuple[tuple[str, str, str, int], ...] = (
    ("deploy5", "Deploy 5 times this week", "deploy", 5),
    ("active5", "Be active 5 days this week", "active", 5),
    ("service1", "Launch a new service", "service", 1),
    ("commits20", "Push 20 commits", "commit", 20),
    ("chat10", "Write 10 messages in the chat", "chat", 10),
    ("stars3", "Star 3 projects of other people", "stars", 3),
    ("night1", "Ship something after midnight", "night", 1),
    ("project1", "Start a new project", "project", 1),
    ("db1", "Create a database", "database", 1),
    ("deploy12", "Deploy 12 times this week", "deploy", 12),
)
XP_CHALLENGE = 40       # each finished challenge, kept forever
WEEK_PICK = 3


def week_start(ts: float) -> str:
    """The Monday (local) of the week that holds ts, as YYYY-MM-DD."""
    t = time.localtime(ts)
    return day_of(ts - t.tm_wday * 86400 - t.tm_hour * 3600 - t.tm_min * 60 - t.tm_sec + 3600)


def week_challenges(week: str) -> list[tuple[str, str, str, int]]:
    """The challenges of a week: picked by the week's date, so every member gets the same three."""
    seed = int(week.replace("-", ""))
    picks, i = [], seed % len(CHALLENGES)
    step = 3 if len(CHALLENGES) % 3 else 7
    while len(picks) < WEEK_PICK:
        c = CHALLENGES[i % len(CHALLENGES)]
        if c not in picks:
            picks.append(c)
        i += step
    return picks


# ---------------------------------------------------------------- chat

# One room for everyone, plus private two-person conversations ("dm:<low id>:<high id>"). Messages of the
# channels that used to exist (yordam, loyihalar) stay in the table; nothing reads or writes them any more.
CHANNELS = ("umumiy",)
DM_RE = re.compile(r"^dm:([0-9]{1,12}):([0-9]{1,12})$")
MSG_MAX = 2000
KEEP_PER_CHANNEL = 5000
# a message gets one kind of mark, a star (like GitHub's); emoji reactions saved earlier stay in the table unread
STAR = "⭐"
REACTIONS = (STAR,)
EDIT_WINDOW = 15 * 60
CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f​-‏‪-‮⁦-⁩]")


def clean_text(raw: object, limit: int, multiline: bool = True) -> str:
    """Printable text only (no control or direction-override characters), trimmed, at most `limit` chars."""
    s = str(raw or "").replace("\r\n", "\n").replace("\r", "\n")
    if not multiline:
        s = s.replace("\n", " ").replace("\t", " ")
    s = CONTROL.sub("", s)
    s = re.sub(r"\n{3,}", "\n\n", s).strip()
    return s[:limit]


def level_of(xp: int) -> dict:
    """{n, key, name, xp, floor, next} — `next` is None at the top level."""
    n = 1
    for i, (need, _k, _n) in enumerate(LEVELS):
        if xp >= need:
            n = i + 1
    floor = LEVELS[n - 1][0]
    nxt = LEVELS[n][0] if n < MAX_LEVEL else None
    return {"n": n, "key": LEVELS[n - 1][1], "name": LEVELS[n - 1][2], "xp": xp, "floor": floor, "next": nxt}


def day_of(ts: float) -> str:
    """The server's local calendar day (the installer sets the time zone)."""
    return time.strftime("%Y-%m-%d", time.localtime(ts))


def streaks(days: set[str], today: str) -> tuple[int, int]:
    """(current, longest). Like GitHub: today not done yet does not break a streak that reached yesterday."""
    if not days:
        return 0, 0
    def back(d: str) -> str:
        t = time.mktime(time.strptime(d, "%Y-%m-%d")) - 43200  # noon-safe across DST
        return time.strftime("%Y-%m-%d", time.localtime(t))
    cur, d = 0, today if today in days else back(today)
    while d in days:
        cur, d = cur + 1, back(d)
    longest = run = 0
    prev = None
    for d in sorted(days):
        run = run + 1 if prev is not None and back(d) == prev else 1
        longest, prev = max(longest, run), d
    return cur, longest


class Social:
    def __init__(self, db: sqlite3.Connection, now=time.time):
        self.db, self.now = db, now
        self._stats: dict[int, tuple[float, dict]] = {}
        self._touched: dict[int, tuple[int, tuple]] = {}
        db.executescript(
            "CREATE TABLE IF NOT EXISTS social_users (gh_id INTEGER PRIMARY KEY, login TEXT, name TEXT, avatar TEXT,"
            " first_seen INTEGER, last_seen INTEGER);"
            "CREATE TABLE IF NOT EXISTS social_profile (gh_id INTEGER PRIMARY KEY, doc TEXT NOT NULL, updated_at INTEGER);"
            "CREATE TABLE IF NOT EXISTS social_commits (gh_id INTEGER, day TEXT, n INTEGER, PRIMARY KEY (gh_id, day));"
            "CREATE TABLE IF NOT EXISTS social_sync (gh_id INTEGER PRIMARY KEY, at INTEGER, ok INTEGER);"
            "CREATE TABLE IF NOT EXISTS chat (id INTEGER PRIMARY KEY AUTOINCREMENT, ch TEXT NOT NULL, gh_id INTEGER NOT NULL,"
            " body TEXT NOT NULL, reply_to INTEGER, ts INTEGER NOT NULL, edited INTEGER, deleted INTEGER NOT NULL DEFAULT 0);"
            "CREATE INDEX IF NOT EXISTS chat_ch ON chat(ch, id);"
            "CREATE TABLE IF NOT EXISTS chat_reactions (msg INTEGER, gh_id INTEGER, e TEXT, PRIMARY KEY (msg, gh_id, e));"
            "CREATE TABLE IF NOT EXISTS project_stars (project INTEGER, gh_id INTEGER, ts INTEGER, PRIMARY KEY (project, gh_id));"
            "DROP TABLE IF EXISTS social_premium;"  # Premium used to be given by hand; now it is only earned
            # the audit log is pruned after 180 days; the contribution graph keeps its own daily counts
            "CREATE TABLE IF NOT EXISTS social_days (gh_id INTEGER, day TEXT, kind TEXT, n INTEGER,"
            " PRIMARY KEY (gh_id, day, kind));"
            "CREATE TABLE IF NOT EXISTS social_meta (k TEXT PRIMARY KEY, v TEXT);"
            "CREATE TABLE IF NOT EXISTS social_feed (id INTEGER PRIMARY KEY AUTOINCREMENT, gh_id INTEGER NOT NULL,"
            " kind TEXT NOT NULL, target TEXT NOT NULL, ts INTEGER NOT NULL);"
            "CREATE TABLE IF NOT EXISTS feed_reactions (item INTEGER, gh_id INTEGER, e TEXT, PRIMARY KEY (item, gh_id, e));"
            "CREATE TABLE IF NOT EXISTS social_night (gh_id INTEGER PRIMARY KEY, n INTEGER NOT NULL);"
            "CREATE TABLE IF NOT EXISTS social_challenges (gh_id INTEGER, week TEXT, key TEXT, at INTEGER,"
            " PRIMARY KEY (gh_id, week, key));"
            # the longest run of whole days a person's services stayed up (from the agent's checks)
            "CREATE TABLE IF NOT EXISTS social_uptime (gh_id INTEGER PRIMARY KEY, clean_days INTEGER, at INTEGER);"
        )
        self.on_feed = None  # (item) -> None: the gateway pushes it to the live feed
        if not db.execute("SELECT 1 FROM social_meta WHERE k='backfilled'").fetchone():
            # first start after the update: earlier work still counts
            try:
                rows = db.execute(f"SELECT gh_id, ts, action FROM audit WHERE ok=1 AND action IN "
                                  f"({','.join('?' * len(AUDIT_KINDS))})", tuple(AUDIT_KINDS)).fetchall()
            except sqlite3.OperationalError:  # no audit table (tests that build Social alone)
                rows = []
            for gh_id, ts, action in rows:
                self.record(gh_id, action, ts, feed=False)
            db.execute("INSERT OR REPLACE INTO social_meta VALUES ('backfilled', '1')")

    # ---- who is who

    def touch(self, gh_id: int, login: str, name: str, avatar: str) -> None:
        t = int(self.now())
        key = (login, name, avatar)
        if self._touched.get(gh_id, (0, None))[1] == key and t - self._touched[gh_id][0] < 60:
            return  # every community request calls this; write at most once a minute
        self._touched[gh_id] = (t, key)
        self.db.execute(
            "INSERT INTO social_users (gh_id, login, name, avatar, first_seen, last_seen) VALUES (?,?,?,?,?,?)"
            " ON CONFLICT(gh_id) DO UPDATE SET login=excluded.login, name=excluded.name,"
            " avatar=CASE WHEN excluded.avatar='' THEN social_users.avatar ELSE excluded.avatar END, last_seen=excluded.last_seen",
            (gh_id, login[:64], (name or login)[:80], (avatar or "")[:300], t, t))

    def ensure(self, gh_id: int, login: str, name: str, avatar: str) -> None:
        """Someone staff added who has not opened the community yet: list them all the same."""
        t = int(self.now())
        self.db.execute("INSERT OR IGNORE INTO social_users (gh_id, login, name, avatar, first_seen, last_seen)"
                        " VALUES (?,?,?,?,?,NULL)", (gh_id, login[:64], (name or login)[:80], (avatar or "")[:300], t))

    def user(self, gh_id: int) -> dict | None:
        r = self.db.execute("SELECT gh_id, login, name, avatar, first_seen, last_seen FROM social_users WHERE gh_id=?",
                            (gh_id,)).fetchone()
        return dict(zip(("gh_id", "login", "name", "avatar", "first_seen", "last_seen"), r)) if r else None

    def by_login(self, login: str) -> dict | None:
        r = self.db.execute("SELECT gh_id FROM social_users WHERE lower(login)=lower(?)", (login,)).fetchone()
        return self.user(r[0]) if r else None

    def users(self) -> list[dict]:
        return [u for u in (self.user(r[0]) for r in self.db.execute("SELECT gh_id FROM social_users ORDER BY first_seen, gh_id")) if u]

    def early(self, gh_id: int, first: int = 10) -> bool:
        ids = [r[0] for r in self.db.execute("SELECT gh_id FROM social_users ORDER BY first_seen, gh_id LIMIT ?", (first,))]
        return gh_id in ids

    # ---- profile

    def profile(self, gh_id: int) -> dict:
        row = self.db.execute("SELECT doc FROM social_profile WHERE gh_id=?", (gh_id,)).fetchone()
        try:
            doc = json.loads(row[0]) if row else {}
        except ValueError:
            doc = {}
        return {"bio": doc.get("bio", ""), "status_text": doc.get("status_text", ""), "status_emoji": doc.get("status_emoji", ""),
                "presence": doc.get("presence") if doc.get("presence") in PRESENCE else "online",
                "banner": doc.get("banner") if doc.get("banner") in BANNERS else "midnight",
                "decoration": doc.get("decoration") if doc.get("decoration") in DECORATIONS else "none",
                "name_fx": doc.get("name_fx") if doc.get("name_fx") in NAME_FX else "none",
                "effect": doc.get("effect") if doc.get("effect") in EFFECTS else "none",
                "frame": doc.get("frame") if doc.get("frame") in FRAMES else "none",
                "accent": doc.get("accent") if HEX.match(str(doc.get("accent", ""))) else "",
                "accent2": doc.get("accent2") if HEX.match(str(doc.get("accent2", ""))) else "",
                "stack": [x for x in doc.get("stack", []) if x in STACK][:STACK_MAX] if isinstance(doc.get("stack"), list) else [],
                "banner_img": doc.get("banner_img") if re.fullmatch(r"(gif|png|webp|jpg):\d{1,12}", str(doc.get("banner_img", ""))) else ""}

    def set_profile(self, gh_id: int, patch: dict, level: int) -> dict:
        """Validates every field; a cosmetic above the person's level raises PermissionError(field)."""
        cur = self.profile(gh_id)
        if "bio" in patch:
            cur["bio"] = clean_text(patch["bio"], BIO_MAX)
        if "status_text" in patch:
            cur["status_text"] = clean_text(patch["status_text"], STATUS_MAX, multiline=False)
        if "status_emoji" in patch:
            cur["status_emoji"] = clean_text(patch["status_emoji"], EMOJI_MAX, multiline=False)
        if "presence" in patch:
            if patch["presence"] not in PRESENCE:
                raise ValueError("presence")
            cur["presence"] = patch["presence"]
        for key, table in (("banner", BANNERS), ("decoration", DECORATIONS), ("name_fx", NAME_FX), ("effect", EFFECTS),
                           ("frame", FRAMES)):
            if key in patch:
                v = patch[key]
                if v not in table:
                    raise ValueError(key)
                if table[v] > level:
                    raise PermissionError(key)
                cur[key] = v
        if "accent" in patch:
            v = str(patch["accent"] or "")
            if v and not HEX.match(v):
                raise ValueError("accent")
            if v and level < ACCENT_LEVEL:
                raise PermissionError("accent")
            cur["accent"] = v.lower()
        if "accent2" in patch:
            v = str(patch["accent2"] or "")
            if v and not HEX.match(v):
                raise ValueError("accent2")
            if v and level < THEME_LEVEL:
                raise PermissionError("accent2")
            cur["accent2"] = v.lower()
        if "stack" in patch:
            v = patch["stack"]
            if not isinstance(v, list) or len(v) > STACK_MAX or any(x not in STACK for x in v):
                raise ValueError("stack")
            cur["stack"] = list(dict.fromkeys(v))
        if "banner_img" in patch:  # set only by the upload route (after it checked the file and the level)
            cur["banner_img"] = str(patch["banner_img"] or "")
        self.db.execute("INSERT INTO social_profile (gh_id, doc, updated_at) VALUES (?,?,?) ON CONFLICT(gh_id)"
                        " DO UPDATE SET doc=excluded.doc, updated_at=excluded.updated_at",
                        (gh_id, json.dumps(cur), int(self.now())))
        self._stats.pop(gh_id, None)
        return cur

    # ---- activity: what they did each day

    def record(self, gh_id: int, action: str, ts: float | None = None, target: str = "", feed: bool = True) -> None:
        """Called for every audit line; only real work (see AUDIT_KINDS) counts."""
        kind = AUDIT_KINDS.get(action)
        if kind is None or not gh_id:
            return
        ts = self.now() if ts is None else ts
        self.db.execute("INSERT INTO social_days VALUES (?,?,?,1) ON CONFLICT(gh_id, day, kind) DO UPDATE SET n=n+1",
                        (gh_id, day_of(ts), kind))
        if time.localtime(ts).tm_hour in NIGHT_HOURS:
            self.db.execute("INSERT INTO social_night VALUES (?,1) ON CONFLICT(gh_id) DO UPDATE SET n=n+1", (gh_id,))
        self._stats.pop(gh_id, None)
        if feed and kind in FEED_KINDS:
            name = feed_target(action, target)
            if name:
                self.add_feed(gh_id, kind, name, ts)

    def add_feed(self, gh_id: int, kind: str, name: str, ts: float | None = None) -> None:
        if kind not in FEED_KINDS or not name:
            return
        cur = self.db.execute("INSERT INTO social_feed (gh_id, kind, target, ts) VALUES (?,?,?,?)",
                              (gh_id, kind, name[:60], int(self.now() if ts is None else ts)))
        if cur.lastrowid and cur.lastrowid % 200 == 0:
            self.db.execute("DELETE FROM social_feed WHERE id <= ?", (cur.lastrowid - FEED_KEEP,))
            self.db.execute("DELETE FROM feed_reactions WHERE item <= ?", (cur.lastrowid - FEED_KEEP,))
        if self.on_feed is not None:
            self.on_feed(self.feed_item(cur.lastrowid))

    # ---- the live feed

    def feed_item(self, fid: int) -> dict | None:
        r = self.db.execute("SELECT id, gh_id, kind, target, ts FROM social_feed WHERE id=?", (fid,)).fetchone()
        return dict(zip(("id", "gh_id", "kind", "target", "ts"), r)) if r else None

    def feed(self, before: int | None = None, limit: int = 30) -> list[dict]:
        q, args = "SELECT id, gh_id, kind, target, ts FROM social_feed", []
        if before:
            q += " WHERE id < ?"
            args.append(before)
        q += " ORDER BY id DESC LIMIT ?"
        args.append(max(1, min(limit, 100)))
        return [dict(zip(("id", "gh_id", "kind", "target", "ts"), r)) for r in self.db.execute(q, args)]

    def feed_react(self, fid: int, gh_id: int, e: str) -> bool:
        if self.db.execute("DELETE FROM feed_reactions WHERE item=? AND gh_id=? AND e=?", (fid, gh_id, e)).rowcount:
            return False
        self.db.execute("INSERT INTO feed_reactions VALUES (?,?,?)", (fid, gh_id, e))
        return True

    def feed_reactions(self, ids: list[int]) -> dict[int, list[dict]]:
        out: dict[int, dict[str, list[int]]] = {}
        if ids:
            for item, gh_id, e in self.db.execute(
                    f"SELECT item, gh_id, e FROM feed_reactions WHERE item IN ({','.join('?' * len(ids))}) ORDER BY rowid",
                    ids):
                out.setdefault(item, {}).setdefault(e, []).append(gh_id)
        return {k: [{"e": e, "ids": v} for e, v in d.items()] for k, d in out.items()}

    # ---- uptime from the agent, challenges

    def set_uptime(self, gh_id: int, clean_days: int) -> None:
        old = self.db.execute("SELECT clean_days FROM social_uptime WHERE gh_id=?", (gh_id,)).fetchone()
        if old is None or clean_days > old[0]:  # the best run is kept: a badge once earned stays
            self.db.execute("INSERT OR REPLACE INTO social_uptime VALUES (?,?,?)", (gh_id, clean_days, int(self.now())))
            self._stats.pop(gh_id, None)

    def _week_measure(self, gh_id: int, measure: str, week: str) -> int:
        start = time.mktime(time.strptime(week, "%Y-%m-%d"))
        if measure == "chat":
            return self.db.execute("SELECT COUNT(*) FROM chat WHERE gh_id=? AND deleted=0 AND ts>=?",
                                   (gh_id, int(start))).fetchone()[0]
        if measure == "stars":
            return self.db.execute("SELECT COUNT(*) FROM project_stars WHERE gh_id=? AND ts>=?",
                                   (gh_id, int(start))).fetchone()[0]
        if measure == "night":
            return self.db.execute("SELECT COUNT(*) FROM social_feed WHERE gh_id=? AND ts>=? AND kind IN ('deploy','service')"
                                   " AND CAST(strftime('%H', ts, 'unixepoch', 'localtime') AS INTEGER) < 5",
                                   (gh_id, int(start))).fetchone()[0]
        days = {d: k for d, k in self.days(gh_id, span=8).items() if d >= week}
        if measure == "active":
            return sum(1 for k in days.values() if sum(k.values()) > 0)
        return sum(k.get(measure, 0) for k in days.values())

    def challenges(self, gh_id: int) -> dict:
        """This week's three challenges with progress; a finished one is kept (and its XP) even if undone later."""
        week = week_start(self.now())
        done = {k for (k,) in self.db.execute("SELECT key FROM social_challenges WHERE gh_id=? AND week=?", (gh_id, week))}
        items = []
        for key, title, measure, goal in week_challenges(week):
            n = self._week_measure(gh_id, measure, week)
            if n >= goal and key not in done:
                self.db.execute("INSERT OR IGNORE INTO social_challenges VALUES (?,?,?,?)", (gh_id, week, key, int(self.now())))
                done.add(key)
                self._stats.pop(gh_id, None)
            items.append({"key": key, "title": title, "goal": goal, "n": min(n, goal), "done": key in done})
        ends = time.mktime(time.strptime(week, "%Y-%m-%d")) + 7 * 86400
        return {"week": week, "ends": int(ends), "items": items, "champion": all(i["done"] for i in items),
                "xp": XP_CHALLENGE}

    def week_xp(self, gh_id: int) -> int:
        week = week_start(self.now())
        xp = 0
        for d, kinds in self.days(gh_id, span=8).items():
            if d >= week:
                xp += sum(XP.get(k, 0) * n for k, n in kinds.items()) + (XP_ACTIVE_DAY if sum(kinds.values()) else 0)
        n = self.db.execute("SELECT COUNT(*) FROM social_challenges WHERE gh_id=? AND week=?", (gh_id, week)).fetchone()[0]
        return xp + n * XP_CHALLENGE

    def project_of_week(self) -> int | None:
        """The public project with the most stars given in the last 7 days (ties: older stars, then lower id)."""
        r = self.db.execute("SELECT project, COUNT(*) c FROM project_stars WHERE ts>=? GROUP BY project"
                            " ORDER BY c DESC, project LIMIT 1", (int(self.now()) - 7 * 86400,)).fetchone()
        return r[0] if r else None

    def set_commits(self, gh_id: int, per_day: dict[str, int], since: str) -> None:
        """GitHub's answer replaces what we had from `since` on (a deleted repo drops its commits too)."""
        self.db.execute("DELETE FROM social_commits WHERE gh_id=? AND day>=?", (gh_id, since))
        self.db.executemany("INSERT INTO social_commits VALUES (?,?,?)",
                            [(gh_id, d, int(n)) for d, n in per_day.items() if n > 0 and re.fullmatch(r"\d{4}-\d{2}-\d{2}", d)])
        self.db.execute("INSERT OR REPLACE INTO social_sync VALUES (?,?,1)", (gh_id, int(self.now())))
        self._stats.pop(gh_id, None)

    def sync_failed(self, gh_id: int) -> None:
        self.db.execute("INSERT OR REPLACE INTO social_sync VALUES (?,?,0)", (gh_id, int(self.now())))

    def synced_at(self, gh_id: int) -> tuple[int, bool] | None:
        r = self.db.execute("SELECT at, ok FROM social_sync WHERE gh_id=?", (gh_id,)).fetchone()
        return (r[0], bool(r[1])) if r else None

    def days(self, gh_id: int, span: int = 371) -> dict[str, dict[str, int]]:
        """{day: {kind: count}} for the last `span` days (53 weeks, like GitHub's graph)."""
        since = self.now() - span * 86400
        out: dict[str, dict[str, int]] = {}
        for day, kind, n in self.db.execute("SELECT day, kind, n FROM social_days WHERE gh_id=? AND day>=?",
                                            (gh_id, day_of(since))):
            out.setdefault(day, {})[kind] = n
        for day, n in self.db.execute("SELECT day, n FROM social_commits WHERE gh_id=? AND day>=?",
                                      (gh_id, day_of(since))):
            out.setdefault(day, {})["commit"] = n
        return out

    def messages_by(self, gh_id: int) -> int:
        return self.db.execute("SELECT COUNT(*) FROM chat WHERE gh_id=? AND deleted=0", (gh_id,)).fetchone()[0]

    def stats(self, gh_id: int) -> dict:
        """Totals, streaks, XP and level — cached for a minute (the chat asks for every author)."""
        hit = self._stats.get(gh_id)
        if hit and self.now() - hit[0] < 60:
            st = hit[1]
        else:
            days = self.days(gh_id)
            totals = {k: 0 for k in XP}
            for d in days.values():
                for k, n in d.items():
                    totals[k] = totals.get(k, 0) + n
            active = {d for d, kinds in days.items() if sum(kinds.values()) > 0}
            cur, longest = streaks(active, day_of(self.now()))
            won = self.db.execute("SELECT COUNT(*) FROM social_challenges WHERE gh_id=?", (gh_id,)).fetchone()[0]
            xp = sum(totals[k] * XP[k] for k in XP) + len(active) * XP_ACTIVE_DAY + won * XP_CHALLENGE
            night = self.db.execute("SELECT n FROM social_night WHERE gh_id=?", (gh_id,)).fetchone()
            up = self.db.execute("SELECT clean_days FROM social_uptime WHERE gh_id=?", (gh_id,)).fetchone()
            champ = self.db.execute("SELECT COUNT(*) FROM (SELECT week FROM social_challenges WHERE gh_id=? GROUP BY week"
                                    f" HAVING COUNT(*) >= {WEEK_PICK})", (gh_id,)).fetchone()[0]
            st = {"totals": totals, "active_days": len(active), "streak": cur, "longest": longest, "xp": xp,
                  "messages": self.messages_by(gh_id), "today": sum(days.get(day_of(self.now()), {}).values()),
                  "challenges": won, "champion_weeks": champ, "night": night[0] if night else 0,
                  "uptime_days": up[0] if up else 0}
            self._stats[gh_id] = (self.now(), st)
        lv = level_of(st["xp"])
        return {**st, "level": {**lv, "perks": lv["n"]}}

    def forget_stats(self, gh_id: int) -> None:
        self._stats.pop(gh_id, None)

    # ---- chat

    def post(self, ch: str, gh_id: int, body: str, reply_to: int | None) -> int:
        if reply_to is not None and not self.db.execute("SELECT 1 FROM chat WHERE id=? AND ch=? AND deleted=0",
                                                        (reply_to, ch)).fetchone():
            reply_to = None
        mid = self.db.execute("INSERT INTO chat (ch, gh_id, body, reply_to, ts) VALUES (?,?,?,?,?)",
                              (ch, gh_id, body, reply_to, int(self.now()))).lastrowid
        if mid % 200 == 0:  # keep the newest messages of each channel; old ones go with their reactions
            cut = self.db.execute("SELECT id FROM chat WHERE ch=? ORDER BY id DESC LIMIT 1 OFFSET ?",
                                  (ch, KEEP_PER_CHANNEL)).fetchone()
            if cut:
                self.db.execute("DELETE FROM chat_reactions WHERE msg IN (SELECT id FROM chat WHERE ch=? AND id<=?)", (ch, cut[0]))
                self.db.execute("DELETE FROM chat WHERE ch=? AND id<=?", (ch, cut[0]))
        return mid

    def last_by(self, gh_id: int) -> tuple[str, int] | None:
        r = self.db.execute("SELECT body, ts FROM chat WHERE gh_id=? AND deleted=0 ORDER BY id DESC LIMIT 1", (gh_id,)).fetchone()
        return (r[0], r[1]) if r else None

    def message(self, mid: int) -> dict | None:
        r = self.db.execute("SELECT id, ch, gh_id, body, reply_to, ts, edited, deleted FROM chat WHERE id=?", (mid,)).fetchone()
        return dict(zip(("id", "ch", "gh_id", "body", "reply_to", "ts", "edited", "deleted"), r)) if r else None

    def edit(self, mid: int, body: str) -> None:
        self.db.execute("UPDATE chat SET body=?, edited=? WHERE id=?", (body, int(self.now()), mid))

    def delete(self, mid: int) -> None:
        self.db.execute("UPDATE chat SET deleted=1, body='' WHERE id=?", (mid,))
        self.db.execute("DELETE FROM chat_reactions WHERE msg=?", (mid,))

    def react(self, mid: int, gh_id: int, e: str) -> bool:
        """Toggle; True when the reaction is now on."""
        if self.db.execute("DELETE FROM chat_reactions WHERE msg=? AND gh_id=? AND e=?", (mid, gh_id, e)).rowcount:
            return False
        self.db.execute("INSERT INTO chat_reactions VALUES (?,?,?)", (mid, gh_id, e))
        return True

    def stars_on(self, ids: list[int]) -> dict[int, list[int]]:
        """Who starred each message, oldest star first."""
        out: dict[int, list[int]] = {}
        if not ids:
            return out
        marks = ",".join("?" * len(ids))
        for msg, gh_id in self.db.execute(
                f"SELECT msg, gh_id FROM chat_reactions WHERE e=? AND msg IN ({marks}) ORDER BY rowid", (STAR, *ids)):
            out.setdefault(msg, []).append(gh_id)
        return out

    def dms_of(self, gh_id: int) -> list[dict]:
        """Someone's private conversations, newest first: the other person and the last message."""
        rows = self.db.execute(
            "SELECT c.ch, c.id, c.gh_id, c.body, c.ts, c.deleted FROM chat c JOIN (SELECT ch, MAX(id) AS last FROM chat"
            " WHERE ch LIKE ? OR ch LIKE ? GROUP BY ch) l ON c.id = l.last ORDER BY c.id DESC",
            (f"dm:{gh_id}:%", f"dm:%:{gh_id}")).fetchall()
        out = []
        for ch, mid, author, body, ts, deleted in rows:
            pair = dm_pair(ch)
            if not pair or gh_id not in pair:
                continue
            peer = pair[1] if pair[0] == gh_id else pair[0]
            out.append({"ch": ch, "peer": peer, "last": {"id": mid, "author": author, "body": "" if deleted else body[:140],
                                                          "ts": ts, "deleted": bool(deleted)}})
        return out

    def reactions(self, ids: list[int]) -> dict[int, list[dict]]:
        out: dict[int, dict[str, list[int]]] = {}
        if not ids:
            return {}
        marks = ",".join("?" * len(ids))
        for msg, gh_id, e in self.db.execute(
                f"SELECT msg, gh_id, e FROM chat_reactions WHERE msg IN ({marks}) ORDER BY rowid", ids):
            out.setdefault(msg, {}).setdefault(e, []).append(gh_id)
        return {m: [{"e": e, "ids": who} for e, who in by.items()] for m, by in out.items()}

    def history(self, ch: str, before: int | None = None, after: int | None = None, limit: int = 50) -> list[dict]:
        cols = "id, ch, gh_id, body, reply_to, ts, edited, deleted"
        if after is not None:
            rows = self.db.execute(f"SELECT {cols} FROM chat WHERE ch=? AND id>? ORDER BY id LIMIT ?", (ch, after, limit))
            out = [dict(zip(cols.split(", "), r)) for r in rows]
        else:
            rows = self.db.execute(f"SELECT {cols} FROM chat WHERE ch=? AND id<? ORDER BY id DESC LIMIT ?",
                                   (ch, before if before is not None else 2**62, limit))
            out = [dict(zip(cols.split(", "), r)) for r in rows][::-1]
        return out

    # ---- stars on public projects

    def star(self, pid: int, gh_id: int) -> bool:
        if self.db.execute("DELETE FROM project_stars WHERE project=? AND gh_id=?", (pid, gh_id)).rowcount:
            return False
        self.db.execute("INSERT INTO project_stars VALUES (?,?,?)", (pid, gh_id, int(self.now())))
        return True

    def stars(self) -> dict[int, list[int]]:
        out: dict[int, list[int]] = {}
        for pid, gh_id in self.db.execute("SELECT project, gh_id FROM project_stars ORDER BY ts"):
            out.setdefault(pid, []).append(gh_id)
        return out

    def stars_since(self, since: int) -> dict[int, int]:
        return dict(self.db.execute("SELECT project, COUNT(*) FROM project_stars WHERE ts>=? GROUP BY project", (since,)))

    def forget_project(self, pid: int) -> None:
        self.db.execute("DELETE FROM project_stars WHERE project=?", (pid,))


def dm_channel(a: int, b: int) -> str:
    """The private conversation of two people (the same name whoever writes first)."""
    lo, hi = sorted((int(a), int(b)))
    return f"dm:{lo}:{hi}"


def dm_pair(ch: str) -> tuple[int, int] | None:
    m = DM_RE.match(ch or "")
    if not m:
        return None
    lo, hi = int(m.group(1)), int(m.group(2))
    return (lo, hi) if lo < hi else None


def badges(st: dict, role: str, early: bool) -> list[str]:
    """Earned badges, most important first. The panel has the icon and the words for each key."""
    out = [role]
    t = st["totals"]
    if early:
        out.append("early")
    for n, key in ((100, "streak100"), (30, "streak30"), (7, "streak7")):
        if st["longest"] >= n:
            out.append(key)
            break
    if t.get("commit", 0) >= 100:
        out.append("committer")
    if t.get("deploy", 0) >= 50:
        out.append("shipper")
    elif t.get("deploy", 0) >= 1:
        out.append("first_deploy")
    if t.get("project", 0) >= 5:
        out.append("builder")
    if st.get("messages", 0) >= 100:
        out.append("chatter")
    if st.get("night", 0) >= 10:
        out.append("night_owl")
    if st.get("uptime_days", 0) >= 30:
        out.append("ironclad")
    elif st.get("uptime_days", 0) >= 7:
        out.append("steady")
    if st.get("champion_weeks", 0) >= 1:
        out.append("champion")
    if st.get("challenges", 0) >= 1 and st.get("champion_weeks", 0) == 0:
        out.append("challenger")
    if st["level"]["n"] >= MAX_LEVEL:
        out.append("legend")
    return out


def feed_target(action: str, target: str) -> str:
    """The project or service a feed line is about, from the audit target ("apps/<name>/deploy", "apps", "<name>")."""
    if action == "api.deploy":
        parts = target.split("/")
        return parts[1] if len(parts) == 3 and parts[0] == "apps" else ""
    if action in ("api.apps", "api.databases"):
        return ""  # created through the raw API: the gateway records these by name itself
    return target[:60]


def public_card(u: dict, prof: dict, st: dict, role: str, early: bool) -> dict[str, Any]:
    """What anyone in the community may see about a person (never their projects' secrets)."""
    return {"gh_id": u["gh_id"], "login": u["login"], "name": u.get("name") or u["login"], "avatar": u.get("avatar", ""),
            "role": role, "level": st["level"], "streak": st["streak"],
            "status_text": prof["status_text"], "status_emoji": prof["status_emoji"],
            "banner": prof["banner"], "decoration": prof["decoration"], "name_fx": prof["name_fx"], "effect": prof["effect"],
            "frame": prof["frame"],
            "accent": prof["accent"], "accent2": prof["accent2"],
            "stack": prof["stack"],
            # an uploaded banner shows only while its owner still has the perk
            "banner_img": f"/api/social/media/banner/{u['gh_id']}/{prof['banner_img'].split(':')[1]}"
            if prof["banner_img"] and st["level"]["perks"] >= CUSTOM_BANNER_LEVEL else "",
            "badges": badges(st, role, early)}
