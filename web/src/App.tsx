import { createContext, lazy, Suspense, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Activity, Bell, BookOpen, Bot, ChevronsUpDown, Cpu, Database, FileText, FolderKanban, FolderOpen, Globe, LayoutGrid, LogOut, Menu, Monitor,
  Moon, Plus, Rocket, ScrollText, Server, Settings, ShieldCheck, SquareTerminal, Sun, UserCog, UserRound, Users, type LucideIcon,
} from 'lucide-react';
import { onSessionLost, post, probeSession, setCsrf, type Perm, type SessionInfo, type Status } from './api';
import { bytes, useBusy, useData } from './data';
import { startPresence, stopPresence } from './presence';
import { Link, Logo, navigate, PageBoundary, setThemePref, Skel, usePath, useTheme, type ThemePref } from './ui';
import Login from './pages/Login';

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
const Team = lazy(() => import('./pages/Team'));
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
type StaffItem = [string, string, LucideIcon, Need];
/** The six sections of the design; a section's own pages show under it only while it is open (Render/Railway style). */
const STAFF_NAV: [StaffItem, StaffItem[]][] = [
  [['/', 'Loyihalar', LayoutGrid, null], [['/admin/projects', 'Barcha loyihalar', FolderKanban, 'super']]],
  [['/databases', "Ma'lumotlar bazalari", Database, 'projects'], []],
  [['/domains', 'Domenlar', Globe, 'domains'], []],
  [['/monitoring', 'Monitoring', Activity, 'monitoring'], [
    ['/servers', 'Serverlar', Server, 'monitoring'], ['/logs', 'Loglar', FileText, 'monitoring'],
    ['/files', 'Fayllar', FolderOpen, 'files'], ['/terminal', 'Terminal', SquareTerminal, 'terminal'],
  ]],
  [['/team', 'Jamoa', Users, 'sessions'], [
    ['/admin/users', 'Dasturchilar', UserCog, 'developers'], ['/admin/admins', 'Adminlar', ShieldCheck, 'super'],
  ]],
  [['/settings', 'Sozlamalar', Settings, 'super'], [
    ['/admin/bot', 'Telegram bot', Bot, 'bot'], ['/admin/audit', 'Faoliyat jurnali', ScrollText, 'audit'],
  ]],
];
const STAFF_ITEMS = STAFF_NAV.flatMap(([top, subs]) => [top, ...subs]);
const TAILNET_PAGES = ['/files', '/logs', '/terminal'];
export const roleName = (u: { owner?: boolean; level?: string; role: string }) =>
  u.owner ? 'Server egasi' : u.level === 'super' ? 'Super admin' : u.role === 'admin' ? 'Admin' : 'Dasturchi';
/** Pages that are not menu items but belong to one. */
const EXTRA_NEEDS: [string, Need][] = [['/projects', 'projects'], ['/projects/', 'projects'], ['/project/', 'projects'], ['/new', 'projects'], ['/new/', 'projects']];

export function useCan(): (need: Need) => boolean {
  const u = useSession().user;
  const full = u.level === 'owner' || u.level === 'super';
  return (need) => need === null || full || (need !== 'super' && !!u.perms?.includes(need));
}
function needOf(path: string): Need {
  const hit = STAFF_ITEMS.find(([to]) => to === path) ?? EXTRA_NEEDS.find(([p]) => path === p || (p.endsWith('/') && path.startsWith(p)));
  return hit ? hit[hit.length - 1] as Need : 'super';
}
const DEV_NAV: NavItem[] = [
  ['/', 'Loyihalar', LayoutGrid], ['/deploys', 'Deploylar', Rocket], ['/logs', 'Loglar', FileText],
  ['/usage', 'Resurslar', Cpu], ['/terminal', 'Terminal', SquareTerminal],
];
const GUIDE = 'https://github.com/mirkomilcoder/itc-host#readme';

const NO_ACCESS = <div className="empty"><b>Bu bo'limga ruxsatingiz yo'q</b><span>Kerak bo'lsa super admindan huquq so'rang.</span><Link to="/">Bosh sahifaga</Link></div>;

function route(path: string, admin: boolean, can: (need: Need) => boolean): ReactNode {
  if (path === '/profile') return <Profile />;
  if (admin && !can(needOf(path)) && path !== '/') return NO_ACCESS;
  if (path.startsWith('/projects/')) return <Project path={path.slice(10)} />;
  if (path.startsWith('/project/')) return <ProjectGroup id={path.slice(9).replace(/\D/g, '')} />;
  if (path === '/new' || path.startsWith('/new/')) return <NewService kind={path.slice(5)} />;
  if (!admin) {
    switch (path) {
      case '/': case '/projects': return <Home_ />;
      case '/terminal': return <Terminal />;
      case '/deploys': return <DevDeploys />;
      case '/logs': return <DevLogs />;
      case '/usage': return <DevUsage />;
      case '/guide': return <DevGuide />;
      default: return <div className="empty"><b>Bu bo'lim faqat super admin uchun</b><Link to="/">Bosh sahifaga</Link></div>;
    }
  }
  switch (path) {
    case '/admin/users': return <AdminUsers />;
    case '/admin/audit': return <AdminAudit />;
    case '/admin/admins': return <AdminAdmins />;
    case '/admin/projects': return <AdminProjects />;
    case '/admin/bot': return <AdminBot />;
    case '/': return can('projects') ? <Home_ /> : (
      <div className="empty"><b>Xush kelibsiz!</b><span>Chap menyuda sizga ochilgan bo'limlar turibdi.</span></div>
    );
    case '/projects': return <Home_ />;
    case '/servers': return <Servers />;
    case '/databases': return <Databases />;
    case '/domains': return <Domains />;
    case '/monitoring': return <Monitoring />;
    case '/logs': return <Logs />;
    case '/files': return <Files />;
    case '/terminal': return <Terminal />;
    case '/team': return <Team />;
    case '/settings': return <SettingsPage />;
    default: return <div className="empty"><b>Sahifa topilmadi</b><Link to="/">Bosh sahifaga</Link></div>;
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

/** The account button at the top of the sidebar: profile, theme, sign out. */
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
  const shown = (to: string, need: Need) => can(need) && !(pub && TAILNET_PAGES.includes(to));
  // a section shows when it or any of its pages is open to this admin; it leads to the first one that is
  const sections = STAFF_NAV
    .map(([top, subs]) => [top, subs.filter(([to, , , need]) => shown(to, need))] as const)
    .filter(([top, subs]) => shown(top[0], top[3]) || subs.length > 0)
    .map(([top, subs]) => [shown(top[0], top[3]) ? top : [subs[0][0], top[1], top[2], subs[0][3]] as StaffItem, subs] as const);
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
  const inSection = (top: StaffItem, subs: readonly StaffItem[]) => [top, ...subs].some(([to]) => to === here);
  const navBtn = ([to, label, Icon]: NavItem, sub = false) => (
    <button key={to} className={`nav-item${sub ? ' nav-sub' : ''}`} aria-current={here === to ? 'page' : undefined} onClick={() => navigate(to)}>
      <Icon size={sub ? 16 : 18} strokeWidth={1.8} /><span className="truncate">{label}</span>
      {to === '/monitoring' && unseen && <span className="badge-dot">{bad}</span>}
    </button>
  );
  const m = status.data?.metrics;
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!status.data) return;
    if (path === '/monitoring' || bad === 0) { if (seen !== warnKey) markSeen(warnKey); }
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
        <Link to="/" className="brand"><Logo size={38} /><b>ITC-<span>HOST</span></b></Link>
        <AccountMenu onLogout={onLogout} />
        <div className="side-scroll">
          {admin ? sections.map(([top, subs]) => (
            <div key={top[1]} className="nav-group">
              {navBtn([top[0], top[1], top[2]])}
              {subs.length > 0 && inSection(top, subs) && <div className="nav-subs">{subs.map(([to, l, I]) => navBtn([to, l, I], true))}</div>}
            </div>
          )) : DEV_NAV.map((n) => navBtn(n))}
        </div>
        <div className="side-pin">
          {mon && (
            <button className="srv-card" onClick={() => { markSeen(warnKey); navigate('/monitoring'); }}>
              <span className="srv-row"><span>Server</span>
                <span style={{ color: !status.data ? 'var(--dim)' : bad ? 'var(--warn-text)' : 'var(--ok-text)' }}>● {!status.data ? 'Tekshirilmoqda' : bad ? `${bad} ogohlantirish` : "Sog'lom"}</span></span>
              <span className="srv-row"><span className="dim">CPU</span><span className="mono">{m?.cpu != null ? `${m.cpu.toFixed(0)}%` : '—'}</span></span>
              <Bar pct={m?.cpu} />
              <span className="srv-row"><span className="dim">RAM</span><span className="mono">{m ? `${bytes(m.mem_used)} / ${bytes(m.mem_total)}` : '—'}</span></span>
              <Bar pct={m?.mem} />
            </button>
          )}
          {!admin && u.limits && (
            <button className="srv-card" onClick={() => navigate('/usage')}>
              <span className="srv-row"><span>Sizning ulushingiz</span></span>
              <span className="srv-row"><span className="dim">CPU</span><span className="mono">{u.limits.cpu_pct}%</span></span>
              <span className="srv-row"><span className="dim">RAM</span><span className="mono">{u.limits.mem_mb} MB</span></span>
              <span className="srv-row"><span className="dim">Disk</span><span className="mono">{u.limits.disk_gb} GB</span></span>
            </button>
          )}
          {admin ? <a className="nav-item nav-dim" href={GUIDE} target="_blank" rel="noopener noreferrer"><BookOpen size={18} strokeWidth={1.8} />Qo'llanma</a>
            : navBtn(['/guide', "Qo'llanma", BookOpen])}
        </div>
      </nav>
      <div className={`scrim ${open ? 'on' : ''}`} onClick={() => setOpen(false)} aria-hidden="true" />

      <div className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" onClick={() => setOpen((o) => !o)} aria-label="Menyu"><Menu size={20} /></button>
          <form className="search" role="search" onSubmit={(e) => {
            e.preventDefault();
            const q = String(new FormData(e.currentTarget).get('q') || '').trim().toLowerCase();
            const items: NavItem[] = admin ? sections.flatMap(([top, subs]) => [top, ...subs]).map(([to, l, I]) => [to, l, I] as NavItem) : DEV_NAV;
            const hit = q ? items.find(([, l]) => l.toLowerCase().includes(q)) : undefined;
            if (hit) navigate(hit[0]); else if (q) navigate(`/?q=${encodeURIComponent(q)}`);
          }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <label htmlFor="gq" className="sr-only">Qidirish</label>
            <input id="gq" ref={searchRef} name="q" placeholder="Loyiha, domen yoki deployni qidiring" autoComplete="off" />
            <kbd className="mono">Ctrl K</kbd>
          </form>
          <span className="grow" />
          {mon && <button className="btn tb-ico" aria-label="Bildirishnomalar" onClick={() => { markSeen(warnKey); navigate('/monitoring'); }}><Bell size={18} strokeWidth={1.8} />{unseen && <span className="dot-red" />}</button>}
          {(!admin || can('projects')) && <button className="btn btn-primary" onClick={() => navigate('/new')}><Plus size={16} strokeWidth={2.2} /><span className="tb-new">Yangi loyiha</span></button>}
        </header>
        <Suspense fallback={<PageFallback />}>
          <div className="content" key={path.startsWith('/projects/') ? path.split('/').slice(0, 3).join('/') : path}><PageBoundary>{pub && admin && TAILNET_PAGES.includes(path)
            ? <div className="empty"><b>Xavfsizlik uchun bu bo'lim faqat Tailscale orqali ochiladi</b><span>Terminal, fayllar va server loglari internetdagi domendan yopiq.</span></div>
            : route(path, admin, can)}</PageBoundary></div>
        </Suspense>
      </div>
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState<SessionInfo | null | undefined>(undefined);

  useEffect(() => {
    probeSession().then((s) => {
      if (s) {
        setCsrf(s.csrf);
        try { if (s.user.avatar) localStorage.setItem('itc_avatar', s.user.avatar); } catch { /* private mode */ }
      } else hideSplash();
      setSession(s);
    }).catch(() => { hideSplash(); setSession(null); });
    onSessionLost(() => setSession(null));
  }, []);

  if (session === undefined) return null; // the HTML loading screen is still showing
  if (!session) return <Login />;
  const logout = async () => {
    try { await post('/auth/logout'); } finally { setSession(null); history.replaceState(null, '', '/'); }
  };
  return <SessionCtx.Provider value={session}><Shell session={session} onLogout={logout} /></SessionCtx.Provider>;
}
