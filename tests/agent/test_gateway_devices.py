"""A developer's own devices: pick the OS, get a token, pending until the agent calls in;
one token = one computer; at most 5 per person."""
import sqlite3

import pytest

from mirkomil.gateway.devices import MAX_PER_USER, Devices

DEV = 77
OTHER = 88
MID = "0b8f6a52-1111-4c55-9d7e-3a3a3a3a3a3a"
MID2 = "7c1d2e3f-2222-4c55-9d7e-4b4b4b4b4b4b"


def test_add_is_pending_until_the_first_heartbeat(tmp_path):
    now = [1000.0]
    d = Devices(tmp_path / "d.db", now=lambda: now[0])
    rid, token = d.add(DEV, "dev1", "Dev", "", "Ish noutbuki", "windows")
    assert token.startswith("itc_device_")
    row = d.get(rid)
    assert row["status"] == "pending" and row["kind"] == "windows" and row["online"] is False
    assert d.mine(DEV) == [row] and d.mine(OTHER) == []
    assert d.by_token(token)["id"] == rid
    assert d.heartbeat(rid, MID, "DESKTOP-1", "Windows 11", {"cpu_count": 8}) is None
    row = d.get(rid)
    assert row["status"] == "connected" and row["online"] is True and row["hostname"] == "DESKTOP-1"
    connected_at = row["connected_at"]
    now[0] += 200  # past ONLINE_AFTER
    assert d.get(rid)["online"] is False and d.get(rid)["status"] == "connected"
    d.heartbeat(rid, MID, "DESKTOP-1", "Windows 11", {})
    assert d.get(rid)["connected_at"] == connected_at  # unchanged on later heartbeats


def test_validate(tmp_path):
    d = Devices(tmp_path / "d.db")
    with pytest.raises(ValueError, match="label"):
        d.add(DEV, "dev1", "Dev", "", "  ", "linux")
    with pytest.raises(ValueError, match="os"):
        d.add(DEV, "dev1", "Dev", "", "Telefon", "android")


def test_at_most_five_per_person_and_delete_frees_a_slot(tmp_path):
    d = Devices(tmp_path / "d.db")
    ids = [d.add(DEV, "dev1", "Dev", "", f"PC {i}", "linux")[0] for i in range(MAX_PER_USER)]
    with pytest.raises(ValueError, match="too_many"):
        d.add(DEV, "dev1", "Dev", "", "PC 6", "linux")
    d.add(OTHER, "dev2", "Dev2", "", "PC", "macos")  # the limit is per person
    assert not d.delete(ids[0], OTHER)  # not theirs
    assert d.delete(ids[0], DEV)
    d.add(DEV, "dev1", "Dev", "", "PC 6", "linux")
    assert d.delete(ids[1])  # staff, no owner check


def test_one_token_one_device(tmp_path):
    d = Devices(tmp_path / "d.db")
    rid, token = d.add(DEV, "dev1", "Dev", "", "Noutbuk", "macos")
    assert d.heartbeat(rid, "short", "mbp", "macOS", {}) == "machine"
    assert d.heartbeat(rid, MID, "mbp", "macOS", {}) is None
    assert d.heartbeat(rid, MID2, "other-pc", "Linux", {}) == "other_device"
    assert d.get(rid)["hostname"] == "mbp"
    # a fresh command kills the old token but keeps the machine binding
    assert d.issue_token(rid, OTHER) is None
    token2 = d.issue_token(rid, DEV)
    assert d.by_token(token) is None and d.by_token(token2)["id"] == rid
    assert d.heartbeat(rid, MID2, "other-pc", "Linux", {}) == "other_device"
    assert d.heartbeat(rid, MID, "mbp", "macOS", {}) is None


def test_oversized_metrics_do_not_corrupt_the_row(tmp_path):
    """A huge metrics dict must not get cut into broken JSON that crashes the next read."""
    d = Devices(tmp_path / "d.db")
    rid, _ = d.add(DEV, "dev1", "Dev", "", "Ish noutbuki", "linux")
    d.heartbeat(rid, MID, "pc", "Linux", {"x": "a" * 3000})
    assert d.get(rid)["metrics"] == {}


def test_rows_from_the_approval_version_are_migrated(tmp_path):
    path = tmp_path / "d.db"
    db = sqlite3.connect(str(path))
    db.execute("CREATE TABLE requests (id INTEGER PRIMARY KEY AUTOINCREMENT, gh_id INTEGER, login TEXT, name TEXT,"
               " avatar TEXT, label TEXT, kind TEXT, status TEXT DEFAULT 'pending', created_at INTEGER, decided_by TEXT,"
               " decided_at INTEGER, token_hash TEXT, hostname TEXT, os_name TEXT, metrics TEXT, last_seen INTEGER,"
               " connected_at INTEGER)")
    db.executemany("INSERT INTO requests (gh_id, label, kind, status, connected_at) VALUES (?,?,?,?,?)",
                   [(DEV, "a", "laptop", "approved", None), (DEV, "b", "laptop", "approved", 5),
                    (DEV, "c", "laptop", "rejected", None)])
    db.commit()
    db.close()
    d = Devices(path)
    assert sorted((r["label"], r["status"]) for r in d.mine(DEV)) == [("a", "pending"), ("b", "connected")]


def test_queue_command_is_a_fixed_menu_for_the_owner_only(tmp_path):
    """No free-form commands, ever: only CMDS verbs, only once connected, only by the owner."""
    d = Devices(tmp_path / "d.db")
    rid, _ = d.add(DEV, "dev1", "Dev", "", "Ish noutbuki", "linux")
    assert d.take_command(rid) is None  # nothing queued
    assert not d.queue_command(rid, DEV, "docker.install")  # pending: no agent to hear it yet
    d.heartbeat(rid, MID, "pc", "Linux", {})
    assert not d.queue_command(rid, OTHER, "docker.install")  # not this device's owner
    with pytest.raises(ValueError):
        d.queue_command(rid, DEV, "rm -rf /")  # never a free-form command
    assert d.queue_command(rid, DEV, "docker.install")
    assert d.take_command(rid) == {"verb": "docker.install"}
    assert d.take_command(rid) is None  # runs at most once
    assert d.queue_command(rid, DEV, "project.deploy", {"repo": "https://github.com/a/b", "branch": "main"})
    assert d.take_command(rid) == {"verb": "project.deploy", "args": {"repo": "https://github.com/a/b", "branch": "main"}}
