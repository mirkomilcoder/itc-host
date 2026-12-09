import Select from '../../Select';
import { useMemo, useState } from 'react';
import type { AuditRow } from '../../api';
import { useData } from '../../data';
import { Ic } from '../kit';
import { ago } from '../fmt';
import { actionUz, Blank, Card, Err, Head, Pill, Skel } from './ui';

export default function Audit() {
  const [who, setWho] = useState('');
  const [q, setQ] = useState('');
  const [bad, setBad] = useState(false);
  const all = useData<{ audit: AuditRow[] }>('/api/admin/audit', { n: 500 }, 15000);
  const people = useMemo(() => [...new Set((all.data?.audit || []).map((r) => r.login).filter(Boolean))].sort(), [all.data]);
  const list = useMemo(() => (all.data?.audit || []).filter((r) => (!who || r.login === who) && (!bad || !r.ok) && (!q || `${r.action} ${actionUz(r.action)} ${r.target} ${r.ip} ${r.detail}`.toLowerCase().includes(q.toLowerCase()))), [all.data, who, q, bad]);
  return (
    <div className="wrap" style={{ maxWidth: 1400 }}>
      <Head title="Faoliyat jurnali" sub="Kim, qachon, qayerdan, nima qildi — kirishlar, deploylar, sozlamalar (180 kun saqlanadi)." />
      <div className="row w" style={{ gap: 10, marginBottom: 12 }}>
        <div className="inpi" style={{ flex: '1 1 240px' }}><Ic n="search" s={15} /><input className="inp" placeholder="Qidirish: amal, obyekt, IP" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Qidirish" /></div>
        <Select className="inp" style={{ width: 200 }} aria-label="Foydalanuvchi" value={who} onChange={(e) => setWho(e.target.value)}><option value="">Hamma foydalanuvchi</option>{people.map((p) => <option key={p} value={p}>@{p}</option>)}</Select>
        <button className={`chip ${bad ? 'on' : ''}`} aria-pressed={bad} onClick={() => setBad(!bad)}>Faqat xatolar</button>
      </div>
      <Err e={all.error} retry={all.reload} />
      <Card>
        {!all.data ? <Skel n={6} /> : !list.length ? <Blank i="history" t="Yozuv topilmadi" /> : <div className="scroll"><table className="tb"><thead><tr><th>Vaqt</th><th>Kim</th><th>Harakat</th><th>Obyekt</th><th>IP</th><th>Natija</th></tr></thead><tbody>
          {list.map((r) => <tr key={r.id} title={r.detail || undefined}><td className="dim nowrap" title={new Date(r.ts * 1000).toLocaleString()}>{ago(r.ts)}</td><td><b>@{r.login || '?'}</b></td><td>{actionUz(r.action)}</td>
            <td className="mono" style={{ maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.target}</td><td className="mono dim">{r.ip}</td><td>{r.ok ? <Pill tone="ok">OK</Pill> : <Pill tone="err">Xato</Pill>}</td></tr>)}
        </tbody></table></div>}
      </Card>
    </div>
  );
}
