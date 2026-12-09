/**
 * Maps what the gateway really returns (groups, apps, databases) onto the shapes the console draws.
 * Nothing here is invented: where the engine has no concept (volumes as objects, edges between apps),
 * the console derives it from real fields or leaves it out.
 */
import { useMemo } from 'react';
import type { App, Database, Group, GroupEnv } from '../api';
import { useData } from '../data';

export type SvcType = 'web' | 'worker' | 'static' | 'private' | 'postgres' | 'redis' | 'mongodb' | 'mysql';
export type SvcStatus = 'active' | 'deploying' | 'failed' | 'stopped' | 'new';
export const isDbType = (t: SvcType) => t === 'postgres' || t === 'redis' || t === 'mongodb' || t === 'mysql';

export interface Svc {
  id: string; name: string; type: SvcType; status: SvcStatus; sub: string;
  app?: App; db?: Database; domain?: string; lastDeploy: number; memMb?: number;
}
export interface Proj {
  id: string; gid: number | null; name: string; created: number; owner: string;
  envs: GroupEnv[]; apps: App[]; dbs: Database[];
  /** every service of the project, across environments */
  services: Svc[];
  online: number; total: number; last: number; status: 'healthy' | 'attention' | 'deploying' | 'empty';
  group?: Group; route: string;
}

export function appStatus(a: App): SvcStatus {
  if (a.last_deploy?.state === 'running') return 'deploying';
  if (a.stats) return 'active';
  if (a.last_deploy?.state === 'failed' || a.last_deploy?.state === 'error') return 'failed';
  return a.last_deploy ? 'stopped' : 'new';
}
const appType = (a: App): SvcType => {
  const t = a.current?.type || a.type;
  if (t === 'static') return 'static';
  if (t === 'bot') return a.current?.web ? 'web' : 'worker';
  return a.public === 0 ? 'private' : 'web';
};
const TYPE_LABEL: Record<string, string> = { django: 'Django', fastapi: 'FastAPI', flask: 'Flask', node: 'Node.js', static: 'Static site', dockerfile: 'Dockerfile', bot: 'Bot' };
export const appSub = (a: App) => TYPE_LABEL[a.current?.type || a.type || ''] || 'Service';

export function toSvc(a: App): Svc {
  return {
    id: a.name, name: a.name, type: appType(a), status: appStatus(a), sub: appSub(a), app: a,
    domain: a.url ? a.url.replace(/^https?:\/\//, '') : undefined, lastDeploy: a.last_deploy?.started || 0,
    memMb: parseMem(a.stats?.mem),
  };
}
function parseMem(m?: string): number | undefined {
  const x = m?.split('/')[0].trim().match(/^([\d.]+)\s*(KiB|MiB|GiB)/);
  return x ? +x[1] * (x[2] === 'GiB' ? 1024 : x[2] === 'KiB' ? 1 / 1024 : 1) : undefined;
}
export function dbToSvc(d: Database): Svc {
  const t: SvcType = d.kind === 'redis' ? 'redis' : d.kind === 'mongodb' ? 'mongodb' : d.kind === 'mysql' ? 'mysql' : 'postgres';
  return { id: 'db:' + d.name, name: d.name, type: t, status: d.state === 'running' ? 'active' : 'stopped', sub: (t === 'redis' ? 'Redis' : t === 'mongodb' ? 'MongoDB' : t === 'mysql' ? 'MySQL' : 'PostgreSQL'), db: d, lastDeploy: 0, memMb: d.mem_mb };
}

function projStatus(ss: Svc[]): Proj['status'] {
  if (!ss.length) return 'empty';
  if (ss.some((s) => s.status === 'failed')) return 'attention';
  if (ss.some((s) => s.status === 'deploying')) return 'deploying';
  return 'healthy';
}

/** Services of one environment (apps and databases placed in it). */
export function envServices(p: Proj, envId: number | null): Svc[] {
  if (!p.gid || envId == null) return p.services;
  const env = p.envs.find((e) => e.id === envId);
  if (!env) return [];
  const apps = new Map(p.apps.map((a) => [a.name, a]));
  const dbs = new Map(p.dbs.map((d) => [d.name, d]));
  return [...env.apps.map((n) => apps.get(n)).filter(Boolean).map((a) => toSvc(a!)), ...(env.dbs || []).map((n) => dbs.get(n)).filter(Boolean).map((d) => dbToSvc(d!))];
}
/** Edges: a database feeds every service it is attached to. */
export function envEdges(ss: Svc[]): [string, string][] {
  const ids = new Set(ss.map((s) => s.id));
  const out: [string, string][] = [];
  for (const s of ss) if (s.db) for (const a of s.db.attached || []) if (ids.has(a)) out.push([s.id, a]);
  return out;
}

export function useWorkspace() {
  const groups = useData<{ projects: Group[] }>('/api/projects', undefined, 30000);
  const apps = useData<{ apps: App[]; domain?: string }>('/api/v1/apps', undefined, 15000);
  const dbs = useData<{ databases: Database[] }>('/api/me/databases', undefined, 20000);
  const loaded = !!groups.data && !!apps.data;
  const projects = useMemo<Proj[]>(() => {
    if (!groups.data || !apps.data) return [];
    const all = apps.data.apps.filter((a) => a.mine !== false);
    const byName = new Map(all.map((a) => [a.name, a]));
    const dbList = dbs.data?.databases || [];
    const out: Proj[] = [];
    const placed = new Set<string>();
    for (const g of groups.data.projects) {
      const names = g.envs.flatMap((e) => e.apps);
      const dnames = g.envs.flatMap((e) => e.dbs || []);
      names.forEach((n) => placed.add(n));
      const as = names.map((n) => byName.get(n)).filter((a): a is App => !!a);
      const ds = dbList.filter((d) => dnames.includes(d.name));
      out.push(build(`g${g.id}`, g.id, g.name, g.created_at, g.created_login, g.envs, as, ds, g, `/project/${g.id}`));
    }
    for (const a of all) if (!placed.has(a.name)) out.push(build('a:' + a.name, null, a.name, a.created_at, a.created_by, [], [a], [], undefined, `/projects/${a.name}`));
    return out;
  }, [groups.data, apps.data, dbs.data]);
  const reload = () => { groups.reload(); apps.reload(); dbs.reload(); };
  return { projects, loaded, apps: apps.data?.apps || [], dbs: dbs.data?.databases || [], domain: apps.data?.domain, error: groups.error || apps.error, reload };
}

function build(id: string, gid: number | null, name: string, created: number, owner: string, envs: GroupEnv[], apps: App[], dbs: Database[], group: Group | undefined, route: string): Proj {
  const services = [...apps.map(toSvc), ...dbs.map(dbToSvc)];
  const live = services.filter((s) => !isDbType(s.type));
  return {
    id, gid, name, created, owner, envs, apps, dbs, services, group, route,
    online: live.filter((s) => s.status === 'active').length, total: live.length,
    last: Math.max(0, ...services.map((s) => s.lastDeploy)), status: projStatus(live),
  };
}

/** Auto-layout: services in columns by role (web -> workers -> data), as the prototype's canvas does. */
export function autoLayout(ss: Svc[]): Record<string, { x: number; y: number }> {
  const col = (s: Svc) => (isDbType(s.type) ? 2 : s.type === 'web' || s.type === 'static' ? 0 : 1);
  const rows = [0, 0, 0];
  const out: Record<string, { x: number; y: number }> = {};
  for (const s of ss) { const c = col(s); out[s.id] = { x: 40 + c * 380, y: 40 + rows[c]++ * 190 }; }
  return out;
}
