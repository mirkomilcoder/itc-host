# Security

## What this project is allowed to do

ITC-HOST Server runs on a machine you own and administers it. The design goal is that **each part has
only the access it needs**, and that the web UI cannot become a remote shell.

| Component | Runs as | Can do | Cannot do |
|---|---|---|---|
| `install.sh` / installer | root (you run it with sudo) | install packages, write the managed config files listed in `installer/uninstall.sh` | run anything from the network except signed apt repos and the release tarball |
| `itc-gateway` (web console + API) | the server's gateway user, port 8443 TLS | GitHub-authenticated sessions; role-checked API calls; fixed helper verbs | run arbitrary commands; the web terminal needs the server password (PAM) on every opening and a one-time ticket |
| developer shell (`itc-devenv`) | the developer's own `dev<id>` Linux user, as a transient systemd service | work in their own home and apps | reach localhost, LAN, Tailscale or container IPs (`IPAddressDeny`); see `/etc/itc-host`, platform data, Docker, logs (`InaccessiblePaths`); see other processes (`ProtectProc=invisible`) |
| app containers | Docker, one network per app (`itc-net-<app>`) | talk to the proxy and their attached databases | reach other apps, the host, LAN or Tailscale (`itc-firewall`: `ITC-CONTAINERS` / `ITC-CONTAINERS-IN`) |
| `itc-guardian` | system user `itc-host` (no login, no sudo), heavy systemd sandboxing | read system state, store history in `/var/lib/itc-host/guardian`, send Telegram messages, ask the helper for fixed verbs | write outside its state dir and `/run/itc-host`, gain privileges (`NoNewPrivileges`, empty capability set) |
| `itc-helper` | root | the verbs in `agent/itc_host/helper.py` (`VERBS`), each with validated arguments | anything else; it only accepts requests from uid 0 and the `itc-host` user and the gateway user (`SO_PEERCRED`) |

## Threat model

**In scope**

* A stolen/guessed panel session or a malicious browser extension trying to run commands → the panel
  has no generic "run" path; every process comes from the whitelist with argv arrays (no shell).
* File manager → runs with the logged-in user's own Linux permissions. Directory operations are
  whitelisted argv actions (`find`, `mv`, `cp`, `rm`, `tar`, `python3 -m zipfile`) with every path
  validated as normalised and absolute and passed after `--`/`-t`/`-T`; `/` and top-level system
  folders can never be deleted, moved or chmod-ed; moves and copies never overwrite
  (`--update=none-fail`); archives are unpacked without `..`/absolute members and without
  overwriting. Contents travel over the gateway API (uploads in chunks with flow control,
  written atomically; edits refuse to overwrite a file changed meanwhile). Admin actions are
  role-checked by the gateway, run through the root helper and logged. File content
  is shown only as plain text or as an image — never rendered as HTML.
* A non-admin panel user trying to change Guardian rules → enforced in Guardian by kernel-verified
  uid → Linux groups (`itc-host-admin`/`sudo`, `itc-host-dev`, `itc-host-viewer`), not by the UI.
* Internet-facing attacks → no ports are opened: the console (8443) is reachable via Tailscale only. Public access goes through an outbound-only Cloudflare Tunnel:
  `panel.<domain>` is protected by Cloudflare Access (allow-listed emails, 7-day session) **and**
  cloudflared validates the Access JWT itself (`originRequest.access.required`), so a misconfigured
  Access app or a direct hit on the tunnel cannot skip it; GitHub sign-in still follows.
  Apps are served through the Caddy router bound to 127.0.0.1 only; databases and Docker are never
  routed. cloudflared runs as a DynamicUser with an empty capability set (exposure score 1.7).
* Cloudflare API token → typed once in the panel, passed to the root helper over the local socket,
  stored in `/var/lib/itc-host/tunnel/private/api_token` (`root`, `0600`), never logged or returned.
  Use a token scoped to the listed permissions and the one zone. Only DNS records created by
  ITC-HOST (comment `itc-host`, or the legacy `mirkomil`) are ever modified or deleted.
* Panel users → each one is a normal Linux account with exactly one role group
  (`itc-host-admin` / `itc-host-dev` / `itc-host-viewer`); the panel never grants `sudo` or
  root-equivalent groups (`docker`, `lxd`, `disk`, `shadow`) and can't change the server owner
  (members of `sudo`) or the caller's own account. New users get a random one-time password, shown
  once on the invite card and never stored or logged, and must set their own at first login.
  Developers and viewers see only the apps they created or were assigned (enforced by Guardian;
  others get 404). Own password changes run `passwd` in a pty as the user, so PAM verifies the
  current password; the passwords are written only to that pty.
* Web terminal → super-admin only; every opening asks for the server password, checked by PAM, and
  trades it for a one-time, short-lived ticket. The password is never stored or logged.
* Updates → `itc-update` downloads a GitHub release, checks its SHA-256, runs the tests and refuses to
  install on failure unless confirmed; it backs up first and rolls back automatically when health checks
  fail. It never touches Tailscale, sshd or ufw settings.
* GitHub webhooks → a listener inside Guardian bound to 127.0.0.1:8099 only, reachable from the
  internet solely through the Cloudflare Tunnel host `hooks.<domain>`. It accepts nothing but
  `POST /github/<app>` (body ≤ 5 MB); each app has its own random secret and the
  `X-Hub-Signature-256` HMAC is verified in constant time before the body is parsed. Unknown apps,
  apps without a webhook and bad signatures get the same terse answer. Only a push to the app's
  configured branch starts a deploy; concurrent pushes are queued, never run in parallel.
* MCP (AI assistants) → `POST /mcp` only with a bearer token: a personal token (`itc_mcp_…`) or an
  OAuth 2.1 grant (claude.ai / Claude Desktop / Claude Code). OAuth: dynamic client registration limited to
  redirect URIs on an allowlist (Claude's hosted callback, loopback), PKCE `S256` required, 60-second
  single-use codes, consent page behind the panel's GitHub login with `Origin` + CSRF checks and
  `frame-ancestors 'none'`, 1-hour access tokens, rotating refresh tokens with reuse detection (a reused
  one ends the grant), role re-checked on every refresh. Only SHA-256 hashes of tokens are stored. Scopes
  `read < deploy < write < admin`; `admin` is staff-only, bounded by the admin's own permissions and drops to
  `write` once they are no longer staff. Variable values are never returned; `.env`/`.pem`/`.key` files are
  never served. Writes and admin calls are audited. Audit notes: `docs/security-audit.md`.
* Apps as sites → web frameworks (Django, FastAPI, Flask, static) are always published; bots and
  workers (e.g. aiogram) stay private unless explicitly published (e.g. for a webhook).
* SSH brute force → key-only login (enabled only after key login is proven to work), fail2ban with
  increasing ban times.
* Lock-out by the installer → SSH port allowed before ufw is enabled, `sshd -t` validated with
  automatic rollback, Tailscale SSH as a second way in.
* Supply chain → packages come from Ubuntu's archive or the vendors' signed apt repos (Tailscale,
  Cloudflare); the agent uses only the Python standard library; the panel bundles everything at build
  time (no CDN). Release tarballs carry a SHA-256 file; `MK_SHA256` lets you pin it.

**Out of scope / known limits**

* Anyone who already has root (or `docker` group membership, which is root-equivalent) on the server.
  The installer never adds users to the `docker` group.
* The activity log uses `logger -t itc-host-panel`; **any local user can write lines with that tag**,
  so it is an audit trail of normal use, not tamper-proof evidence.
* App secrets (later milestone) are protected by file permissions (`root`, `0600`), not encryption
  at rest — an encryption key stored on the same disk would add no real protection.
* Deploying an app builds its Dockerfile as root inside Docker; only deploy code you trust.
* A service's persistent disk is a Docker named volume (`itc-vol-<app>`, legacy `mk-vol-<app>`), never a host path: the mount
  folder is validated (absolute, no `..`, never `/etc`, `/usr`, `/proc`, `/run` …, never over the code
  folder) and passed as a `--mount` argument, not a shell. Only the volume's top folder is given to the
  image's user, by our pinned Caddy image with `CHOWN` as its only capability and no network. Disk size
  is not capped by the filesystem yet: Guardian's disk alerts still apply, and it never deletes volumes;
  a volume is removed only together with its service (typed confirmation).
* Watch paths read a root-only, treeless git mirror (commits and trees, no file contents) in the
  app's private folder; anything unclear (fetch error, huge diff, force push) deploys as before.

## Secrets

* `/etc/itc-host/secrets.env` — root only (`0600`).
* `/etc/itc-host/guardian.env` — Telegram token only, `root:itc-host 0640`.
* Secrets are never passed on a logged command line and never stored in browser localStorage.
  Server secret files are never shown in the UI. An app's own env values are shown (masked until
  revealed) only to developers/admins with access to that app, fetched when the Env tab is opened,
  and every opening is written to the activity log; change logs list key names, never values.

## Reporting a vulnerability

Please open a **private security advisory** on GitHub
(Security → Advisories → "Report a vulnerability") instead of a public issue. Include steps to
reproduce and the version (`itc-host version`). We aim to answer within 7 days.
