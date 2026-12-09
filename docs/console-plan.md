# ITC-HOST console redesign — plan

Branch: `feat/console-redesign`. Design source of truth: `design/itc-host-console.html`
(reference screenshots: `design/reference/<interface>-<theme>-<screen>.png`, 5 interfaces × 2 themes × 17 screens).

## 1. What exists

| Layer | Stack | Notes |
|---|---|---|
| Web panel `web/` | React 18 + TypeScript + Vite 6, hand-rolled path router (`ui.tsx`), SWR-style `useData` (`data.ts`), plain CSS | ~10.6k lines; 40 lazy-loaded pages; initial JS **66.6 KB gzip** before this work |
| Gateway `agent/itc_host/gateway` | Python 3.13 + aiohttp | GitHub OAuth, sessions + CSRF, `/api/projects` (groups + environments), `/api/me/*` (usage, activity, cron, databases, members, MCP tokens, GitHub link, sessions, notify), `/api/v1/*` proxied to the Guardian agent, terminal WebSocket |
| Agent `agent/itc_host` | Python stdlib + PaaS engine | `/v1/apps` (deploy, rollback, env, logs, settings, webhook), `/v1/databases`, `/v1/status`, Cloudflare tunnel/domains |
| Tests | pytest (agent + gateway HTTP), bats (installer), panel vitest | CI: `.github/workflows/ci.yml` |

The product is **not** Railway-shaped one-to-one: there is no multi-workspace model (a person owns one space; "People" = members added per service),
no billing at all, limits come from the administrator (`/api/me/usage`, `User.limits`), sign-in is GitHub only.
The prototype's workspace switcher therefore shows the user's own space (plus a read-only team entry when the gateway reports shared services).

## 2. What the design needs vs. what exists (gap list)

**Frontend (all new)**
- Design system: tokens, 5 interfaces (default / term / dock / focus / orbit) × 2 themes, density, motion rules.
- Shell variants, sign-in + splash, command palette, shortcuts, toasts, menus, modals.
- Dashboard pages in the new look, Account settings page, project frame + canvas + service panel, Orbit 3D.

**Backend**
| Need | Status |
|---|---|
| Per-user theme / interface / density / language | **added** `GET/POST /api/me/prefs` (+ tests) |
| Projects, environments, services, deploys, rollback, env vars, logs | exists |
| Databases (create, credentials, attach, delete) | exists |
| Cron, activity, sessions, MCP tokens, GitHub link, notify prefs | exists |
| Realtime logs / metrics | polling `GET /v1/apps/{n}/logs` today; WebSocket only for terminal → polling kept, typed seam for SSE later |
| Volumes as first-class objects | per-service "disk" setting only → shown as service storage, no standalone volume CRUD |
| Staged changes (diff + deploy) | not in the engine → client-side staging queue in front of existing endpoints |
| Backups list/restore, health-check alerts to email, audit-log UI for workspace | not in engine → mocked behind one interface and listed in the report |
| Interface language uz/en/ru | frontend i18n; the choice is stored with prefs |

## 3. Architecture decisions

1. **Keep React/Vite.** The prototype is vanilla JS, but the repo is a typed React app: re-implement, don't copy.
2. **CSS is ported mechanically, not by eye.** `design/tools/port-css.mjs` extracts every `<style>` block of the prototype and rewrites it
   to `web/src/console/css/{console,ui-term,ui-dock,ui-focus,ui-orbit}.css`, scoped under `.cx` (prototype `body` → `.cx`, keyframes prefixed `cx-`).
   Markup is identical across the five interfaces (the CSS re-lays it out), so one React tree serves all five. Pixel parity comes from reusing the same class names.
3. **Classic pages keep working.** Admin tools, terminal, DB console and the Cloudflare domain wizard are not part of this redesign.
   Their old stylesheet is scoped under `.lg` by a build-time PostCSS plugin (`vite.config.ts`) and they are rendered inside the new shell.
   Nothing leaks either way.
4. **Optimistic UI + rollback** for rename / toggles / variables via a small `mutate()` helper.
5. **Motion:** one easing `cubic-bezier(.16,1,.3,1)`; entrance animations only when the *view key* changes (`#view.same` suppresses replays — same rule as the prototype).

## 4. Order of work

1. Plan, reference screenshots, CSS port, fonts (self-hosted `@fontsource`, no CDN).
2. `/api/me/prefs` + prefs store (local cache + server sync).
3. Shell (5 interfaces), sign-in, splash, palette, shortcuts, toasts, menus, modals.
4. Dashboard: Projects, Usage, Activity, Databases, Cron, People, Templates, Volumes, Domains.
5. Account settings (Profile · Appearance · Notifications · Devices · API tokens · MCP · GitHub · Workspace).
6. Project frame: canvas (pan/zoom/drag/fit), service panel (Deployments · Variables · Settings), logs, activity.
7. Orbit 3D view (lazy chunk).
8. Tests (pytest, Playwright e2e + visual), perf numbers, README, report, PR.

## 5. Risks

- Prototype is 3.7k dense lines; parity of every secondary screen is the long tail → ported in the order above, remaining items are listed in `docs/console-report.md`.
- No realtime transport for logs/metrics in the engine → polling with backoff.
- Orbit 3D at 60 fps needs a canvas renderer; kept in its own lazy chunk so it cannot hurt the dashboard budget.
