/** Every service and project on the server, whoever created it. */
import Select from '../../Select';
import { useMemo, useState } from 'react';
import type { App, Group } from '../../api';
import { useData } from '../../data';
import { navigate } from '../../ui';
import { Badge, Ic } from '../kit';
import { ago } from '../fmt';
import { appStatus } from '../model';
import { Blank, Card, Err, Head, Pill, Skel } from './ui';

const owner = (a: App) => '@' + (a.owner?.login || a.created_by || '?');
export default function Services() {
  const apps = useData<{ apps: App[] }>('/api/v1/apps', undefined, 20000);
  const groups = useData<{ projects: Group[] }>('/api/projects', { scope: 'all' }, 30000);
  const [who, setWho] = useState('all');
  const [q, setQ] = useState('');
  const all = apps.data?.apps || [];
  const owners = useMemo(() => [...new Set(all.map(owner))].sort(), [all]);
  const list = all.filter((a) => (who === 'all' || owner(a) === who) && (!q || a.name.includes(q.toLowerCase()) || a.repo.toLowerCase().includes(q.toLowerCase())));
  const projects = (groups.data?.projects || []).filter((g) => who === 'all' || `@${g.created_login}` === who);
  const failed = all.filter((a) => appStatus(a) === 'failed').length;
  return (
    <div className="wrap" style={{ maxWidth: 1400 }}>
      <Head title="Barcha servislar" sub={`Serverdagi hamma loyiha va servislar, kim yaratganidan qat'i nazar. ${all.length} ta servis${failed ? `, ${failed} tasida xato` : ''}.`} />
      <div className="row w" style={{ gap: 8, marginBottom: 12 }}>
        <div className="inpi" style={{ flex: '1 1 240px' }}><Ic n="search" s={15} /><input className="inp" placeholder="Servis yoki repo" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Qidirish" /></div>
        <Select className="inp" style={{ width: 220 }} aria-label="Egasi" value={who} onChange={(e) => setWho(e.target.value)}><option value="all">Hamma egalar ({all.length})</option>{owners.map((o) => <option key={o} value={o}>{o} ({all.filter((a) => owner(a) === o).length})</option>)}</Select>
      </div>
      <Err e={apps.error || groups.error} retry={() => { apps.reload(); groups.reload(); }} />
      {!!projects.length && <div className="row w" style={{ gap: 8, marginBottom: 14 }}>{projects.map((g) => <button key={g.id} className="btn" onClick={() => navigate(`/project/${g.id}`)}><Ic n="layers" s={14} />{g.name}<span className="dim sm">@{g.created_login} · {g.envs.reduce((s, e) => s + e.apps.length, 0)} servis</span></button>)}</div>}
      <Card>
        {!apps.data ? <Skel n={5} /> : !list.length ? <Blank i="box" t="Servis topilmadi" /> : <div className="scroll"><table className="tb"><thead><tr><th>Servis</th><th>Holat</th><th>Egasi</th><th>Repo</th><th className="num">RAM</th><th>Oxirgi deploy</th></tr></thead><tbody>
          {list.map((a) => <tr key={a.name} className="clk" onClick={() => navigate(`/projects/${a.name}`)}>
            <td><b>{a.name}</b>{a.url && <div className="dim sm">{a.url.replace(/^https?:\/\//, '')}</div>}</td><td><Badge s={appStatus(a)} /></td><td>{owner(a)}</td>
            <td className="mono dim" style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.repo}{a.branch ? `@${a.branch}` : ''}</td>
            <td className="num">{a.stats?.mem ? a.stats.mem.split('/')[0].trim() : <span className="dim">—</span>} <span className="dim">/ {a.mem_mb} MB</span></td>
            <td className="nowrap">{a.last_deploy ? <>{a.last_deploy.state === 'failed' ? <Pill tone="err">xato</Pill> : null} <span className="dim">{ago(a.last_deploy.started)}</span></> : '—'}</td></tr>)}
        </tbody></table></div>}
      </Card>
    </div>
  );
}
