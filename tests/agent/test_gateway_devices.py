"""Phase 1 device requests: ask, approve/reject, list."""
import pytest

from mirkomil.gateway.devices import Devices

DEV = 77


def test_devices_store(tmp_path):
    d = Devices(tmp_path / "d.db")
    rid = d.request(DEV, "dev1", "Dev", "", "Ish noutbuki", "laptop")
    row = d.get(rid)
    assert row["status"] == "pending" and row["label"] == "Ish noutbuki"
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
