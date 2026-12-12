import time

import pytest

from itc_host.db import DB


def test_samples_history_and_prune(tmp_path):
    db = DB(tmp_path / "g.db")
    now = int(time.time())
    for i in range(10):
        db.add_sample(now - 600 + i * 60, {"cpu": float(i * 10), "mem": 50.0})
    db.add_sample(now - 30 * 86400, {"cpu": 1.0})  # very old
    hist = db.history("cpu", now - 3600, buckets=10)
    assert hist and all(0 <= v <= 90 for _, v in hist)
    db.prune(keep_days=8)
    assert all(ts > now - 9 * 86400 for ts, _ in db.history("cpu", 0, buckets=1000))


def test_history_rejects_unknown_metric(tmp_path):
    db = DB(tmp_path / "g.db")
    with pytest.raises(ValueError):
        db.history("cpu; DROP TABLE samples", 0)


def test_events_and_kv(tmp_path):
    db = DB(tmp_path / "g.db")
    db.add_event("problem", "warn", "Disk 90% band", check_id="disk")
    db.put("check_states", {"disk": "warn"})
    assert db.events()[0]["title"] == "Disk 90% band"
    assert db.get("check_states") == {"disk": "warn"}


def test_app_samples_history_and_prune(tmp_path):
    import time as _t
    from itc_host.db import DB
    d = DB(tmp_path / "s.db")
    now = int(_t.time())
    d.add_app_samples(now - 120, {"web": (10.0, 100.0), "bot": (1.0, 20.0)})
    d.add_app_samples(now - 60, {"web": (30.0, 140.0)})
    h = d.app_history("web", now - 3600, buckets=1)
    assert h["cpu"] and abs(h["cpu"][0][1] - 20.0) < 1e-6 and abs(h["mem"][0][1] - 120.0) < 1e-6
    assert d.app_history("nope", now - 3600)["cpu"] == []


def test_history_slices_start_at_since_not_at_a_clock_boundary(tmp_path, monkeypatch):
    # Pin the clock so an hour boundary (H) falls between the two samples: slices counted from the epoch
    # split them into two points; slices counted from `since` keep the one asked for.
    from itc_host import db as dbmod
    from itc_host.db import DB
    h = 1_800_000_000 - 1_800_000_000 % 3600
    now = h + 90
    monkeypatch.setattr(dbmod.time, "time", lambda: float(now))
    d = DB(tmp_path / "s.db")
    d.add_app_samples(h - 30, {"web": (10.0, 100.0)})
    d.add_app_samples(h + 30, {"web": (30.0, 140.0)})
    a = d.app_history("web", now - 3600, buckets=1)
    assert a["cpu"] == [(h, 20.0)] and a["mem"] == [(h, 120.0)]
    assert len(d.app_history("web", now - 3600, buckets=60)["cpu"]) == 2  # a minute apart: two slices
    d.add_sample(h - 30, {"cpu": 10.0})
    d.add_sample(h + 30, {"cpu": 30.0})
    assert d.history("cpu", now - 3600, buckets=1) == [(h, 20.0)]
    d.add_app_samples(now - 30 * 86400, {"web": (5.0, 5.0)})
    d.prune(keep_days=60)
    assert d.conn.execute("SELECT COUNT(*) FROM app_samples WHERE ts < ?", (now - 9 * 86400,)).fetchone()[0] == 0


def test_parse_docker_stats():
    from itc_host.paas.api_apps import parse_stats
    assert parse_stats({"cpu": "12.5%", "mem": "96.3MiB / 256MiB"}) == (12.5, 96.3)
    assert parse_stats({"cpu": "0.00%", "mem": "1.5GiB / 2GiB"}) == (0.0, 1536.0)
    assert parse_stats({"cpu": "--", "mem": "512KiB / 1GiB"}) == (None, 0.5)
    assert parse_stats(None) == (None, None)
