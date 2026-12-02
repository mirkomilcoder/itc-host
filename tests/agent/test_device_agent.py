"""The device agent script: metrics collection and argument handling only (no real network calls)."""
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
