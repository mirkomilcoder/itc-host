import { createContext, lazy, Suspense, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  Activity, Bell, Database, FileText, Folder, FolderOpen, Globe, Home, LockKeyhole, LogOut, Menu, Server,
  Settings, SquareTerminal, Users, type LucideIcon,
} from 'lucide-react';
import { onSessionLost, post, probeSession, setCsrf, type SessionInfo, type Status } from './api';
import { useBusy, useData } from './data';
import { Link, Logo, navigate, Skel, usePath } from './ui';
import Login from './pages/Login';

const Home_ = lazy(() => import('./pages/Home'));
const Projects = lazy(() => import('./pages/Projects'));
const Project = lazy(() => import('./pages/Project'));
const Servers = lazy(() => import('./pages/Servers'));
const Databases = lazy(() => import('./pages/Databases'));
const Domains = lazy(() => import('./pages/Domains'));
const Ssl = lazy(() => import('./pages/Ssl'));
const Monitoring = lazy(() => import('./pages/Monitoring'));
const Logs = lazy(() => import('./pages/Logs'));
const Files = lazy(() => import('./pages/Files'));
const Terminal = lazy(() => import('./pages/Terminal'));
const Team = lazy(() => import('./pages/Team'));
const SettingsPage = lazy(() => import('./pages/Settings'));

export const SessionCtx = createContext<SessionInfo | null>(null);

/** Fade out the HTML loading screen (index.html) once the first real content is on screen. */
function hideSplash() {
  const el = document.getElementById('splash');
  if (!el || el.classList.contains('gone')) return;
  requestAnimationFrame(() => { el.classList.add('gone'); setTimeout(() => el.remove(), 400); });
}
export const useSession = () => useContext(SessionCtx)!;

const NAV: [string, string, LucideIcon][] = [
  ['/', 'Bosh sahifa', Home], ['/projects', 'Loyihalar', Folder], ['/servers', 'Serverlar', Server],
  ['/databases', "Ma'lumotlar bazalari", Database], ['/domains', 'Domenlar', Globe], ['/ssl', 'SSL Sertifikatlar', LockKeyhole],
  ['/monitoring', 'Monitoring', Activity], ['/logs', 'Loglar', FileText], ['/files', 'Fayllar', FolderOpen],
  ['/terminal', 'Terminal', SquareTerminal], ['/team', 'Jamoa', Users], ['/settings', 'Sozlamalar', Settings],
];

function route(path: string): ReactNode {
  if (path.startsWith('/projects/')) return <Project name={decodeURIComponent(path.slice(10))} />;
  switch (path) {
    case '/': return <Home_ />;
    case '/projects': return <Projects />;
    case '/servers': return <Servers />;
    case '/databases': return <Databases />;
    case '/domains': return <Domains />;
    case '/ssl': return <Ssl />;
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
  const status = useData<Status>('/api/v1/status', undefined, 15000);
  const bad = status.data?.checks.filter((c) => c.severity === 'warn' || c.severity === 'crit').length ?? 0;
  const active = path === '/' ? '/' : '/' + path.split('/')[1];
  const u = session.user;
  useEffect(() => setOpen(false), [path]);
  useEffect(() => { if (status.data || status.error) hideSplash(); }, [status.data, status.error]);

  return (
    <div className="shell">
      {busy && <div className="topline" aria-hidden="true" />}
      <nav className={`side ${open ? 'open' : ''}`} aria-label="Asosiy menyu">
        <Link to="/" className="brand"><Logo size={50} /><b>ITC-<span>HOST</span></b></Link>
        {NAV.map(([to, label, Icon]) => (
          <button key={to} className="nav-item" aria-current={active === to ? 'page' : undefined} onClick={() => navigate(to)}>
            <Icon size={20} strokeWidth={1.8} /><span className="truncate">{label}</span>
            {to === '/monitoring' && bad > 0 && <span className="badge-dot">{bad}</span>}
          </button>
        ))}
        <div className="side-status">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
            <span className="dot" style={{ background: bad ? 'var(--warn)' : 'var(--ok)', boxShadow: `0 0 8px ${bad ? 'var(--warn)' : 'var(--ok)'}` }} />Tizim holati
          </div>
          <div style={{ color: '#B5C7BD', fontSize: 12.5, marginTop: 4 }}>
            {status.data ? (bad ? `${bad} ta ogohlantirish` : 'Barcha tizimlar normal ishlamoqda') : 'Tekshirilmoqda…'}
          </div>
        </div>
        <div className="side-user">
          <span className="avatar">{u.avatar ? <img src={u.avatar} alt="" /> : u.login[0]?.toUpperCase()}</span>
          <span className="grow" style={{ display: 'flex', flexDirection: 'column' }}>
            <b className="truncate">{u.name}</b><span className="dim truncate" style={{ fontSize: 12 }}>@{u.login}</span>
          </span>
          <button className="icon-btn" style={{ width: 38, height: 38 }} onClick={onLogout} aria-label="Chiqish" title="Chiqish"><LogOut size={18} /></button>
        </div>
      </nav>

      <div className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" onClick={() => setOpen((o) => !o)} aria-label="Menyu"><Menu size={20} /></button>
          <form className="search" role="search" onSubmit={(e) => {
            e.preventDefault();
            const q = String(new FormData(e.currentTarget).get('q') || '').trim().toLowerCase();
            const hit = NAV.find(([, l]) => l.toLowerCase().includes(q));
            if (hit) navigate(hit[0]); else if (q) navigate(`/projects?q=${encodeURIComponent(q)}`);
          }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
            <label htmlFor="gq" className="sr-only">Qidiruv</label>
            <input id="gq" name="q" placeholder="Qidiruv… (loyiha, bo'lim)" autoComplete="off" />
          </form>
          <span className="grow" />
          <button className="icon-btn" aria-label="Hodisalar" onClick={() => navigate('/monitoring')}><Bell size={20} />{bad > 0 && <span className="dot-red" />}</button>
          <div className="user-pill">
            <span className="avatar">{u.avatar ? <img src={u.avatar} alt="" /> : u.login[0]?.toUpperCase()}</span>
            <span className="user-name truncate" style={{ maxWidth: 160 }}>{u.name}</span>
          </div>
        </header>
        <Suspense fallback={<PageFallback />}>
          <div className="content" key={path}>{route(path)}</div>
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
