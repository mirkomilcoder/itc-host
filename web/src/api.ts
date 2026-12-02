/** Talks to the ITC-HOST gateway. Every unsafe request carries the session's CSRF token. */

export type Role = 'admin' | 'developer';
export type MemberRole = 'view' | 'deploy' | 'owner';
export interface Limits { cpu_pct: number; mem_mb: number; disk_gb: number }
/** cpu_pct is "percent of one core": 100 = 1 core, 50 = half a core. People read cores. */
export const cores = (pct: number) => `${+(pct / 100).toFixed(2)} yadro`;
export type Level = 'owner' | 'super' | 'admin';
export type Perm = 'projects' | 'monitoring' | 'developers' | 'domains' | 'terminal' | 'files' | 'bot' | 'audit' | 'sessions' | 'devices';
/** What each admin permission opens, in the order the panel shows them. */
export const PERMS: [Perm, string, string][] = [
  ['projects', 'Loyihalar va bazalar', "Loyihalarni ko'rish, yaratish, deploy, env, bazalar"],
  ['monitoring', 'Monitoring va loglar', 'Server holati, grafiklar, hodisalar, server loglari'],
  ['developers', 'Dasturchilar', "Dasturchi qo'shish, limit va loyiha ruxsatlari"],
  ['domains', 'Domenlar', 'Cloudflare domenlari va SSL'],
  ['terminal', 'Server terminali', 'Serverda buyruq bajarish'],
  ['files', 'Fayllar', "Server fayllarini ko'rish"],
  ['bot', 'Telegram bot', 'Bot tokeni va ogohlantirishlar'],
  ['audit', 'Faoliyat jurnali', 'Kim nima qilganini ko\'rish'],
  ['sessions', 'Sessiyalar', 'Serverdagi kirishlar va foydalanuvchilar'],
  ['devices', 'Qurilmalar', "Dasturchilar ulagan qurilmalarni ko'rish va o'chirish"],
];
export type DeviceOs = 'windows' | 'macos' | 'linux';
/** pending: added, its agent has not called in yet; connected: bound to one computer */
export type DeviceStatus = 'pending' | 'connected';
export interface DeviceMetrics { cpu_count?: number; load1?: number; docker?: { installed: boolean; running: boolean; error: string | null } }
export interface DeviceRequest {
  id: number; gh_id: number; login: string; name: string; avatar: string; label: string; kind: DeviceOs;
  status: DeviceStatus; created_at: number;
  hostname: string | null; os_name: string | null; metrics: DeviceMetrics | null;
  last_seen: number | null; connected_at: number | null; online: boolean;
}
export interface AdminRow { gh_id: number; login: string; name: string; avatar: string; added_by: string; added_at: number; last_login: number | null; online: boolean; level: 'super' | 'admin'; perms: Perm[] }
export interface Usage { used: number | null; limit: number; ready: boolean; projects_owned: number; projects_max: number }
export interface User {
  id: number; login: string; name: string; avatar: string; role: Role; owner: boolean;
  site?: { page: 'panel' | 'admin' | 'developer'; public: boolean };
  level?: Level; perms?: Perm[]; // panel staff only
  limits?: Limits; projects?: Record<string, MemberRole>; // developer only
}
export interface Developer extends Limits {
  gh_id: number; login: string; name: string; avatar: string; added_by: string; added_at: number;
  last_login: number | null; disabled: boolean; online: boolean; projects: Record<string, MemberRole>;
}
export interface Member { gh_id: number; login: string; avatar: string; role: MemberRole }
export interface AuditRow { id: number; ts: number; gh_id: number; login: string; action: string; target: string; detail: string; ip: string; ok: boolean }
export interface SessionInfo { user: User; csrf: string; expires: number; telegram_url: string }

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

let csrf = '';
export function setCsrf(token: string) { csrf = token; }

/** Called when the gateway says the session is gone (expired / logged out elsewhere). */
let onLoggedOut: () => void = () => {};
export function onSessionLost(fn: () => void) { onLoggedOut = fn; }

async function parse(r: Response): Promise<unknown> {
  const text = await r.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (r.status === 401) { onLoggedOut(); throw new ApiError(401, 'Sessiya tugadi, qaytadan kiring'); }
  if (!r.ok) {
    let msg = (body && typeof body === 'object' && ('error' in body) ? String((body as { error: unknown }).error) : '') || `Xato ${r.status}`;
    if (msg === 'env_private') msg = "Bu servisning maxfiy ma'lumotlari (o'zgaruvchilar, konsol, .env, baza paroli) faqat loyiha egasi va u qo'shgan akkauntlarga ochiq";
    throw new ApiError(r.status, msg);
  }
  return body;
}

export async function get<T>(path: string, params?: Record<string, string | number | undefined>): Promise<T> {
  const q = params ? '?' + new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])) : '';
  const r = await fetch(path + q, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  return parse(r) as Promise<T>;
}

export async function post<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-ITC-CSRF': csrf },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return parse(r) as Promise<T>;
}

/** Session probe without triggering the logged-out handler. */
export async function probeSession(): Promise<SessionInfo | null> {
  const r = await fetch('/api/session', { credentials: 'same-origin' });
  if (r.status === 401) return null;
  if (!r.ok) throw new ApiError(r.status, 'Gateway javob bermadi');
  return r.json();
}

export async function authConfig(): Promise<{ configured: boolean; telegram_url: string }> {
  const r = await fetch('/auth/config');
  return r.json();
}

// ---- Guardian API shapes (subset the panel uses) ----
export interface Check { id: string; severity: 'ok' | 'warn' | 'crit' | 'info'; title: string; detail: string }
export interface Status {
  hostname: string; brand: string; domain: string; uptime: number; os: string; ip: string; tailscale_ip: string | null;
  score: number; status: string; telegram: boolean; mode?: string;
  metrics: { cpu: number | null; mem: number | null; disk: number | null; load1: number | null; rx_bps: number | null; tx_bps: number | null; temp: number | null; cores: number; mem_total: number; mem_used: number; mem_installed?: number | null; swap_used: number };
  checks: Check[];
}
export type Series = [number, number][];
export interface History { range: string; series: Record<string, Series> }
export interface GEvent { id: number; ts: number; kind: string; severity: string; title: string; detail: string; actor: string }
export interface Deploy {
  id: string; app: string; by: string; state: string; step: string; started: number; finished?: number; commit?: string; message?: string; error?: string;
  /** written by the deploy job: full sha, detected type, site flag, image tag, public URL */
  commit_sha?: string; type?: string; web?: boolean; port?: number; image?: string; url?: string; root_dir?: string; site_reason?: string;
  branch?: string; rollback?: boolean; local?: boolean; // newer deploys only
}
export interface App {
  name: string; repo: string; branch: string; type: string | null; port: number; mem_mb: number; cpus: number; autodeploy?: number;
  created_by: string; created_at: number; hook: boolean; site_mode: string; url: string | null; domains?: string[]; my_role?: MemberRole; public?: number | null;
  owner?: { gh_id: number | null; login: string | null }; mine?: boolean; // staff only: who created it, and whether it was me
  current: { deploy_id?: string; type?: string; framework?: string | null; web?: boolean; container?: string; image?: string; port?: number; commit?: string }; last_deploy: Deploy | null;
  stats: { cpu?: string; mem?: string; memPerc?: string } | null;
}
export interface EnvKey { key: string; length: number }
export interface AppDetail extends App {
  deploys: Deploy[]; env: EnvKey[]; root_dir?: string; node_version?: string; public?: number | null; local_edits?: boolean;
  /** persistent disk mount folder ("" = none), its size, health check path, watch paths (one per line) */
  volume?: string; disk?: { exists: boolean; bytes?: number | null } | null; health_path?: string; watch_paths?: string;
  watch_skip?: { sha: string; ts: number; files: number } | null; // the last push the watch paths let pass
  /** may staff see this developer's variables: the owner decides (gateway) */
  env_admin?: { hidden: boolean }; // staff on a service they did not create: no variables at all
}
export interface Database {
  name: string; kind: string; image: string; mem_mb: number; created_by: string; created_at: number; attached: string[]; state: string; host: string; port: number;
  my_role?: MemberRole; owner_login?: string; env?: number | null; // from /api/me/databases
  locked?: boolean; // password and console closed: a service it feeds keeps the caller out
}
export interface LogRow { ts: number; pri: number; src: string; unit: string; msg: string }
export interface FsItem { name: string; dir: boolean; link: boolean; size: number; mtime: number; mode: string }

// ---- projects: Render-style groups of services, split into environments (gateway /api/projects) ----
export interface GroupEnv { id: number; name: string; created_at: number; apps: string[]; dbs?: string[] }
export interface Group { id: number; name: string; created_by: number; created_login: string; created_at: number; can_manage: boolean; envs: GroupEnv[] }
