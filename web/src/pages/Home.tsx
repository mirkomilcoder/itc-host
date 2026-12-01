import { useState } from 'react';
import { BarChart3, BookOpen, Box, Database, FolderOpen, Globe, History as HistoryIcon, LockKeyhole, Plus, Rocket, Server, SquareTerminal, Zap } from 'lucide-react';
import type { App, Database as Db, GEvent, History, Status } from '../api';
import { useSession } from '../App';
import { ago, useData } from '../data';
import { Card, Empty, Link, navigate, Skel, SkelRows, Sparkline, StateChip } from '../ui';
import NewProject from './NewProject';
import LiveChart from './LiveChart';

function HeroArt() {
  return (
    <svg viewBox="0 0 520 230" style={{ flex: '1 1 340px', maxWidth: 540, height: 'auto' }} aria-hidden="true">
      <defs>
        <linearGradient id="h-scr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="var(--sel)" /><stop offset="1" stopColor="var(--card-2)" /></linearGradient>
        <linearGradient id="h-cld" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--accent-text)" /><stop offset="1" stopColor="var(--accent)" /></linearGradient>
      </defs>
      <g transform="rotate(-6 300 110)">
        <rect x="150" y="20" width="300" height="180" rx="14" fill="var(--inset)" stroke="var(--line-2)" strokeWidth="2" />
        <rect x="162" y="32" width="276" height="156" rx="8" fill="url(#h-scr)" />
        {[0, 1, 2].map((i) => <circle key={i} cx={176 + i * 10} cy="44" r="3" fill="var(--accent)" opacity={1 - i * 0.3} />)}
        {[50, 40, 46, 36, 44].map((w, i) => <rect key={i} x="176" y={62 + i * 14} width={w} height="5" rx="2" fill="var(--line-2)" />)}
        <path d="M286 150a26 26 0 01-2.5-51.8A36 36 0 01352 92a29 29 0 0130 28.5A20 20 0 01378 150z" fill="url(#h-cld)" />
        <path d="M330 140v-26M318 124l12-12 12 12" stroke="var(--accent-soft)" strokeWidth="6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="280" y="200" width="40" height="14" fill="var(--line)" /><rect x="250" y="212" width="100" height="6" rx="3" fill="var(--line)" />
      </g>
      <rect x="70" y="30" width="54" height="54" rx="12" fill="var(--card)" stroke="var(--line-2)" /><path d="M100 42l-12 16h9l-2 12 12-16h-9z" fill="var(--accent)" />
      <rect x="60" y="120" width="64" height="64" rx="14" fill="var(--card)" stroke="var(--line-2)" />
      {[0, 1, 2].map((i) => <rect key={i} x="74" y={134 + i * 13} width="36" height="9" rx="3" fill={['var(--accent)', 'var(--accent-hover)', 'var(--accent)'][i]} />)}
      <rect x="450" y="40" width="60" height="56" rx="12" fill="var(--card)" stroke="var(--line-2)" />
      <path d="M470 60l-8 8 8 8M490 60l8 8-8 8M484 56l-8 24" stroke="var(--accent-text)" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function Home() {
  const { user } = useSession();
  const [creating, setCreating] = useState(false);
  const status = useData<Status>('/api/v1/status', undefined, 15000);
  const hist = useData<History>('/api/v1/history', { range: '24h', metrics: 'cpu,mem' }, 60000);
  const apps = useData<{ apps: App[]; domain: string }>('/api/v1/apps', undefined, 30000);
  const dbs = useData<{ databases: Db[] }>('/api/v1/databases', undefined, 60000);
  const events = useData<{ events: GEvent[] }>('/api/v1/events', { limit: 6 }, 30000);
  const s = status.data;
  const cpuVals = (hist.data?.series.cpu || []).map((p) => p[1]);
  const memVals = (hist.data?.series.mem || []).map((p) => p[1]);
  const appList = apps.data?.apps || [];
  const domains = appList.filter((a) => a.url).length;
  const first = user.name.split(' ')[0] || user.login;

  const stats = [
    { label: 'Loyihalar', value: apps.data ? appList.length : null, icon: Box, to: '/projects', spark: cpuVals },
    { label: 'Serverlar', value: s ? 1 : null, icon: Server, to: '/servers', spark: memVals },
    { label: "Ma'lumotlar bazalari", value: dbs.data ? dbs.data.databases.length : null, icon: Database, to: '/databases', spark: memVals.slice().reverse() },
    { label: 'Domenlar', value: apps.data ? domains : null, icon: Globe, to: '/domains', spark: cpuVals.slice().reverse() },
  ];
  const quick = [
    { label: 'Loyiha yaratish', icon: Plus, go: () => setCreating(true) },
    { label: 'Terminal', icon: SquareTerminal, go: () => navigate('/terminal') },
    { label: 'Domen ulash', icon: Globe, go: () => navigate('/domains') },
    { label: 'SSL holati', icon: LockKeyhole, go: () => navigate('/ssl') },
    { label: 'Monitoring', icon: BarChart3, go: () => navigate('/monitoring') },
    { label: 'Fayllar', icon: FolderOpen, go: () => navigate('/files') },
  ];

  return (
    <>
      <section style={{ border: '1px solid var(--line)', borderRadius: 22, background: 'linear-gradient(105deg, var(--card) 0%, var(--card) 55%, var(--accent-soft) 100%)', padding: 30, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 24, overflow: 'hidden' }}>
        <div style={{ flex: '1 1 360px', display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
          <span style={{ fontSize: 21, fontWeight: 600 }}>Assalomu alaykum,</span>
          <span className="truncate" style={{ fontSize: 44, fontWeight: 800, letterSpacing: '-0.02em', lineHeight: 1.1 }}>{first}!</span>
          <span style={{ fontSize: 16.5, fontWeight: 600 }}>ITC-HOST paneliga xush kelibsiz.</span>
          <span className="muted" style={{ fontSize: 14.5, maxWidth: 440 }}>Loyihalaringizni boshqaring, serverlaringizni kuzating va orzularingizni onlayn qiling!</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 8 }}>
            <button className="btn btn-primary" style={{ borderRadius: 999, height: 46, padding: '0 20px' }} onClick={() => setCreating(true)}><Plus size={18} />Yangi loyiha yaratish</button>
            <a className="btn" style={{ borderRadius: 999, height: 46, padding: '0 20px' }} href="https://github.com/mirkomilcoder/itc-host#readme" target="_blank" rel="noopener noreferrer"><BookOpen size={18} />Hujjatlar</a>
          </div>
        </div>
        <HeroArt />
      </section>

      <div className="grid g4">
        {stats.map((st) => (
          <button key={st.label} className="card stat" onClick={() => navigate(st.to)}>
            <span className="stat-icon"><st.icon size={26} strokeWidth={1.8} /></span>
            <span className="grow">
              <span className="muted">{st.label}</span>
              <span style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 2 }}>
                {st.value == null ? <Skel w={40} h={28} /> : <span className="stat-value num">{st.value}</span>}
              </span>
            </span>
            <Sparkline values={st.spark.slice(-24)} />
          </button>
        ))}
      </div>

      <div className="split">
        <Card className="wide" title="So'nggi loyihalar" icon={Rocket} action={<Link to="/projects" className="btn btn-ghost btn-sm">Barchasini ko'rish →</Link>}>
          {!apps.data ? <SkelRows n={3} h={52} /> : appList.length === 0 ? (
            <Empty icon={Rocket} title="Hali loyiha yo'q"><button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}><Plus size={16} />Birinchi loyihani yaratish</button></Empty>
          ) : (
            <div className="scroll-x">
              {appList.slice(0, 5).map((a) => (
                <button key={a.name} onClick={() => navigate(`/projects/${a.name}`)} className="row-line" style={{ display: 'grid', gridTemplateColumns: '46px minmax(180px, 2fr) 130px 90px 100px', gap: 14, alignItems: 'center', padding: '12px 20px', width: '100%', minWidth: 600, border: 0, borderTop: '1px solid var(--line)', background: 'transparent', color: 'var(--text)', textAlign: 'left' }}>
                  <span className="stat-icon" style={{ width: 42, height: 42, borderRadius: 12, fontWeight: 700 }}>{a.name.slice(0, 2)}</span>
                  <span style={{ minWidth: 0 }}><b className="truncate" style={{ display: 'block' }}>{a.name}</b><span className="dim truncate" style={{ display: 'block', fontSize: 12.5 }}>{a.url || a.repo.replace('https://github.com/', '')}</span></span>
                  <span><StateChip state={a.last_deploy?.state === 'running' ? 'building' : a.stats ? 'running' : a.last_deploy?.state || 'stopped'} /></span>
                  <span><span className="dim" style={{ fontSize: 12 }}>CPU</span><br /><b className="num">{a.stats?.cpu || '—'}</b></span>
                  <span><span className="dim" style={{ fontSize: 12 }}>RAM</span><br /><b className="num">{a.stats?.mem?.split('/')[0]?.trim() || '—'}</b></span>
                </button>
              ))}
            </div>
          )}
        </Card>

        <Card className="narrow" title="Tezkor amallar" icon={Zap} pad>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
            {quick.map((q) => (
              <button key={q.label} onClick={q.go} style={{ minHeight: 92, borderRadius: 14, border: '1px solid var(--line)', background: 'var(--card-2)', color: 'var(--text)', fontWeight: 500, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, padding: 8, textAlign: 'center' }}>
                <q.icon size={24} color="var(--accent)" strokeWidth={1.9} /><span style={{ fontSize: 13.5, lineHeight: 1.3 }}>{q.label}</span>
              </button>
            ))}
          </div>
        </Card>
      </div>

      <LiveChart />

      <div className="split">
        <Card className="wide" title="Oxirgi faoliyat" icon={HistoryIcon} action={<Link to="/logs" className="btn btn-ghost btn-sm">Barchasi →</Link>}>
          {!events.data ? <SkelRows n={4} h={30} /> : events.data.events.length === 0 ? <Empty title="Hozircha hodisa yo'q" /> : (
            <ul style={{ listStyle: 'none', margin: 0, padding: '0 20px 14px' }}>
              {events.data.events.map((e) => (
                <li key={e.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '9px 0' }}>
                  <span className="dot" style={{ background: e.severity === 'crit' ? 'var(--bad)' : e.severity === 'warn' ? 'var(--warn)' : e.kind === 'action' ? 'var(--accent-2)' : 'var(--ok)' }} />
                  <span className="grow truncate">{e.title}</span>
                  <span className="dim" style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>{ago(e.ts)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {creating && <NewProject onClose={() => setCreating(false)} onCreated={(n) => { setCreating(false); apps.reload(); navigate(`/projects/${n}`); }} />}
    </>
  );
}
