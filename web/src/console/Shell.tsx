/** The three frames of the console: dashboard (sidebar + top bar), account (top bar only) and project (rail). */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useSession } from '../session';
import { navigate } from '../ui';
import { useData } from '../data';
import type { AuditRow } from '../api';
import { Av, Ic, Mark, Word } from './kit';
import { useT, tx, tf } from './i18n';
import { go, type View, PATH_OF } from './nav';
import { showMenu, usePrefs } from './store';
import { openPalette } from './Palette';
import { actionText, kindOfAction } from './activity';
import { ago } from './fmt';
import { tiny } from './tiny';

export const notifOpen = tiny(false);
const SEEN = 'itc-notif-seen';
const seenTs = () => { try { return +(localStorage.getItem(SEEN) || 0); } catch { return 0; } };

/** The sidebar item that is "on" slides an indicator to its row (translateY would also work; top is cheap here: 1 element). */
function NavSection({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState<number | null>(null);
  useLayoutEffect(() => {
    const on = ref.current?.querySelector<HTMLElement>('.dn.on');
    setTop(on ? on.offsetTop : null);
  });
  return <div className="dsec" ref={ref}><span className="dind" style={{ top: top ?? 0, opacity: top == null ? 0 : 1 }} />{children}</div>;
}

const KEYS: Record<string, string> = { chat: 'h', projects: 'p', templates: 't', activity: 'a', usage: 'u', metrics: 'm', databases: 'd', volumes: 'v', domains: 'o', crons: 'c' };

export function Sidebar({ view }: { view: View }) {
  const t = useT();
  const u = useSession().user;
  usePrefs();
  const dn = (v: View, l: string, i: string) => (
    <button className={`dn ${view === v ? 'on' : ''}`} onClick={() => go(v)} title={t(l)} aria-current={view === v ? 'page' : undefined}>
      <span className="dni"><Ic n={i} s={17} /></span><span>{t(l)}</span><span className="nk">g {KEYS[v]}</span>
    </button>
  );
  const name = u.name || u.login;
  return (
    <aside className="dside" id="sb" aria-label={tx("Main")}>
      <button className="dws" onClick={(e) => showMenu(e.currentTarget, [{ h: 'Workspace' }, { l: tf('{0}’s Projects', name), i: 'folder', on: true }, '-', { l: 'Workspace settings', i: 'gear', fn: () => go('account', { tab: 'workspace' }) }])}>
        <Av u={{ login: u.login, name, avatar: u.avatar }} sz={30} />
        <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{tf('{0}’s Projects', name)}</b><small>{t('Personal')}</small></span>
        <span className="dim"><Ic n="updown" s={15} /></span>
      </button>
      <NavSection>{dn('projects', 'Projects', 'grid')}{dn('templates', 'Templates', 'layers')}</NavSection>
      <NavSection>{dn('chat', 'Chat', 'chat')}</NavSection>
      <NavSection>{dn('activity', 'Activity', 'activity')}{dn('usage', 'Usage', 'gauge')}{dn('metrics', 'Analytics', 'chart')}</NavSection>
      <NavSection>{dn('databases', 'Databases', 'db')}{dn('volumes', 'Volumes', 'disk')}{dn('domains', 'Domains', 'globe')}{dn('crons', 'Cron jobs', 'clock')}</NavSection>
      <button className="dn dhelp" onClick={() => navigate('/guide')} title={t('Guide')}><span className="dni"><Ic n="book" s={17} /></span><span>{t('Guide')}</span></button>
      {u.role === 'admin' && (
        <button className="dadm" title={t('Admin panel')} onClick={() => navigate('/admin')}>
          <span className="dni"><Ic n="shield" s={17} /></span><span style={{ flex: 1 }}>{t('Admin panel')}</span><Ic n="chev" s={15} />
        </button>
      )}
      <div className="dfoot">
        <button className="row" style={{ flex: 1, textAlign: 'left' }} onClick={(e) => accountMenu(e.currentTarget, u.login, u.role === 'admin')}><Av u={{ login: u.login, name, avatar: u.avatar }} sz={28} /><span style={{ fontSize: 14.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.login}</span></button>
        <button className="ib" aria-label={tx("Account menu")} onClick={(e) => accountMenu(e.currentTarget, u.login, u.role === 'admin')}><Ic n="more" /></button>
      </div>
    </aside>
  );
}

let logoutFn: () => void = () => undefined;
export const setLogout = (f: () => void) => { logoutFn = f; };
export const logout = () => logoutFn();
export function accountMenu(el: Element, login: string, admin = false) {
  showMenu(el, [
    { h: `@${login}` },
    { l: 'My profile', i: 'user', fn: () => navigate(`/u/${login}`) },
    { l: 'Customize profile', i: 'palette', fn: () => go('account') },
    { l: 'Account settings', i: 'gear', fn: () => go('account', { tab: 'appearance' }) },
    { l: 'MCP', i: 'zap', fn: () => go('account', { tab: 'mcp' }) },
    { l: 'Devices', i: 'server', fn: () => go('account', { tab: 'devices' }) },
    '-',
    ...(admin ? [{ l: 'Admin panel', i: 'shield', fn: () => navigate('/admin') }, '-' as const] : []),
    { l: 'Sign out', i: 'logout', danger: true, fn: () => logoutFn() },
  ], { right: true });
}

function useNotifs() {
  const act = useData<{ audit: AuditRow[] }>('/api/me/activity?limit=30', undefined, 30000);
  const rows = act.data?.audit || [];
  const [seen, setSeen] = useState(seenTs());
  const unread = rows.filter((r) => r.ts > seen).length;
  const markAll = () => { const ts = Math.floor(Date.now() / 1000); try { localStorage.setItem(SEEN, String(ts)); } catch { /* */ } setSeen(ts); };
  return { rows, seen, unread, markAll };
}

export function TopBar({ view }: { view: View }) {
  const t = useT();
  const u = useSession().user;
  const n = useNotifs();
  return (
    <header className="dtop" id="top">
      <button className="ib mob" aria-label={tx("Menu")} onClick={() => document.querySelector('.cx')?.classList.toggle('navopen')}><Ic n="menu" /></button>
      <button aria-label={tx("Projects home")} className="row" style={{ gap: 10 }} onClick={() => go('projects')}><Mark s={26} /><Word fs={19} /></button>
      <button className="cmdb" onClick={openPalette}><Ic n="search" s={15} /><span>{t('Search projects, services, commands')}</span><kbd>Ctrl</kbd><kbd>K</kbd></button>
      {view === 'account' && <><span className="vsep" style={{ margin: '0 14px' }} /><button className="acback" onClick={() => go('projects')}><Ic n="chev" s={15} /><span>{t('Back to projects')}</span></button></>}
      <span className="sp" />
      <button className="ib" aria-label={tx("Search")} title="Search  Ctrl K" style={{ width: 40, height: 40 }} onClick={openPalette}><Ic n="search" s={19} /></button>
      <button className="ib nbell" aria-label={n.unread > 0 ? tf('Notifications, {0} new', n.unread) : tx('Notifications')} aria-expanded={notifOpen.use()} style={{ width: 40, height: 40 }} onClick={() => notifOpen.set(!notifOpen.get())}><Ic n="bell" s={19} />{n.unread > 0 && <span className="ndot" />}</button>
      <span className="vsep" style={{ margin: '0 6px' }} />
      <button className="tav" aria-label={tx("Account")} onClick={(e) => accountMenu(e.currentTarget, u.login, u.role === 'admin')}><Av u={{ login: u.login, name: u.name, avatar: u.avatar }} sz={30} /></button>
    </header>
  );
}

export function NotifPanel() {
  const tr = useT();
  const open = notifOpen.use();
  const n = useNotifs();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('.notif, .nbell')) notifOpen.set(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') notifOpen.set(false); };
    document.addEventListener('mousedown', down); document.addEventListener('keydown', key);
    ref.current?.querySelector('button')?.focus();
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [open]);
  if (!open) return null;
  return (
    <div className="notif" role="dialog" aria-label={tx("Notifications")} ref={ref}>
      <div className="nh"><h2 style={{ flex: 1 }}>{tr('Notifications')}</h2>{n.unread > 0 && <button className="btn sm ghost" onClick={n.markAll}>{tr('Mark all read')}</button>}<button className="ib sm" aria-label={tx("Close")} onClick={() => notifOpen.set(false)}><Ic n="x" s={14} /></button></div>
      <div className="nb">
        {n.rows.length === 0 && <div className="empty"><div className="eic"><Ic n="bell" s={22} /></div><h2>{tr('You’re all caught up')}</h2><p>{tr('Deploy results, alerts and team changes show up here.')}</p></div>}
        {n.rows.slice(0, 15).map((r) => {
          const k = kindOfAction(r);
          const app = r.target.match(/^apps\/([a-z0-9-]+)/)?.[1];
          return (
            <button key={r.id} className={`nt ${r.ts > n.seen ? 'unread' : ''}`} onClick={() => { notifOpen.set(false); navigate(app ? `/projects/${app}` : '/activity'); }}>
              <span className={`nic ${r.ok ? (k === 'deploy' ? 'ok' : 'info') : 'err'}`}><Ic n={!r.ok ? 'alert' : k === 'deploy' ? 'rocket' : 'edit'} s={15} /></span>
              <span style={{ flex: 1, display: 'grid', gap: 2 }}><b>{actionText(r)}</b><p>{app || r.target || `@${r.login}`}</p><small>{ago(r.ts)}</small></span>
            </button>
          );
        })}
      </div>
      {n.rows.length > 0 && <div className="nf"><button className="btn sm ghost" onClick={() => { notifOpen.set(false); go('activity'); }}>{tr('See all activity')} <Ic n="chev" s={13} /></button></div>}
    </div>
  );
}

/** Dashboard frame: top bar + sidebar + view. `viewKey` decides whether entrance animations replay (see `.same`). */
export function DashShell({ view, viewKey, children }: { view: View; viewKey: string; children: ReactNode }) {
  return (
    <div className={`dsh ${view === 'account' ? 'acsh' : ''}`}>
      <TopBar view={view} />
      <div className="dbody">
        {view !== 'account' && <Sidebar view={view} />}
        <View_ viewKey={viewKey}>{children}</View_>
      </div>
    </div>
  );
}

/** `#view` gets class `same` when only data changed, never the page: that switches the entrance animations off. */
/** Pages already shown once this session: going back to them is instant, with no entrance animation. */
const seenViews = new Set<string>();
export function View_({ viewKey, children, className = 'dmain' }: { viewKey: string; children: ReactNode; className?: string }) {
  const last = useRef<string>('');
  const same = last.current === viewKey || seenViews.has(viewKey);
  useEffect(() => { last.current = viewKey; seenViews.add(viewKey); }, [viewKey]);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { if (!same) ref.current?.scrollTo?.(0, 0); }, [viewKey, same]);
  return <main className={`${className} ${same ? 'same' : ''}`} id="view" tabIndex={-1} ref={ref}><div className="fadein" key={viewKey}>{children}</div></main>;
}

export { PATH_OF };
