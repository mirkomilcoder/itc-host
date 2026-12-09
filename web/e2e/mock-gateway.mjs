// A tiny stand-in for the ITC-HOST gateway so the console can be run, screenshotted and tested without a server.
// Data mirrors the approved prototype (milano-kafe, movzenbot, itc-docs, jelair). Mutations are kept in memory.
// usage:  node e2e/mock-gateway.mjs [port]      (serves ./dist and /api/*)
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname, resolve } from 'node:path';

const PORT = +process.argv[2] || 4173;
const ROOT = resolve(new URL('../dist', import.meta.url).pathname);
const NOW = () => Math.floor(Date.now() / 1000);
const H = 3600, D = 86400;
const csrf = 'mock-csrf';
let signedIn = true;

const user = { id: 1, login: 'mirkomilcoder', name: 'Mirkomil', avatar: '', role: 'developer', owner: false, limits: { cpu_pct: 400, mem_mb: 8192, disk_gb: 100 }, projects: {} };
const dep = (state, msg, ago, sha, by = 'github') => ({ id: 'd' + sha, app: '', by, state, step: state === 'running' ? 'build' : 'switch', started: NOW() - ago, finished: state === 'running' ? undefined : NOW() - ago + 74, commit: `${sha} ${msg}`, message: msg, branch: 'main', commit_sha: sha + 'ffee' });
const app = (name, type, extra = {}) => ({ name, repo: `https://github.com/mirkomilcoder/${name}`, branch: 'main', type, port: 8000, mem_mb: 256, cpus: 0.5, created_by: 'mirkomilcoder', created_at: NOW() - 90 * D, hook: false, site_mode: 'auto', url: extra.url ?? null, domains: [], current: { type, web: !!extra.url }, last_deploy: extra.dep, stats: extra.down ? null : { cpu: '0.4%', mem: '96MiB / 256MiB', memPerc: '37%' }, mine: true, ...extra.rest });
const apps = [
  app('milano-web', 'django', { url: 'https://milano-kafe.uz', dep: dep('success', 'Add Uzbek translations for menu', 42 * 60, '6db10ea') }),
  app('celery-worker', 'bot', { dep: dep('success', 'Tune worker concurrency', 11 * H, '2c917a2') }),
  app('movzenbot', 'bot', { dep: dep('failed', 'Upgrade aiogram to 3.13', 38 * 60, '95e5a28'), down: true }),
  app('itc-docs', 'static', { url: 'https://docs.itc-host.uz', dep: dep('success', 'Document private networking', 3 * 60, '8da5409') }),
  app('jelair-site', 'static', { url: 'https://jelair.uz', dep: dep('success', 'Compress hero images', 47 * 60, 'dc52b0f') }),
];
const dbs = [
  { name: 'milano-pg', kind: 'postgres', image: 'postgres:16', mem_mb: 256, created_by: 'mirkomilcoder', created_at: NOW() - 80 * D, attached: ['milano-web', 'celery-worker'], state: 'running', host: 'milano-pg', port: 5432, my_role: 'owner', locked: false },
  { name: 'milano-redis', kind: 'redis', image: 'redis:7', mem_mb: 128, created_by: 'mirkomilcoder', created_at: NOW() - 80 * D, attached: ['celery-worker'], state: 'running', host: 'milano-redis', port: 6379, my_role: 'owner', locked: false },
  { name: 'movzen-redis', kind: 'redis', image: 'redis:7', mem_mb: 128, created_by: 'mirkomilcoder', created_at: NOW() - 60 * D, attached: ['movzenbot'], state: 'running', host: 'movzen-redis', port: 6379, my_role: 'owner', locked: false },
];
let projects = [
  { id: 1, name: 'milano-kafe', created_by: 1, created_login: 'mirkomilcoder', created_at: NOW() - 95 * D, can_manage: true, envs: [{ id: 11, name: 'production', created_at: NOW(), apps: ['milano-web', 'celery-worker'], dbs: ['milano-pg', 'milano-redis'] }, { id: 12, name: 'staging', created_at: NOW(), apps: [], dbs: [] }] },
  { id: 2, name: 'movzenbot', created_by: 1, created_login: 'mirkomilcoder', created_at: NOW() - 60 * D, can_manage: true, envs: [{ id: 21, name: 'production', created_at: NOW(), apps: ['movzenbot'], dbs: ['movzen-redis'] }] },
  { id: 3, name: 'itc-docs', created_by: 1, created_login: 'mirkomilcoder', created_at: NOW() - 30 * D, can_manage: true, envs: [{ id: 31, name: 'production', created_at: NOW(), apps: ['itc-docs'], dbs: [] }] },
  { id: 4, name: 'jelair', created_by: 1, created_login: 'mirkomilcoder', created_at: NOW() - 20 * D, can_manage: true, envs: [{ id: 41, name: 'production', created_at: NOW(), apps: ['jelair-site'], dbs: [] }] },
];
const audit = [
  ['api.deploy', 'apps/milano-web', 3 * H], ['cron.run', 'nightly-report', 5 * H], ['db.create', 'milano-redis', 2 * D], ['project.env.add', 'staging', 3 * D], ['api.rollback', 'apps/movzenbot', 4 * D],
].map(([action, target, ago], i) => ({ id: i + 1, ts: NOW() - ago, gh_id: 1, login: 'mirkomilcoder', action, target, detail: '', ip: '10.0.0.2', ok: true }));
audit.push({ id: 99, ts: NOW() - 38 * 60, gh_id: 1, login: 'mirkomilcoder', action: 'api.deploy', target: 'apps/movzenbot', detail: 'build failed', ip: '10.0.0.2', ok: false });
let prefs = { theme: 'dark', ui: 'default', density: 'comfortable', lang: 'en' };
const cron = [{ id: 1, app: 'milano-web', name: 'nightly-report', cmd: 'python manage.py report', schedule: '0 3 * * *', enabled: true, running: false, last_run: NOW() - 9 * H, last_ok: true, last_ms: 4200, next_run: NOW() + 15 * H }];
let tokens = [{ id: 1, name: 'Claude Code', hint: 'a1f9', scope: 'deploy', created_at: NOW() - 21 * D, expires_at: NOW() + 60 * D, last_used: NOW() - 3 * H, last_ip: '10.0.0.2' }];

const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.png': 'image/png' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  let body = '';
  for await (const c of req) body += c;
  const doc = body ? (() => { try { return JSON.parse(body); } catch { return {}; } })() : {};
  if (p === '/__signout') { signedIn = false; return json(res, 200, {}); }
  if (p === '/__signin') { signedIn = true; return json(res, 200, {}); }
  if (p === '/auth/config') return json(res, 200, { configured: true, telegram_url: '' });
  if (p === '/auth/github') { signedIn = true; res.writeHead(302, { location: '/' }); return res.end(); }
  if (p === '/auth/logout') { signedIn = false; return json(res, 200, { ok: true }); }
  if (p.startsWith('/api/')) {
    if (!signedIn) return json(res, 401, { error: 'login' });
    if (req.method === 'POST' && req.headers['x-itc-csrf'] !== csrf) return json(res, 403, { error: 'csrf' });
    if (p === '/api/session') return json(res, 200, { user, csrf, expires: NOW() + 7200, telegram_url: '' });
    if (p === '/api/projects' && req.method === 'GET') return json(res, 200, { projects });
    if (p === '/api/projects' && req.method === 'POST') { const g = { id: 100 + projects.length, name: doc.name, created_by: 1, created_login: 'mirkomilcoder', created_at: NOW(), can_manage: true, envs: [{ id: 200 + projects.length, name: doc.env || 'Production', created_at: NOW(), apps: [], dbs: [] }] }; projects.push(g); return json(res, 200, { ok: true, project: g }); }
    let m = p.match(/^\/api\/projects\/(\d+)$/);
    if (m && req.method === 'GET') { const g = projects.find((x) => x.id === +m[1]); return g ? json(res, 200, g) : json(res, 404, { error: 'project' }); }
    if (m && req.method === 'POST') { const g = projects.find((x) => x.id === +m[1]); if (g) g.name = doc.name; return json(res, 200, { ok: true }); }
    m = p.match(/^\/api\/projects\/(\d+)\/delete$/);
    if (m) { projects = projects.filter((x) => x.id !== +m[1]); return json(res, 200, { ok: true }); }
    if (p === '/api/v1/apps') return json(res, 200, { apps, domain: 'itc-host.uz' });
    m = p.match(/^\/api\/v1\/apps\/([a-z0-9-]+)$/);
    if (m && req.method === 'GET') { const a = apps.find((x) => x.name === m[1]); if (!a) return json(res, 404, { error: 'app' }); const ds = [a.last_deploy, dep('success', 'Fix order total rounding', 11 * H, '2c917a2'), dep('success', 'Sync menu prices', 2 * D, '02df178'), dep('failed', 'Upgrade Django to 5.1.4', 4 * D, '95e5a28')].filter(Boolean).map((d, i) => ({ ...d, id: 'd' + i, app: a.name })); return json(res, 200, { ...a, deploys: ds, env: [{ key: 'DATABASE_URL', length: 64 }, { key: 'SECRET_KEY', length: 50 }, { key: 'ALLOWED_HOSTS', length: 22 }] }); }
    if (p.match(/^\/api\/v1\/apps\/[a-z0-9-]+\/logs$/)) return json(res, 200, { text: ['INFO  Starting gunicorn 22.0', 'INFO  Listening at: http://0.0.0.0:8000', 'INFO  Booting worker with pid: 11', 'WARN  slow query 812ms', 'ERROR upstream timed out (iiko)'].map((l, i) => `2026-12-09T08:0${i}:00Z ${l}`).join('\n') });
    if (p.match(/^\/api\/v1\/apps\/[a-z0-9-]+\/(deploy|rollback|control|settings|env)$/)) return json(res, 200, { ok: true });
    if (p === '/api/me/databases') return json(res, 200, { databases: dbs });
    if (p === '/api/me/activity') return json(res, 200, { audit });
    if (p === '/api/me/usage') return json(res, 200, { used: 52, limit: 100, ready: true, projects_owned: 4, projects_max: 20 });
    if (p === '/api/me/cron') return json(res, 200, { jobs: cron });
    if (p === '/api/me/members') return json(res, 200, { projects: [{ app: 'milano-web', my_role: 'owner', members: [{ gh_id: 2, login: 'azizdev', avatar: '', role: 'deploy' }, { gh_id: 3, login: 'dilnoza-r', avatar: '', role: 'view' }] }] });
    if (p === '/api/me/sessions') return json(res, 200, { sessions: [{ created: NOW() - 2 * H, last_seen: NOW() - 60, ip: '10.0.0.2', ua: 'Chrome on Linux', current: true }, { created: NOW() - 3 * D, last_seen: NOW() - 1 * D, ip: '10.0.0.9', ua: 'Safari on iPhone', current: false }] });
    if (p === '/api/me/github') return json(res, 200, { ready: true, linked: { login: 'mirkomilcoder', scopes: 'repo', at: NOW() - 30 * D } });
    if (p === '/api/me/github/repos') return json(res, 200, { ready: true, repos: ['milano-kafe', 'movzenbot', 'itc-docs', 'jelair-site', 'django-shop-api'].map((n) => ({ full_name: 'mirkomilcoder/' + n, private: n !== 'itc-docs', branch: 'main', pushed_at: new Date().toISOString(), language: 'Python', description: '', admin: true })) });
    if (p === '/api/me/mcp-tokens' && req.method === 'GET') return json(res, 200, { tokens, scopes: ['read', 'deploy', 'write'], days: [7, 30, 90], url: 'https://panel.itc-host.uz/api/v1/mcp' });
    if (p === '/api/me/mcp-tokens' && req.method === 'POST') { const t = { id: tokens.length + 1, name: doc.name, hint: 'zz99', scope: doc.scope, created_at: NOW(), expires_at: NOW() + (doc.days || 30) * D, last_used: null, last_ip: null }; tokens.push(t); return json(res, 200, { token: 'itc_mcp_mocktoken0000', id: t.id }); }
    if (p.match(/^\/api\/me\/mcp-tokens\/\d+\/revoke$/)) { tokens = tokens.filter((t) => t.id !== +p.split('/')[4]); return json(res, 200, { ok: true }); }
    if (p === '/api/me/notify') return json(res, 200, { prefs: { deploys: true, failures_only: false, alerts: true, logins: true, cron: true }, global: {} });
    if (p === '/api/me/telegram') return json(res, 200, { linked: false });
    if (p === '/api/me/prefs') { if (req.method === 'POST') prefs = { ...prefs, ...doc }; return json(res, 200, { prefs }); }
    if (p === '/api/presence') return json(res, 200, { online: [] });
    return json(res, 200, {});
  }
  let file = join(ROOT, p === '/' ? 'index.html' : p);
  if (!file.startsWith(ROOT) || !existsSync(file) || !statSync(file).isFile()) file = join(ROOT, 'index.html');
  res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  res.end(readFileSync(file));
});
server.listen(PORT, () => console.log('mock gateway on http://localhost:' + PORT));
