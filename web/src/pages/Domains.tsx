import { Check, Globe } from 'lucide-react';
import type { App, Status } from '../api';
import { useData } from '../data';
import { Card, Empty, ErrorBox, PageHead, SkelRows, StateChip } from '../ui';

interface Tunnel { configured: boolean; service: string; hostname?: string; domain?: string }

export default function Domains() {
  const tunnel = useData<Tunnel>('/api/v1/tunnel', undefined, 30000);
  const apps = useData<{ apps: App[]; domain: string }>('/api/v1/apps', undefined, 30000);
  const st = useData<Status>('/api/v1/status');
  const t = tunnel.data;
  const domain = apps.data?.domain || st.data?.domain || '';
  const rows = [
    ...(t?.configured ? [{ name: `panel.${domain}`, project: 'ITC-HOST panel', access: 'Cloudflare Access' }] : []),
    ...(apps.data?.apps || []).filter((a) => a.url).map((a) => ({ name: a.url!.replace(/^https?:\/\//, ''), project: a.name, access: 'Ochiq' })),
  ];
  const steps = [
    { done: !!t?.configured, title: "Domen Cloudflare'da", sub: `${domain || 'domeningiz'} NS serverlari Cloudflare'ga almashtirilgan bo'lsin` },
    { done: !!t?.configured, title: 'API token', sub: 'Tunnel · Access · DNS ruxsatli token (Sozlamalar orqali)' },
    { done: rows.length > (t?.configured ? 1 : 0), title: "Loyihaga bog'lash", sub: 'Har bir sayt <nom>.<domen> manzilini o\'zi oladi, SSL avtomatik' },
  ];

  return (
    <>
      <PageHead icon={Globe} title="Domenlar" sub="Cloudflare Tunnel orqali: routerda port ochilmaydi, SSL o'zi chiqadi" />
      {(tunnel.error || apps.error) && <ErrorBox error={(tunnel.error || apps.error)!} />}
      <div className="grid g3">
        {steps.map((s, i) => (
          <div key={s.title} className="card card-pad" style={{ display: 'flex', gap: 14, borderColor: s.done ? '#1D3A2B' : i === steps.findIndex((x) => !x.done) ? '#4B32A8' : undefined }}>
            <span style={{ width: 32, height: 32, flex: 'none', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, background: s.done ? 'var(--ok-bg)' : '#1B1636', color: s.done ? 'var(--ok-text)' : 'var(--muted)' }}>
              {s.done ? <Check size={16} /> : i + 1}
            </span>
            <span><b style={{ display: 'block' }}>{s.title}</b><span className="muted" style={{ fontSize: 13 }}>{s.sub}</span></span>
          </div>
        ))}
      </div>
      <Card title="Domenlar" icon={Globe} action={t ? <StateChip state={t.service === 'active' ? 'running' : 'stopped'} label={t.service === 'active' ? 'Tunnel faol' : 'Tunnel o\'chiq'} /> : undefined}>
        {!tunnel.data || !apps.data ? <SkelRows n={3} /> : rows.length === 0 ? (
          <Empty icon={Globe} title="Hali domen ulanmagan"><span>Domen: <b>{domain || '—'}</b>. Cloudflare tokenini kiritgach, loyihalar o'z manzillarini oladi.</span></Empty>
        ) : (
          <div className="scroll-x"><table className="tbl" style={{ minWidth: 640 }}>
            <thead><tr><th>Domen</th><th>Loyiha</th><th>DNS</th><th>SSL</th><th>Kirish</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.name}>
                <td><b>{r.name}</b></td><td className="muted">{r.project}</td><td className="mono dim">CNAME → tunnel</td>
                <td><span className="chip chip-ok">Cloudflare</span></td><td className="muted">{r.access}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}
