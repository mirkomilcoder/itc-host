"""Device requests: ask, approve/reject, list (phase 1); pairing token + heartbeat (phase 2)."""
import pytest

from mirkomil.gateway.devices import Devices

DEV = 77
OTHER = 88


def test_devices_store(tmp_path):
    d = Devices(tmp_path / "d.db")
    rid = d.request(DEV, "dev1", "Dev", "", "Ish noutbuki", "laptop")
    row = d.get(rid)
    assert row["status"] == "pending" and row["label"] == "Ish noutbuki" and row["online"] is False
    assert d.mine(DEV) == [row]
    assert d.decide(rid, "approved", "owner")
    assert d.get(rid)["status"] == "approved"
    assert not d.decide(rid, "rejected", "owner")  # already decided, no longer pending


def test_devices_validate(tmp_path):
    d = Devices(tmp_path / "d.db")
    with pytest.raises(ValueError):
        d.request(DEV, "dev1", "Dev", "", "", "laptop")
    with pytest.raises(ValueError):
        d.request(DEV, "dev1", "Dev", "", "Telefon", "phone")


def test_device_token_and_heartbeat(tmp_path):
    now = [1000.0]
    d = Devices(tmp_path / "d.db", now=lambda: now[0])
    rid = d.request(DEV, "dev1", "Dev", "", "Ish noutbuki", "laptop")
    assert d.issue_token(rid, DEV) is None  # still pending: no token yet
    d.decide(rid, "approved", "owner")
    assert d.issue_token(rid, OTHER) is None  # not this device's owner
    token = d.issue_token(rid, DEV)
    assert token and token.startswith("itc_device_")
    assert d.by_token("itc_device_bogus") is None
    live = d.by_token(token)
    assert live["id"] == rid and live["online"] is False
    d.heartbeat(rid, "mbp.local", "macOS", {"cpu_pct": 12.5})
    row = d.get(rid)
    assert row["hostname"] == "mbp.local" and row["metrics"] == {"cpu_pct": 12.5} and row["online"] is True
    connected_at = row["connected_at"]
    now[0] += 200  # past ONLINE_AFTER
    assert d.get(rid)["online"] is False
    d.heartbeat(rid, "mbp.local", "macOS", {"cpu_pct": 5})
    assert d.get(rid)["connected_at"] == connected_at  # unchanged on later heartbeats
    # issuing a new token invalidates the old one
    token2 = d.issue_token(rid, DEV)
    assert d.by_token(token) is None and d.by_token(token2) is not None


def test_heartbeat_oversized_metrics_does_not_corrupt_the_row(tmp_path):
    """A huge metrics dict must not get cut into broken JSON that crashes the next read."""
    d = Devices(tmp_path / "d.db")
    rid = d.request(DEV, "dev1", "Dev", "", "Ish noutbuki", "laptop")
    d.decide(rid, "approved", "owner")
    d.heartbeat(rid, "mbp.local", "macOS", {"x": "a" * 3000})
    assert d.get(rid)["metrics"] == {}


def test_delete_is_owner_only_and_any_status(tmp_path):
    d = Devices(tmp_path / "d.db")
    rid = d.request(DEV, "dev1", "Dev", "", "Ish noutbuki", "laptop")
    assert not d.delete(rid, OTHER)  # not this device's owner
    assert d.get(rid) is not None
    assert d.delete(rid, DEV)  # pending devices can be removed too, not just approved ones
    assert d.get(rid) is None
    assert not d.delete(rid, DEV)  # already gone


def test_queue_command_is_a_fixed_menu_for_the_owner_only(tmp_path):
    """No free-form commands, ever: only CMDS verbs, only once approved, only by the owner."""
    d = Devices(tmp_path / "d.db")
    rid = d.request(DEV, "dev1", "Dev", "", "Ish noutbuki", "laptop")
    assert d.take_command(rid) is None  # nothing queued
    assert not d.queue_command(rid, DEV, "docker.install")  # still pending: no agent to hear it yet
    d.decide(rid, "approved", "owner")
    assert not d.queue_command(rid, OTHER, "docker.install")  # not this device's owner
    with pytest.raises(ValueError):
        d.queue_command(rid, DEV, "rm -rf /")  # never a free-form command
    assert d.queue_command(rid, DEV, "docker.install")
    assert d.take_command(rid) == {"verb": "docker.install"}
    assert d.take_command(rid) is None  # runs at most once
