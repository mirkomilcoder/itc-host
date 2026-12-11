/** Console routes. Everything else (admin tools, terminal, service pages …) is rendered by the classic shell. */
import { navigate, usePath } from '../ui';

export type View = 'projects' | 'templates' | 'activity' | 'usage' | 'team' | 'databases' | 'volumes' | 'domains' | 'crons' | 'account' | 'project' | 'chat' | 'explore' | 'user';
export interface Route { view: View; gid?: number; ptab?: string; sid?: string; tab?: string; login?: string }

const DASH: Record<string, View> = {
  '/': 'projects', '/projects': 'projects', '/templates': 'templates', '/activity': 'activity', '/usage': 'usage', '/team': 'team',
  '/databases': 'databases', '/volumes': 'volumes', '/domains': 'domains', '/cron': 'crons', '/chat': 'chat', '/explore': 'explore',
};
export const PATH_OF: Record<string, string> = { projects: '/', templates: '/templates', activity: '/activity', usage: '/usage', team: '/team', databases: '/databases', volumes: '/volumes', domains: '/domains', crons: '/cron', account: '/profile', chat: '/chat', explore: '/explore' };

/** null = not a console page (classic shell renders it). */
export function parseRoute(path: string): Route | null {
  const clean = path.replace(/\/+$/, '') || '/';
  if (DASH[clean]) return { view: DASH[clean] };
  let m = clean.match(/^\/profile(?:\/([a-z]+))?$/);
  if (m && m[1] !== 'classic') return { view: 'account', tab: m[1] || 'profile' };
  if (clean === '/notify') return { view: 'account', tab: 'notifications' };
  m = clean.match(/^\/u\/([A-Za-z0-9-]{1,39})$/);
  if (m) return { view: 'user', login: m[1] };
  m = clean.match(/^\/explore\/(people|projects)$/);
  if (m) return { view: 'explore', tab: m[1] };
  // /project/<id> stays with the full project board (pages/ProjectGroup) until the console's own view is built
  return null;
}
export const useRoute = () => parseRoute(usePath());
export const go = (view: View, o: { tab?: string } = {}) => navigate(view === 'account' ? `/profile${o.tab && o.tab !== 'profile' ? '/' + o.tab : ''}` : PATH_OF[view]);
export const goProject = (gid: number, _ptab = 'canvas', sid?: string) => navigate(`/project/${gid}${sid ? '?s=' + encodeURIComponent(sid) : ''}`);
