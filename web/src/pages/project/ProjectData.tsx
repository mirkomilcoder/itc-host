import { useState } from 'react';
import { Database as DbIcon, Plus } from 'lucide-react';
import type { Database } from '../../api';
import { useData } from '../../data';
import { navigate } from '../../ui';
import { DbDetail, kindLabel, SqliteView } from '../DbTools';
import { tx } from '../../console/i18n';

/** A service's data: managed databases wired into it, and SQLite files its code keeps. */
export default function ProjectData({ app, isOwner }: { app: string; isOwner: boolean }) {
  const dbs = useData<{ databases: Database[] }>('/api/me/databases', undefined, 30000);
  const mine = (dbs.data?.databases || []).filter((d) => d.attached.includes(app));
  const [open, setOpen] = useState<string | null>(null);
  const cur = mine.find((d) => d.name === open);
  return (
    <>
      <div className="svp-card">
        <div className="svp-card-h">Ulangan bazalar</div>
        {mine.length === 0 && <div className="svp-card-empty">Bu servisga hali PostgreSQL yoki Redis ulanmagan.</div>}
        {mine.map((d) => (
          <button key={d.name} className="svp-link-row" aria-pressed={open === d.name} onClick={() => setOpen(open === d.name ? null : d.name)}>
            <DbIcon size={15} /><span className="grow truncate">{d.name}</span><span className="dim">{kindLabel(d.kind)} · {d.state === 'running' ? tx('Online') : d.state}</span>
          </button>
        ))}
        {isOwner && <button className="svp-link-row" onClick={() => navigate('/new/db-postgres')}><Plus size={15} /><span className="grow">Yangi baza yaratish</span></button>}
      </div>
      {cur && <DbDetail db={cur} onChanged={dbs.reload} onDeleted={() => { setOpen(null); dbs.reload(); }} />}
      <SqliteView app={app} canQuery={isOwner} />
    </>
  );
}
