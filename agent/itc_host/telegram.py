"""Telegram alerts (optional). Uses the Bot API over HTTPS; token never logged."""

from __future__ import annotations

import html
import json
import logging
import urllib.error
import urllib.request

log = logging.getLogger("itc_host.telegram")

ICONS = {"crit": "🔴", "warn": "🟡", "ok": "🟢", "info": "ℹ️"}


def _e(v: str) -> str:
    return html.escape(str(v), quote=False)


def format_alert(hostname: str, severity: str, title: str, detail: str = "") -> str:
    """HTML (sent with parse_mode=HTML): the title in bold, the detail quoted, the server underneath.
    Telegram is a chat, not the panel UI, so status emoji are fine here."""
    text = f"{ICONS.get(severity, '•')} <b>{_e(title)}</b>"
    if detail:
        text += f"\n<blockquote>{_e(detail[:1500])}</blockquote>"
    text += f"\n🖥 <i>{_e(hostname)}</i>"
    return text[:4000]


def send(token: str, chat_id: str, text: str, timeout: float = 10) -> bool:
    if not token or not chat_id:
        return False
    data = json.dumps({"chat_id": chat_id, "text": text, "parse_mode": "HTML", "disable_web_page_preview": True}).encode()
    req = urllib.request.Request(
        f"https://api.telegram.org/bot{token}/sendMessage",
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status == 200
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        # never include the URL (it contains the token) in logs
        log.warning("telegram send failed: %s", type(e).__name__)
        return False
