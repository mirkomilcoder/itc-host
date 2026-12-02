import { useState } from 'react';
import { Laptop, LoaderCircle, Trash2 } from 'lucide-react';
import { post, type DeviceRequest } from '../api';
import { ago, useData } from '../data';
import { Card, DockerChip, Empty, ErrorBox, PageHead, SkelRows } from '../ui';
import { OS_ICON, OS_LABEL } from './DevDevices';

/** Every developer's own computers: who connected what, and a way to cut one off. */
export default function AdminDevices() {
  const list = useData<{ devices: DeviceRequest[] }>('/api/admin/devices', undefined, 20000);
  const [msg, setMsg] = useState('');
  const rows = list.data?.devices || [];
  async function remove(r: DeviceRequest) {
    if (!confirm(`@${r.login} — «${r.label}» o'chirilsinmi? Undagi agent darhol uziladi.`)) return;
    try { await post(`/api/admin/devices/${r.id}/delete`); }
    catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } finally { list.reload(); }
  }
  return (
    <>
      <PageHead icon={Laptop} title="Qurilmalar" sub="Dasturchilar o'z kompyuter/noutbukini ulagan qurilmalar (har biriga ko'pi bilan 5 ta)" />
      {msg && <div className="notice notice-bad" role="alert">{msg}</div>}
      {list.error && <ErrorBox error={list.error} onRetry={list.reload} />}
      <Card title={`Qurilmalar${list.data ? ` · ${rows.length}` : ''}`}>
        {!list.data ? <SkelRows n={3} h={56} /> : rows.length === 0 ? (
          <Empty icon={Laptop} title="Hali qurilma yo'q" />
        ) : rows.map((r) => {
          const Icon = OS_ICON[r.kind] || Laptop;
          return (
            <div key={r.id} className="row-line" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, padding: '14px 20px' }}>
              <span className="avatar" style={{ width: 38, height: 38 }}>{r.avatar ? <img src={r.avatar} alt="" /> : r.login[0]?.toUpperCase()}</span>
              <span className="grow" style={{ minWidth: 180 }}>
                <b style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Icon size={15} />{r.label}</b>
                <span className="dim" style={{ fontSize: 12.5 }}>
                  @{r.login} · {OS_LABEL[r.kind] || r.kind} · {ago(r.created_at)}{r.hostname && ` · ${r.hostname}`}
                </span>
              </span>
              {r.status === 'pending' ? <span className="chip chip-mute"><LoaderCircle size={13} className="spin" />Kutilmoqda</span>
                : r.online ? <span className="chip chip-ok"><span className="pulse" style={{ width: 7, height: 7 }} />Ulangan</span>
                : <span className="chip chip-mute">Oflayn</span>}
              {r.status === 'connected' && <DockerChip docker={r.metrics?.docker} />}
              <button className="btn btn-sm btn-danger-ghost" onClick={() => remove(r)} aria-label={`${r.label} qurilmasini o'chirish`}><Trash2 size={15} /></button>
            </div>
          );
        })}
      </Card>
    </>
  );
}
