import type { AuditRow } from '../api';

const EN: Record<string, string> = {
  'project.create': 'Created a project', 'project.rename': 'Renamed a project', 'project.delete': 'Deleted a project', 'project.place': 'Moved a service',
  'project.env.add': 'Added an environment', 'project.env.rename': 'Renamed an environment', 'project.env.delete': 'Deleted an environment', 'project.share': 'Changed project members',
  'db.create': 'Created a database', 'db.delete': 'Deleted a database', 'db.attach': 'Attached a database', 'db.credentials': 'Viewed database credentials', 'db.query': 'Ran a database query',
  'cron.add': 'Added a cron job', 'cron.update': 'Updated a cron job', 'cron.delete': 'Deleted a cron job', 'cron.run': 'Ran a cron job',
  'mcp.token_create': 'Created an MCP token', 'mcp.token_revoke': 'Revoked an MCP token', 'notify.prefs': 'Changed notification settings',
  'github.deploykey': 'Created a deploy key', 'telegram.unlink': 'Unlinked Telegram', 'profile.logout_others': 'Signed out other devices',
  'terminal.open': 'Opened the terminal', 'terminal.app': 'Opened a service console',
};
export function actionText(a: Pick<AuditRow, 'action' | 'ok'>): string {
  const base = EN[a.action] || (/deploy$/.test(a.action) ? 'Deployed a service' : /rollback$/.test(a.action) ? 'Rolled back a deploy' : /control$/.test(a.action) ? 'Restarted or stopped a service' : a.action.replace(/[._]/g, ' '));
  return a.ok ? base : `${base} (failed)`;
}
export type ActKind = 'deploy' | 'config' | 'infra' | 'team';
export function kindOfAction(a: Pick<AuditRow, 'action'>): ActKind {
  if (/deploy$|rollback$|control$/.test(a.action)) return 'deploy';
  if (/^(db|cron|project\.(place|env))/.test(a.action)) return 'infra';
  if (/^(dev|admin|project\.share)/.test(a.action)) return 'team';
  return 'config';
}
