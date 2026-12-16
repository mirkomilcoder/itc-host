"""The MCP tool list meets what Claude's connector directory checks, and bad arguments come back as clear
tool errors (needs aiohttp: apt install python3-aiohttp)."""

import json
from pathlib import Path

import pytest

pytest.importorskip("aiohttp")
from itc_host.gateway import app as gw  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]


def test_every_tool_has_a_title_and_the_right_hints():
    assert len({t["name"] for t in gw.MCP_TOOLS}) == len(gw.MCP_TOOLS)
    for t in gw.MCP_TOOLS:
        ann = t["annotations"]
        assert len(t["name"]) <= 64 and t["title"] and ann["title"] == t["title"]
        assert len(t["description"]) >= 40, t["name"]
        assert isinstance(ann["readOnlyHint"], bool) and isinstance(ann["openWorldHint"], bool)
        if ann["readOnlyHint"]:
            assert t["scope"] == "read" and "destructiveHint" not in ann
        else:  # everything that changes a live service makes Claude ask first
            assert ann["destructiveHint"] is True and isinstance(ann["idempotentHint"], bool), t["name"]
            assert t["scope"] in ("deploy", "write")
        schema = t["inputSchema"]
        assert schema["type"] == "object" and schema["additionalProperties"] is False
        assert set(schema["required"]) <= set(schema["properties"])
        for name, prop in schema["properties"].items():
            assert "type" in prop, (t["name"], name)


@pytest.mark.parametrize("tool,args,needle", [
    ("service_status", {}, "needs service"),
    ("service_status", {"service": "Bad Name"}, "not valid"),
    ("service_logs", {"service": "shop", "lines": 5}, "between 10 and 1000"),
    ("service_logs", {"service": "shop", "lines": True}, "must be integer"),
    ("control", {"service": "shop", "op": "kill"}, "one of"),
    ("deploy", {"service": "shop", "branch": "dev"}, "does not take branch"),
    ("rollback", {"service": "shop"}, "needs deploy_id"),
    ("deploy_log", {"service": "shop", "deploy_id": "../x"}, "not valid"),
    ("set_variables", {"service": "shop", "set": {"A": 1}}, "must be a string"),
    ("update_settings", {"service": "shop", "watch_paths": ["a"] * 21}, "at most 20"),
])
def test_bad_arguments_are_named(tool, args, needle):
    with pytest.raises(gw.McpError, match=needle):
        gw.mcp_check_args(gw.MCP_BY_NAME[tool], args)


@pytest.mark.parametrize("tool,args", [
    ("list_services", {}),
    ("service_logs", {"service": "shop", "lines": 300}),
    ("write_file", {"service": "shop", "path": "empty.txt", "content": ""}),
    ("cancel_deploy", {"service": "shop"}),
    ("update_settings", {"service": "shop", "public": None, "port": 8080, "watch_paths": []}),
    ("set_variables", {"service": "shop", "set": {"A": "1"}, "remove": ["B"]}),
])
def test_good_arguments_pass(tool, args):
    gw.mcp_check_args(gw.MCP_BY_NAME[tool], args)


def test_plugin_points_at_the_server():
    plugin = ROOT / "plugins" / "itc-host"
    manifest = json.loads((plugin / ".claude-plugin" / "plugin.json").read_text())
    servers = json.loads((plugin / ".mcp.json").read_text())["mcpServers"]
    assert manifest["name"] == "itc-host" and manifest["license"]
    assert servers["itc-host"]["type"] == "http" and servers["itc-host"]["url"].startswith("https://")
    assert servers["itc-host"]["url"].endswith("/mcp")
    market = json.loads((ROOT / ".claude-plugin" / "marketplace.json").read_text())
    assert market["plugins"][0]["source"] == "./plugins/itc-host"
    readme = (plugin / "README.md").read_text()
    assert len(readme.split()) >= 40 and (plugin / "LICENSE").exists()
