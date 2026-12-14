/** Admin panel: the whole server, every developer, security and the system. One interface (default look). */
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Perm, Status } from '../../api';
import { useData } from '../../data';
import { startPresence, stopPresence } from '../../presence';
import { useSession } from '../../session';
import { navigate, usePath } from '../../ui';
import { Av, Ic, Mark, Word, typing, useKey } from '../kit';
import { Layer, ToastLayer } from '../Layers';
import { View_ } from '../Shell';
import { setPrefs, showMenu, usePrefs } from '../store';

export type Need = Perm | 'super' | null;
/** [path, label, icon, what it needs, section title starting here] */
type Item = [string, string, string, Need, string?];
export const MENU: Item[] = [
  ['/admin', 'Boshqaruv', 'grid', null, 'Umumiy'], ['/admin/monitoring', 'Monitoring', 'activity', 'monitoring'],
  ['/admin/developers', 'Dasturchilar', 'users', 'developers', 'Odamlar'], ['/admin/admins', 'Adminlar', 'shield', 'super'], ['/admin/help', "So'rovlar", 'mail', 'super'],
  ['/admin/projects', 'Barcha servislar', 'box', 'super', 'Resurslar'], ['/admin/databases', "Ma'lumotlar bazalari", 'db', 'projects'],
  ['/admin/domains', 'Domenlar va SSL', 'globe', 'domains'], ['/admin/servers', 'Server', 'server', 'monitoring'],
  ['/admin/logs', 'Server loglari', 'list', 'monitoring', 'Server'], ['/admin/files', 'Fayllar', 'folder', 'files'], ['/admin/terminal', 'Terminal', 'term', 'terminal'],
  ['/admin/security', 'Xavfsizlik', 'lock', 'sessions', 'Xavfsizlik'], ['/admin/audit', 'Faoliyat jurnali', 'history', 'audit'],
  ['/admin/notify', 'Bildirishnomalar', 'bell', 'bot', 'Tizim'], ['/admin/system', 'Tizim', 'gear', 'super'],
];
const MOVED: Record<string, string> = { '/admin/users': '/admin/developers', '/admin/bot': '/admin/notify' };
export const TAILNET_PAGES = ['/admin/files', '/admin/logs'];

const Pages: Record<string, ReturnType<typeof lazy>> = {
  '/admin': lazy(() => import('./Overview')),
  '/admin/monitoring': lazy(() => import('./Monitoring')),
  '/admin/developers': lazy(() => import('./Developers')),
  '/admin/admins': lazy(() => import('./Admins')),
  '/admin/help': lazy(() => import('./Help')),
  '/admin/projects': lazy(() => import('./Services')),
  '/admin/databases': lazy(() => import('../pages/Databases')),
  '/admin/domains': lazy(() => import('./Domains')),
  '/admin/servers': lazy(() => import('./Server')),
  '/admin/logs': lazy(() => import('./Logs')),
  '/admin/files': lazy(() => import('./Files')),
  '/admin/terminal': lazy(() => import('./Terminal')),
  '/admin/security': lazy(() => import('./Security')),
  '/admin/audit': lazy(() => import('./Audit')),
  '/admin/notify': lazy(() => import('./Notify')),
  '/admin/system': lazy(() => import('./System')),
};

export function useCan(): (need: Need) => boolean {
  const u = useSession().user;
  const full = u.level === 'owner' || u.level === 'super';
  return (need) => need === null || full || (need !== 'super' && !!u.perms?.includes(need));
}
export const needOf = (path: string): Need => MENU.find(([to]) => to === path)?.[3] ?? 'super';

function Section({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState<number | null>(null);
  useLayoutEffect(() => { const on = ref.current?.querySelector<HTMLElement>('.dn.on'); const t = on ? on.offsetTop : null; if (t !== top) setTop(t); });
  return <div className="dsec" ref={ref}><span className="dind" style={{ top: top ?? 0, opacity: top == null ? 0 : 1 }} />{children}</div>;
}

function Fallback() { return <div className="wrap"><div className="skl" style={{ width: 200, height: 32 }} /><div className="skl" style={{ height: 120, margin: '24px 0' }} /><div className="skl" style={{ height: 260 }} /></div>; }

export default function AdminApp({ onLogout }: { onLogout: () => void }) {
  const raw = usePath();
  const path = raw.replace(/\/+$/, '') || '/admin';
  const u = useSession().user;
  const can = useCan();
  const { theme } = usePrefs();
  const pub = !!u.site?.public;
  const mon = can('monitoring');
  const status = useData<Status>(mon ? '/api/v1/status' : null, undefined, 15000);
  const warns = status.data?.checks.filter((c) => c.severity === 'warn' || c.severity === 'crit').length ?? 0;

  useEffect(() => { if (MOVED[path]) navigate(MOVED[path], true); }, [path]);
  useEffect(() => { startPresence(); return stopPresence; }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; document.documentElement.style.colorScheme = theme; document.getElementById('splash')?.remove(); }, [theme]);
  const gk = useRef(0);
  useKey((e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e) || document.querySelector('.bk')) return;
    const k = e.key.toLowerCase();
    if (gk.current && Date.now() - gk.current < 1200) {
      gk.current = 0;
      const to = { b: '/admin', m: '/admin/monitoring', d: '/admin/developers', l: '/admin/logs', t: '/admin/terminal', s: '/admin/security', j: '/admin/audit' }[k];
      if (to) { e.preventDefault(); navigate(to); }
      return;
    }
    if (k === 'g') gk.current = Date.now();
  });

  const shown = ([to, , , need]: Item) => can(need) && !(pub && TAILNET_PAGES.includes(to));
  const items = MENU.filter(shown);
  const sections: Item[][] = [];
  for (const it of items) { if (it[4] || !sections.length) sections.push([]); sections[sections.length - 1].push(it); }
  const allowed = can(needOf(path)) && !(pub && TAILNET_PAGES.includes(path));
  const Page = Pages[path];
  const body = !Page
    ? <div className="wrap"><h1>Sahifa topilmadi</h1><p className="sub" style={{ marginTop: 8 }}><button className="btn" onClick={() => navigate('/admin')}>Boshqaruvga</button></p></div>
    : !allowed
      ? <div className="wrap"><h1>Ruxsat yo'q</h1><p className="sub" style={{ marginTop: 8 }}>{pub && TAILNET_PAGES.includes(path) ? 'Bu bo‘lim faqat Tailscale orqali ochiladi.' : 'Kerak bo‘lsa super admindan huquq so‘rang.'}</p></div>
      : <Suspense fallback={<Fallback />}><Page /></Suspense>;
  const work = u.role !== 'admin' || can('projects');
  const menu = (el: Element) => showMenu(el, [
    { h: `@${u.login}` },
    ...(work ? [{ l: 'Mening loyihalarim', i: 'grid', fn: () => navigate('/') }] : []),
    { l: theme === 'dark' ? 'Yorug‘ mavzu' : 'Qorong‘i mavzu', i: theme === 'dark' ? 'sun' : 'moon', fn: () => setPrefs({ theme: theme === 'dark' ? 'light' : 'dark' }) },
    '-', { l: 'Chiqish', i: 'logout', danger: true, fn: onLogout },
  ], { right: true });

  return (
    <div className={`cx adm ${theme === 'light' ? 'light' : ''}`}>
      <div id="app"><div className="dsh">
        <header className="dtop">
          <button className="ib mob" aria-label="Menyu" onClick={() => document.querySelector('.cx')?.classList.toggle('navopen')}><Ic n="menu" /></button>
          <button className="row" style={{ gap: 10 }} aria-label="Boshqaruv" onClick={() => navigate('/admin')}><Mark s={26} /><Word fs={19} /></button>
          <span className="apill ac" style={{ marginLeft: 6 }}><Ic n="shield" s={13} />Admin</span>
          <span className="sp" />
          {work && <button className="btn ghost" onClick={() => navigate('/')}><Ic n="grid" s={15} /> Mening loyihalarim</button>}
          <button className="ib" aria-label={theme === 'dark' ? 'Yorug‘ mavzu' : 'Qorong‘i mavzu'} style={{ width: 40, height: 40 }} onClick={() => setPrefs({ theme: theme === 'dark' ? 'light' : 'dark' })}><Ic n={theme === 'dark' ? 'sun' : 'moon'} s={18} /></button>
          <span className="vsep" style={{ margin: '0 6px' }} />
          <button className="tav" aria-label="Hisob" onClick={(e) => menu(e.currentTarget)}><Av u={{ login: u.login, name: u.name, avatar: u.avatar }} sz={30} /></button>
        </header>
        <div className="dbody">
          <aside className="dside" aria-label="Admin menyusi" onClick={(e) => { if ((e.target as HTMLElement).closest('.dn')) document.querySelector('.cx')?.classList.remove('navopen'); }}>
            {sections.map((sec) => (
              <Section key={sec[0][0]}>{sec[0][4] && <h6>{sec[0][4]}</h6>}{sec.map(([to, l, i]) => (
                <button key={to} className={`dn ${path === to ? 'on' : ''}`} aria-current={path === to ? 'page' : undefined} onClick={() => navigate(to)}>
                  <span className="dni"><Ic n={i} s={17} /></span><span>{l}</span>{to === '/admin/monitoring' && warns > 0 && <span className="nbad" aria-label={`${warns} ta ogohlantirish`}>{warns}</span>}
                </button>))}</Section>
            ))}
            <div className="dfoot"><Av u={{ login: u.login, name: u.name, avatar: u.avatar }} sz={28} /><span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.login}</span><button className="ib" aria-label="Hisob menyusi" onClick={(e) => menu(e.currentTarget)}><Ic n="more" /></button></div>
          </aside>
          <View_ viewKey={path}>{body}</View_>
        </div>
      </div></div>
      <Layer>{null}</Layer>
      <ToastLayer />
    </div>
  );
}
