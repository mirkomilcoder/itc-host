import { useState } from 'react';
import { Boxes, FolderKanban, Search } from 'lucide-react';
import type { App, Group } from '../api';
import { useData } from '../data';
import { Empty, ErrorBox, navigate, PageHead, Skel, SkelRows } from '../ui';
import { appState, ownerName, ServiceTable } from './groups';

/**
 * Super admin: every project and service on the server, whoever made it.
 * Each staff member's own "Loyihalar" page shows only what they created.
 */
export default function AdminProjects() {
  const apps = useData<{ apps: App[] }>('/api/v1/apps', undefined, 20000);
  const groups = useData<{ projects: Group[] }>('/api/projects', { scope: 'all' }, 30000);
  const [who, setWho] = useState('all');
  const [q, setQ] = useState('');

  const all = apps.data?.apps || [];
  const owners = [...new Set(all.map(ownerName))].sort();
  const projects = (groups.data?.projects || []).filter((g) => who === 'all' || `@${g.created_login}` === who);
  const list = all.filter((a) => (who === 'all' || ownerName(a) === who) && (!q || a.name.includes(q)));
  const failed = all.filter((a) => appState(a) === 'failed').length;

  return (
    <>
      <PageHead icon={FolderKanban} title="Barcha loyihalar" sub={`Serverdagi barcha loyiha va servislar — kim yaratganidan qat'i nazar. ${all.length} ta servis${failed ? `, ${failed} tasida xato` : ''}.`} />
      <div className="seg" role="group" aria-label="Egasi bo'yicha filtr" style={{ alignSelf: 'flex-start', flexWrap: 'wrap' }}>
        <button aria-pressed={who === 'all'} onClick={() => setWho('all')}>Barchasi <span className="num" style={{ opacity: 0.7 }}>({all.length})</span></button>
        {owners.map((o) => <button key={o} aria-pressed={who === o} onClick={() => setWho(o)}>{o} <span className="num" style={{ opacity: 0.7 }}>({all.filter((a) => ownerName(a) === o).length})</span></button>)}
      </div>

      <section className="sec">
        <h2 className="sec-title">Loyihalar</h2>
        {groups.error && <ErrorBox error={groups.error} onRetry={groups.reload} />}
        <div className="proj-grid">
          {!groups.data && !groups.error && [0, 1, 2].map((i) => <Skel key={i} h={120} r={16} />)}
          {projects.map((g) => {
            const n = g.envs.reduce((s, e) => s + e.apps.length, 0);
            return (
              <button key={g.id} className="card proj-card" onClick={() => navigate(`/project/${g.id}`)}>
                <span className="proj-title"><Boxes size={19} strokeWidth={1.9} /><b className="truncate">{g.name}</b></span>
                <span className="dim" style={{ fontSize: 13.5 }}>@{g.created_login} · {g.envs.length === 1 ? g.envs[0].name : `${g.envs.length} ta muhit`}</span>
                <span className="proj-status"><span className="chip chip-mute">{n ? `${n} ta servis` : "Servis yo'q"}</span></span>
              </button>
            );
          })}
        </div>
        {groups.data && projects.length === 0 && <Empty icon={Boxes} title="Loyiha yo'q" />}
      </section>

      <section className="sec">
        <h2 className="sec-title">Servislar</h2>
        <label className="search-box">
          <Search size={18} aria-hidden="true" /><span className="sr-only">Servislarni qidirish</span>
          <input placeholder="Servislarni qidirish" value={q} onChange={(e) => setQ(e.target.value.toLowerCase())} />
        </label>
        {apps.error && <ErrorBox error={apps.error} onRetry={apps.reload} />}
        <div className="card">
          {!apps.data && !apps.error ? <SkelRows n={4} /> : list.length ? <ServiceTable apps={list} owners /> : <Empty title="Servis topilmadi" />}
        </div>
      </section>
    </>
  );
}
