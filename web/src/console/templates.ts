/** Ready stacks. A template deploys a working starter from this repository (starters/<id>) straight away:
 *  no repository to pick, no form. Copy the starter into your own repo later to change the code. */
import { get, post, type App, type Group } from '../api';

export interface Template {
  id: string; n: string; d: string; i: string; parts: [string, string][]; type: string;
  /** variables the person must fill before it can run (shown masked) */
  ask?: { k: string; l: string; hint: string }[];
  vars?: Record<string, string>;
  db?: 'postgres' | 'redis';
}
export const STARTER_REPO = 'https://github.com/mirkomilcoder/itc-host';
export const TEMPLATES: Template[] = [
  { id: 'django', n: 'Django + PostgreSQL', d: 'Web app with a managed database; DATABASE_URL is wired in for you.', i: 'globe', parts: [['web', 'web'], ['postgres', 'postgres']], type: 'django', vars: { DEBUG: 'False' }, db: 'postgres' },
  { id: 'aiogram', n: 'aiogram bot + Redis', d: 'Telegram bot (polling) with Redis for FSM storage.', i: 'cpu', parts: [['bot', 'worker'], ['redis', 'redis']], type: 'bot', db: 'redis', ask: [{ k: 'BOT_TOKEN', l: 'Bot token', hint: 'From @BotFather: /newbot' }] },
  { id: 'fastapi', n: 'FastAPI', d: 'JSON API with a health check and automatic /docs.', i: 'zap', parts: [['api', 'web']], type: 'fastapi' },
  { id: 'static', n: 'Static site', d: 'Plain HTML served over HTTPS; swap in Vite, Astro or your own files.', i: 'layers', parts: [['site', 'static']], type: 'static' },
  { id: 'flask', n: 'Flask', d: 'Small site or API served by gunicorn.', i: 'globe', parts: [['web', 'web']], type: 'flask' },
  { id: 'node', n: 'Node.js (Express)', d: 'Runs the start script from package.json.', i: 'box', parts: [['web', 'web']], type: 'node', vars: { NODE_ENV: 'production' } },
];

const rnd = () => Math.random().toString(36).slice(2, 6);
/** A free service name: the template id, then id-xxxx. */
export function freeName(base: string, taken: Set<string>) {
  if (!taken.has(base)) return base;
  for (let i = 0; i < 20; i++) { const n = `${base}-${rnd()}`; if (!taken.has(n)) return n; }
  return `${base}-${Date.now().toString(36)}`;
}

/** Deploy a template: service from the starter, its database (attached before the first build), all on one board.
 *  Returns the project id it landed on. */
export async function deployTemplate(t: Template, opts: { env?: number; values?: Record<string, string>; small: boolean }): Promise<number | null> {
  const taken = new Set(((await get<{ apps: App[] }>('/api/v1/apps')).apps || []).map((a) => a.name));
  const name = freeName(t.id, taken);
  await post('/api/v1/apps', {
    name, repo: STARTER_REPO, branch: 'main', type: t.type, root_dir: `starters/${t.id}`, autodeploy: false,
    ...(opts.small ? {} : { mem_mb: 512, cpus: 0.5 }), env: { ...(t.vars || {}), ...(opts.values || {}) },
    deploy: false, // the database is attached first, so the very first start already has DATABASE_URL / REDIS_URL
  });
  let env = opts.env || 0, pid: number | null = null;
  try {
    if (!env) { const r = await post<{ project: Group }>('/api/projects', { name: t.n, env: 'Production' }); env = r.project.envs[0].id; pid = r.project.id; }
    else pid = (await get<{ projects: Group[] }>('/api/projects')).projects.find((g) => g.envs.some((e) => e.id === env))?.id ?? null;
    await post('/api/projects/place', { app: name, env });
  } catch { /* the service still exists; its page offers a project */ }
  if (t.db) {
    const db = `${name}-${t.db === 'postgres' ? 'pg' : 'redis'}`.replace(/^([^a-z])/, 'db-$1');
    await post('/api/me/databases', { name: db, kind: t.db, mem_mb: t.db === 'redis' ? 128 : 256, ...(env ? { env } : {}) });
    await post(`/api/me/databases/${db}/attach`, { app: name });
  }
  await post(`/api/v1/apps/${name}/deploy`, {});
  return pid;
}

/** A database on its own board (or the given project's): no form, sensible size. */
export type DbKind = 'postgres' | 'mongodb' | 'redis';
const DB_TITLE: Record<DbKind, string> = { postgres: 'PostgreSQL', mongodb: 'MongoDB', redis: 'Redis' };
export async function createDatabase(kind: DbKind, env = 0): Promise<number | null> {
  const name = `${kind}-${rnd()}`;
  let pid: number | null = null;
  if (!env) { const r = await post<{ project: Group }>('/api/projects', { name: DB_TITLE[kind], env: 'Production' }); env = r.project.envs[0].id; pid = r.project.id; }
  else pid = (await get<{ projects: Group[] }>('/api/projects')).projects.find((g) => g.envs.some((e) => e.id === env))?.id ?? null;
  await post('/api/me/databases', { name, kind, mem_mb: kind === 'redis' ? 128 : 256, env });
  return pid;
}
