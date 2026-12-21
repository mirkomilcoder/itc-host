/** Console routes. Everything else (admin tools, terminal, service pages …) is rendered by the classic shell. */
import { navigate, usePath } from '../ui';

export type View = 'projects' | 'templates' | 'guide' | 'activity' | 'usage' | 'metrics' | 'databases' | 'volumes' | 'domains' | 'crons' | 'account' | 'project' | 'chat' | 'user';
export interface Route { view: View; gid?: number; ptab?: string; sid?: string; tab?: string; login?: string; app?: string }

const DASH: Record<string, View> = {
  '/': 'projects', '/projects': 'projects', '/templates': 'templates', '/guide': 'guide', '/activity': 'activity', '/usage': 'usage', '/metrics': 'metrics', '/team': 'metrics',
  '/databases': 'databases', '/volumes': 'volumes', '/domains': 'domains', '/cron': 'crons', '/chat': 'chat',
};
export const PATH_OF: Record<string, string> = { projects: '/', templates: '/templates', guide: '/guide', activity: '/activity', usage: '/usage', metrics: '/metrics', databases: '/databases', volumes: '/volumes', domains: '/domains', crons: '/cron', account: '/profile', chat: '/chat' };

/** null = not a console page (classic shell renders it). */
export function parseRoute(path: string): Route | null {
  const clean = path.replace(/\/+$/, '') || '/';
  if (DASH[clean]) return { view: DASH[clean] };
  let m = clean.match(/^\/profile(?:\/([a-z]+))?$/);
  if (m && m[1] !== 'classic') return { view: 'account', tab: m[1] || 'profile' };
  if (clean === '/notify') return { view: 'account', tab: 'notifications' };
  // Metrika: /metrics/<project>[/<tab>] (the old People page at /team lands here too)
  m = clean.match(/^\/metrics\/([a-z][a-z0-9-]{1,40})(?:\/(traffic|audience|performance|google))?$/);
  if (m) return { view: 'metrics', app: m[1], tab: m[2] || 'traffic' };
  m = clean.match(/^\/u\/([A-Za-z0-9-]{1,39})$/);
  if (m) return { view: 'user', login: m[1] };
  // the Explore page and its top list are gone; old links land in the chat
  if (/^\/explore(\/(people|projects))?$/.test(clean)) return { view: 'chat' };
  // /project/<id> stays with the full project board (pages/ProjectGroup) until the console's own view is built
  return null;
}
export const useRoute = () => parseRoute(usePath());
export const go = (view: View, o: { tab?: string } = {}) => navigate(view === 'account' ? `/profile${o.tab && o.tab !== 'profile' ? '/' + o.tab : ''}` : PATH_OF[view]);
export const goProject = (gid: number, ptab = 'canvas', sid?: string) => navigate(`/project/${gid}${ptab && ptab !== 'canvas' ? '/' + ptab : ''}${sid ? '?s=' + encodeURIComponent(sid) : ''}`);
