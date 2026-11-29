import { useState } from 'react';
import { ExternalLink, Folder, GitBranch, Plus } from 'lucide-react';
import type { App } from '../api';
import { ago, useData } from '../data';
import { Empty, ErrorBox, navigate, PageHead, Skel, StateChip } from '../ui';
import { useSession } from '../App';
import NewProject from './NewProject';

export function appState(a: App): string {
  if (a.last_deploy?.state === 'running') return 'building';
  if (a.stats) return 'running';
  if (a.last_deploy?.state === 'failed' || a.last_deploy?.state === 'error') return 'failed';
  return 'stopped';
}

const FILTERS: [string, string][] = [['all', 'Barchasi'], ['running', 'Ishlayapti'], ['stopped', "To'xtagan"], ['failed', 'Xato']];

export default function Projects() {
  const admin = useSession().user.role === 'admin';
  const apps = useData<{ apps: App[]; domain: string }>('/api/v1/apps', undefined, 20000);
  const [filter, setFilter] = useState('all');
  const [creating, setCreating] = useState(false);
  const q = new URLSearchParams(location.search).get('q')?.toLowerCase() || '';
  const list = (apps.data?.apps || []).filter((a) => (filter === 'all' || appState(a) === filter) && (!q || a.name.includes(q)));
  const count = (f: string) => (apps.data?.apps || []).filter((a) => f === 'all' || appState(a) === f).length;

  return (
    <>
      <PageHead icon={Folder} title={admin ? 'Loyihalar' : 'Mening loyihalarim'} sub={admin ? "Saytlar va API'lar — GitHub'dan avtomatik deploy" : "O'zingiz yaratgan va sizga ulashilgan loyihalar"}>
        <button className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={18} />Yangi loyiha</button>
      </PageHead>
      {!admin && apps.data && apps.data.apps.length === 0 && <Empty icon={Folder} title="Hali loyiha yo'q"><button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}><Plus size={16} />Birinchi loyihani yaratish</button></Empty>}
      <div className="seg" role="group" aria-label="Holat bo'yicha filtr" style={{ alignSelf: 'flex-start' }}>
        {FILTERS.map(([k, l]) => <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l} <span style={{ opacity: 0.7 }} className="num">{apps.data ? count(k) : ''}</span></button>)}
      </div>
      {apps.error && <ErrorBox error={apps.error} onRetry={apps.reload} />}
      <div className="grid g3">
        {!apps.data && !apps.error && [0, 1, 2].map((i) => <Skel key={i} h={210} r={16} />)}
        {list.map((a) => (
          <article key={a.name} className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <span className="stat-icon" style={{ width: 46, height: 46, fontWeight: 700, fontSize: 16 }}>{a.name.slice(0, 2)}</span>
              <div className="grow">
                <h3 className="truncate" style={{ fontSize: 16 }}>{a.name}</h3>
                {a.url ? <a className="truncate" style={{ display: 'block', fontSize: 13 }} href={a.url} target="_blank" rel="noopener noreferrer">{a.url.replace(/^https?:\/\//, '')}</a>
                  : <span className="dim" style={{ fontSize: 13 }}>Domen yo'q (bot yoki ichki servis)</span>}
              </div>
              <StateChip state={appState(a)} />
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <span className="chip chip-mute">{a.current?.type || a.type || 'auto'}</span>
              <span className="chip chip-mute"><GitBranch size={13} />{a.branch}</span>
              {a.my_role && <span className="chip chip-info">{{ owner: 'Egasi', deploy: 'Deploy huquqi', view: "Faqat ko'rish" }[a.my_role]}</span>}
              {a.stats?.cpu && <span className="chip chip-mute num">CPU {a.stats.cpu}</span>}
              {a.stats?.mem && <span className="chip chip-mute num">RAM {a.stats.mem.split('/')[0].trim()}</span>}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--muted)', fontSize: 13, marginTop: 'auto' }}>
              <span className="grow truncate">{a.last_deploy ? `Deploy: ${ago(a.last_deploy.started)}` : 'Hali deploy qilinmagan'}</span>
              {a.url && <a className="btn btn-sm" href={a.url} target="_blank" rel="noopener noreferrer" aria-label={`${a.name} saytini ochish`}><ExternalLink size={15} /></a>}
              <button className="btn btn-sm" onClick={() => navigate(`/projects/${a.name}`)}>Ochish →</button>
            </div>
          </article>
        ))}
        {apps.data && (admin || list.length > 0) && (
          <button onClick={() => setCreating(true)} style={{ minHeight: 210, border: '2px dashed #362C60', borderRadius: 16, background: 'transparent', color: 'var(--muted)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <Plus size={30} color="#8B5CF6" /><b style={{ color: 'var(--text)' }}>Yangi loyiha</b><span style={{ fontSize: 13 }}>GitHub repozitoriydan</span>
          </button>
        )}
      </div>
      {apps.data && list.length === 0 && filter !== 'all' && <Empty title="Bu holatda loyiha yo'q" />}
      {creating && <NewProject onClose={() => setCreating(false)} onCreated={(n) => { setCreating(false); apps.reload(); navigate(`/projects/${n}`); }} />}
    </>
  );
}
