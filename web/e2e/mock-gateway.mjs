// A tiny stand-in for the ITC-HOST gateway so the console can be run, screenshotted and tested without a server.
// Data mirrors the approved prototype (milano-kafe, movzenbot, itc-docs, jelair). Mutations are kept in memory.
// usage:  node e2e/mock-gateway.mjs [port]      (serves ./dist and /api/*)
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const PORT = +process.argv[2] || 4173;
const ROOT = resolve(new URL('../dist', import.meta.url).pathname);
const NOW = () => Math.floor(Date.now() / 1000);
const H = 3600, D = 86400;
const csrf = 'mock-csrf';
let signedIn = true;
// The community screens: shapes come from the real gateway (python web/e2e/social-fixtures.py writes this file).
const FX = existsSync(new URL('./social-fixtures.json', import.meta.url)) ? JSON.parse(readFileSync(new URL('./social-fixtures.json', import.meta.url), 'utf8')) : null;
const shift = (o, by) => { if (Array.isArray(o)) return o.map((v) => shift(v, by)); if (o && typeof o === 'object') return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, ['ts', 'started', 'finished', 'deployed', 'last_seen', 'synced_at', 'ends'].includes(k) && typeof v === 'number' ? v + by : shift(v, by)])); return o; };
const fx = (k) => FX && shift(FX[k], NOW() - FX.now);

const devUser = { id: 1, login: 'mirkomilcoder', name: 'Mirkomil', avatar: '', role: 'developer', owner: false, limits: { cpu_pct: 400, mem_mb: 8192, disk_gb: 100 }, projects: {} };
const adminUser = { id: 1, login: 'mirkomilcoder', name: 'Mirkomil', avatar: '', role: 'admin', owner: true, level: 'owner', perms: [] };
let user = process.env.MOCK_ROLE === 'admin' ? adminUser : devUser;
const dep = (state, msg, ago, sha, by = 'github') => ({ id: 'd' + sha, app: '', by, state, step: state === 'running' ? 'build' : 'switch', started: NOW() - ago, finished: state === 'running' ? undefined : NOW() - ago + 74, commit: `${sha} ${msg}`, message: msg, branch: 'main', commit_sha: sha + 'ffee' });
const app = (name, type, extra = {}) => ({ name, repo: `https://github.com/mirkomilcoder/${name}`, branch: 'main', type, port: 8000, mem_mb: 256, cpus: 0.5, created_by: 'mirkomilcoder', created_at: NOW() - 90 * D, hook: false, site_mode: 'auto', url: extra.url ?? null, domains: [], current: { type, web: !!extra.url, ...(extra.down ? {} : { container: `itc-${name}` }) }, last_deploy: extra.dep, stats: extra.down ? null : { cpu: '0.4%', mem: '96MiB / 256MiB', memPerc: '37%' }, mine: true, ...extra.rest });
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
  { id: 1, name: 'milano-kafe', created_by: 1, created_login: 'mirkomilcoder', created_at: NOW() - 95 * D, can_manage: true, visibility: 'public', description: 'Kafe sayti va bot', envs: [{ id: 11, name: 'production', created_at: NOW(), apps: ['milano-web', 'celery-worker'], dbs: ['milano-pg', 'milano-redis'] }, { id: 12, name: 'staging', created_at: NOW(), apps: [], dbs: [] }] },
  { id: 2, name: 'movzenbot', created_by: 1, created_login: 'mirkomilcoder', created_at: NOW() - 60 * D, can_manage: true, envs: [{ id: 21, name: 'production', created_at: NOW(), apps: ['movzenbot'], dbs: ['movzen-redis'] }] },
  { id: 3, name: 'itc-docs', created_by: 1, created_login: 'mirkomilcoder', created_at: NOW() - 30 * D, can_manage: true, visibility: 'public', envs: [{ id: 31, name: 'production', created_at: NOW(), apps: ['itc-docs'], dbs: [] }] },
  { id: 4, name: 'jelair', created_by: 1, created_login: 'mirkomilcoder', created_at: NOW() - 20 * D, can_manage: true, envs: [{ id: 41, name: 'production', created_at: NOW(), apps: ['jelair-site'], dbs: [] }] },
];
const audit = [
  ['api.deploy', 'apps/milano-web', 3 * H], ['cron.run', 'nightly-report', 5 * H], ['db.create', 'milano-redis', 2 * D], ['project.env.add', 'staging', 3 * D], ['api.rollback', 'apps/movzenbot', 4 * D],
].map(([action, target, ago], i) => ({ id: i + 1, ts: NOW() - ago, gh_id: 1, login: 'mirkomilcoder', action, target, detail: '', ip: '10.0.0.2', ok: true }));
audit.push({ id: 99, ts: NOW() - 38 * 60, gh_id: 1, login: 'mirkomilcoder', action: 'api.deploy', target: 'apps/movzenbot', detail: 'build failed', ip: '10.0.0.2', ok: false });
let prefs = { theme: 'dark', ui: 'default', density: 'comfortable', lang: 'en' };
const cron = [{ id: 1, app: 'milano-web', name: 'nightly-report', cmd: 'python manage.py report', schedule: '0 3 * * *', enabled: true, running: false, created_login: 'mirkomilcoder', last_at: NOW() - 9 * H, last_code: 0, last_ms: 4200, last_out: 'ok', next_at: NOW() + 15 * H }];
let tokens = [{ id: 1, name: 'Claude Code', hint: 'a1f9', scope: 'deploy', created_at: NOW() - 21 * D, expires_at: NOW() + 60 * D, last_used: NOW() - 3 * H, last_ip: '10.0.0.2' }];

// Metrika fixtures: the same shape as itc_host/analytics.py returns.
let seoFiles = [];
const helpReqs = [
  { id: 1, ts: NOW() - 25 * 60, gh_id: 2, login: 'azizdev', name: 'Aziz', app: 'jelair-site', topic: 'google', topic_title: 'Google Search’ga chiqarish', text: 'Search Console’ga kira olmadim, iltimos ulab bering.', status: 'open', done_by: '', done_at: 0 },
  { id: 2, ts: NOW() - 2 * D, gh_id: 3, login: 'dilnoza-r', name: 'Dilnoza', app: 'itc-docs', topic: 'domain', topic_title: 'Domen ulash', text: '', status: 'done', done_by: 'mirkomilcoder', done_at: NOW() - D },
];
function traffic(app, range) {
  const R = { '6h': [300, 72], '24h': [900, 96], '7d': [3600, 168], '30d': [86400, 30] }[range] || [900, 96];
  const [step, n] = R, until = Math.floor(NOW() / step) * step, since = until - step * n;
  const rnd = (i, k) => { const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
  const series = Array.from({ length: n }, (_, i) => {
    const hour = new Date((since + i * step) * 1000).getUTCHours() + 5;
    const day = range === '30d' ? 1 : 0.35 + 0.65 * Math.max(0, Math.sin(((hour % 24) - 7) / 24 * Math.PI * 2 * 0.5 + 0.2));
    const req = Math.round((range === '30d' ? 5200 : step / 900 * 210) * day * (0.7 + 0.6 * rnd(i, 1)) + (i === Math.floor(n * 0.62) ? 900 : 0));
    const s5 = Math.round(req * (i % 17 === 3 ? 0.06 : 0.004)), s4 = Math.round(req * 0.05), s3 = Math.round(req * 0.12), s1 = 0;
    const hit = Math.round(req * 0.46), miss = Math.round(req * 0.09), dyn = Math.round(req * 0.38), none = Math.round(req * 0.05);
    return { t: since + i * step, requests: req, bytes: req * 38000, visits: Math.round(req * 0.11), '1xx': s1, '2xx': req - s3 - s4 - s5, '3xx': s3, '4xx': s4, '5xx': s5,
      c_hit: hit, c_miss: miss, c_dynamic: dyn, c_none: none, c_expired: Math.round(req * 0.01), c_other: req - hit - miss - dyn - none - Math.round(req * 0.01) };
  });
  const sum = (k) => series.reduce((a, b) => a + b[k], 0);
  const requests = sum('requests');
  return { app, range, hosts: ['milano-web.itc-host.uz', 'milano-kafe.uz'], since, until, step, at: NOW(), sampled: true,
    totals: { requests, bytes: sum('bytes'), visits: sum('visits'), cached: sum('c_hit'), cache_hit_rate: sum('c_hit') / requests, errors_5xx: sum('5xx'), error_rate: sum('5xx') / requests },
    prev: range === '30d' ? null : { requests: Math.round(requests * 0.82), bytes: Math.round(sum('bytes') * 0.9), visits: Math.round(sum('visits') * 1.07) },
    series,
    top: {
      paths: [['/', 0.31], ['/menu/', 0.18], ['/static/css/site.css', 0.12], ['/api/menu/', 0.09], ['/static/js/app.js', 0.07], ['/order/', 0.05], ['/favicon.ico', 0.03], ['/wp-login.php', 0.01]].map(([k, f]) => ({ k, n: Math.round(requests * f) })),
      countries: [['UZ', 0.78], ['RU', 0.07], ['KZ', 0.04], ['US', 0.03], ['DE', 0.02], ['TR', 0.01]].map(([k, f]) => ({ k, n: Math.round(requests * f) })),
      referrers: [['www.google.com', 0.06], ['t.me', 0.04], ['www.instagram.com', 0.03], ['milano-kafe.uz', 0.2], ['yandex.uz', 0.01]].map(([k, f]) => ({ k, n: Math.round(requests * f) })),
      browsers: [['Chrome', 0.52], ['Safari', 0.21], ['Telegram', 0.11], ['YandexBrowser', 0.08], ['Firefox', 0.03]].map(([k, f]) => ({ k, n: Math.round(requests * f) })),
      devices: [['mobile', 0.71], ['desktop', 0.26], ['tablet', 0.03]].map(([k, f]) => ({ k, n: Math.round(requests * f) })),
      hosts: [['milano-kafe.uz', 0.83], ['milano-web.itc-host.uz', 0.17]].map(([k, f]) => ({ k, n: Math.round(requests * f) })),
      codes: [['200', 0.79], ['304', 0.11], ['404', 0.045], ['502', 0.004], ['403', 0.005], ['301', 0.01]].map(([k, f]) => ({ k, n: Math.round(requests * f) })),
    },
    seo: { googlebot: Math.round(requests * 0.004), googlebot_paths: [{ k: '/', n: 41 }, { k: '/menu/', n: 17 }, { k: '/robots.txt', n: 9 }], from_google: Math.round(requests * 0.06) } };
}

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
  if (p === '/__role') { user = url.searchParams.get('r') === 'admin' ? adminUser : devUser; return json(res, 200, {}); }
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
    if (m && req.method === 'GET') { const a = apps.find((x) => x.name === m[1]); if (!a) return json(res, 404, { error: 'app' }); const ds = [a.last_deploy, dep('success', 'Fix order total rounding', 11 * H, '2c917a2'), dep('success', 'Sync menu prices', 2 * D, '02df178'), dep('failed', 'Upgrade Django to 5.1.4', 4 * D, '95e5a28')].filter(Boolean).map((d, i) => ({ ...d, id: 'd' + i, app: a.name })); return json(res, 200, { ...a, deploys: ds, env: [{ key: 'DATABASE_URL', length: 34 }, { key: 'SECRET_KEY', length: 50, secret: true }, { key: 'ALLOWED_HOSTS', length: 22 }] }); }
    if (/^\/api\/v1\/apps\/[^/]+\/env\/reveal$/.test(p)) return json(res, 200, { env: [{ key: 'DATABASE_URL', value: '${{postgres.DATABASE_URL}}' }, { key: 'SECRET_KEY', value: null, secret: true }, { key: 'ALLOWED_HOSTS', value: 'milano-kafe.uz,localhost' }] });
    m = p.match(/^\/api\/v1\/apps\/([a-z0-9-]+)\/traffic$/);
    if (m) return json(res, 200, traffic(m[1], url.searchParams.get('range') || '24h'));
    if (p.match(/^\/api\/v1\/apps\/[a-z0-9-]+\/seo$/)) { if (req.method === 'POST') { seoFiles = doc.remove ? [] : [String(doc.code || '').match(/google[0-9a-f]{16}\.html/)?.[0] || 'google1a2b3c4d5e6f7a8b.html']; } return json(res, 200, { google: seoFiles, host: 'milano-kafe.uz', url: 'https://milano-kafe.uz/', live: true }); }
    if (p.match(/^\/api\/v1\/apps\/[a-z0-9-]+\/seo\/check$/)) return json(res, 200, { host: 'milano-kafe.uz', score: 72, items: [
      { id: 'home', level: 'good', title: 'Bosh sahifa ochiladi (200)', hint: '' }, { id: 'title', level: 'good', title: 'Sarlavha bor: «Milano kafe — Toshkent»', hint: '' },
      { id: 'description', level: 'warn', title: 'Qisqa tavsif (meta description) yo‘q', hint: 'Google natijada sahifangiz ostida shu matnni ko‘rsatadi. 120–160 belgi yozing.' },
      { id: 'robots', level: 'good', title: 'robots.txt Google’ni to‘smaydi', hint: '' }, { id: 'sitemap', level: 'bad', title: 'sitemap.xml topilmadi', hint: 'Pastdagi namunani loyihangizga qo‘ying.' },
      { id: 'viewport', level: 'good', title: 'Telefonga moslashgan', hint: '' }, { id: 'verify', level: 'warn', title: 'Google tasdiq fayli hali qo‘shilmagan', hint: '2-qadamni bajaring.' }] });
    if (p === '/api/me/help' && req.method === 'GET') return json(res, 200, { requests: helpReqs.filter((r) => !url.searchParams.get('app') || r.app === url.searchParams.get('app')) });
    if (p === '/api/me/help' && req.method === 'POST') { const r = { id: helpReqs.length + 1, ts: NOW(), gh_id: 1, login: 'mirkomilcoder', name: 'Mirkomil', app: doc.app, topic: doc.topic, topic_title: 'Google Search’ga chiqarish', text: doc.text || '', status: 'open', done_by: '', done_at: 0 }; helpReqs.push(r); return json(res, 200, { request: r }); }
    if (p === '/api/admin/help' && req.method === 'GET') { const st = url.searchParams.get('status'); return json(res, 200, { requests: helpReqs.filter((r) => !st || r.status === st), open: helpReqs.filter((r) => r.status === 'open').length }); }
    if (p === '/api/admin/help' && req.method === 'POST') { const r = helpReqs.find((x) => x.id === +doc.id); if (r) Object.assign(r, { status: doc.status, done_by: 'mirkomilcoder', done_at: NOW() }); return json(res, 200, { request: r }); }
    if (p.match(/^\/api\/v1\/apps\/[a-z0-9-]+\/metrics$/)) { const r = url.searchParams.get('range') || '1h'; const span = { '15m': 900, '1h': 3600, '6h': 21600, '24h': 86400, '7d': 604800 }[r] || 3600; const n = 60; const seed = p.length; const pts = (base, amp, k) => Array.from({ length: n }, (_, i) => [NOW() - Math.round((n - 1 - i) * span / n), +(Math.max(0, base + amp * Math.sin((i + seed) / k) + ((i * 7 + seed) % 11 === 0 ? amp * 3 : 0))).toFixed(2)]); return json(res, 200, { range: r, limit_mb: 256, cpus: 0.5, cpu: pts(8, 4, 5), mem: pts(96 + seed, 12, 9) }); }
    if (p.match(/^\/api\/v1\/apps\/[a-z0-9-]+\/logs$/)) { const msgs = ['INFO  GET /api/menu/ 200 12ms', 'INFO  POST /api/orders/ 201 17ms', 'DEBUG cache hit menu:uz', 'INFO  Task menu.sync_iiko received', 'WARN  slow query 812ms  SELECT * FROM menu_item', 'INFO  Order accepted, total 186 000 UZS', 'ERROR upstream timed out (iiko)', 'INFO  GET /static/css/site.css 304 2ms']; const seed = p.length; return json(res, 200, { text: Array.from({ length: 40 }, (_, i) => `${new Date((NOW() - (40 - i) * 47 - seed) * 1000).toISOString()} ${msgs[(i * 3 + seed) % msgs.length]}`).join('\n') }); }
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
    if (FX && p.startsWith('/api/social/')) {
      const GETS = { '/api/social/me': 'me', '/api/social/users': 'users', '/api/social/leaderboard': 'leaderboard', '/api/social/challenges': 'challenges', '/api/social/feed': 'feed', '/api/social/explore': 'explore' };
      if (req.method === 'GET' && GETS[p]) return json(res, 200, fx(GETS[p]));
      if (p === '/api/social/chat' && req.method === 'GET') return json(res, 200, url.searchParams.get('ch') === 'umumiy' && !url.searchParams.get('before') ? fx('chat_umumiy') : { messages: [], quoted: [], authors: {}, more: false });
      m = p.match(/^\/api\/social\/u\/([^/]+)$/);
      if (m) return FX['u_' + m[1]] ? json(res, 200, fx('u_' + m[1])) : json(res, 404, { error: 'user' });
      if (p === '/api/social/me/profile') { const me = FX.me; Object.assign(me.profile, doc); return json(res, 200, { profile: me.profile, card: me.card }); }
      return json(res, 200, { ok: true });
    }
    // ---- admin fixtures ----
    const series = (base, amp) => Array.from({ length: 96 }, (_, i) => [NOW() - (95 - i) * 900, Math.max(0, base + amp * Math.sin(i / 7) + (i % 5) - 2)]);
    if (p === '/api/v1/status') return json(res, 200, { hostname: 'itc-server', brand: 'ITC-HOST', domain: 'itc-host.uz', uptime: 12 * D + 5 * H, os: 'Ubuntu 26.04.1 LTS', ip: '192.168.1.20', tailscale_ip: '100.88.12.4', score: 92, status: 'ok', telegram: true, mode: 'auto',
      metrics: { cpu: 23, mem: 61, disk: 48, load1: 1.2, rx_bps: 120000, tx_bps: 64000, temp: 54, cores: 8, mem_total: 16 * 1024 ** 3, mem_used: 9.8 * 1024 ** 3, swap_used: 0.2 * 1024 ** 3, swap_total: 4 * 1024 ** 3 },
      checks: [{ id: 'tailscale', severity: 'ok', title: 'Tailscale ulangan', detail: '100.88.12.4' }, { id: 'disk', severity: 'ok', title: 'Disk 48%', detail: '' }, { id: 'docker', severity: 'ok', title: 'Docker ishlayapti', detail: '' }, { id: 'updates', severity: 'warn', title: '3 ta xavfsizlik yangilanishi kutilmoqda', detail: 'unattended-upgrades tunda o\'rnatadi' }] });
    if (p === '/api/me/server') return json(res, 200, { hostname: 'itc-server', os: 'Ubuntu 26.04.1 LTS', uptime: 12 * D, health: 'ok', metrics: { cpu: 23, mem: 61, disk: 48, cores: 8, mem_total: 16 * 1024 ** 3, mem_used: 9.8 * 1024 ** 3, disk_total: 480 * 1024 ** 3, disk_used: 230 * 1024 ** 3 } });
    if (p === '/api/v1/history') return json(res, 200, { range: url.searchParams.get('range'), series: { [url.searchParams.get('metrics') || 'cpu']: series(30, 12) } });
    if (p === '/api/v1/events') return json(res, 200, { events: [{ id: 1, ts: NOW() - 600, kind: 'check', severity: 'warn', title: 'Xavfsizlik yangilanishlari kutilmoqda', detail: '', actor: 'guardian' }, { id: 2, ts: NOW() - 3 * H, kind: 'deploy', severity: 'info', title: 'milano-web deploy qilindi', detail: '', actor: 'github' }] });
    if (p === '/api/v1/databases') return json(res, 200, { databases: dbs });
    if (p === '/api/admin/users') return json(res, 200, { developers: [{ gh_id: 2, login: 'azizdev', name: 'Aziz', avatar: '', added_by: 'mirkomilcoder', added_at: NOW() - 40 * D, last_login: NOW() - 2 * H, disabled: false, online: true, cpu_pct: 100, mem_mb: 1024, disk_gb: 5, projects: { 'milano-web': 'deploy' } }, { gh_id: 3, login: 'dilnoza-r', name: 'Dilnoza', avatar: '', added_by: 'mirkomilcoder', added_at: NOW() - 10 * D, last_login: null, disabled: true, online: false, cpu_pct: 50, mem_mb: 512, disk_gb: 2, projects: {} }] });
    if (p === '/api/admin/admins') return json(res, 200, { owner_ids: [1], admins: [{ gh_id: 5, login: 'xusanbek', name: 'Xusanbek', avatar: '', added_by: 'mirkomilcoder', added_at: NOW() - 50 * D, last_login: NOW() - D, online: false, level: 'admin', perms: ['projects', 'monitoring'] }], max: 5, can_manage_supers: true, can_manage_admins: true });
    if (p === '/api/admin/audit') return json(res, 200, { audit: [...audit, { id: 120, ts: NOW() - 7 * 60, gh_id: 1, login: 'mirkomilcoder', action: 'terminal.unlock', target: 'owner', detail: '', ip: '100.88.12.9', ok: true }] });
    if (p === '/api/admin/security') return json(res, 200, { denied: [{ id: 300, ts: NOW() - 4 * H, gh_id: 0, login: 'random-guy', action: 'login.denied', target: '', detail: '', ip: '203.0.113.7', ok: false }], denied_24h: 1, failed_24h: 2, failed_ips: 1, sessions: 2, session_ips: 2, supers: 0, admins: 1, no_telegram: [], bot: true });
    if (p === '/api/sessions') return json(res, 200, { can_end: true, sessions: [{ sid: 'a', gh_id: 1, login: 'mirkomilcoder', created: NOW() - 2 * H, last_seen: NOW() - 30, ip: '100.88.12.9', ua: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130', current: true, protected: false }, { sid: 'b', gh_id: 2, login: 'azizdev', created: NOW() - 5 * H, last_seen: NOW() - 300, ip: '100.88.12.30', ua: 'Mozilla/5.0 (iPhone) Safari/605', current: false }] });
    if (p === '/api/logs') return json(res, 200, { logs: Array.from({ length: 400 }, (_, i) => ({ ts: NOW() - (400 - i) * 30, pri: i % 37 === 0 ? 3 : i % 11 === 0 ? 4 : 6, src: ['itc-gateway', 'itc-guardian', 'tailscaled', 'docker'][i % 4], unit: '', msg: `event ${i}: ${i % 37 === 0 ? 'connection refused' : 'ok'}` })) });
    if (p === '/api/fs/list') return json(res, 200, { path: url.searchParams.get('path') || '/opt/itc-host', roots: ['/opt/itc-host', '/etc/itc-host', '/var/log'], items: [{ name: 'src', dir: true, link: false, size: 0, mtime: NOW() - D, mode: 'drwxr-xr-x' }, { name: 'README.md', dir: false, link: false, size: 2048, mtime: NOW() - 3 * D, mode: '-rw-r--r--' }] });
    if (p === '/api/fs/read') return json(res, 200, { path: url.searchParams.get('path'), size: 40, text: '# ITC-HOST\nServer files are read-only here.\n' });
    if (p === '/api/admin/bot') return json(res, 200, { configured: true, enabled: true, username: 'itchost_bot', name: 'ITC-HOST', token_hint: '7123…9fa', error: '', linked: 3, notify: { deploys: true, alerts: true, power: true, logins: true } });
    if (p === '/api/admin/bot/watch') return json(res, 200, { enabled: false, configured: true, target: 'panel.itc-host.uz' });
    if (p === '/api/v1/tunnel/outage') return json(res, 200, { enabled: false, configured: true, hosts: ['milano-kafe.uz'], title: 'Vaqtinchalik server muammosi', html: '<h1>Vaqtinchalik server muammosi</h1>' });
    if (p === '/api/v1/tunnel') return json(res, 200, { configured: false });
    if (p === '/api/terminal/unlock') return doc.password === 'test' ? json(res, 200, { ticket: 'mock-ticket' }) : json(res, 403, { error: 'password' });
    return json(res, 200, {});
  }
  let file = join(ROOT, p === '/' ? 'index.html' : p);
  if (!file.startsWith(ROOT) || !existsSync(file) || !statSync(file).isFile()) file = join(ROOT, 'index.html');
  res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  res.end(readFileSync(file));
});
// The live sockets: a bare handshake, then who is online.
server.on('upgrade', (req, sock) => {
  const key = req.headers['sec-websocket-key'];
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`);
  const say = (o) => { const b = Buffer.from(JSON.stringify(o)); sock.write(Buffer.concat([Buffer.from([0x81, b.length]), b])); };
  if (req.url.startsWith('/api/social/ws')) say({ t: 'online', ids: [42, 77, 78, 79] });
  else say({ t: 'presence', online: [1, 2], seen: {} });
  sock.on('data', () => {}); sock.on('error', () => {});
});
server.listen(PORT, () => console.log('mock gateway on http://localhost:' + PORT));
