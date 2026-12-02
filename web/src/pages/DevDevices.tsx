import { useState } from 'react';
import { Clock, Laptop, Plus } from 'lucide-react';
import { post, type DeviceKind, type DeviceRequest } from '../api';
import { ago, useData } from '../data';
import { Card, Empty, ErrorBox, Modal, PageHead, SkelRows } from '../ui';

const STATUS_CHIP: Record<DeviceRequest['status'], [string, string]> = {
  pending: ['chip-mute', 'Kutilmoqda'],
  approved: ['chip-ok', 'Tasdiqlangan'],
  rejected: ['chip-bad', 'Rad etilgan'],
};
const KIND_LABEL: Record<DeviceKind, string> = { computer: 'Kompyuter', laptop: 'Noutbuk' };
const ERR: Record<string, string> = { label: "Nom kiriting (1–60 belgi)", kind: "Turini tanlang" };
const errText = (e: unknown) => { const m = e instanceof Error ? e.message : String(e); return ERR[m] || m; };

function AddDevice({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [label, setLabel] = useState('');
  const [kind, setKind] = useState<DeviceKind>('laptop');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function save() {
    setBusy(true); setErr('');
    try { await post('/api/me/devices', { label: label.trim(), kind }); onDone(); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Kompyuter/noutbuk qo'shish" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Bekor qilish</button>
      <button className="btn btn-primary" disabled={busy || !label.trim()} onClick={save}><Plus size={17} />{busy ? 'Yuborilmoqda…' : "So'rov yuborish"}</button>
    </>}>
      <div className="field">
        <label htmlFor="dev-label">Nomi</label>
        <input id="dev-label" className="input" placeholder="masalan: Ish noutbukim" autoFocus value={label}
               onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && label.trim()) save(); }} />
      </div>
      <div className="field">
        <label>Turi</label>
        <div className="seg" role="group" aria-label="Qurilma turi">
          {(['laptop', 'computer'] as DeviceKind[]).map((k) => (
            <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{KIND_LABEL[k]}</button>
          ))}
        </div>
      </div>
      <span className="dim" style={{ fontSize: 12.5 }}>Admin tasdiqlagandan keyin ulash yo'riqnomasini olasiz.</span>
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
    </Modal>
  );
}

export default function DevDevices() {
  const list = useData<{ devices: DeviceRequest[] }>('/api/me/devices', undefined, 30000);
  const [adding, setAdding] = useState(false);
  const rows = list.data?.devices || [];
  return (
    <>
      <PageHead icon={Laptop} title="Qurilmalarim" sub="O'zingizning kompyuter yoki noutbukingizni ulash uchun so'rov yuboring">
        <button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={18} />Qurilma qo'shish</button>
      </PageHead>
      {list.error && <ErrorBox error={list.error} onRetry={list.reload} />}
      <Card title={`So'rovlarim${list.data ? ` · ${rows.length}` : ''}`}>
        {!list.data ? <SkelRows n={2} h={48} /> : rows.length === 0 ? (
          <Empty icon={Clock} title="Hali so'rov yo'q"><button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={17} />Birinchi qurilmani qo'shish</button></Empty>
        ) : rows.map((r) => {
          const [cls, text] = STATUS_CHIP[r.status];
          return (
            <div key={r.id} className="row-line" style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '14px 20px' }}>
              <span className="grow">
                <b style={{ display: 'block' }}>{r.label}</b>
                <span className="dim" style={{ fontSize: 12.5 }}>{KIND_LABEL[r.kind]} · so'ralgan {ago(r.created_at)}</span>
              </span>
              <span className={`chip ${cls}`}>{text}</span>
            </div>
          );
        })}
      </Card>
      {adding && <AddDevice onClose={() => setAdding(false)} onDone={() => { setAdding(false); list.reload(); }} />}
    </>
  );
}
