import { useState } from 'react';
import type { App, Database, GEvent, History, Status } from '../../api';
import { bytes, clock, useData } from '../../data';
import { navigate } from '../../ui';
import { Chart } from '../Chart';
import { Seg } from '../kit';
import { ago } from '../fmt';
import { Blank, Card, Err, Head, Kpi, Skel } from './ui';

const METRICS: [string, string, (v: number) => string][] = [
  ['cpu', 'CPU', (v) => `${v.toFixed(v < 10 ? 1 : 0)}%`], ['mem', 'RAM', (v) => `${v.toFixed(0)}%`], ['disk', 'Disk', (v) => `${v.toFixed(0)}%`], ['rx_bps', 'Tarmoq', (v) => `${bytes(v)}/s`],
];
const SEV: Record<string, [string, string]> = { ok: ['ok', 'Yaxshi'], warn: ['warn', 'Diqqat'], crit: ['err', 'Xavfli'], info: ['ac', "Ma'lumot"] };

export default function Monitoring() {
  const [metric, setMetric] = useState('cpu');
  const [range, setRange] = useState<'1h' | '24h' | '7d'>('24h');
  const st = useData<Status>('/api/v1/status', undefined, 10000);
  const hist = useData<History>('/api/v1/history', { range, metrics: metric }, range === '1h' ? 30000 : 120000);
  const apps = useData<{ apps: App[] }>('/api/v1/apps', undefined, 60000);
  const dbs = useData<{ databases: Database[] }>('/api/v1/databases', undefined, 60000);
  const ev = useData<{ events: GEvent[] }>('/api/v1/events', { limit: 12 }, 20000);
  const s = st.data;
  const m = METRICS.find((x) => x[0] === metric)!;
  const series = (hist.data?.series[metric] || []).map(([, v]) => v);
  const last = series.length ? series[series.length - 1] : null, peak = series.length ? Math.max(...series) : null;
  return (
    <div className="wrap">
      <Head title="Monitoring" sub="Server va servislar holati, real vaqtda."><Seg label="Vaqt oralig'i" opts={[['1h', '1 soat'], ['24h', '24 soat'], ['7d', '7 kun']]} val={range} onChange={setRange} /></Head>
      <Err e={st.error} retry={st.reload} />
      <div className="akpis" style={{ marginTop: 0 }}>
        <Kpi i="box" label="Ishlayotgan servislar" value={apps.data ? `${apps.data.apps.filter((a) => a.stats).length} / ${apps.data.apps.length}` : '—'} to="/admin/projects" />
        <Kpi i="db" label="Bazalar" value={dbs.data ? String(dbs.data.databases.length) : '—'} to="/admin/databases" />
        <Kpi i="globe" label="Saytlar" value={apps.data ? String(apps.data.apps.filter((a) => a.url).length) : '—'} to="/admin/domains" />
        <Kpi i="activity" label="Sog'lik balli" value={s ? `${s.score} / 100` : '—'} pct={s?.score} />
      </div>
      <div className="agrid" style={{ gridTemplateColumns: 'minmax(0,2fr) minmax(300px,1fr)' }}>
        <Card title="Server yuklamasi" i="chart" action={<Seg label="Ko'rsatkich" opts={METRICS.map(([k, l]) => [k, l] as [string, string])} val={metric} onChange={setMetric} />} pad>
          <div className="row" style={{ gap: 18, marginBottom: 10 }}><span className="dim sm">Hozir <b style={{ color: 'var(--tx)' }}>{last != null ? m[2](last) : '—'}</b></span><span className="dim sm">Eng yuqori <b style={{ color: 'var(--tx)' }}>{peak != null ? m[2](peak) : '—'}</b></span></div>
          {hist.data ? (series.length > 1 ? <Chart data={series} unit={m[1]} h={240} /> : <Blank i="chart" t="Hali yetarli ma'lumot yo'q" />) : <div className="skl" style={{ height: 240 }} />}
        </Card>
        <Card title="Tekshiruvlar" i="shield" action={s && <span className={`apill ${s.score >= 80 ? "ok" : s.score >= 50 ? "warn" : "err"}`}>{s.score} / 100</span>}>
          {!s ? <Skel n={5} h={28} /> : s.checks.map((c) => <div key={c.id} className="arow"><span className={`adot ${SEV[c.severity]?.[0] || ''}`} /><span className="m"><b style={{ fontWeight: 500 }}>{c.title}</b>{c.detail && <small>{c.detail}</small>}</span><span className="dim sm">{SEV[c.severity]?.[1] || c.severity}</span></div>)}
          {s && <div style={{ padding: 12 }}><button className="btn sm" onClick={() => navigate('/admin/servers')}>Server tafsilotlari</button></div>}
        </Card>
      </div>
      <Card title="So'nggi hodisalar" i="bell">
        {!ev.data ? <Skel n={4} h={24} /> : ev.data.events.length === 0 ? <Blank i="bell" t="Hodisa yo'q" /> : ev.data.events.map((e) => (
          <div key={e.id} className="arow"><span className={`adot ${e.severity === 'crit' ? 'err' : e.severity === 'warn' ? 'warn' : 'ac'}`} /><span className="mono dim sm" style={{ flex: 'none' }}>{clock(e.ts)}</span><span className="m"><b style={{ fontWeight: 500 }}>{e.title}</b>{e.detail && <small>{e.detail}</small>}</span><span className="dim sm">{ago(e.ts)}</span></div>))}
      </Card>
    </div>
  );
}
