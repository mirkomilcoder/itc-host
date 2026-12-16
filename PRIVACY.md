# ITC-HOST privacy policy (MCP connector and Claude plugin)

Last updated: 16 December 2026

This policy covers the ITC-HOST MCP server at `https://itc-host.uz/mcp` (the "connector") and the ITC-HOST
plugin for Claude. ITC-HOST is a self-hosted hosting panel; the `itc-host.uz` server is operated by
Mirkomil ([@mirkomilcoder](https://github.com/mirkomilcoder)). Anyone who installs ITC-HOST on their own
server is the operator of that server and of the data on it.

## What the connector receives and stores

| Data | Why | How long |
|---|---|---|
| Your GitHub account id, login and avatar URL, read once at sign-in | to know who you are and which services you may reach | while you have an account on the panel |
| The arguments of each tool call (service name, file path, file content, settings, variable names and values you choose to set) | to do what the tool does | not stored by the connector itself; the change is applied to your service |
| An audit entry for each change and each refused call: time, tool, service, connection name, IP address, success or failure | security and accountability | 180 days |
| A sign-in entry when an MCP client connects: client name (for example "claude-ai"), IP address | so you can see every device and app that signed in | 180 days |
| OAuth and personal access tokens | to authenticate the connection | only SHA-256 hashes are stored; access tokens expire after 1 hour, refresh tokens after 30 days of no use, personal tokens after 7, 30 or 90 days, or when you revoke them |
| OAuth client registrations (client name and redirect URIs) | to complete the OAuth flow | unused registrations are deleted after 1 day |

The connector does not read, receive or store your Claude conversations, chat history or memory. It only
sees the arguments Claude sends in a tool call. It has no advertising, analytics or tracking.

## What the connector sends back

Tool results go only to the MCP client that called the tool (for example Claude). Results can contain your
service's settings, runtime and build logs and source code. **Environment variable values are never returned**:
they are write-only, and logs show them as `••••••`. Secret files (`.env`, private keys, certificates, `.npmrc`, `credentials.json` and the like) cannot be read.
Once a result reaches Claude, Anthropic's own privacy policy applies to it.

## Third parties

- **GitHub**: you sign in with GitHub, and deploys pull your repository from GitHub.
- **Cloudflare**: traffic to `itc-host.uz` passes through Cloudflare (Tunnel and DNS).
- **Telegram**: if you linked your Telegram account in the panel, you get a Telegram message when a new
  MCP client connects to your account.

Nothing is sold or shared with anyone else.

## Your choices

- Pick the access level (Read, Deploy or Full) when you connect, and change it by connecting again.
- See and remove every connection and token in **Profile → API & MCP**; removal takes effect at once.
- Ask the server's admin to remove your account; your tokens and connections end with it.

## Contact

Questions and requests: open an issue at <https://github.com/mirkomilcoder/itc-host/issues>.
Security reports: see [SECURITY.md](SECURITY.md).
