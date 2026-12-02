import { createContext, lazy, Suspense, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Activity, AlarmClock, ArrowLeftRight, Bell, BellRing, BookOpen, Boxes, Bot, ChevronsUpDown, Database, FileText, FolderKanban, FolderOpen, Gauge, Globe, History, Laptop, LayoutGrid, Lock,
  LogOut, Menu, Monitor, Moon, Plus, Rocket, ScrollText, Server, Settings, ShieldCheck, SquareTerminal, Sun, UserCog, UserRound, Users, type LucideIcon,
} from 'lucide-react';
import { onSessionLost, post, probeSession, setCsrf, type Perm, type SessionInfo, type Status } from './api';
import { bytes, useBusy, useData } from './data';
import { startPresence, stopPresence } from './presence';
import { Link, Logo, navigate, PageBoundary, setThemePref, Skel, usePath, useTheme, type ThemePref } from './ui';
import Login from './pages/Login';
import { inMiniApp, MiniAppError, miniAppInit, miniAppSignIn } from './miniapp';

const Home_ = lazy(() => import('./pages/Home'));
const Project = lazy(() => import('./pages/Project'));
const ProjectGroup = lazy(() => import('./pages/ProjectGroup'));
const NewService = lazy(() => import('./pages/NewService'));
const Servers = lazy(() => import('./pages/Servers'));
const Databases = lazy(() => import('./pages/Databases'));
const Domains = lazy(() => import('./pages/Domains'));
const Monitoring = lazy(() => import('./pages/Monitoring'));
const Logs = lazy(() => import('./pages/Logs'));
const Files = lazy(() => import('./pages/Files'));
const Terminal = lazy(() => import('./pages/Terminal'));
const SettingsPage = lazy(() => import('./pages/Settings'));
const AdminUsers = lazy(() => import('./pages/AdminUsers'));
const AdminAudit = lazy(() => import('./pages/AdminAudit'));
const AdminAdmins = lazy(() => import('./pages/AdminAdmins'));
const AdminProjects = lazy(() => import('./pages/AdminProjects'));
const Profile = lazy(() => import('./pages/Profile'));
const AdminBot = lazy(() => import('./pages/AdminBot'));
const DevDeploys = lazy(() => import('./pages/DevPages').then((m) => ({ default: m.DevDeploys })));
const DevLogs = lazy(() => import('./pages/DevPages').then((m) => ({ default: m.DevLogs })));
const DevUsage = lazy(() => import('./pages/DevPages').then((m) => ({ default: m.DevUsage })));
const DevGuide = lazy(() => import('./pages/DevPages').then((m) => ({ default: m.DevGuide })));
const DevActivity = lazy(() => import('./pages/DevPages').then((m) => ({ default: m.DevActivity })));
const DevTemplates = lazy(() => import('./pages/DevTools').then((m) => ({ default: m.DevTemplates })));
const DevCron = lazy(() => import('./pages/DevTools').then((m) => ({ default: m.DevCron })));
const DevNotify = lazy(() => import('./pages/DevTools').then((m) => ({ default: m.DevNotify })));
const DevDomains = lazy(() => import('./pages/DevPanel').then((m) => ({ default: m.DevDomains })));
const DevServer = lazy(() => import('./pages/DevPanel').then((m) => ({ default: m.DevServer })));
const DevTeam = lazy(() => import('./pages/DevPanel').then((m) => ({ default: m.DevTeam })));
const DevDevices = lazy(() => import('./pages/DevDevices'));
const AdminDevices = lazy(() => import('./pages/AdminDevices'));
const AdminOverview = lazy(() => import('./pages/AdminPanel').then((m) => ({ default: m.AdminOverview })));
const AdminSecurity = lazy(() => import('./pages/AdminPanel').then((m) => ({ default: m.AdminSecurity })));

export const SessionCtx = createContext<SessionInfo | null>(null);

/** Fade out the HTML loading screen (index.html) once the first real content is on screen. */
function hideSplash() {
  const el = document.getElementById('splash');
  if (!el || el.classList.contains('gone')) return;
  setTimeout(() => { el.classList.add('gone'); setTimeout(() => el.remove(), 400); }, 0);
}
export const useSession = () => useContext(SessionCtx)!;

type NavItem = [string, string, LucideIcon];
/** What a staff page needs: a permission, or 'super' = owner and super admins only. */
type Need = Perm | 'super' | null;
/** [path, label, icon, what it needs, section title starting here]. */
type MenuItem = [string, string, LucideIcon, Need, string?];

/** Developer panel (also the staff's own work area): their services, their server, their share. */
const DEV_MENU: MenuItem[] = [
  ['/', 'Loyihalar', LayoutGrid, null], ['/deploys', 'Deploylar', Rocket, null], ['/logs', 'Loglar', FileText, null],
  ['/templates', 'Shablonlar', Boxes, null, 'Ishni tezlashtirish'], ['/cron', 'Rejali ishlar', AlarmClock, null], ['/domains', 'Domenlar', Globe, null],
  ['/server', 'Mening serverim', Server, null, 'Infratuzilma'], ['/usage', 'Resurslar', Gauge, null], ['/terminal', 'Terminal', SquareTerminal, null],
  ['/activity', 'Faollik', History, null, 'Hisob'], ['/notify', 'Bildirishnomalar', BellRing, null], ['/team', 'Jamoa', Users, null],
  ['/devices', 'Qurilmalarim', Laptop, null], ['/profile', 'Sozlamalar', Settings, null],
];
/** Admin panel: the whole server, every developer, security and the system itself. */
const ADMIN_MENU: MenuItem[] = [
  ['/admin', 'Boshqaruv', LayoutGrid, null, 'Umumiy'], ['/admin/monitoring', 'Monitoring', Activity, 'monitoring'],
  ['/admin/developers', 'Dasturchilar', UserCog, 'developers', 'Foydalanuvchilar'], ['/admin/devices', 'Qurilmalar', Laptop, 'devices'], ['/admin/admins', 'Adminlar', ShieldCheck, 'super'],
  ['/admin/projects', 'Barcha loyihalar', FolderKanban, 'super', 'Resurslar'], ['/admin/databases', "Ma'lumotlar bazalari", Database, 'projects'],
  ['/admin/domains', 'Domenlar va SSL', Globe, 'domains'], ['/admin/servers', 'Serverlar', Server, 'monitoring'],
  ['/admin/logs', 'Server loglari', FileText, 'monitoring', 'Server'], ['/admin/files', 'Fayllar', FolderOpen, 'files'], ['/admin/terminal', 'Terminal', SquareTerminal, 'terminal'],
  ['/admin/security', 'Xavfsizlik', Lock, 'sessions', 'Xavfsizlik'], ['/admin/audit', 'Faoliyat jurnali', ScrollText, 'audit'],
  ['/admin/notify', 'Bildirishnomalar', Bot, 'bot', 'Tizim'], ['/admin/system', 'Tizim', Settings, 'super'],
];
/** Old staff addresses keep working (bookmarks, Telegram links). */
const MOVED: Record<string, string> = {
  '/monitoring': '/admin/monitoring', '/servers': '/admin/servers', '/files': '/admin/files', '/admin/users': '/admin/developers',
  '/admin/bot': '/admin/notify', '/settings': '/admin/system',
};
const TAILNET_PAGES = ['/admin/files', '/admin/logs', '/admin/terminal'];
export const roleName = (u: { owner?: boolean; level?: string; role: string }) =>
  u.owner ? 'Server egasi' : u.level === 'super' ? 'Super admin' : u.role === 'admin' ? 'Admin' : 'Dasturchi';

export function useCan(): (need: Need) => boolean {
  const u = useSession().user;
  const full = u.level === 'owner' || u.level === 'super';
  return (need) => need === null || full || (need !== 'super' && !!u.perms?.includes(need));
}
/** What a staff member needs to open a page; their work area (developer panel) needs "projects". */
function needOf(path: string): Need {
  const hit = ADMIN_MENU.find(([to]) => to === path);
  if (hit) return hit[3];
  return path.startsWith('/admin') ? 'super' : path === '/profile' ? null : 'projects';
}
const isAdminPath = (p: string) => p === '/admin' || p.startsWith('/admin/');
const GUIDE = 'https://github.com/mirkomilcoder/itc-host#readme';

const NO_ACCESS = <div className="empty"><b>Bu bo'limga ruxsatingiz yo'q</b><span>Kerak bo'lsa super admindan huquq so'rang.</span><Link to="/admin">Boshqaruvga</Link></div>;

function route(path: string, admin: boolean, can: (need: Need) => boolean): ReactNode {
  if (path === '/profile') return <Profile />;
  if (admin && !can(needOf(path))) return NO_ACCESS;
  if (path.startsWith('/projects/')) return <Project path={path.slice(10)} />;
  if (path.startsWith('/project/')) return <ProjectGroup id={path.slice(9).replace(/\D/g, '')} />;
  if (path === '/new' || path.startsWith('/new/')) return <NewService kind={path.slice(5)} />;
  switch (path) {
    case '/': case '/projects': return <Home_ />;
    case '/deploys': return <DevDeploys />;
    case '/logs': return <DevLogs />;
    case '/activity': return <DevActivity />;
    case '/templates': return <DevTemplates />;
    case '/cron': return <DevCron />;
    case '/notify': return <DevNotify />;
    case '/domains': return <DevDomains />;
    case '/server': return <DevServer />;
    case '/usage': return <DevUsage />;
    case '/team': return <DevTeam />;
    case '/devices': return <DevDevices />;
    case '/guide': return <DevGuide />;
    case '/terminal': if (!admin) return <Terminal />; break;
  }
  if (!admin) return <div className="empty"><b>Sahifa topilmadi</b><Link to="/">Loyihalarga</Link></div>;
  switch (path) {
    case '/admin': return <AdminOverview />;
    case '/admin/monitoring': return <Monitoring />;
    case '/admin/developers': return <AdminUsers />;
    case '/admin/devices': return <AdminDevices />;
    case '/admin/admins': return <AdminAdmins />;
    case '/admin/projects': return <AdminProjects />;
    case '/admin/databases': return <Databases />;
    case '/admin/domains': return <Domains />;
    case '/admin/servers': return <Servers />;
    case '/admin/logs': return <Logs />;
    case '/admin/files': return <Files />;
    case '/admin/terminal': return <Terminal />;
    case '/admin/security': return <AdminSecurity />;
    case '/admin/audit': return <AdminAudit />;
    case '/admin/notify': return <AdminBot />;
    case '/admin/system': return <SettingsPage />;
    default: return <div className="empty"><b>Sahifa topilmadi</b><Link to="/admin">Boshqaruvga</Link></div>;
  }
}

function PageFallback() {
  return (
    <div className="content" aria-busy="true">
      <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}><Skel w={48} h={48} r={14} /><div style={{ flex: 1 }}><Skel w={220} h={24} /><Skel w={360} h={14} style={{ marginTop: 8 }} /></div></div>
      <div className="grid g4">{[0, 1, 2, 3].map((i) => <Skel key={i} h={96} r={16} />)}</div>
      <Skel h={320} r={16} />
    </div>
  );
}

const MODES: [ThemePref, string, LucideIcon][] = [['dark', "Qorong'i", Moon], ['light', "Yorug'", Sun], ['system', 'Tizim', Monitor]];

/** The account button at the bottom of the sidebar: profile, theme, sign out. */
function AccountMenu({ onLogout }: { onLogout: () => void }) {
  const u = useSession().user;
  const [open, setOpen] = useState(false);
  const [pref] = useTheme();
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('.acct')) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', off); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className="acct">
      <button className="acct-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="acct-av">{u.avatar ? <img src={u.avatar} alt="" /> : u.login[0]?.toUpperCase()}</span>
        <span className="acct-txt"><span className="truncate">{u.login}</span><span className="truncate">{roleName(u)}</span></span>
        <ChevronsUpDown size={14} />
      </button>
      {open && (
        <div className="acct-menu" role="menu">
          <button role="menuitem" onClick={() => { setOpen(false); navigate('/profile'); }}><UserRound size={16} />Profil</button>
          <div className="acct-sep" />
          <div className="acct-lbl">Ko'rinish</div>
          {MODES.map(([k, l, Icon]) => (
            <button key={k} role="menuitemradio" aria-checked={pref === k} onClick={() => setThemePref(k)}><Icon size={16} />{l}{pref === k && <span className="acct-on">●</span>}</button>
          ))}
          <div className="acct-sep" />
          <button role="menuitem" className="acct-out" onClick={onLogout}><LogOut size={16} />Chiqish</button>
        </div>
      )}
    </div>
  );
}

function Bar({ pct }: { pct: number | null | undefined }) {
  return <span className="srv-bar"><span style={{ width: `${Math.max(2, Math.min(100, pct ?? 0))}%` }} /></span>;
}

function Shell({ session, onLogout }: { session: SessionInfo; onLogout: () => void }) {
  const path = usePath();
  const busy = useBusy();
  const [open, setOpen] = useState(false);
  const u = session.user;
  const admin = u.role === 'admin';
  const pub = !!u.site?.public;
  const can = useCan();
  const adminView = admin && isAdminPath(path);
  const work = !admin || can('projects'); // staff without "projects" have no work area of their own
  const shown = ([to, , , need]: MenuItem) => can(need) && !(pub && TAILNET_PAGES.includes(to));
  const menu = adminView ? ADMIN_MENU.filter(shown)
    // staff have the whole server in the admin panel: no "my share of the server" pages for them
    : DEV_MENU.filter(([to]) => !admin || !['/terminal', '/usage', '/server'].includes(to));
  const mon = admin && can('monitoring');
  const status = useData<Status>(mon ? '/api/v1/status' : null, undefined, 15000);
  const warns = status.data?.checks.filter((c) => c.severity === 'warn' || c.severity === 'crit') ?? [];
  const bad = warns.length;
  // the red dot means "something new": opening Hodisalar marks today's warnings as seen; a new or worse one brings it back
  const warnKey = warns.map((c) => `${c.id}:${c.severity}`).sort().join(',');
  const [seen, setSeen] = useState(() => { try { return localStorage.getItem('itc_seen_alerts') || ''; } catch { return ''; } });
  const markSeen = (k: string) => { setSeen(k); try { localStorage.setItem('itc_seen_alerts', k); } catch { /* private mode */ } };
  const unseen = bad > 0 && warnKey !== seen;
  // a project, a service and the new-service flow all live under "Loyihalar"
  const here = /^\/(projects?|new)(\/|$)/.test(path) ? '/' : path;
  const navBtn = ([to, label, Icon]: NavItem) => (
    <button key={to} className="nav-item" aria-current={here === to ? 'page' : undefined} onClick={() => navigate(to)}>
      <Icon size={18} strokeWidth={1.8} /><span className="truncate">{label}</span>
      {to === '/admin/monitoring' && unseen && <span className="badge-dot">{bad}</span>}
    </button>
  );
  useEffect(() => { if (path === '/databases') { history.replaceState(null, '', '/'); dispatchEvent(new PopStateEvent('popstate')); } }, [path]);
  useEffect(() => { if (admin && MOVED[path]) { history.replaceState(null, '', MOVED[path]); dispatchEvent(new PopStateEvent('popstate')); } }, [admin, path]);
  // staff start in the admin panel; their own work area is one click away
  useEffect(() => {
    if (!admin || path !== '/') return;
    let first = true;
    try { first = !sessionStorage.getItem('itc_landed'); sessionStorage.setItem('itc_landed', '1'); } catch { /* private mode */ }
    if (first || !work) { history.replaceState(null, '', '/admin'); dispatchEvent(new PopStateEvent('popstate')); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const m = status.data?.metrics;
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!status.data) return;
    if (path === '/admin/monitoring' || bad === 0) { if (seen !== warnKey) markSeen(warnKey); }
  }, [path, warnKey, bad, seen, status.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { startPresence(); return stopPresence; }, []);
  useEffect(() => { if (!mon || status.data || status.error) hideSplash(); }, [mon, status.data, status.error]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); searchRef.current?.focus(); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  // "Nimani joylaymiz?" is a focused full-page step, like the design: no sidebar, a breadcrumb and a way out
  // a project is its own full-screen board (Project.dc.html): its own header and rail, no sidebar
  if (path.startsWith('/project/') || path === '/profile') {
    return <Suspense fallback={<PageFallback />}><PageBoundary>{route(path, admin, can)}</PageBoundary></Suspense>;
  }
  if (path === '/new') {
    return (
      <div className="focus">
        {busy && <div className="topline" aria-hidden="true" />}
        <header className="focus-head">
          <div className="focus-crumbs">
            <Link to="/" className="focus-logo"><Logo size={30} /></Link>
            <span className="focus-sep">/</span><Link to="/">Loyihalar</Link><span className="focus-sep">/</span><b>Yangi loyiha</b>
          </div>
          <button className="btn" onClick={() => (history.length > 1 ? history.back() : navigate('/'))}>Bekor qilish</button>
        </header>
        <Suspense fallback={<PageFallback />}><main className="focus-body"><PageBoundary>{route(path, admin, can)}</PageBoundary></main></Suspense>
      </div>
    );
  }

  return (
    <div className="shell">
      {busy && <div className="topline" aria-hidden="true" />}
      <nav className={`side ${open ? 'open' : ''}`} aria-label="Asosiy menyu">
        <Link to={adminView ? '/admin' : '/'} className="brand"><Logo size={38} /><b>ITC-<span>HOST</span></b>{adminView && <span className="brand-tag">Admin</span>}</Link>
        <div className="side-scroll">
          {menu.map(([to, l, I, , sec]) => (
            <div key={to} className="nav-group">
              {sec && <div className="nav-sec">{sec}</div>}
              {navBtn([to, l, I])}
            </div>
          ))}
        </div>
        <div className="side-pin">
          {adminView && mon && (
            <button className="srv-card" onClick={() => { markSeen(warnKey); navigate('/admin/monitoring'); }}>
              <span className="srv-row"><span>Server</span>
                <span style={{ color: !status.data ? 'var(--dim)' : bad ? 'var(--warn-text)' : 'var(--ok-text)' }}>● {!status.data ? 'Tekshirilmoqda' : bad ? `${bad} ogohlantirish` : "Sog'lom"}</span></span>
              <span className="srv-row"><span className="dim">CPU</span><span className="mono">{m?.cpu != null ? `${m.cpu.toFixed(0)}%` : '—'}</span></span>
              <Bar pct={m?.cpu} />
              <span className="srv-row"><span className="dim">RAM</span><span className="mono">{m ? `${bytes(m.mem_used)} / ${bytes(m.mem_total)}` : '—'}</span></span>
              <Bar pct={m?.mem} />
            </button>
          )}
          {admin && (adminView
            ? work && <button className="nav-item nav-switch" onClick={() => navigate('/')}><ArrowLeftRight size={18} strokeWidth={1.8} />Dasturchi paneliga</button>
            : <button className="nav-item nav-switch" onClick={() => navigate('/admin')}><ArrowLeftRight size={18} strokeWidth={1.8} />Admin paneliga</button>)}
          {admin ? <a className="nav-item nav-dim" href={GUIDE} target="_blank" rel="noopener noreferrer"><BookOpen size={18} strokeWidth={1.8} />Qo'llanma</a>
            : navBtn(['/guide', "Qo'llanma", BookOpen])}
        </div>
        {/* who is signed in sits at the bottom, like Railway and Vercel; its menu opens upward */}
        <AccountMenu onLogout={onLogout} />
      </nav>
      <div className={`scrim ${open ? 'on' : ''}`} onClick={() => setOpen(false)} aria-hidden="true" />

      <div className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" onClick={() => setOpen((o) => !o)} aria-label="Menyu"><Menu size={20} /></button>
          <form className="search" role="search" onSubmit={(e) => {
            e.preventDefault();
            const q = String(new FormData(e.currentTarget).get('q') || '').trim().toLowerCase();
            const items = admin ? [...menu, ...(adminView ? DEV_MENU : ADMIN_MENU.filter(shown))] : menu;
            const hit = q ? items.find(([, l]) => l.toLowerCase().includes(q)) : undefined;
            if (hit) navigate(hit[0]); else if (q) navigate(`/?q=${encodeURIComponent(q)}`);
          }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <label htmlFor="gq" className="sr-only">Qidirish</label>
            <input id="gq" ref={searchRef} name="q" placeholder="Loyiha, domen yoki deployni qidiring" autoComplete="off" />
            <kbd className="mono">Ctrl K</kbd>
          </form>
          <span className="grow" />
          {mon ? <button className="btn tb-ico" aria-label="Bildirishnomalar" onClick={() => { markSeen(warnKey); navigate('/admin/monitoring'); }}><Bell size={18} strokeWidth={1.8} />{unseen && <span className="dot-red" />}</button>
            : <button className="btn tb-ico" aria-label="Bildirishnomalar" onClick={() => navigate('/notify')}><Bell size={18} strokeWidth={1.8} /></button>}
          {work && <button className="btn btn-primary" onClick={() => navigate('/new')}><Plus size={16} strokeWidth={2.2} /><span className="tb-new">Yangi loyiha</span></button>}
        </header>
        <Suspense fallback={<PageFallback />}>
          <div className="content" key={path.startsWith('/projects/') ? path.split('/').slice(0, 3).join('/') : path}><PageBoundary>{pub && admin && TAILNET_PAGES.includes(path)
            ? <div className="empty"><b>Xavfsizlik uchun bu bo'lim faqat Tailscale orqali ochiladi</b><span>Terminal, fayllar va server loglari internetdagi domendan yopiq.</span></div>
            : route(path, admin, can)}</PageBoundary></div>
        </Suspense>
      </div>
      {/* phones and the Telegram Mini App: the main pages one tap away at the bottom, the rest under «Menyu» */}
      <nav className="tabbar" aria-label="Asosiy bo'limlar">
        {menu.slice(0, 4).map(([to, label, Icon]) => {
          const on = to === '/' || to === '/admin' ? path === to : path === to || path.startsWith(to + '/');
          return <Link key={to} to={to} className={`tab${on ? ' on' : ''}`}><Icon size={20} strokeWidth={1.8} /><span>{label}</span></Link>;
        })}
        <button className={`tab${open ? ' on' : ''}`} onClick={() => setOpen((o) => !o)} aria-label="Menyu" aria-expanded={open}><Menu size={20} strokeWidth={1.8} /><span>Menyu</span></button>
      </nav>
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState<SessionInfo | null | undefined>(undefined);
  const [tgErr, setTgErr] = useState<string | null>(null);

  useEffect(() => {
    miniAppInit();
    // opened from the Telegram bot without a session yet: sign in with Telegram's signed launch data
    const start = async () => {
      const s = await probeSession();
      if (s || !inMiniApp()) { if (inMiniApp()) history.replaceState(null, '', '/'); return s; }
      const err = await miniAppSignIn();
      if (err) { setTgErr(err); return null; }
      return probeSession();
    };
    start().then((s) => {
      if (s) {
        setCsrf(s.csrf);
        try { if (s.user.avatar) localStorage.setItem('itc_avatar', s.user.avatar); } catch { /* private mode */ }
      } else hideSplash();
      setSession(s);
    }).catch(() => { hideSplash(); setSession(null); });
    onSessionLost(() => setSession(null));
  }, []);

  if (tgErr) return <MiniAppError code={tgErr} />;
  if (session === undefined) return null; // the HTML loading screen is still showing
  if (!session) return <Login />;
  const logout = async () => {
    try { await post('/auth/logout'); } finally { setSession(null); history.replaceState(null, '', '/'); }
  };
  return <SessionCtx.Provider value={session}><Shell session={session} onLogout={logout} /></SessionCtx.Provider>;
}
