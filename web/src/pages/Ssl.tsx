import { LockKeyhole, ShieldCheck } from 'lucide-react';
import type { App } from '../api';
import { useData } from '../data';
import { Card, Empty, PageHead, SkelRows } from '../ui';

export default function Ssl() {
  const apps = useData<{ apps: App[]; domain: string }>('/api/v1/apps', undefined, 60000);
  const tunnel = useData<{ configured: boolean }>('/api/v1/tunnel');
  const sites = (apps.data?.apps || []).filter((a) => a.url);
  const domain = apps.data?.domain;
  return (
    <>
      <PageHead icon={LockKeyhole} title="SSL Sertifikatlar" sub="Sertifikatlarni Cloudflare chiqaradi va o'zi yangilaydi — qo'lda ish yo'q" />
      <div className="grid g3">
        <div className="card card-pad"><span className="muted">Himoyalangan manzillar</span><div className="stat-value num" style={{ color: 'var(--ok-text)' }}>{tunnel.data?.configured ? sites.length + 1 : 0}</div></div>
        <div className="card card-pad"><span className="muted">Muddati tugayotganlar</span><div className="stat-value num">0</div></div>
        <div className="card card-pad"><span className="muted">Panel (Tailscale) sertifikati</span><div style={{ fontSize: 16, fontWeight: 600, marginTop: 6 }}>{location.protocol === 'https:' ? 'HTTPS faol' : 'HTTP'}</div></div>
      </div>
      <Card title="Sertifikatlar" icon={ShieldCheck}>
        {!apps.data ? <SkelRows n={3} /> : !tunnel.data?.configured ? (
          <Empty icon={LockKeyhole} title="Domen ulanmagan">Domen Cloudflare orqali ulangach, har bir sayt uchun SSL avtomatik chiqadi.</Empty>
        ) : (
          [`panel.${domain}`, ...sites.map((a) => a.url!.replace(/^https?:\/\//, ''))].map((d) => (
            <div key={d} className="row-line" style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center', padding: '14px 20px' }}>
              <LockKeyhole size={20} color="#4ADE80" />
              <span className="grow"><b className="truncate" style={{ display: 'block' }}>{d}</b><span className="dim" style={{ fontSize: 12.5 }}>Cloudflare Edge · avtomatik yangilanadi</span></span>
              <span className="chip chip-ok">Amalda</span>
            </div>
          ))
        )}
      </Card>
    </>
  );
}
