import type { AuditRow } from '../api';
import { tx } from './i18n';

const EN: Record<string, string> = {
  'project.create': 'Created a project', 'project.rename': 'Renamed a project', 'project.delete': 'Deleted a project', 'project.place': 'Moved a service',
  'project.env.add': 'Added an environment', 'project.env.rename': 'Renamed an environment', 'project.env.delete': 'Deleted an environment', 'project.share': 'Changed project members',
  'db.create': 'Created a database', 'db.delete': 'Deleted a database', 'db.attach': 'Attached a database', 'db.credentials': 'Viewed database credentials', 'db.query': 'Ran a database query',
  'cron.add': 'Added a cron job', 'cron.update': 'Updated a cron job', 'cron.delete': 'Deleted a cron job', 'cron.run': 'Ran a cron job',
  'mcp.token_create': 'Created an MCP token', 'mcp.token_revoke': 'Revoked an MCP token', 'notify.prefs': 'Changed notification settings',
  'github.deploykey': 'Created a deploy key', 'telegram.unlink': 'Unlinked Telegram', 'profile.logout_others': 'Signed out other devices',
  'terminal.open': 'Opened the terminal', 'terminal.app': 'Opened a service console',
  login: 'Signed in', 'login.mcp': 'Claude (MCP) signed in', 'login.denied': 'Sign-in refused', 'telegram.link': 'Linked Telegram',
  'github.connect': 'Connected GitHub', 'github.disconnect': 'Disconnected GitHub', 'mcp.oauth_allow': 'Allowed a Claude connection', 'mcp.oauth_revoke': 'Removed a Claude connection',
  'db.restart': 'Restarted a database', 'project.visibility': 'Changed project visibility', 'help.request': 'Asked an admin for help',
  'api.apps': 'Created a service', 'api.databases': 'Created a database', 'api.env': 'Changed variables', 'api.settings': 'Changed service settings',
  'api.hosting': 'Changed hosting settings', 'api.files': 'Edited a file', 'api.domains': 'Changed domains', 'api.delete': 'Deleted a service',
  'api.cancel': 'Stopped a deploy', 'api.restart': 'Restarted a service', 'api.stop': 'Stopped a service', 'api.start': 'Started a service',
  'env.denied': 'Was refused access to variables', 'security.session_end': 'Ended a session', 'security.end_all': 'Ended all sessions', 'terminal.unlock': 'Unlocked the terminal',
};
export function actionText(a: Pick<AuditRow, 'action' | 'ok'>): string {
  const known = EN[a.action] || (/deploy$/.test(a.action) ? 'Deployed a service' : /rollback$/.test(a.action) ? 'Rolled back a deploy' : /control$/.test(a.action) ? 'Restarted or stopped a service' : '');
  // an API call nobody named yet still reads as a sentence: "Changed: webhook"
  const base = known ? tx(known) : a.action.startsWith('api.') ? `${tx('Changed')}: ${a.action.slice(4).replace(/[._]/g, ' ')}` : a.action.replace(/[._]/g, ' ');
  return a.ok ? base : `${base} (${tx('failed')})`;
}
/** The detail line in a few readable words: a JSON body becomes "key: value · key: value"; secrets never reach here. */
export function detailText(d: string): string {
  const t = (d || '').trim();
  if (!t.startsWith('{')) return t;
  try {
    const o = JSON.parse(t) as Record<string, unknown>;
    const parts = Object.entries(o).filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && !v.length)).slice(0, 4).map(([k, v]) => {
      const s = typeof v === 'string' ? v : typeof v === 'object' ? (Array.isArray(v) ? `${v.length}` : '…') : String(v);
      return `${k}: ${s.length > 40 ? s.slice(0, 39) + '…' : s}`;
    });
    const more = Object.keys(o).length - parts.length;
    return parts.join(' · ') + (more > 0 ? ` · +${more}` : '');
  } catch { return t.length > 160 ? t.slice(0, 159) + '…' : t; }
}
export type ActKind = 'deploy' | 'config' | 'infra' | 'team';
export function kindOfAction(a: Pick<AuditRow, 'action'>): ActKind {
  if (/deploy$|rollback$|control$/.test(a.action)) return 'deploy';
  if (/^(db|cron|project\.(place|env))/.test(a.action)) return 'infra';
  if (/^(dev|admin|project\.share)/.test(a.action)) return 'team';
  return 'config';
}
