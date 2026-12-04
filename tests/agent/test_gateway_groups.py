"""Faza 3.1: the deploy-target preference recorded on Groups (server or one's own device)."""
import sqlite3

from mirkomil.gateway.groups import Groups


def test_target_defaults_to_server_and_round_trips(tmp_path):
    g = Groups(sqlite3.connect(str(tmp_path / "g.db")))
    assert g.target("myapp") == "server"
    g.set_target("myapp", "device:3")
    assert g.target("myapp") == "device:3"
    g.set_target("myapp", "server")
    assert g.target("myapp") == "server"


def test_forget_app_clears_its_target(tmp_path):
    g = Groups(sqlite3.connect(str(tmp_path / "g.db")))
    g.set_target("myapp", "device:3")
    g.forget_app("myapp")
    assert g.target("myapp") == "server"
