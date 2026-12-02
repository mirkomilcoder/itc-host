import { useState } from 'react';
import { Check, Laptop, X } from 'lucide-react';
import { post, type DeviceKind, type DeviceRequest } from '../api';
import { ago, useData } from '../data';
import { Card, DockerChip, Empty, ErrorBox, PageHead, SkelRows } from '../ui';

const STATUS_CHIP: Record<DeviceRequest['status'], [string, string]> = {
  pending: ['chip-mute', 'Kutilmoqda'],
  approved: ['chip-ok', 'Tasdiqlangan'],
  rejected: ['chip-bad', 'Rad etilgan'],
};
const KIND_LABEL: Record<DeviceKind, string> = { computer: 'Kompyuter', laptop: 'Noutbuk' };

export default function AdminDevices() {
  const list = useData<{ devices: DeviceRequest[] }>('/api/admin/devices', undefined, 20000);
  const [msg, setMsg] = useState('');
  const rows = list.data?.devices || [];
  async function decide(id: number, status: 'approve' | 'reject') {
    try { await post(`/api/admin/devices/${id}/${status}`); list.reload(); }
    catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  }
  return (
    <>
      <PageHead icon={Laptop} title="Qurilmalar" sub="Foydalanuvchilar o'z kompyuter/noutbukini qo'shish uchun yuborgan so'rovlar" />
      {msg && <div className="notice notice-bad" role="alert">{msg}</div>}
      {list.error && <ErrorBox error={list.error} onRetry={list.reload} />}
      <Card title={`So'rovlar${list.data ? ` · ${rows.length}` : ''}`}>
        {!list.data ? <SkelRows n={3} h={56} /> : rows.length === 0 ? (
          <Empty icon={Laptop} title="Hali so'rov yo'q" />
        ) : rows.map((r) => (
          <div key={r.id} className="row-line" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, padding: '14px 20px' }}>
            <span className="avatar" style={{ width: 38, height: 38 }}>{r.avatar ? <img src={r.avatar} alt="" /> : r.login[0]?.toUpperCase()}</span>
            <span className="grow" style={{ minWidth: 180 }}>
              <b style={{ display: 'block' }}>{r.label} {r.online && <span className="chip chip-ok" style={{ marginLeft: 6 }}><span className="pulse" style={{ width: 7, height: 7 }} />Onlayn</span>}</b>
              <span className="dim" style={{ fontSize: 12.5 }}>
                @{r.login} · {KIND_LABEL[r.kind]} · {ago(r.created_at)}{r.hostname && ` · ${r.hostname}`}
              </span>
            </span>
            <span className={`chip ${STATUS_CHIP[r.status][0]}`}>{STATUS_CHIP[r.status][1]}</span>
            {r.status === 'approved' && <DockerChip docker={r.metrics?.docker} />}
            {r.status === 'pending' && <>
              <button className="btn btn-sm btn-primary" onClick={() => decide(r.id, 'approve')}><Check size={14} />Tasdiqlash</button>
              <button className="btn btn-sm btn-danger" onClick={() => decide(r.id, 'reject')}><X size={14} />Rad etish</button>
            </>}
          </div>
        ))}
      </Card>
    </>
  );
}
