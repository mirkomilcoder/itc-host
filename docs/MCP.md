# ITC-HOST connector for Claude (MCP)

ITC-HOST is a self-hosted platform (PaaS) that builds and runs web apps, APIs and Telegram bots from
GitHub repositories. The ITC-HOST connector lets Claude check, deploy and fix your services for you:
read their status and logs, deploy a new version, roll back, restart, edit code and set variables.

* Server URL: `https://itc-host.uz/mcp` (Streamable HTTP, JSON replies)
* Sign-in: OAuth 2.1 with PKCE (your ITC-HOST account, which signs in with GitHub)
* Requires an ITC-HOST account. Accounts are added by the server's administrators.

## Connect

1. In Claude open **Settings → Connectors**, find **ITC-HOST** (or *Add custom connector* with the URL above).
2. Press **Connect**. Sign in to ITC-HOST with GitHub.
3. Choose the access level and press **Allow**:
   * **Read** — status, logs and code of your services.
   * **Deploy** — Read + deploy, cancel a deploy, start / stop / restart, roll back.
   * **Full** — Deploy + edit code files, set variables and change settings.

Claude Code: `claude mcp add --transport http itc-host https://itc-host.uz/mcp`, then run `/mcp` to sign in.

## Tools

| Tool | What it does | Access | Annotation |
|---|---|---|---|
| `list_services` | Services you own or were added to: state, URL, last deploy, project | Read | read-only |
| `service_status` | One service: settings, state, recent deploys, variable **names** | Read | read-only |
| `service_logs` | Recent runtime logs (variable values masked as ••••••) | Read | read-only |
| `deploy_log` | Build / deploy log of one deploy | Read | read-only |
| `list_files` | Folder listing of the deployed code | Read | read-only |
| `read_file` | One code file (secret files are refused) | Read | read-only |
| `deploy` | Pull the repository and deploy | Deploy | destructive |
| `cancel_deploy` | Stop a deploy that is building | Deploy | destructive |
| `control` | Start, stop or restart the container | Deploy | destructive |
| `rollback` | Run an earlier successful deploy again | Deploy | destructive |
| `write_file` | Create or replace a code file | Full | destructive |
| `set_variables` | Add, change or remove environment variables (write-only) | Full | destructive |
| `update_settings` | Change service settings (branch, port, disk, health check …) | Full | destructive |

## Example prompts

* "Which of my ITC-HOST services are down? Show me the last error in the logs."
* "Deploy `my-shop` and tell me when the build finishes; if it fails, show the failing step."
* "The last deploy of `api` broke the site. Roll it back to the previous good version."
* "Set `DEBUG=false` on `api` and redeploy."

## Security and privacy

* Claude reaches only the services you created or were added to, with your role in each, never more,
  and never more than the access level you chose.
* Variable values are never readable. `.env` files, private keys, certificates and credential files are
  refused by `read_file` and `write_file`.
* Every change is written to the audit log; each new connection is shown in your sign-in history and
  sent to your Telegram if linked.
* Disconnect at any time in ITC-HOST: **Profile → API & MCP**. Access tokens last 1 hour, refresh tokens
  30 days and rotate on every use.
* Privacy policy: [PRIVACY.md](../PRIVACY.md). Security model: [SECURITY.md](../SECURITY.md).

## Support

Open an issue: <https://github.com/mirkomilcoder/itc-host/issues>.
Security reports: GitHub → Security → Advisories → *Report a vulnerability*.
