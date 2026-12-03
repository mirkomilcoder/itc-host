"""The device agent script: metrics collection, argument handling, and Docker detection/install
logic — all with subprocess faked out, never a real network or system call."""
import json

import pytest

from mirkomil import device_agent


def test_collect_metrics_has_cpu_count():
    m = device_agent.collect_metrics()
    assert isinstance(m["cpu_count"], int) and m["cpu_count"] >= 1


def test_main_requires_token_and_server(capsys):
    with pytest.raises(SystemExit):
        device_agent.main([])
    with pytest.raises(SystemExit):
        device_agent.main(["--token", "x"])


def test_docker_status_not_installed(monkeypatch):
    monkeypatch.setattr(device_agent.shutil, "which", lambda name: None)
    assert device_agent.docker_status() == {"installed": False, "running": False, "error": None}


def test_docker_status_installed_and_running(monkeypatch):
    monkeypatch.setattr(device_agent.shutil, "which", lambda name: "/usr/bin/docker")
    monkeypatch.setattr(device_agent, "_run", lambda cmd, timeout: (0, "Server: ..."))
    assert device_agent.docker_status() == {"installed": True, "running": True, "error": None}


def test_docker_status_installed_but_daemon_down(monkeypatch):
    monkeypatch.setattr(device_agent.shutil, "which", lambda name: "/usr/bin/docker")
    monkeypatch.setattr(device_agent, "_run", lambda cmd, timeout: (1, "Cannot connect to the Docker daemon"))
    st = device_agent.docker_status()
    assert st == {"installed": True, "running": False, "error": "Cannot connect to the Docker daemon"}


def test_install_docker_linux_success(monkeypatch):
    monkeypatch.setattr(device_agent.platform, "system", lambda: "Linux")
    calls = []
    monkeypatch.setattr(device_agent, "_run", lambda cmd, timeout: (calls.append(cmd), (0, ""))[1])
    msg = device_agent.install_docker()
    assert msg and "qayta kiring" in msg
    assert calls[0][:2] == ["sh", "-c"]  # the get.docker.com convenience script ran first


def test_install_docker_unsupported_os(monkeypatch):
    monkeypatch.setattr(device_agent.platform, "system", lambda: "Windows")
    msg = device_agent.install_docker()
    assert msg and "docker.com" in msg


def test_heartbeat_returns_parsed_reply(monkeypatch):
    class FakeResp:
        def read(self):
            return json.dumps({"ok": True, "cmd": {"verb": "docker.install"}}).encode()

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    sent = []
    monkeypatch.setattr(device_agent.urllib.request, "urlopen", lambda req, timeout: (sent.append(req), FakeResp())[1])
    reply = device_agent.heartbeat("https://x", "tok", "0b8f6a52-1111-4c55-9d7e-3a3a3a3a3a3a", {"installed": True})
    assert reply == {"ok": True, "cmd": {"verb": "docker.install"}}
    # Cloudflare (and similar WAFs) 403 urllib's default "Python-urllib/x.y" User-Agent
    assert sent[0].get_header("User-agent") and "python-urllib" not in sent[0].get_header("User-agent").lower()


def test_apply_cmd_runs_docker_install(monkeypatch):
    calls = []
    monkeypatch.setattr(device_agent, "install_docker", lambda: (calls.append(1), None)[1])
    device_agent._apply_cmd({"verb": "docker.install"})
    assert calls == [1]


def test_apply_cmd_ignores_unknown_or_missing_command(monkeypatch):
    monkeypatch.setattr(device_agent, "install_docker", lambda: pytest.fail("must not run"))
    device_agent._apply_cmd(None)
    device_agent._apply_cmd({"verb": "something.else"})  # never runs an unrecognized verb
