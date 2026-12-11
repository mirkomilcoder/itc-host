"""Waking a database that stopped (reboot, out of memory): start it again, keep the data, report the truth."""
import subprocess

import pytest

from itc_host.paas import dbs
from itc_host.paas.engine import DeployError


def fake(monkeypatch, tmp_path, states, start_rc=0):
    calls = []
    (tmp_path / "shopdb").mkdir()
    (tmp_path / "shopdb" / "meta.json").write_text('{"name": "shopdb", "kind": "postgres"}')
    monkeypatch.setattr(dbs, "DBS", tmp_path)
    monkeypatch.setattr(dbs.time, "sleep", lambda _s: None)
    seq = iter(states)

    def quiet(argv, timeout=60):
        calls.append(argv[1])
        if argv[1] == "inspect":
            out = next(seq, states[-1])
            return subprocess.CompletedProcess(argv, 0, out, "")
        return subprocess.CompletedProcess(argv, start_rc, "", "no such image" if start_rc else "")
    monkeypatch.setattr(dbs, "quiet", quiet)
    return calls


def test_a_stopped_database_is_started(monkeypatch, tmp_path):
    calls = fake(monkeypatch, tmp_path, ["exited", "running true", "running false"])
    assert dbs.restart("shopdb") == {"name": "shopdb", "state": "running", "was": "stopped"}
    assert "start" in calls and "restart" not in calls


def test_a_running_database_is_restarted(monkeypatch, tmp_path):
    calls = fake(monkeypatch, tmp_path, ["running", "running false"])
    assert dbs.restart("shopdb")["was"] == "running" and "restart" in calls


def test_failures_are_reported(monkeypatch, tmp_path):
    fake(monkeypatch, tmp_path, [""])
    with pytest.raises(DeployError, match="konteyner topilmadi"):
        dbs.restart("shopdb")
    (tmp_path / "x").mkdir()
    fake(monkeypatch, tmp_path / "x", ["exited"], start_rc=1)
    with pytest.raises(DeployError, match="ishga tushmadi"):
        dbs.restart("shopdb")
    with pytest.raises(DeployError):
        dbs.restart("Bad Name")


def test_a_database_that_keeps_crashing_is_not_called_running(monkeypatch, tmp_path):
    fake(monkeypatch, tmp_path, ["exited", "restarting true"])
    with pytest.raises(DeployError, match="barqaror emas"):
        dbs.restart("shopdb")
