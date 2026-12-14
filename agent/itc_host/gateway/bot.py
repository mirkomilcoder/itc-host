"""ITC-HOST Telegram bot: each panel user links their own Telegram, gets their projects,
a small live chart and alerts. Long polling (outbound only) — works without a public domain.

Linking: the panel gives a one-time t.me/<bot>?start=<code> link (15 min). /start <code>
in a private chat binds that chat to the panel user; /stop or the panel unlinks it.
The bot token lives in <state>/bot.json (0600) and is never logged or sent to the browser.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import html
import json
import logging
import os
import re
import secrets
import sqlite3
import time
import zlib
from pathlib import Path
from typing import Any, Awaitable, Callable
from urllib.parse import parse_qsl

from aiohttp import ClientSession, ClientTimeout, FormData

log = logging.getLogger("itc.gateway.bot")

TOKEN_RE = re.compile(r"^\d{5,15}:[A-Za-z0-9_-]{30,60}$")
LINK_TTL = 15 * 60
WEBAPP_TTL = 60 * 60  # a Mini App launch signs in only within an hour of opening, and only once
WIDGET_RETRY_S = 6 * 3600  # Telegram turned widgets off for ordinary bots on 2026-11-13; retry now and then
SPARK = "▁▂▃▄▅▆▇█"
STATE_ICON = {"running": "🟢", "building": "🟡", "failed": "🔴", "stopped": "⚪️"}
SEV_ICON = {"crit": "🔴", "warn": "🟡", "info": "ℹ️", "ok": "🟢"}

AgentGet = Callable[[str], Awaitable[Any]]


def e(v: Any) -> str:
    return html.escape(str(v), quote=False)


def spark(vals: list[float], width: int = 24) -> str:
    if not vals:
        return ""
    step = max(1, len(vals) // width)
    pts = [max(vals[i:i + step]) for i in range(0, len(vals), step)][-width:]
    top = max(max(pts), 1.0)
    return "".join(SPARK[min(len(SPARK) - 1, int(v / top * (len(SPARK) - 1)))] for v in pts)


def _points(vals: list[float], n: int = 48) -> list[float]:
    step = max(1, -(-len(vals) // n))
    return [max(vals[i:i + step]) for i in range(0, len(vals), step)][-n:]


def chart_html(title: str, charts: list[tuple[str, str, list[float], float | None]], foot: str = "") -> str:
    """Static HTML widget (Bot API 10.4 sendWidget): inline SVG area charts, Telegram theme colours.
    charts: (label, colour, values 0-100, current). No JS — the data is baked in."""
    rows = []
    for label, color, vals, now in charts:
        pts = _points(vals) or [0.0]
        if len(pts) == 1:
            pts = pts * 2
        dx = 300 / (len(pts) - 1)
        line = " ".join(f"{i * dx:.1f},{60 - min(100.0, max(0.0, v)) * 0.56:.1f}" for i, v in enumerate(pts))
        cur = now if now is not None else pts[-1]
        rows.append(
            f'<div class="r"><div class="h"><span>{e(label)}</span><b style="color:{color}">{cur:.0f}%</b></div>'
            f'<svg viewBox="0 0 300 60" preserveAspectRatio="none">'
            f'<line x1="0" y1="32" x2="300" y2="32" class="g"/>'
            f'<polygon points="0,60 {line} 300,60" fill="{color}" fill-opacity=".18"/>'
            f'<polyline points="{line}" fill="none" stroke="{color}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>'
            f'</svg><div class="f"><span>1 soat oldin</span><span>eng yuqori {max(pts):.0f}%</span><span>hozir</span></div></div>')
    return ("<style>*{box-sizing:border-box;margin:0}body{font:14px system-ui,sans-serif;padding:12px;"
            "color:var(--tg-theme-text-color,#111);background:var(--tg-theme-bg-color,#fff)}"
            ".t{font-weight:700;font-size:15px;margin-bottom:10px}.r{margin-bottom:12px}"
            ".h{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:4px}.h b{font-size:18px}"
            "svg{display:block;width:100%;height:64px}.g{stroke:var(--tg-theme-hint-color,#999);stroke-opacity:.25;stroke-dasharray:3 4}"
            ".f,.x{display:flex;justify-content:space-between;font-size:11px;color:var(--tg-theme-hint-color,#888);margin-top:2px}"
            ".x{font-size:13px;margin-top:4px}</style>"
            f'<div class="t">{e(title)}</div>{"".join(rows)}' + (f'<div class="x">{e(foot)}</div>' if foot else ""))


def widget_fits(doc: str) -> bool:
    raw = doc.encode()
    return 0 < len(raw) <= 32768 and b"\x00" not in raw and len(zlib.compress(raw, 9)) <= 4096


FONT = {  # 5x7 bitmap glyphs for chart labels
    "0": "01110 10001 10011 10101 11001 10001 01110", "1": "00100 01100 00100 00100 00100 00100 01110",
    "2": "01110 10001 00001 00010 00100 01000 11111", "3": "11110 00001 00001 01110 00001 00001 11110",
    "4": "00010 00110 01010 10010 11111 00010 00010", "5": "11111 10000 11110 00001 00001 10001 01110",
    "6": "00110 01000 10000 11110 10001 10001 01110", "7": "11111 00001 00010 00100 01000 01000 01000",
    "8": "01110 10001 10001 01110 10001 10001 01110", "9": "01110 10001 10001 01111 00001 00010 01100",
    "%": "11000 11001 00010 00100 01000 10011 00011", ".": "00000 00000 00000 00000 00000 01100 01100",
    "C": "01110 10001 10000 10000 10000 10001 01110", "P": "11110 10001 10001 11110 10000 10000 10000",
    "U": "10001 10001 10001 10001 10001 10001 01110", "R": "11110 10001 10001 11110 10100 10010 10001",
    "A": "01110 10001 10001 11111 10001 10001 10001", "M": "10001 11011 10101 10101 10001 10001 10001",
    "?": "01110 10001 00001 00010 00100 00000 00100", " ": "00000 00000 00000 00000 00000 00000 00000",
}


def chart_png(series: list[tuple[tuple[int, int, int], list[float], str]], w: int = 720, panel: int = 170) -> bytes:
    """Area charts (0-100 %) as a PNG, one labelled panel per series — no imaging library needed.
    Sent with sendPhoto while Telegram does not let ordinary bots send widgets."""
    bg, grid, gap = (16, 13, 32), (52, 45, 90), 14
    h = gap + len(series) * (panel + gap)
    px = bytearray(bytes(bg) * (w * h))

    def put(x: int, y: int, c: tuple[int, int, int]) -> None:
        if 0 <= x < w and 0 <= y < h:
            i = (y * w + x) * 3
            px[i:i + 3] = bytes(c)

    pad = 16
    def text(x: int, y: int, s: str, c: tuple[int, int, int], k: int = 3) -> None:
        for ch in s.upper():
            for r, row in enumerate(FONT.get(ch, FONT["?"]).split()):
                for col, bit in enumerate(row):
                    if bit == "1":
                        for dy in range(k):
                            for dx in range(k):
                                put(x + col * k + dx, y + r * k + dy, c)
            x += 6 * k

    for n, (color, vals, label) in enumerate(series):
        top = gap + n * (panel + gap)
        for q in (0.25, 0.5, 0.75):  # dashed grid at 25/50/75 %
            gy = top + round(panel * q)
            for x in range(pad, w - pad):
                if x % 8 < 4:
                    put(x, gy, grid)
        pts = _points(vals, 120) or [0.0]
        if len(pts) == 1:
            pts = pts * 2
        span = w - 2 * pad
        ys = []
        for x in range(span):
            f = x / (span - 1) * (len(pts) - 1)
            i = min(int(f), len(pts) - 2)
            v = pts[i] + (pts[i + 1] - pts[i]) * (f - i)
            ys.append(top + panel - 1 - round(min(100.0, max(0.0, v)) / 100 * (panel - 1)))
        fill = tuple(round(b + (c - b) * 0.28) for b, c in zip(bg, color))
        for x, y in enumerate(ys):
            for yy in range(y, top + panel):
                put(pad + x, yy, fill)
        for x, y in enumerate(ys):  # 3 px line, joined vertically so steep parts have no gaps
            prev = ys[x - 1] if x else y
            for yy in range(min(prev, y) - 1, max(prev, y) + 2):
                put(pad + x, yy, color)
        lx, ly = pad + span - 1, ys[-1]
        for dx in range(-5, 6):  # "now" dot
            for dy in range(-5, 6):
                if dx * dx + dy * dy <= 25:
                    put(lx + dx - 3, ly + dy, (255, 255, 255) if dx * dx + dy * dy <= 6 else color)
        text(pad + 4, top + 8, label, (236, 232, 250))  # drawn last so the area never hides it
    raw = b"".join(b"\x00" + bytes(px[y * w * 3:(y + 1) * w * 3]) for y in range(h))

    def chunk(kind: bytes, data: bytes) -> bytes:
        return len(data).to_bytes(4, "big") + kind + data + zlib.crc32(kind + data).to_bytes(4, "big")
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", w.to_bytes(4, "big") + h.to_bytes(4, "big") + b"\x08\x02\x00\x00\x00")
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def bar(pct: float | None, width: int = 10) -> str:
    if pct is None:
        return "—"
    n = max(0, min(width, round(pct / 100 * width)))
    return "█" * n + "░" * (width - n)


def ago(ts: int | None) -> str:
    if not ts:
        return "—"
    d = int(time.time()) - int(ts)
    if d < 60:
        return "hozirgina"
    if d < 3600:
        return f"{d // 60} daqiqa oldin"
    if d < 86400:
        return f"{d // 3600} soat oldin"
    return f"{d // 86400} kun oldin"


def app_state(a: dict) -> str:
    d = a.get("last_deploy") or {}
    if d.get("state") == "running":
        return "building"
    if a.get("stats"):
        return "running"
    if d.get("state") in ("failed", "error"):
        return "failed"
    return "stopped"


DIGEST_AT = 4  # more notes than this for one chat in one pass become a single summary


class Note:
    """One Telegram notice made from a panel event."""

    __slots__ = ("level", "pref", "head", "app", "detail", "supers")

    def __init__(self, level: str, pref: str, head: str, app: str = "", detail: str = "", supers: bool = False):
        self.level, self.pref, self.head, self.app, self.detail = level, pref, head, app, detail
        self.supers = supers  # only for the owner and the super admins (e.g. Cloudflare limits that cost money)

    def html(self) -> str:
        text = f"{SEV_ICON.get(self.level, '•')} <b>{e(self.head)}</b>"
        if self.app:
            text += f"\n📁 <code>{e(self.app)}</code>"
        if self.detail:
            text += f"\n<blockquote>{e(self.detail[:500])}</blockquote>"
        return text

    def line(self) -> str:
        return f"{SEV_ICON.get(self.level, '•')} {e(self.head)}" + (f" — <code>{e(self.app)}</code>" if self.app else "")


# panel events worth a message, by title prefix: (level, preference, headline). Everything else (someone's own
# action in the panel, audit entries, a deploy starting) stays in the panel: it is noise in a chat.
APP_NOTES: list[tuple[str, str, str, str]] = [
    ("Servis ishlamay qoldi:", "crit", "alerts", "Servis ishlamay qoldi"),
    ("Deploy xato bilan tugadi:", "crit", "deploys", "Deploy xato bilan tugadi"),
    ("Servis xato bilan to'xtadi va qayta ishga tushdi:", "warn", "alerts", "Servis yiqildi va qayta ishga tushdi"),
    ("Servis yana ishlayapti:", "ok", "alerts", "Servis yana ishlayapti"),
    ("Deploy tugadi:", "ok", "deploys", "Deploy muvaffaqiyatli tugadi"),
]


DOMAINS_LIMIT = "domains:limit"  # paas.api_apps: owners' own domains reached the warning mark


def classify(ev: dict) -> Note | None:
    title, detail, sev = str(ev.get("title") or ""), str(ev.get("detail") or ""), ev.get("severity", "info")
    cid = str(ev.get("check_id") or "")
    if cid == DOMAINS_LIMIT:
        return Note("warn", "alerts", title, detail=detail, supers=True)
    if cid.startswith("app:"):
        for prefix, level, pref, head in APP_NOTES:
            if title.startswith(prefix):
                return Note(level, pref, head, cid[4:], detail)
        return None
    kind = ev.get("kind")
    if kind == "problem" and sev in ("warn", "crit"):
        return Note(sev, "alerts", title, detail=detail)
    if kind == "recovered":
        return Note("ok", "alerts", title)
    if kind == "action" and ev.get("actor") == "guardian" and sev in ("warn", "crit"):
        return Note(sev, "alerts", title, detail=detail)  # self-healing failed or needs a person
    return None


def digest(notes: list[Note]) -> str:
    bad = sum(1 for x in notes if x.level == "crit")
    head = f"🔴 <b>{bad} ta jiddiy hodisa</b> va yana {len(notes) - bad} ta" if bad else f"<b>{len(notes)} ta yangi hodisa</b>"
    lines = [x.line() for x in sorted(notes, key=lambda x: {"crit": 0, "warn": 1}.get(x.level, 2))[:12]]
    more = f"\n… va yana {len(notes) - 12} ta — panelda" if len(notes) > 12 else ""
    return head + "\n\n" + "\n".join(lines) + more


class Links:
    """chat ↔ panel user, in the gateway's people.db."""

    def __init__(self, db: sqlite3.Connection):
        self.db = db
        db.execute("CREATE TABLE IF NOT EXISTS telegram (gh_id INTEGER PRIMARY KEY, chat_id INTEGER UNIQUE,"
                   " tg_username TEXT, linked_at INTEGER, login TEXT, name TEXT)")

    def link(self, gh_id: int, chat_id: int, username: str, login: str = "", name: str = "") -> None:
        self.db.execute("DELETE FROM telegram WHERE chat_id=? OR gh_id=?", (chat_id, gh_id))
        self.db.execute("INSERT INTO telegram VALUES (?,?,?,?,?,?)",
                        (gh_id, chat_id, username[:64], int(time.time()), login[:64], name[:80]))

    def who(self, gh_id: int) -> tuple[str, str]:
        r = self.db.execute("SELECT login, name FROM telegram WHERE gh_id=?", (gh_id,)).fetchone()
        return (r[0] or "", r[1] or "") if r else ("", "")

    def unlink(self, gh_id: int | None = None, chat_id: int | None = None) -> bool:
        if gh_id is not None:
            return self.db.execute("DELETE FROM telegram WHERE gh_id=?", (gh_id,)).rowcount > 0
        return self.db.execute("DELETE FROM telegram WHERE chat_id=?", (chat_id,)).rowcount > 0

    def of_user(self, gh_id: int) -> dict | None:
        r = self.db.execute("SELECT chat_id, tg_username, linked_at FROM telegram WHERE gh_id=?", (gh_id,)).fetchone()
        return {"chat_id": r[0], "username": r[1], "linked_at": r[2]} if r else None

    def user_of(self, chat_id: int) -> int | None:
        r = self.db.execute("SELECT gh_id FROM telegram WHERE chat_id=?", (chat_id,)).fetchone()
        return r[0] if r else None

    def all(self) -> dict[int, int]:
        return dict(self.db.execute("SELECT gh_id, chat_id FROM telegram").fetchall())

    # what each person wants to hear about; the admin's bot settings still switch a kind off for everyone
    PREFS = ("deploys", "failures_only", "alerts", "logins", "cron")
    _PREF_DEFAULT = {"deploys": True, "failures_only": False, "alerts": True, "logins": True, "cron": True}

    def prefs(self, gh_id: int) -> dict[str, bool]:
        self.db.execute("CREATE TABLE IF NOT EXISTS notify_prefs (gh_id INTEGER PRIMARY KEY, doc TEXT)")
        r = self.db.execute("SELECT doc FROM notify_prefs WHERE gh_id=?", (gh_id,)).fetchone()
        try:
            saved = json.loads(r[0]) if r else {}
        except ValueError:
            saved = {}
        return {k: bool(saved.get(k, d)) for k, d in self._PREF_DEFAULT.items()}

    def set_prefs(self, gh_id: int, changes: dict[str, bool]) -> None:
        p = {**self.prefs(gh_id), **{k: bool(v) for k, v in changes.items() if k in self.PREFS}}
        self.db.execute("INSERT OR REPLACE INTO notify_prefs VALUES (?,?)", (gh_id, json.dumps(p)))


class Bot:
    def __init__(self, state_dir: Path, people, links: Links, agent_get: AgentGet,
                 role_of: Callable[[int], str | None], panel_url: Callable[[], str]):
        self.path = state_dir / "bot.json"
        self.people, self.links, self.agent_get = people, links, agent_get
        self.role_of, self.panel_url = role_of, panel_url
        self.codes: dict[str, tuple[int, float, str, str]] = {}
        self.conf = self._load()
        self.me: dict = {}
        self.error = ""
        self.last_error = ""
        self.widget_retry_at = 0.0
        self.http: ClientSession | None = None
        self.admins_changed: Callable[[], None] = lambda: None  # the gateway refreshes the outage alert Worker
        self._wake = asyncio.Event()
        self.used: dict[str, float] = {}  # Mini App launches already turned into a session

    # ---- settings (super admin)

    def _load(self) -> dict:
        try:
            return json.loads(self.path.read_text())
        except (OSError, ValueError):
            return {}

    def _save(self) -> None:
        tmp = self.path.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(self.conf, f)
        tmp.replace(self.path)

    def public(self) -> dict:
        """What the panel may show: never the token itself."""
        t = self.conf.get("token", "")
        return {"configured": bool(t), "enabled": bool(self.conf.get("enabled", True)) and bool(t),
                "username": self.conf.get("username", ""), "name": self.conf.get("name", ""),
                "token_hint": (t.split(":")[0] + ":…" + t[-4:]) if t else "", "error": self.error,
                "notify": self.notify_conf(), "linked": len(self.links.all())}

    def notify_conf(self) -> dict:
        n = self.conf.get("notify") or {}
        return {k: bool(n.get(k, True)) for k in ("deploys", "alerts", "power", "logins")}

    async def set_token(self, token: str) -> dict:
        token = token.strip()
        if not TOKEN_RE.match(token):
            raise ValueError("token")
        me = await self._call("getMe", token=token)
        if not me or not me.get("is_bot"):
            raise ValueError("token_rejected")
        self.conf.update(token=token, username=me.get("username", ""), name=me.get("first_name", ""), enabled=True)
        self.conf.pop("offset", None)
        self._save()
        await self._call("setMyCommands", {"commands": [
            {"command": "start", "description": "Bosh menyu: loyihalar va holat"},
            {"command": "loyihalar", "description": "Loyihalarim"},
            {"command": "server", "description": "Server holati (grafik bilan)"},
            {"command": "log", "description": "Loyiha logi: /log nomi"},
            {"command": "stop", "description": "Telegramni paneldan uzish"},
        ]})
        self.error = ""
        self.conf.pop("menu_url", None)
        await self.ensure_menu()
        self._wake.set()
        return self.public()

    def update_settings(self, enabled: bool | None, notify: dict | None) -> dict:
        if enabled is not None:
            self.conf["enabled"] = bool(enabled)
        if isinstance(notify, dict):
            cur = self.notify_conf()
            cur.update({k: bool(v) for k, v in notify.items() if k in cur})
            self.conf["notify"] = cur
        self._save()
        self._wake.set()
        return self.public()

    def remove_token(self) -> dict:
        self.conf = {k: v for k, v in self.conf.items() if k in ("notify", "last_event", "boot_id")}
        self._save()
        return self.public()

    # ---- linking (any panel user)

    def link_url(self, gh_id: int, login: str, name: str) -> str:
        if not self._active() or not self.conf.get("username"):
            raise ValueError("bot_not_configured")
        now = time.monotonic()
        self.codes = {c: v for c, v in self.codes.items() if v[1] > now and v[0] != gh_id}
        code = secrets.token_urlsafe(18)
        self.codes[code] = (gh_id, now + LINK_TTL, login, name)
        return f"https://t.me/{self.conf['username']}?start={code}"

    # ---- Mini App (the panel inside Telegram)

    def webapp_url(self) -> str:
        url = self.panel_url()
        return url + "/tg" if url.startswith("https://") else ""

    async def ensure_menu(self) -> None:
        """The chat's menu button opens the panel as a Mini App (Telegram allows only https)."""
        url = self.webapp_url()
        if not url or not self._active():
            return
        if self.conf.get("menu_url") == url:
            return
        ok = await self._call("setChatMenuButton", {"menu_button": {"type": "web_app", "text": "Panel", "web_app": {"url": url}}})
        if ok:
            self.conf["menu_url"] = url
            self._save()

    def verify_webapp(self, init_data: str) -> dict:
        """Check Telegram's signature on a Mini App launch (HMAC-SHA256 keyed by the bot token, as in
        core.telegram.org/bots/webapps); the user it names is who opened the app. One use, one hour."""
        tok = self.conf.get("token", "")
        if not tok or not init_data or len(init_data) > 4096:
            raise ValueError("bad")
        pairs = dict(parse_qsl(init_data, keep_blank_values=True, strict_parsing=False))
        got = pairs.pop("hash", "")
        check = "\n".join(f"{k}={v}" for k, v in sorted(pairs.items()))
        secret = hmac.new(b"WebAppData", tok.encode(), hashlib.sha256).digest()
        want = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
        if not got or not hmac.compare_digest(want, got):
            raise ValueError("bad")
        try:
            age = time.time() - int(pairs.get("auth_date", "0"))
            user = json.loads(pairs.get("user", "{}"))
        except ValueError:
            raise ValueError("bad")
        if not 0 <= age + 60 < WEBAPP_TTL or not isinstance(user, dict) or not isinstance(user.get("id"), int):
            raise ValueError("expired")
        now = time.monotonic()
        self.used = {h: t for h, t in self.used.items() if t > now}
        if got in self.used:
            raise ValueError("used")
        self.used[got] = now + WEBAPP_TTL
        return user

    # ---- Telegram API

    async def _call(self, method: str, payload: dict | None = None, token: str | None = None, timeout: float = 20,
                    form: FormData | None = None) -> Any:
        tok = token or self.conf.get("token", "")
        if not tok or self.http is None:
            return None
        try:
            async with self.http.post(f"https://api.telegram.org/bot{tok}/{method}", **({"data": form} if form is not None else {"json": payload or {}}),
                                      timeout=ClientTimeout(total=timeout)) as r:
                body = await r.json(content_type=None)
        except Exception as ex:  # noqa: BLE001 — never log the URL (it holds the token)
            log.warning("telegram %s failed: %s", method, type(ex).__name__)
            return None
        if not body.get("ok"):
            self.last_error = str(body.get("description", ""))
            if method != "getUpdates":
                log.warning("telegram %s: %s", method, str(body.get("description", ""))[:120])
            if body.get("error_code") == 401:
                self.error = "Token bekor qilingan (BotFather) — yangisini kiriting"
            return None
        return body.get("result")

    async def send(self, chat_id: int, text: str, buttons: list | None = None) -> None:
        payload: dict = {"chat_id": chat_id, "text": text[:4000], "parse_mode": "HTML",
                         "disable_web_page_preview": True}
        if buttons:
            payload["reply_markup"] = {"inline_keyboard": buttons}
        await self._call("sendMessage", payload)

    async def send_widget(self, chat_id: int, doc: str, caption: str, buttons: list | None = None, height: int = 0) -> bool:
        """HTML widget in the message bubble (Bot API 10.4, private chats). The caption is what old apps,
        notifications and the chat list show. False → caller falls back to a plain text message."""
        if not self.conf.get("widgets", True) or not widget_fits(doc) or time.time() < self.widget_retry_at:
            return False
        payload: dict = {"chat_id": chat_id, "html": doc, "caption": caption[:1000], "parse_mode": "HTML"}
        if height:
            payload["height"] = height
        if buttons:
            payload["reply_markup"] = {"inline_keyboard": buttons}
        self.last_error = ""
        if await self._call("sendWidget", payload) is not None:
            return True
        if "WIDGET_NOT_ALLOWED" in self.last_error:  # not our request: Telegram refuses widgets for this bot
            self.widget_retry_at = time.time() + WIDGET_RETRY_S
            log.info("telegram widgets unavailable for this bot; charts go as PNG, retry in %d h", WIDGET_RETRY_S // 3600)
        return False

    async def send_photo(self, chat_id: int, png: bytes, caption: str, buttons: list | None = None) -> bool:
        payload: dict = {"chat_id": chat_id, "caption": caption[:1000], "parse_mode": "HTML"}
        if buttons:
            payload["reply_markup"] = {"inline_keyboard": buttons}
        form = FormData()
        for k, v in payload.items():
            form.add_field(k, v if isinstance(v, str) else json.dumps(v))
        form.add_field("photo", png, filename="chart.png", content_type="image/png")
        return await self._call("sendPhoto", payload, form=form, timeout=40) is not None

    # ---- loops

    async def run(self) -> None:
        self.http = ClientSession(headers={"User-Agent": "ITC-HOST-bot"})
        try:
            await asyncio.gather(self._poll(), self._watch_events())
        finally:
            await self.http.close()

    def _active(self) -> bool:
        return bool(self.conf.get("token")) and bool(self.conf.get("enabled", True))

    async def _poll(self) -> None:
        while True:
            if not self._active():
                self._wake.clear()
                try:
                    await asyncio.wait_for(self._wake.wait(), 60)
                except asyncio.TimeoutError:
                    pass
                continue
            await self.ensure_menu()  # the panel's address may have changed
            ups = await self._call("getUpdates", {"offset": self.conf.get("offset", 0), "timeout": 40,
                                                  "allowed_updates": ["message", "callback_query"]}, timeout=50)
            if ups is None:
                await asyncio.sleep(5)
                continue
            for u in ups:
                self.conf["offset"] = u["update_id"] + 1
                try:
                    await self.handle(u)
                except Exception:  # noqa: BLE001 — one bad update must not stop the bot
                    log.exception("bot update failed")
            if ups:
                self._save()

    async def handle(self, u: dict) -> None:
        if "callback_query" in u:
            q = u["callback_query"]
            msg = q.get("message") or {}
            chat = (msg.get("chat") or {})
            await self._call("answerCallbackQuery", {"callback_query_id": q["id"]})
            if chat.get("type") == "private":
                await self.command(chat["id"], str(q.get("data", "")), q.get("from") or {})
            return
        m = u.get("message") or {}
        chat = m.get("chat") or {}
        if chat.get("type") != "private" or not isinstance(m.get("text"), str):
            return  # groups/channels never get panel data
        await self.command(chat["id"], m["text"].strip(), m.get("from") or {})

    async def command(self, chat_id: int, text: str, frm: dict) -> None:
        cmd, _, arg = text.partition(" ")
        cmd = cmd.split("@")[0].lower()
        arg = arg.strip()
        if cmd == "/start" and arg:
            got = self.codes.pop(arg[:60], None)
            if not got or got[1] < time.monotonic():
                await self.send(chat_id, "⏳ Havola eskirgan yoki ishlatilgan. Paneldagi <b>Profil → Telegram</b> bo'limidan yangisini oling.")
                return
            gh_id = got[0]
            if self.role_of(gh_id) is None:
                return
            self.links.link(gh_id, chat_id, str(frm.get("username") or ""), got[2], got[3])
            if self.role_of(gh_id) == "admin":
                self.admins_changed()
            self.people.log(gh_id, self._login(gh_id), "telegram.link", "@" + str(frm.get("username") or chat_id))
            await self.overview(chat_id, gh_id, hello=True)
            return
        gh_id = self.links.user_of(chat_id)
        if gh_id is None or self.role_of(gh_id) is None:
            await self.send(chat_id, "👋 Bu <b>ITC-HOST</b> boti.\n\nUlash uchun panelga kiring → <b>Profil → Telegramni ulash</b> tugmasini bosing.")
            return
        if cmd in ("/start", "menu", "r"):
            await self.overview(chat_id, gh_id)
        elif cmd in ("/loyihalar", "p"):
            await self.projects(chat_id, gh_id)
        elif cmd in ("/server", "s"):
            await self.server(chat_id, gh_id)
        elif cmd == "/log" or cmd.startswith("l:"):
            await self.logs(chat_id, gh_id, arg if cmd == "/log" else cmd[2:])
        elif cmd == "/stop":
            self.links.unlink(chat_id=chat_id)
            if self.role_of(gh_id) == "admin":
                self.admins_changed()
            self.people.log(gh_id, self._login(gh_id), "telegram.unlink", "bot /stop")
            await self.send(chat_id, "🔌 Telegram paneldan uzildi. Qayta ulash: <b>Profil → Telegramni ulash</b>.")
        else:
            await self.send(chat_id, "Buyruqlar: /start · /loyihalar · /server · /log <i>nomi</i> · /stop")

    # ---- views

    def _login(self, gh_id: int) -> str:
        return self.links.who(gh_id)[0] or str(gh_id)

    def _name(self, gh_id: int) -> str:
        login, name = self.links.who(gh_id)
        return name or login or "do'stim"

    async def _my_apps(self, gh_id: int) -> list[dict]:
        doc = await self.agent_get("/v1/apps") or {}
        apps = doc.get("apps", [])
        if self.role_of(gh_id) == "admin":
            return apps
        mine = self.people.projects_of(gh_id)
        return [{**a, "my_role": mine[a["name"]]} for a in apps if a.get("name") in mine]

    def _menu(self) -> list:
        url = self.panel_url()
        rows = [[{"text": "📁 Loyihalar", "callback_data": "p"}, {"text": "📊 Server", "callback_data": "s"}],
                [{"text": "🔄 Yangilash", "callback_data": "r"}]]
        if url.startswith("https://"):
            rows.append([{"text": "📱 Panel (Mini App)", "web_app": {"url": self.webapp_url()}},
                         {"text": "🌐 Brauzerda", "url": url}])
        return rows

    async def overview(self, chat_id: int, gh_id: int, hello: bool = False) -> None:
        role = self.role_of(gh_id)
        apps = await self._my_apps(gh_id)
        st = await self.agent_get("/v1/status") or {}
        m = st.get("metrics") or {}
        lines = [f"👋 Salom, <b>{e(self._name(gh_id))}</b>!" + (" Telegram muvaffaqiyatli ulandi ✅" if hello else ""),
                 f"<i>ITC-HOST · {'Super admin' if role == 'admin' else 'Dasturchi'}</i>", ""]
        lines.append(f"<b>📁 Loyihalaringiz</b> ({len(apps)})")
        if not apps:
            lines.append("  Hali loyiha yo'q — panelda <b>Yangi loyiha</b> tugmasi bilan yarating.")
        for a in apps[:12]:
            s = app_state(a)
            d = a.get("last_deploy") or {}
            lines.append(f"{STATE_ICON[s]} <b>{e(a['name'])}</b> · {e(a.get('type') or 'auto')} · deploy {ago(d.get('started'))}")
        lines.append("")
        if role == "admin":
            lines.append("<b>🖥 Server</b>")
            lines.append(f"<code>CPU  {bar(m.get('cpu'))} {m.get('cpu') or 0:>5.1f}%</code>")
            lines.append(f"<code>RAM  {bar(m.get('mem'))} {m.get('mem') or 0:>5.1f}%</code>")
            lines.append(f"<code>Disk {bar(m.get('disk'))} {m.get('disk') or 0:>5.1f}%</code>")
            bad = [c for c in st.get("checks", []) if c.get("severity") in ("warn", "crit")]
            lines.append("✅ Barcha tizimlar normal" if not bad else f"⚠️ {len(bad)} ta ogohlantirish: " + e(bad[0].get("title", "")))
        else:
            d = next((x for x in self.people.developers() if x["gh_id"] == gh_id), {})
            lines.append("<b>⚙️ Ulushingiz</b>")
            lines.append(f"CPU {d.get('cpu_pct', '—')}% · RAM {d.get('mem_mb', '—')} MB · Disk {d.get('disk_gb', '—')} GB")
        lines += ["", "Buyruqlar: /loyihalar · /server · /log <i>nomi</i>"]
        await self.send(chat_id, "\n".join(lines), self._menu())

    async def projects(self, chat_id: int, gh_id: int) -> None:
        apps = await self._my_apps(gh_id)
        if not apps:
            await self.send(chat_id, "📁 Hali loyiha yo'q.", self._menu())
            return
        out = ["<b>📁 Loyihalar</b>", ""]
        for a in apps[:20]:
            s = app_state(a)
            st = a.get("stats") or {}
            d = a.get("last_deploy") or {}
            out.append(f"{STATE_ICON[s]} <b>{e(a['name'])}</b>")
            out.append(f"   {e(a.get('url') or a.get('repo', '').replace('https://github.com/', ''))}")
            out.append(f"   CPU {e(st.get('cpu', '—'))} · RAM {e((st.get('mem') or '—').split('/')[0].strip())} · deploy {ago(d.get('started'))}"
                       + (f" · <i>{e(d.get('state'))}</i>" if d.get("state") else ""))
        buttons = [[{"text": f"📜 {a['name']} logi", "callback_data": f"l:{a['name']}"[:64]}] for a in apps[:6]]
        await self.send(chat_id, "\n".join(out), buttons + self._menu())

    async def server(self, chat_id: int, gh_id: int) -> None:
        if self.role_of(gh_id) != "admin":
            await self.overview(chat_id, gh_id)
            return
        st = await self.agent_get("/v1/status") or {}
        hist = await self.agent_get("/v1/history?range=1h&metrics=cpu,mem") or {}
        m = st.get("metrics") or {}
        series = hist.get("series") or {}
        cpu = [p[1] for p in series.get("cpu", [])]
        mem = [p[1] for p in series.get("mem", [])]
        up = int(st.get("uptime") or 0)
        host = st.get("hostname", "server")
        doc = chart_html(f"📊 {host} · so'nggi 1 soat", [
            ("Protsessor (CPU)", "#8b5cf6", cpu, m.get("cpu")),
            ("Xotira (RAM)", "#0ea5e9", mem, m.get("mem")),
        ], f"Disk {m.get('disk') or 0:.0f}%" + (f" · {m.get('temp'):.0f}°C" if m.get("temp") is not None else "")
           + f" · ishlayapti {up // 86400} kun {up % 86400 // 3600} soat")
        caption = (f"<b>📊 {e(host)}</b> — CPU {m.get('cpu') or 0:.0f}% · RAM {m.get('mem') or 0:.0f}%"
                   f" · Disk {m.get('disk') or 0:.0f}%")
        if await self.send_widget(chat_id, doc, caption, self._menu(), height=250):
            return
        text = "\n".join([
            f"<b>📊 {e(st.get('hostname', 'server'))}</b> · ishlayapti {up // 86400} kun {up % 86400 // 3600} soat",
            "",
            "<b>Protsessor</b> — so'nggi 1 soat",
            f"<pre>{spark(cpu)}  hozir {m.get('cpu') or 0:.0f}% · eng yuqori {max(cpu or [0]):.0f}%</pre>",
            "<b>Xotira (RAM)</b>",
            f"<pre>{spark(mem)}  hozir {m.get('mem') or 0:.0f}%</pre>",
            f"<code>Disk {bar(m.get('disk'))} {m.get('disk') or 0:.0f}%</code>",
            f"Harorat: {m.get('temp'):.0f}°C" if m.get("temp") is not None else "",
        ])
        png = await asyncio.get_running_loop().run_in_executor(
            None, chart_png, [((139, 92, 246), cpu, f"CPU {m.get('cpu') or 0:.0f}%"),
                              ((14, 165, 233), mem, f"RAM {m.get('mem') or 0:.0f}%")])
        cap = "\n".join([text.split("\n")[0], "",
                         f"🟣 <b>CPU</b> hozir {m.get('cpu') or 0:.0f}% · eng yuqori {max(cpu or [0]):.0f}%",
                         f"🔵 <b>RAM</b> hozir {m.get('mem') or 0:.0f}% · eng yuqori {max(mem or [0]):.0f}%",
                         f"💾 Disk {m.get('disk') or 0:.0f}%" + (f" · 🌡 {m.get('temp'):.0f}°C" if m.get("temp") is not None else ""),
                         "<i>So'nggi 1 soat</i>"])
        if await self.send_photo(chat_id, png, cap, self._menu()):
            return
        await self.send(chat_id, text, self._menu())

    async def logs(self, chat_id: int, gh_id: int, name: str) -> None:
        name = name.strip()
        if not re.match(r"^[a-z0-9][a-z0-9-]{0,40}$", name):
            await self.send(chat_id, "Qaysi loyiha? Masalan: <code>/log shop</code>")
            return
        if self.role_of(gh_id) != "admin" and self.people.role_in(name, gh_id) is None:
            await self.send(chat_id, "🚫 Bu loyiha sizga ulashilmagan.")
            return
        doc = await self.agent_get(f"/v1/apps/{name}/logs?lines=40") or {}
        text = (doc.get("text") or "Log bo'sh")[-3200:]
        await self.send(chat_id, f"<b>📜 {e(name)}</b> — oxirgi qatorlar\n<pre>{e(text)}</pre>", self._menu())

    # ---- alerts

    async def _watch_events(self) -> None:
        await asyncio.sleep(10)
        await self._power_notice()
        while True:
            try:
                if self._active():
                    await self._forward_events()
            except Exception:  # noqa: BLE001
                log.exception("event forwarding failed")
            await asyncio.sleep(20)

    def _is_super(self, gh_id: int) -> bool:
        """The owner (staff through gateway.env, not in the admins table) or a super admin."""
        staff = self.people.staff(gh_id)
        return staff is None or staff[0] == "super"

    def _super_chats(self) -> list[int]:
        return [c for g, c in self.links.all().items() if self.role_of(g) == "admin" and self._is_super(g)]

    async def notify_help(self, r: dict) -> int:
        """A user's «admin qilsin» request goes to every super admin linked to the bot; how many chats got it."""
        if not self._active():
            return 0
        who = r.get("name") or r.get("login") or "?"
        text = (f"🙋 <b>Yordam so'rovi</b> · #{e(r.get('id'))}\n"
                f"<b>{e(r.get('topic_title') or r.get('topic'))}</b> — loyiha <code>{e(r.get('app'))}</code>\n"
                f"Kim: {e(who)} (@{e(r.get('login'))})")
        if r.get("text"):
            text += f"\n\n{e(r['text'])}"
        url = self.panel_url()
        buttons = [[{"text": "So'rovlarni ochish", "url": url.rstrip("/") + "/admin/help"}]] if url.startswith("https://") else None
        chats = self._super_chats()
        for c in chats:
            await self.send(c, text, buttons)
        return len(chats)

    def _admin_chats(self) -> list[int]:
        return [c for g, c in self.links.all().items() if self.role_of(g) == "admin"]

    async def _power_notice(self) -> None:
        """After a reboot (often a short power cut) tell the admins once per boot."""
        try:
            boot = Path("/proc/sys/kernel/random/boot_id").read_text().strip()
        except OSError:
            return
        if self.conf.get("boot_id") == boot:
            return
        first = "boot_id" not in self.conf
        self.conf["boot_id"] = boot
        self._save()
        if first or not self._active() or not self.notify_conf()["power"]:
            return
        st = await self.agent_get("/v1/status") or {}
        up = int(st.get("uptime") or 0)
        for chat in self._admin_chats():
            await self.send(chat, f"⚡ <b>Server qayta yoqildi</b> ({up // 60} daqiqa oldin).\n"
                                  "Tok o'chgan yoki server qayta yuklangan bo'lishi mumkin. Hozir hammasi ishlayapti ✅",
                            self._menu())

    async def _forward_events(self) -> None:
        doc = await self.agent_get("/v1/events?limit=50") or {}
        events = sorted(doc.get("events", []), key=lambda x: x["id"])
        if not events:
            return
        last = self.conf.get("last_event")
        if last is None:  # first run: start from now, don't replay history
            self.conf["last_event"] = events[-1]["id"]
            self._save()
            return
        new = [ev for ev in events if ev["id"] > last]
        if not new:
            return
        n = self.notify_conf()
        links = self.links.all()
        admins = {g for g in links if self.role_of(g) == "admin"}
        out: dict[int, list[Note]] = {}
        for ev in new:
            note = classify(ev)
            if not note or not n[note.pref]:
                continue
            if note.app:
                # developers hear only about their own services; admins about services they are in,
                # plus any service that went down (the server owner has to know)
                who = {g for g in links if self.role_of(g) and self.people.role_in(note.app, g) is not None}
                if note.level == "crit" and note.pref == "alerts":
                    who |= admins
            elif note.supers:
                who = {g for g in admins if self._is_super(g)}
            else:
                who = set(admins)  # server health is for admins only
            for g in who:
                p = self.links.prefs(g)
                if not p[note.pref] or (note.pref == "deploys" and p["failures_only"] and note.level in ("ok", "info")):
                    continue
                out.setdefault(links[g], []).append(note)
        for chat, notes in out.items():
            if len(notes) > DIGEST_AT:  # a burst (e.g. after an outage): one message, not a flood
                await self.send(chat, digest(notes), self._menu())
                continue
            for note in notes:
                await self.send(chat, note.html(), [[{"text": "📜 Loglar", "callback_data": f"l:{note.app}"[:64]}]] if note.app else None)
        self.conf["last_event"] = new[-1]["id"]
        self._save()

    async def notify_login(self, gh_id: int, where: str, mcp: bool = False) -> None:
        """Tell the user themselves about a new panel login (account safety); an MCP client says so."""
        if not self._active() or not self.notify_conf()["logins"]:
            return
        link = self.links.of_user(gh_id)
        if link and self.links.prefs(gh_id)["logins"]:
            if mcp:
                await self.send(link["chat_id"], f"🤖 <b>MCP bilan kirish</b>: {e(where)}\n"
                                                 "Siz bo'lmasangiz — Profil → <b>API &amp; MCP</b> dan tokenni o'chiring.")
            else:
                await self.send(link["chat_id"], f"🔐 Panelga yangi kirish: {e(where)}\nSiz bo'lmasangiz — Profil → <b>Boshqalaridan chiqish</b>.")

    async def notify_terminal(self, gh_id: int, where: str, ok: bool) -> None:
        """The server's root-capable shell was unlocked (or a wrong password was tried): always tell the owner."""
        if not self._active():
            return
        link = self.links.of_user(gh_id)
        if not link:
            return
        head = "🖥 <b>Server terminali ochildi</b>" if ok else "⚠️ <b>Terminal: noto'g'ri parol</b>"
        try:
            await self.send(link["chat_id"], f"{head}\n{e(where)}\nSiz bo'lmasangiz — darhol server parolini almashtiring.")
        except Exception:  # a notice must never break the shell itself
            pass

    async def notify_cron(self, job: dict, code: int, tail: str) -> None:
        """A scheduled job failed: tell whoever made it (if they want to hear about it)."""
        gh = job.get("created_by")
        if not self._active() or not gh:
            return
        link = self.links.of_user(int(gh))
        if not link or not self.links.prefs(int(gh))["cron"]:
            return
        await self.send(link["chat_id"], f"⏰ <b>Rejali ish xato bilan tugadi</b>: {e(job['name'])}\n"
                                         f"📁 {e(job['app'])} · kod {code}\n<code>{e(tail[-400:])}</code>")
