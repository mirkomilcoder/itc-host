# ITC-HOST plugin for Claude

Connects Claude to [ITC-HOST](https://github.com/mirkomilcoder/itc-host), a self-hosted hosting panel that
deploys apps, sites and bots from GitHub. With it Claude can list your services, read their status, runtime
logs and build logs, find why a deploy failed, and, after you approve each step, deploy, restart, stop,
roll back, edit code files, set environment variables and change settings.

## What it contains

- `.mcp.json`: the ITC-HOST remote MCP server at `https://itc-host.uz/mcp` (HTTP transport, OAuth sign-in).
- `skills/itc-host`: how to find a service, diagnose a failed deploy and make changes safely.

The plugin runs no local code, installs nothing and sends nothing anywhere except to the ITC-HOST server
above, over HTTPS, when Claude calls one of its tools.

## Install

In Claude Code:

```
/plugin install itc-host --marketplace mirkomilcoder/itc-host
```

In the Claude app, add it from the plugin directory once it is listed there.

## Connect

Install the plugin, then sign in when Claude asks: an ITC-HOST page opens, you sign in with GitHub and choose
an access level: **Read** (status, logs), **Deploy** (read + deploy, stop, restart, roll back) or **Full**
(deploy + code files, variables and settings). You need an ITC-HOST account: the server's admin adds you.

If you run your own ITC-HOST server, add it as a custom connector instead: `https://<your panel domain>/mcp`.

## Privacy and security

- You only reach services you created or were added to.
- Environment variable values are never returned; logs mask them.
- Every change is written to the panel's audit log; connections can be removed at any time in
  Profile → API & MCP.

Privacy policy: [PRIVACY.md](https://github.com/mirkomilcoder/itc-host/blob/main/PRIVACY.md).
Full documentation: [docs/MCP.md](https://github.com/mirkomilcoder/itc-host/blob/main/docs/MCP.md).
Support: [GitHub issues](https://github.com/mirkomilcoder/itc-host/issues).
