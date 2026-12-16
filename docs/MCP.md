# ITC-HOST MCP server

ITC-HOST exposes a remote [Model Context Protocol](https://modelcontextprotocol.io) server so that Claude and
other MCP clients can look after the services you host on an ITC-HOST server: read their status, runtime logs
and build logs, and, with your approval, deploy, restart, roll back and change settings.

- **URL**: `https://itc-host.uz/mcp` (on your own server: `https://<panel domain>/mcp`)
- **Transport**: Streamable HTTP (JSON replies, POST only)
- **Protocol versions**: 2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05
- **Auth**: OAuth 2.1 with PKCE (S256), discovery via RFC 9728 and RFC 8414, Client ID Metadata Documents
  and dynamic client registration (RFC 7591), token revocation (RFC 7009). Personal access tokens
  (`Authorization: Bearer itc_mcp_…`) also work for scripts and CI.

## Connect from Claude

1. Claude → **Settings → Connectors → Add custom connector** (or install the ITC-HOST plugin / directory listing).
2. URL: `https://itc-host.uz/mcp`. Leave Client ID and Secret empty.
3. **Connect**: an ITC-HOST page opens. Sign in with GitHub, choose the access level and press **Allow**.

Claude Code: `claude mcp add --transport http itc-host https://itc-host.uz/mcp`, then **Authenticate** in `/mcp`.

You need an account on the ITC-HOST server: its admin adds you as a developer. Through MCP you reach only the
services you created or were added to, with your role in each (view, deploy, owner).

## Access levels (OAuth scopes)

| Scope | Shown as | Allows |
|---|---|---|
| `read` | Read | list_services, service_status, service_logs, deploy_log, list_files, read_file |
| `deploy` | Deploy | read + deploy, cancel_deploy, control, rollback |
| `write` | Full | deploy + write_file, set_variables, update_settings |

`list_files` and `read_file` also need at least the *deploy* role in that service; the write tools need the
*owner* role.

## Tools

| Tool | Title | Kind | What it does |
|---|---|---|---|
| `list_services` | List services | read-only | Your services: state, URL, repo, branch, role, project |
| `service_status` | Get service status | read-only | Settings, state, last 10 deploys, variable names (never values) |
| `service_logs` | Read service logs | read-only | Newest 10-1000 runtime log lines, variable values masked |
| `deploy_log` | Read a deploy log | read-only | Build/deploy log (last 60k characters) and status |
| `list_files` | List code files | read-only | One folder of the deployed code |
| `read_file` | Read a code file | read-only | One code file; `.env`, keys, certificates and credential files refused |
| `deploy` | Deploy a service | destructive | Pull the branch from GitHub (or use local edits) and deploy |
| `cancel_deploy` | Cancel a running deploy | destructive | Stop a build; the running version keeps running |
| `control` | Start, stop or restart a service | destructive | Start, stop or restart the container |
| `rollback` | Roll back to an earlier deploy | destructive | Run an earlier successful image again |
| `write_file` | Write a code file | destructive | Create or replace a code file (auto-deploy off only) |
| `set_variables` | Set environment variables | destructive | Add, change or remove variables (write-only) |
| `update_settings` | Change service settings | destructive | autodeploy, branch, folder, Node version, disk, watch paths, health path, public, port |

Every tool has a `title` and annotations: read-only tools have `readOnlyHint: true`; every tool that changes a
live service has `readOnlyHint: false` and `destructiveHint: true`, so Claude asks before each call.
Arguments are checked against each tool's input schema and a mistake comes back as a clear tool error
(`isError: true`) that names the argument.

## Example prompts

- "Why did the last deploy of my-shop fail?" → `service_status`, then `deploy_log`.
- "Show the last 300 log lines of api-bot." → `service_logs`.
- "Roll my-shop back to yesterday's version." → `service_status`, then `rollback` (Claude asks first).
- "Turn on auto-deploy for landing and redeploy it." → `update_settings`, then `deploy`.

## Security

- Tokens are stored as SHA-256 hashes only; access tokens live 1 hour, refresh tokens 30 days and rotate.
- Variable values never leave the server; logs mask them as `••••••`; secret files are refused.
- Browser `Origin` checks (only the panel itself, claude.ai and claude.com) block DNS-rebinding attacks.
- Every call is rate limited; every change and refusal is written to the audit log.
- Removing a person, revoking a connection or "end all sessions" ends their MCP access at once.

Privacy policy: [PRIVACY.md](../PRIVACY.md). Support: <https://github.com/mirkomilcoder/itc-host/issues>.
