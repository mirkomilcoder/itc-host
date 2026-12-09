import Select from '../Select';
import { useState } from 'react';
import { ScrollText } from 'lucide-react';
import type { AuditRow } from '../api';
import { ago, useData } from '../data';
import { Card, Empty, ErrorBox, PageHead, SkelRows } from '../ui';

const LABEL: Record<string, string> = {
  login: 'Panelga kirdi', 'login.mcp': 'MCP bilan kirdi', 'login.denied': 'Kirish rad etildi', 'dev.add': "Dasturchi qo'shdi", 'dev.update': 'Dasturchini sozladi',
  'dev.remove': "Dasturchini o'chirdi", 'project.share': 'Loyiha ruxsatini o\'zgartirdi', 'api.deploy': 'Deploy', 'api.control': 'Boshqaruv',
  'api.rollback': 'Orqaga qaytardi', 'api.apps': 'Loyiha yaratdi', 'api.env': "O'zgaruvchilarni o'zgartirdi",
};

export default function AdminAudit() {
  const [who, setWho] = useState('');
  const rows = useData<{ audit: AuditRow[] }>('/api/admin/audit', { n: 300, login: who || undefined }, 15000);
  const list = rows.data?.audit || [];
  const people = Array.from(new Set(list.map((r) => r.login).filter(Boolean)));

  return (
    <>
      <PageHead icon={ScrollText} title="Faoliyat jurnali" sub="Kim, qachon, qayerdan, nima qildi — kirishlar, deploylar, sozlamalar (180 kun saqlanadi)" />
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <label htmlFor="who" className="dim">Foydalanuvchi:</label>
        <Select id="who" className="input" style={{ width: 220, height: 40 }} value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="">Hammasi</option>
          {people.map((p) => <option key={p} value={p}>@{p}</option>)}
        </Select>
      </div>
      {rows.error && <ErrorBox error={rows.error} onRetry={rows.reload} />}
      <Card>
        {!rows.data ? <SkelRows n={6} /> : list.length === 0 ? <Empty title="Hozircha yozuv yo'q" /> : (
          <div className="scroll-x"><table className="tbl" style={{ minWidth: 720 }}>
            <thead><tr><th>Vaqt</th><th>Kim</th><th>Harakat</th><th>Obyekt</th><th>IP</th><th>Natija</th></tr></thead>
            <tbody>{list.map((r) => (
              <tr key={r.id} title={r.detail || undefined}>
                <td className="muted" style={{ whiteSpace: 'nowrap' }}>{ago(r.ts)}</td>
                <td><b>@{r.login || '?'}</b></td>
                <td>{LABEL[r.action] || r.action}</td>
                <td className="mono truncate" style={{ maxWidth: 260 }}>{r.target}</td>
                <td className="mono dim">{r.ip}</td>
                <td>{r.ok ? <span className="chip chip-ok">OK</span> : <span className="chip chip-bad">Xato</span>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}
