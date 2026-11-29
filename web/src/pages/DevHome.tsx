import { useState } from 'react';
import { AlertTriangle, Box, Cpu, HardDrive, MemoryStick, Plus, Rocket, ShieldCheck, SquareTerminal } from 'lucide-react';
import type { App, Usage } from '../api';
import { useSession } from '../App';
import { ago, bytes, useData } from '../data';
import { Card, Empty, navigate, Skel, SkelRows, StateChip } from '../ui';
import NewProject from './NewProject';
import { appState } from './Projects';

const ROLE: Record<string, string> = { owner: 'Egasi', deploy: 'Deploy', view: "Ko'rish" };

/** The developer's own dashboard: their share of the server, their projects, their shell. */
export default function DevHome() {
  const { user } = useSession();
  const [creating, setCreating] = useState(false);
  const usage = useData<Usage>('/api/me/usage', undefined, 60000);
  const apps = useData<{ apps: App[] }>('/api/v1/apps', undefined, 20000);
  const lim = user.limits;
  const u = usage.data;
  const diskPct = u && u.used != null && u.limit ? Math.min(100, (u.used / u.limit) * 100) : null;
  const list = apps.data?.apps || [];
  const first = user.name.split(' ')[0] || user.login;
  const canCreate = !u || u.projects_owned < u.projects_max;

  const tiles = [
    { icon: Cpu, label: 'CPU ulushi', value: lim ? `${lim.cpu_pct}%` : '—', sub: lim ? `${(lim.cpu_pct / 100).toFixed(1)} yadro` : '' },
    { icon: MemoryStick, label: 'RAM', value: lim ? `${lim.mem_mb >= 1024 ? `${(lim.mem_mb / 1024).toFixed(lim.mem_mb % 1024 ? 1 : 0)} GB` : `${lim.mem_mb} MB`}` : '—', sub: 'terminal va loyihalar uchun' },
    { icon: Box, label: 'Loyihalar', value: u ? `${u.projects_owned} / ${u.projects_max}` : '—', sub: `${list.length} ta ko'rinadi` },
  ];

  return (
    <>
      <section className="hero">
        <span className="avatar" style={{ width: 76, height: 76, fontSize: 28 }}>{user.avatar ? <img src={user.avatar} alt="" /> : user.login[0].toUpperCase()}</span>
        <div style={{ flex: '1 1 260px', minWidth: 0 }}>
          <div className="muted" style={{ fontSize: 17 }}>Xush kelibsiz,</div>
          <h1 className="truncate" style={{ fontSize: 'clamp(28px, 6vw, 40px)', fontWeight: 800, letterSpacing: '-0.02em' }}>{first}!</h1>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
            <span className="chip chip-info">Dasturchi</span><span className="chip chip-mute">@{user.login}</span>
          </div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <button className="btn btn-primary" disabled={!canCreate} onClick={() => setCreating(true)}><Plus size={18} />Yangi loyiha</button>
          <button className="btn" onClick={() => navigate('/terminal')}><SquareTerminal size={18} />Terminal</button>
        </div>
      </section>

      <div className="grid g4">
        {tiles.map((t) => (
          <div key={t.label} className="card stat">
            <span className="stat-icon"><t.icon size={26} strokeWidth={1.8} /></span>
            <span className="grow"><span className="muted">{t.label}</span><span className="stat-value num" style={{ display: 'block' }}>{t.value}</span><span className="dim" style={{ fontSize: 13 }}>{t.sub}</span></span>
          </div>
        ))}
        <div className="card stat" style={{ alignItems: 'stretch', flexDirection: 'column', gap: 10 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span className="stat-icon"><HardDrive size={26} strokeWidth={1.8} /></span>
            <span className="grow"><span className="muted">Disk</span><span className="stat-value num" style={{ display: 'block', fontSize: 24 }}>
              {!u ? <Skel w={90} h={26} /> : u.used == null ? `${lim?.disk_gb ?? '—'} GB` : `${bytes(u.used)} / ${lim?.disk_gb} GB`}
            </span></span>
          </span>
          {diskPct != null && <div className="meter" aria-label={`Disk ${diskPct.toFixed(0)}%`}><i style={{ width: `${diskPct}%`, background: diskPct >= 90 ? 'var(--bad)' : diskPct >= 75 ? 'var(--warn)' : undefined }} /></div>}
        </div>
      </div>

      {diskPct != null && diskPct >= 80 && (
        <div className="notice notice-warn" role="alert"><AlertTriangle size={20} style={{ flex: 'none' }} />
          <span><b>Joyingiz tugab bormoqda</b> — {diskPct.toFixed(0)}% band. Keraksiz fayllarni o'chiring yoki server egasidan qo'shimcha joy so'rang.</span></div>
      )}
      {u && !u.ready && <div className="notice notice-warn">Shaxsiy muhitingiz (terminal) hali yoqilmagan — server egasi panelni yangilagach ishlaydi.</div>}

      <div className="split">
        <Card className="wide" title="Mening loyihalarim" icon={Rocket} action={<button className="btn btn-ghost btn-sm" onClick={() => navigate('/projects')}>Barchasi →</button>}>
          {!apps.data ? <SkelRows n={3} h={56} /> : list.length === 0 ? (
            <Empty icon={Rocket} title="Hali loyiha yo'q">
              <span>GitHub repozitoriyingizni ulang — ITC-HOST turini o'zi aniqlaydi va saytni ishga tushiradi.</span>
              <button className="btn btn-primary btn-sm" disabled={!canCreate} onClick={() => setCreating(true)}><Plus size={16} />Birinchi loyiha</button>
            </Empty>
          ) : list.map((a) => (
            <button key={a.name} onClick={() => navigate(`/projects/${a.name}`)} className="row-line list-btn">
              <span className="stat-icon" style={{ width: 44, height: 44, fontWeight: 700 }}>{a.name.slice(0, 2)}</span>
              <span className="grow" style={{ minWidth: 0 }}><b className="truncate" style={{ display: 'block' }}>{a.name}</b>
                <span className="dim truncate" style={{ display: 'block', fontSize: 13 }}>{a.url || a.repo.replace('https://github.com/', '')} · {a.last_deploy ? ago(a.last_deploy.started) : 'deploy qilinmagan'}</span></span>
              <span className="chip chip-mute">{ROLE[a.my_role || 'view']}</span>
              <StateChip state={appState(a)} />
            </button>
          ))}
        </Card>
        <Card className="narrow" title="Sizning muhitingiz" icon={ShieldCheck} pad>
          <ul className="checks">
            <li>Alohida Linux foydalanuvchi va shaxsiy papka — boshqalar ko'ra olmaydi</li>
            <li>CPU va RAM ulushingiz kafolatlangan, boshqalar sizni sekinlashtira olmaydi</li>
            <li>O'z loyihalaringizda hamma narsa: deploy, .env, sozlamalar, o'chirish</li>
            <li>Server egasi ulashgan loyihalar ham shu yerda ko'rinadi</li>
          </ul>
        </Card>
      </div>
      {creating && <NewProject onClose={() => setCreating(false)} onCreated={(n) => { setCreating(false); apps.reload(); usage.reload(); navigate(`/projects/${n}`); }} />}
    </>
  );
}
