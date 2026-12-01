import { createContext, lazy, Suspense, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  Activity, Bell, BookOpen, Bot, Cpu, Database, FileText, Folder, FolderKanban, FolderOpen, Globe, Home, LogOut, Menu, MonitorSmartphone,
  Moon, Rocket, ScrollText, Server, Settings, ShieldCheck, SquareTerminal, Sun, UserCog, type LucideIcon,
} from 'lucide-react';
import { onSessionLost, post, probeSession, setCsrf, type Perm, type SessionInfo, type Status } from './api';
import { useBusy, useData } from './data';
import { startPresence, stopPresence } from './presence';
import { Link, Logo, navigate, PageBoundary, setThemePref, Skel, usePath, useTheme } from './ui';
import Login from './pages/Login';

const Home_ = lazy(() => import('./pages/Home'));
const Projects = lazy(() => import('./pages/Projects'));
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
const DevHome = lazy(() => import('./pages/DevHome'));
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
  requestAnimationFrame(() => { el.classList.add('gone'); setTimeout(() => el.remove(), 400); });
}
export const useSession = () => useContext(SessionCtx)!;

type NavItem = [string, string, LucideIcon];
/** What a staff page needs: a permission, or 'super' = owner and super admins only. */
type Need = Perm | 'super' | null;
type StaffItem = [string, string, LucideIcon, Need];
const STAFF_NAV: [string | null, StaffItem[]][] = [
  [null, [['/', 'Bosh sahifa', Home, null]]],
  ['Ishlar', [
    ['/projects', 'Loyihalar', Folder, 'projects'], ['/databases', "Ma'lumotlar bazalari", Database, 'projects'],
    ['/domains', 'Domenlar va SSL', Globe, 'domains'],
  ]],
  ['Server', [
    ['/monitoring', 'Monitoring', Activity, 'monitoring'], ['/servers', 'Serverlar', Server, 'monitoring'],
    ['/logs', 'Loglar', FileText, 'monitoring'], ['/files', 'Fayllar', FolderOpen, 'files'], ['/terminal', 'Terminal', SquareTerminal, 'terminal'],
  ]],
  ['Boshqaruv', [
    ['/admin/admins', 'Adminlar', ShieldCheck, 'super'], ['/admin/projects', 'Barcha loyihalar', FolderKanban, 'super'],
    ['/admin/users', 'Dasturchilar', UserCog, 'developers'],
    ['/admin/audit', 'Faoliyat jurnali', ScrollText, 'audit'], ['/team', 'Sessiyalar', MonitorSmartphone, 'sessions'],
    ['/admin/bot', 'Telegram bot', Bot, 'bot'], ['/settings', 'Sozlamalar', Settings, 'super'],
  ]],
];
const STAFF_ITEMS = STAFF_NAV.flatMap(([, items]) => items);
const TAILNET_PAGES = ['/files', '/logs', '/terminal'];
export const roleName = (u: { owner?: boolean; level?: string; role: string }) =>
  u.owner ? 'Server egasi' : u.level === 'super' ? 'Super admin' : u.role === 'admin' ? 'Admin' : 'Dasturchi';
/** Pages that are not menu items but belong to one. */
const EXTRA_NEEDS: [string, Need][] = [['/projects/', 'projects'], ['/project/', 'projects'], ['/new', 'projects'], ['/new/', 'projects']];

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
  ['/', 'Bosh sahifa', Home], ['/projects', 'Loyihalarim', Folder], ['/deploys', 'Deploylar', Rocket], ['/logs', 'Loglar', FileText],
  ['/usage', 'Resurslar', Cpu], ['/terminal', 'Terminal', SquareTerminal], ['/guide', "Qo'llanma", BookOpen],
];

const NO_ACCESS = <div className="empty"><b>Bu bo'limga ruxsatingiz yo'q</b><span>Kerak bo'lsa super admindan huquq so'rang.</span><Link to="/">Bosh sahifaga</Link></div>;

function route(path: string, admin: boolean, can: (need: Need) => boolean): ReactNode {
  if (path === '/profile') return <Profile />;
  if (admin && !can(needOf(path)) && path !== '/') return NO_ACCESS;
  if (path.startsWith('/projects/')) return <Project path={path.slice(10)} />;
  if (path.startsWith('/project/')) return <ProjectGroup id={path.slice(9).replace(/\D/g, '')} />;
  if (path === '/new' || path.startsWith('/new/')) return <NewService kind={path.slice(5)} />;
  if (!admin) {
    switch (path) {
      case '/': return <DevHome />;
      case '/projects': return <Projects />;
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
    case '/': return can('monitoring') ? <Home_ /> : can('projects') ? <Projects /> : (
      <div className="empty"><b>Xush kelibsiz!</b><span>Chap menyuda sizga ochilgan bo'limlar turibdi.</span></div>
    );
    case '/projects': return <Projects />;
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

function Shell({ session, onLogout }: { session: SessionInfo; onLogout: () => void }) {
  const path = usePath();
  const busy = useBusy();
  const [open, setOpen] = useState(false);
  const u = session.user;
  const admin = u.role === 'admin';
  const pub = !!u.site?.public;
  const can = useCan();
  const [, theme] = useTheme();
  // public (Cloudflare) domains: server tools stay on Tailscale only
  const groups = STAFF_NAV
    .map(([title, items]) => [title, items.filter(([to, , , need]) => can(need) && !(pub && TAILNET_PAGES.includes(to)))] as const)
    .filter(([, items]) => items.length > 0);
  const status = useData<Status>(admin ? '/api/v1/status' : null, undefined, 15000);
  const warns = status.data?.checks.filter((c) => c.severity === 'warn' || c.severity === 'crit') ?? [];
  const bad = warns.length;
  // the red dot means "something new": opening Hodisalar marks today's warnings as seen; a new or worse one brings it back
  const warnKey = warns.map((c) => `${c.id}:${c.severity}`).sort().join(',');
  const [seen, setSeen] = useState(() => { try { return localStorage.getItem('itc_seen_alerts') || ''; } catch { return ''; } });
  const markSeen = (k: string) => { setSeen(k); try { localStorage.setItem('itc_seen_alerts', k); } catch { /* private mode */ } };
  const unseen = bad > 0 && warnKey !== seen;
  // a project, a service and the new-service flow all live under "Loyihalar"
  const active = path === '/' ? '/' : path.startsWith('/admin/') ? path : /^\/(project|new)(\/|$)/.test(path) ? '/projects' : '/' + path.split('/')[1];
  const navBtn = ([to, label, Icon]: NavItem) => (
    <button key={to} className="nav-item" aria-current={active === to ? 'page' : undefined} onClick={() => navigate(to)}>
      <Icon size={22} strokeWidth={1.9} /><span className="truncate">{label}</span>
      {to === '/monitoring' && unseen && <span className="badge-dot">{bad}</span>}
    </button>
  );
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!status.data) return;
    if (path === '/monitoring' || bad === 0) { if (seen !== warnKey) markSeen(warnKey); }
  }, [path, warnKey, bad, seen, status.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { startPresence(); return stopPresence; }, []);
  useEffect(() => { if (!admin || status.data || status.error) hideSplash(); }, [admin, status.data, status.error]);

  return (
    <div className="shell">
      {busy && <div className="topline" aria-hidden="true" />}
      <nav className={`side ${open ? 'open' : ''}`} aria-label="Asosiy menyu">
        <Link to="/" className="brand"><Logo size={38} /><b>ITC-<span>HOST</span></b></Link>
        <div className="side-scroll">
          {admin ? groups.map(([title, items]) => (
            <div key={title || 'top'} className="nav-group">
              {title && <div className="nav-sec">{title}</div>}
              {items.map(([to, label, Icon]) => navBtn([to, label, Icon]))}
            </div>
          )) : DEV_NAV.map(navBtn)}
          {!admin && u.limits && (
            <button className="side-status" style={{ textAlign: 'left', color: 'inherit', width: '100%' }} onClick={() => navigate('/usage')}>
              <b style={{ fontSize: 13 }}>Sizning ulushingiz</b>
              <div style={{ color: 'var(--muted)', fontSize: 12.5, marginTop: 4 }}>CPU {u.limits.cpu_pct}% · RAM {u.limits.mem_mb} MB · Disk {u.limits.disk_gb} GB</div>
            </button>
          )}
          {admin && <div className="side-status">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
              <span className="dot" style={{ background: bad ? 'var(--warn)' : 'var(--ok)', boxShadow: `0 0 8px ${bad ? 'var(--warn)' : 'var(--ok)'}` }} />Tizim holati
            </div>
            <div style={{ color: 'var(--muted)', fontSize: 12.5, marginTop: 4 }}>
              {status.data ? (bad ? `${bad} ta ogohlantirish` : 'Barcha tizimlar normal ishlamoqda') : 'Tekshirilmoqda…'}
            </div>
          </div>}
        </div>
        <div className="side-pin">
          <div className="side-user">
            <button className="avatar" style={{ border: 0, padding: 0, color: 'inherit' }} onClick={() => navigate('/profile')} aria-label="Profil">{u.avatar ? <img src={u.avatar} alt="" /> : u.login[0]?.toUpperCase()}</button>
            <span className="grow" style={{ display: 'flex', flexDirection: 'column' }}>
              <b className="truncate">{u.name}</b><span className="dim truncate" style={{ fontSize: 12 }}>@{u.login} · {roleName(u)}</span>
            </span>
            <button className="icon-btn" style={{ width: 38, height: 38 }} onClick={onLogout} aria-label="Chiqish" title="Chiqish"><LogOut size={18} /></button>
          </div>
        </div>
      </nav>
      <div className={`scrim ${open ? 'on' : ''}`} onClick={() => setOpen(false)} aria-hidden="true" />

      <div className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" onClick={() => setOpen((o) => !o)} aria-label="Menyu"><Menu size={20} /></button>
          <form className="search" role="search" onSubmit={(e) => {
            e.preventDefault();
            const q = String(new FormData(e.currentTarget).get('q') || '').trim().toLowerCase();
            const hit = (admin ? groups.flatMap(([, items]) => items) : DEV_NAV).find(([, l]) => l.toLowerCase().includes(q));
            if (hit) navigate(hit[0]); else if (q) navigate(`/projects?q=${encodeURIComponent(q)}`);
          }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
            <label htmlFor="gq" className="sr-only">Qidiruv</label>
            <input id="gq" name="q" placeholder="Qidiruv… (loyiha, bo'lim)" autoComplete="off" />
          </form>
          <span className="grow" />
          <button className="icon-btn" aria-label={theme === 'dark' ? "Yorug' rejim" : "Qorong'i rejim"} title={theme === 'dark' ? "Yorug' rejim" : "Qorong'i rejim"}
            onClick={() => setThemePref(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>
          {admin && can('monitoring') && <button className="icon-btn" aria-label="Hodisalar" onClick={() => { markSeen(warnKey); navigate('/monitoring'); }}><Bell size={18} />{unseen && <span className="dot-red" />}</button>}
          <button className="user-pill" onClick={() => navigate('/profile')} aria-label="Profil">
            <span className="avatar">{u.avatar ? <img src={u.avatar} alt="" /> : u.login[0]?.toUpperCase()}</span>
            <span className="user-name truncate" style={{ maxWidth: 160 }}>{u.name}</span>
          </button>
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
