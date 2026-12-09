# ITC-HOST v3 — console and server report

ITC-HOST is created and owned by **Mirkomil** ([@mirkomilcoder](https://github.com/mirkomilcoder)).
This report covers the console redesign (`web/`) and the v3 server work on branch `feat/console-redesign`.

## 1. Web console

The console follows `design/itc-host-console.html`. It is wired to the real gateway API; only
`npm run dev` and the Playwright suite use a fake API (`web/e2e/mock-gateway.mjs`).

| Area | What changed |
|---|---|
| Design system | Scoped under `.cx` so it does not leak into legacy pages. There are 5 interfaces × 2 themes (light/dark), and the user's choice is stored server-side through the prefs API. |
| Sign-in | GitHub only. No password forms, no billing. |
| User console | Shell, command palette, Projects, project view, new project (templates), activity, env vars masked until revealed. |
| Admin panel | One interface (`.cx.adm`): Overview, Monitoring, Services, Server, System, Developers, Admins, Audit, Logs, Notifications, Security, Files, Domains, Terminal. Old pages still reached from there are wrapped in `.lg.lgin`. |
| Web terminal | Super-admin only. Every opening asks for the server password (PAM via ctypes) and trades it for a one-time ticket. |
| Fixes | `.acard` → `.apanel` (cards floated over content), `.pill` → `.apill`, `.notice` scoped, the prototype's log-line `.cx .lg` rule → `.lgln` (legacy pages were squeezed narrow), `/api/logs` timeouts hardened. |

Performance: long lists are virtualised (`VList`), heavy views (terminal, charts) are lazy chunks, and
polling stops while the tab is hidden.

### Mocks and limits

* The e2e fixtures fake the API. Paths in them are cosmetic. No page shows invented numbers: Usage reads
  `/api/me/usage`, `/api/me/server` and, for staff, `/api/v1/history`.
* Templates deploy working starters from `starters/<id>` in this repository (one click, no repo picker).
* The admin **Domains** page still embeds the older page (wrapped). A native rebuild is the next step.

## 2. Server v3

These changes come from a live server diagnostic: Ubuntu 26.04.1, 12 CPU, 14 GB, Docker 29.

### Findings

| Finding | Risk | Fix |
|---|---|---|
| Developer shells could reach localhost services, the LAN, Tailscale peers and container IPs | escaping into the server or the admin side | `itc-devenv` runs the shell as a transient systemd service with `IPAddressDeny`, `InaccessiblePaths` and `ProtectProc=invisible`; `itc-devenv selftest` proves it after each update |
| Every container shared one Docker network (`mirkomil`) | one app could attack another app or a database | one network per app (`itc-net-<app>`); each DB on an internal `itc-dbnet-<db>`, attached only to the apps that use it; `python3 -m itc_host netsplit` migrates running containers without downtime |
| Containers could reach the host and private ranges | lateral movement | `itc-firewall` adds `ITC-CONTAINERS` (DOCKER-USER) and `ITC-CONTAINERS-IN` (INPUT) chains: no private, link-local, CGNAT (Tailscale) or multicast destinations, no host services. It is re-applied whenever Docker starts. |
| About 49 GB of reclaimable Docker data | disk fills, slow builds | `itc-cleanup.timer`, daily at 04:30, idle priority: keeps 3 images per app, removes images of deleted apps, removes base images unused for 14 days, removes build cache older than 72 h and caps it at 10 GB, keeps the journal at or under 500 MB and 30 days, runs apt clean, keeps the last 2 release downloads |
| ts-guard rebooted the server when the internet itself was down | needless reboot | reboot only if the internet works but Tailscale does not |
| `StartLimitIntervalSec` was in `[Service]` | systemd ignored it | moved to `[Unit]` |
| "mirkomil" names in paths, units, users and labels | unclear product identity | everything is `itc-host` now (see below) |

### Naming (v3)

| Before | Now |
|---|---|
| `agent/mirkomil`, `mirkomil` CLI | `agent/itc_host`, `itc-host` CLI |
| `/var/lib/mirkomil`, `/opt/mirkomil`, `/etc/mirkomil` | `/var/lib/itc-host`, `/opt/itc-host`, `/etc/itc-host` (old paths kept as symlinks) |
| gateway state `/var/lib/itc-host` | `/var/lib/itc-gateway` |
| `mirkomil-*` units | `itc-guardian`, `itc-helper`, `itc-tunnel`, `itc-ts-guard`, `itc-gateway`, `itc-firewall`, `itc-cleanup` |
| user and group `mirkomil`, `mirkomil-admin/dev/viewer` | `itc-host`, `itc-host-admin/dev/viewer` |
| `mk-proxy`, `mk-<app>-…`, `mk-vol-*`, `mk-db-*`, `mirkomil.*` labels | `itc-proxy`, `itc-<app>-…`, `itc-vol-*`, `itc-db-*`, `itc-host.*`; old names are still read, so existing apps, volumes and databases keep working with no data moved |

### Updater

`sudo itc-host update` runs `/usr/local/sbin/itc-update`, which works through these steps:

1. Downloads the latest GitHub release and checks its SHA-256 and VERSION.
2. Runs the tests (`bash -n` checks, then pytest as the gateway user). If they fail it does not install,
   and it asks before going on. `--force` skips the question.
3. Waits for running deploys, then backs up to `/var/backups/itc-host/pre-<version>-<time>.tar.gz`.
4. Migrates the old names once, writing undo markers as it goes.
5. Swaps the code atomically (`src.new` → `src`, keeping `src.prev`).
6. Restarts the services and checks their health: the units and `https://127.0.0.1:8443/healthz`.
7. Rolls back the code, the web build and the migration if anything fails.

It never changes Tailscale, sshd or ufw settings, and never restarts `tailscaled` or `sshd`.

From Windows, `bin/update-server.ps1` runs the same updater over SSH. With `-Local` it uploads a local build instead.

### Release

`.github/next-version` holds `v3.0.0`. The first push to `main` after the merge publishes **v3.0.0**,
with the assets `itc-host.tar.gz` and `.sha256`. Later pushes go back to patch bumps.

### Tests

* 284 pytest tests pass, including the new `test_netsplit.py` (isolation, idempotency, legacy names, cleanup plan).
* shellcheck is clean, including the new scripts, which CI now lints too.
* `tsc --noEmit` and `vite build` pass.

These cannot be exercised in CI: real Docker networking, systemd sandboxing and PAM. On the server
they are covered by the updater's self-tests and its automatic rollback.

### Left as is

* Samba (`smbuser`, ports 139/445) listens on 0.0.0.0 but ufw blocks it. Remove it if it is not used.
* 16 pending apt updates are handled by unattended-upgrades.
