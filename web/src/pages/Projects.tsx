import { useState } from 'react';
import { Boxes, FolderPlus, Layers, Plus, Search } from 'lucide-react';
import type { App, Group } from '../api';
import { useData } from '../data';
import { Empty, ErrorBox, Link, navigate, Skel, SkelRows } from '../ui';
import { useSession } from '../App';
import { appState, CreateProjectDialog, MoveDialog, ServiceTable } from './groups';

export { appState } from './groups';

const FILTERS: [string, string][] = [['all', 'Barchasi'], ['running', 'Ishlayapti'], ['stopped', "To'xtagan"], ['failed', 'Xato']];

const DOT: Record<string, string> = { running: 'var(--ok)', failed: 'var(--bad)', building: 'var(--accent)', stopped: 'var(--dim)' };

/** Railway-style project tile: overall state, a peek at its services, and where they live. */
function ProjectCard({ g, apps }: { g: Group; apps: App[] }) {
  const names = g.envs.flatMap((e) => e.apps);
  const mine = apps.filter((a) => names.includes(a.name));
  const live = mine.filter((a) => appState(a) === 'running').length;
  const bad = mine.filter((a) => appState(a) === 'failed').length;
  const [label, cls] = mine.length === 0 ? ["Bo'sh", 'chip-mute'] : bad ? [`${bad} xato`, 'chip-bad'] : live === mine.length ? ['Ishlayapti', 'chip-ok'] : [`${live}/${mine.length} ishlayapti`, 'chip-mute'];
  return (
    <button className="card proj-card" onClick={() => navigate(`/project/${g.id}`)}>
      <span className="proj-title"><Boxes size={18} strokeWidth={1.9} /><b className="truncate">{g.name}</b><span className={`chip ${cls} proj-pill`}>{label}</span></span>
      <span className="proj-svcs">
        {mine.slice(0, 3).map((a) => (
          <span key={a.name} className="proj-svc">
            <span className="dot" style={{ background: DOT[appState(a)] || 'var(--dim)' }} />
            <span className="truncate">{a.name}</span>
            {a.url && <span className="dim truncate proj-host">{a.url.replace(/^https?:\/\//, '')}</span>}
          </span>
        ))}
        {mine.length === 0 && <span className="dim">Hali servis qo'shilmagan</span>}
        {mine.length > 3 && <span className="dim">+{mine.length - 3} ta yana</span>}
      </span>
      <span className="proj-foot dim">
        <Layers size={14} />{g.envs.length === 1 ? g.envs[0].name : `${g.envs.length} ta muhit`}
        <span>·</span>{mine.length} ta servis
      </span>
    </button>
  );
}

export default function Projects() {
  const admin = useSession().user.role === 'admin';
  const apps = useData<{ apps: App[]; domain: string }>('/api/v1/apps', undefined, 20000);
  const groups = useData<{ projects: Group[] }>('/api/projects', undefined, 30000);
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState(() => new URLSearchParams(location.search).get('q')?.toLowerCase() || '');
  const [creating, setCreating] = useState(false);
  const [moving, setMoving] = useState<App | null>(null);

  // staff see only what they created here; everyone's is under Boshqaruv → Barcha loyihalar
  const all = (apps.data?.apps || []).filter((a) => a.mine !== false);
  const projects = groups.data?.projects || [];
  const grouped = new Set(projects.flatMap((g) => g.envs.flatMap((e) => e.apps)));
  const loose = all.filter((a) => !grouped.has(a.name));
  const list = loose.filter((a) => (filter === 'all' || appState(a) === filter) && (!q || a.name.includes(q)));
  const count = (f: string) => loose.filter((a) => f === 'all' || appState(a) === f).length;
  const reload = () => { apps.reload(); groups.reload(); };

  return (
    <>
      <div className="page-head">
        <div className="grow"><h1>Mening loyihalarim</h1><p>{admin
          ? <>Siz yaratgan loyiha va servislar. Boshqalarnikini <Link to="/admin/projects">Barcha loyihalar</Link> bo'limida ko'rasiz.</>
          : "Loyihalar servislarni muhitlar bo'yicha guruhlaydi — sayt, API, bot bir joyda."}</p></div>
        <button className="btn" onClick={() => setCreating(true)}><FolderPlus size={18} />Yangi loyiha</button>
        <button className="btn btn-primary" onClick={() => navigate('/new')}><Plus size={18} />Yangi servis</button>
      </div>

      <section className="sec">
        <h2 className="sec-title">Loyihalar</h2>
        {groups.error && <ErrorBox error={groups.error} onRetry={groups.reload} />}
        <div className="proj-grid">
          {!groups.data && !groups.error && [0, 1, 2].map((i) => <Skel key={i} h={132} r={16} />)}
          {projects.map((g) => <ProjectCard key={g.id} g={g} apps={all} />)}
          {groups.data && (
            <button className="proj-card proj-new" onClick={() => setCreating(true)}>
              <Plus size={22} color="var(--accent-2)" /><b>Yangi loyiha yaratish</b><span className="dim" style={{ fontSize: 13 }}>Servislarni muhitlarga ajrating</span>
            </button>
          )}
        </div>
      </section>

      <section className="sec">
        <h2 className="sec-title">Guruhlanmagan servislar</h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
          <div className="seg" role="group" aria-label="Holat bo'yicha filtr">
            {FILTERS.map(([k, l]) => <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l} <span style={{ opacity: 0.7 }} className="num">{apps.data ? `(${count(k)})` : ''}</span></button>)}
          </div>
        </div>
        <label className="search-box">
          <Search size={18} aria-hidden="true" />
          <span className="sr-only">Servislarni qidirish</span>
          <input placeholder="Servislarni qidirish" value={q} onChange={(e) => setQ(e.target.value.toLowerCase())} />
        </label>
        {apps.error && <ErrorBox error={apps.error} onRetry={apps.reload} />}
        <div className="card">
          {!apps.data && !apps.error ? <SkelRows n={3} />
            : list.length ? <ServiceTable apps={list} onMove={groups.data ? setMoving : undefined} />
            : all.length === 0
              ? <Empty icon={Layers} title="Hali servis yo'q"><span>GitHub'dagi repozitoriyni bir necha bosishda ishga tushiring.</span><button className="btn btn-primary btn-sm" onClick={() => navigate('/new')}><Plus size={16} />Birinchi servisni yaratish</button></Empty>
              : <Empty title={loose.length ? "Bu filtr bo'yicha servis yo'q" : 'Barcha servislar loyihalarga joylangan'} />}
        </div>
      </section>

      {creating && <CreateProjectDialog onClose={() => setCreating(false)} onCreated={(g) => { setCreating(false); groups.reload(); navigate(`/project/${g.id}`); }} />}
      {moving && <MoveDialog app={moving.name} groups={projects} current={null} onClose={() => setMoving(null)} onMoved={() => { setMoving(null); reload(); }} />}
    </>
  );
}
