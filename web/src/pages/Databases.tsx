import Select from '../Select';
import { useState } from 'react';
import { Database as DbIcon, Plus } from 'lucide-react';
import { post, type Database } from '../api';
import { ago, useData } from '../data';
import { Empty, ErrorBox, Modal, PageHead, Skel, StateChip } from '../ui';
import { DB_NAME_PATTERN, dbErr, DbDetail } from './DbTools';

const KIND: Record<string, [string, string, string]> = {
  postgres: ['PG', 'PostgreSQL', 'chip-info'],
  mongodb: ['MG', 'MongoDB', 'chip-ok'],
  redis: ['RD', 'Redis', 'chip-bad'],
  mysql: ['MY', 'MySQL', 'chip-warn'],
};

export default function Databases() {
  const dbs = useData<{ databases: Database[] }>('/api/me/databases', undefined, 20000);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState('postgres');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  async function create(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await post('/api/me/databases', { name, kind }); setCreating(false); setName(''); dbs.reload(); }
    catch (x) { setErr(dbErr(x)); }
    finally { setBusy(false); }
  }

  const list = dbs.data?.databases || [];
  return (
    <>
      <PageHead icon={DbIcon} title="Ma'lumotlar bazalari" sub="PostgreSQL va Redis — bir tugmada yaratish, loyihaga ulash, zaxiralash">
        <button className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={18} />Yangi baza</button>
      </PageHead>
      {dbs.error && <ErrorBox error={dbs.error} onRetry={dbs.reload} />}
      <div className="grid g3">
        {!dbs.data && !dbs.error && [0, 1].map((i) => <Skel key={i} h={190} r={16} />)}
        {list.map((d) => {
          const [mono, label, cls] = KIND[d.kind] || [d.kind.slice(0, 2).toUpperCase(), d.kind, 'chip-mute'];
          return (
            <article key={d.name} className="card card-pad card-click" role="button" tabIndex={0} onClick={() => setOpen(d.name)} onKeyDown={(e) => e.key === 'Enter' && setOpen(d.name)}
              style={{ display: 'flex', flexDirection: 'column', gap: 14, cursor: 'pointer' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <span className={`chip ${cls}`} style={{ width: 46, height: 46, borderRadius: 13, justifyContent: 'center', fontSize: 14, fontWeight: 800 }}>{mono}</span>
                <div className="grow"><h3 className="truncate" style={{ fontSize: 16.5 }}>{d.name}</h3><span className="dim" style={{ fontSize: 13 }}>{label} · {d.image}</span></div>
                <StateChip state={d.state} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
                {[['Xotira', `${d.mem_mb} MB`], ['Port', String(d.port)], ['Ulangan', String(d.attached.length)]].map(([k, v]) => (
                  <div key={k} style={{ padding: 10, borderRadius: 12, background: 'var(--card-2)' }}><div className="dim" style={{ fontSize: 12 }}>{k}</div><b className="num">{v}</b></div>
                ))}
              </div>
              <code className="mono truncate" style={{ display: 'block', padding: '10px 12px', borderRadius: 10, background: 'var(--inset)', border: '1px solid var(--line)', color: 'var(--muted)' }}>
                {d.kind}://••••••@{d.host}:{d.port}
              </code>
              <div className="dim" style={{ fontSize: 12.5 }}>
                {d.attached.length ? `Loyihalar: ${d.attached.join(', ')}` : 'Hali hech bir loyihaga ulanmagan'} · {d.created_by}, {ago(d.created_at)}
              </div>
            </article>
          );
        })}
      </div>
      {dbs.data && list.length === 0 && (
        <div className="card"><Empty icon={DbIcon} title="Hali baza yo'q">
          <span>Baza yaratib, loyihaga ulang — DATABASE_URL o'zi qo'shiladi.</span>
          <button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}><Plus size={16} />Baza yaratish</button>
        </Empty></div>
      )}
      {open && list.find((d) => d.name === open) && (
        <Modal title={open} onClose={() => setOpen(null)}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <DbDetail db={list.find((d) => d.name === open)!} onChanged={dbs.reload} onDeleted={() => { setOpen(null); dbs.reload(); }} />
          </div>
        </Modal>
      )}
      {creating && (
        <Modal title="Yangi baza" onClose={() => setCreating(false)}>
          <form onSubmit={create} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="field"><label htmlFor="db-name">Nomi</label><input id="db-name" className="input" required pattern={DB_NAME_PATTERN} value={name} onChange={(e) => setName(e.target.value)} placeholder="masalan: main-db" /></div>
            <div className="field"><label htmlFor="db-kind">Turi</label>
              <Select id="db-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value)}><option value="postgres">PostgreSQL</option><option value="mongodb">MongoDB</option><option value="redis">Redis</option></Select>
            </div>
            <span className="hint">Baza faqat server ichida ochiq bo'ladi; parol avtomatik yaratiladi — bazani bosib «Ulanish» bo'limida ko'rasiz.</span>
            {err && <div className="notice notice-bad" role="alert">{err}</div>}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => setCreating(false)}>Bekor qilish</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Yaratilmoqda… (1–2 daqiqa)' : 'Yaratish'}</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
