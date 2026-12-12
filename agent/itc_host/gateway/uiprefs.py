"""Per-user console look & feel: theme, interface, density, language, workspace.

Stored server-side so the same look follows a person to another browser; the web app also
keeps a local copy so the first paint never waits for the network. Only known keys with
known values are accepted: nothing here is free text.
"""

from __future__ import annotations

import json
import sqlite3

CHOICES: dict[str, tuple[str, ...]] = {
    "theme": ("dark", "light"),
    "ui": ("default", "term", "dock", "focus", "orbit"),
    "density": ("comfortable", "compact"),
    "lang": ("en", "uz", "ru"),
}
DEFAULTS = {"theme": "dark", "ui": "default", "density": "comfortable", "lang": "uz"}


def clean(raw: dict) -> dict:
    """Keep only the keys we know, with values we know."""
    return {k: v for k, v in raw.items() if k in CHOICES and v in CHOICES[k]}


class UiPrefs:
    def __init__(self, db: sqlite3.Connection):
        self.db = db
        db.execute("CREATE TABLE IF NOT EXISTS ui_prefs (gh_id INTEGER PRIMARY KEY, doc TEXT NOT NULL)")

    def get(self, gh_id: int) -> dict:
        row = self.db.execute("SELECT doc FROM ui_prefs WHERE gh_id=?", (gh_id,)).fetchone()
        try:
            saved = clean(json.loads(row[0])) if row else {}
        except ValueError:
            saved = {}
        return {**DEFAULTS, **saved}

    def set(self, gh_id: int, patch: dict) -> dict:
        merged = {**self.get(gh_id), **clean(patch)}
        self.db.execute("INSERT INTO ui_prefs (gh_id, doc) VALUES (?, ?) ON CONFLICT(gh_id) DO UPDATE SET doc=excluded.doc",
                        (gh_id, json.dumps(merged)))
        return merged
