# ITC-HOST Privacy Policy

_Last updated: 16 December 2026_

This policy covers the ITC-HOST hosting panel at **https://itc-host.uz** and its MCP connector
(`https://itc-host.uz/mcp`), which lets AI assistants such as Claude manage your services on that panel.
ITC-HOST is operated by Mirkomil ([@mirkomilcoder](https://github.com/mirkomilcoder)). The ITC-HOST
software is open source under the MIT license; a server someone else installs is run by its own owner,
and that owner's privacy terms apply there.

## What we collect

| Data | Why | Kept |
|---|---|---|
| GitHub account id, login name and avatar URL (from GitHub sign-in) | to know who you are and which services you may reach | while you have an account |
| GitHub access token you grant at sign-in | to read and deploy the repositories you choose | until you sign out, disconnect GitHub or are removed; stored only on the server, never shown again |
| Your services: repository, settings, deploy and runtime logs, the files of your code | to build and run them | until you delete the service |
| Environment variables you set | to give them to your running service | until you change or delete them; values are write-only and never shown back, in the panel or over MCP |
| Sign-in history and an audit log (time, IP address, device or MCP client name, action) | security: spot misuse and let you see who did what | 180 days |
| MCP connections and tokens | to let a connected AI assistant act for you | access tokens 1 hour, refresh tokens 30 days, renewed on use; stored only as hashes |

**Through the MCP connector** we receive only the tool calls the assistant makes and their arguments
(for example a service name, or a file it writes). We do **not** receive, request or store your
conversations with the assistant, its memory, or any of your other files. Each tool call that changes
something is written to the audit log with your account, the time and the IP address.

## What we do not do

* We do not sell or rent your data, and we do not use it for advertising.
* We do not use your code or data to train AI models.
* Variable values, `.env` files, private keys and other credential files are never readable over MCP.

## Who else is involved

* **GitHub** — sign-in and access to the repositories you choose ([GitHub privacy statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement)).
* **Cloudflare** — the panel and your sites are served through Cloudflare (TLS, DNS, traffic statistics)
  ([Cloudflare privacy policy](https://www.cloudflare.com/privacypolicy/)).
* **Telegram** — only if you link it: sign-in and service alerts are sent to your chat.
* **The AI assistant you connect** (for example Claude by Anthropic) receives the results of the tool
  calls you allow; its own privacy policy covers what it does with them.

## Your choices

* **Disconnect an assistant** at any time: Profile → API & MCP → disconnect. Its tokens stop working at once.
* Choose the access level when you connect: *read*, *deploy* or *full (write)*.
* **Delete** a service, its variables and its files from the panel; ask us to delete your account and
  the data above, except audit entries we must keep for security, which expire after 180 days.

## Security

Traffic is encrypted (HTTPS). Tokens are stored as hashes. Each service runs in its own isolated
container and network. See [SECURITY.md](SECURITY.md) for the full model.

## Contact

Questions or deletion requests: open an issue at
<https://github.com/mirkomilcoder/itc-host/issues>. Security problems: report them privately through
GitHub (Security → Advisories → *Report a vulnerability*), not in a public issue.

We will post changes to this policy here, with a new date at the top.
