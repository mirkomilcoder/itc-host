/** Console routes. Everything else (admin tools, terminal, service pages …) is rendered by the classic shell. */
import { navigate, usePath } from '../ui';

export type View = 'projects' | 'templates' | 'activity' | 'usage' | 'team' | 'databases' | 'volumes' | 'domains' | 'crons' | 'account' | 'project';
export interface Route { view: View; gid?: number; ptab?: string; sid?: string; tab?: string }

const DASH: Record<string, View> = {
  '/': 'projects', '/projects': 'projects', '/templates': 'templates', '/activity': 'activity', '/usage': 'usage', '/team': 'team',
  '/databases': 'databases', '/volumes': 'volumes', '/domains': 'domains', '/cron': 'crons',
};
export const PATH_OF: Record<string, string> = { projects: '/', templates: '/templates', activity: '/activity', usage: '/usage', team: '/team', databases: '/databases', volumes: '/volumes', domains: '/domains', crons: '/cron', account: '/profile' };

/** null = not a console page (classic shell renders it). */
export function parseRoute(path: string): Route | null {
  const clean = path.replace(/\/+$/, '') || '/';
  if (DASH[clean]) return { view: DASH[clean] };
  let m = clean.match(/^\/profile(?:\/([a-z]+))?$/);
  if (m && m[1] !== 'classic') return { view: 'account', tab: m[1] || 'profile' };
  if (clean === '/notify') return { view: 'account', tab: 'notifications' };
  m = clean.match(/^\/project\/(\d+)(?:\/([a-z]+))?(?:\/([\w:.-]+))?$/);
  if (m) return { view: 'project', gid: +m[1], ptab: m[2] || 'canvas', sid: m[3] };
  return null;
}
export const useRoute = () => parseRoute(usePath());
export const go = (view: View, o: { tab?: string } = {}) => navigate(view === 'account' ? `/profile${o.tab && o.tab !== 'profile' ? '/' + o.tab : ''}` : PATH_OF[view]);
export const goProject = (gid: number, ptab = 'canvas', sid?: string) => navigate(`/project/${gid}${ptab !== 'canvas' || sid ? '/' + ptab : ''}${sid ? '/' + sid : ''}`);
