import { useState } from 'react';
import { Activity, BarChart3, Bell, Box, Database, FileText, Globe, Server } from 'lucide-react';
import type { App, Database as Db, GEvent, History, Status } from '../api';
import { ago, bytes, clock, useData } from '../data';
import { AreaChart, Card, Empty, Link, PageHead, Skel, SkelRows } from '../ui';

const METRICS: [string, string, string, number | undefined, (v: number) => string][] = [
  ['cpu', 'CPU', '#8B5CF6', 100, (v) => `${v.toFixed(v < 10 ? 1 : 0)}%`],
  ['mem', 'RAM', '#3B82F6', 100, (v) => `${v.toFixed(0)}%`],
  ['disk', 'Disk', '#22C55E', 100, (v) => `${v.toFixed(0)}%`],
  ['rx_bps', 'Tarmoq', '#F59E0B', undefined, (v) => `${bytes(v)}/s`],
];
const RANGES: [string, string][] = [['1h', '1 soat'], ['24h', '24 soat'], ['7d', '7 kun']];

export default function Monitoring() {
  const [metric, setMetric] = useState('cpu');
  const [range, setRange] = useState('24h');
  const st = useData<Status>('/api/v1/status', undefined, 10000);
  const hist = useData<History>('/api/v1/history', { range, metrics: metric }, range === '1h' ? 30000 : 120000);
  const apps = useData<{ apps: App[] }>('/api/v1/apps', undefined, 60000);
  const dbs = useData<{ databases: Db[] }>('/api/v1/databases', undefined, 60000);
  const events = useData<{ events: GEvent[] }>('/api/v1/events', { limit: 8 }, 20000);
  const s = st.data;
  const m = METRICS.find((x) => x[0] === metric)!;
  const series = hist.data?.series[metric] || [];
  const okChecks = s ? s.checks.filter((c) => c.severity === 'ok').length : 0;
  const uptimePct = s ? (okChecks / Math.max(1, s.checks.length)) * 100 : null;
  const R = 54, C = 2 * Math.PI * R;

  const stats = [
    { icon: Server, value: s ? 1 : null, label: 'Faol serverlar' },
    { icon: Box, value: apps.data ? apps.data.apps.filter((a) => a.stats).length : null, label: 'Ishlayotgan loyihalar' },
    { icon: Database, value: dbs.data ? dbs.data.databases.length : null, label: "Ma'lumotlar bazalari" },
    { icon: Globe, value: apps.data ? apps.data.apps.filter((a) => a.url).length : null, label: 'Domenlar' },
  ];

  return (
    <>
      <PageHead icon={Activity} title="Monitoring" sub="Serverlar va loyihalaringiz holatini real vaqtda kuzatib boring">
        <div className="seg" role="group" aria-label="Vaqt oralig'i">
          {RANGES.map(([k, l]) => <button key={k} aria-pressed={range === k} onClick={() => setRange(k)}>{l}</button>)}
        </div>
      </PageHead>

      <div className="grid g4">
        {stats.map((x) => (
          <div key={x.label} className="card stat">
            <span className="stat-icon"><x.icon size={26} /></span>
            <span className="grow">{x.value == null ? <Skel w={40} h={28} /> : <span className="stat-value num">{x.value}</span>}<span className="muted" style={{ display: 'block' }}>{x.label}</span></span>
          </div>
        ))}
      </div>

      <div className="split">
        <Card className="wide" title="Server yuklamasi" icon={BarChart3} action={
          <div className="seg" role="tablist" aria-label="Ko'rsatkich">
            {METRICS.map(([k, l]) => <button key={k} role="tab" aria-selected={metric === k} onClick={() => setMetric(k)}>{l}</button>)}
          </div>
        }>
          <div style={{ padding: '0 20px 14px' }}>
            <div className="muted" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, marginBottom: 6 }}>
              <span className="dot" style={{ background: 'var(--ok)' }} />Real vaqt · har 30 soniyada yoziladi
            </div>
            {hist.data ? <AreaChart key={metric + range} series={series} height={280} max={m[3]} color={m[2]} format={m[4]} /> : <Skel h={280} r={12} />}
          </div>
        </Card>

        <Card className="narrow" title="Xizmatlar holati" icon={Server}>
          {!s ? <SkelRows n={5} h={30} /> : (
            <>
              {s.checks.map((c) => (
                <div key={c.id} className="row-line" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 20px' }}>
                  <span className="dot" style={{ width: 12, height: 12, background: c.severity === 'ok' ? 'var(--ok)' : c.severity === 'warn' ? 'var(--warn)' : 'var(--bad)' }} />
                  <span className="grow truncate">{c.title}</span>
                  <span style={{ fontSize: 12.5, fontWeight: 600, color: c.severity === 'ok' ? 'var(--ok-text)' : 'var(--warn-text)' }}>{c.severity === 'ok' ? 'Online' : 'Diqqat'}</span>
                </div>
              ))}
              <div style={{ padding: '12px 20px 16px' }}><Link to="/servers" className="btn" ><Server size={16} />Server tafsilotlari →</Link></div>
            </>
          )}
        </Card>
      </div>

      <div className="split">
        <Card className="narrow" title="So'nggi hodisalar" icon={FileText} action={<Link to="/logs" className="btn btn-ghost btn-sm">Barchasi →</Link>}>
          {!events.data ? <SkelRows n={5} h={22} /> : events.data.events.length === 0 ? <Empty title="Hodisa yo'q" /> : (
            <ul style={{ listStyle: 'none', margin: 0, padding: '0 20px 14px' }}>
              {events.data.events.map((e) => (
                <li key={e.id} style={{ display: 'flex', gap: 12, padding: '7px 0', fontSize: 13.5, alignItems: 'baseline' }}>
                  <span className="dot" style={{ background: e.severity === 'crit' ? 'var(--bad)' : e.severity === 'warn' ? 'var(--warn)' : 'var(--info)', transform: 'translateY(-1px)' }} />
                  <span className="mono dim" style={{ flex: 'none' }}>{clock(e.ts)}</span><span className="grow truncate">{e.title}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="narrow" title="Sog'lik" icon={Activity} action={<span className="dim" style={{ fontSize: 12.5 }}>Hozirgi tekshiruvlar</span>}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 22, padding: '0 20px 20px' }}>
            <svg width="132" height="132" role="img" aria-label={`Sog'lik ${uptimePct?.toFixed(0) ?? '—'}%`}>
              <circle cx="66" cy="66" r={R} fill="none" stroke="var(--ok-bg)" strokeWidth="11" />
              <circle cx="66" cy="66" r={R} fill="none" stroke="var(--ok)" strokeWidth="11" strokeLinecap="round" strokeDasharray={`${(C * (uptimePct ?? 0)) / 100} ${C}`} transform="rotate(-90 66 66)" />
              <text x="66" y="66" dy="0.36em" textAnchor="middle" fill="var(--text)" fontSize="24" fontWeight="800" className="num">{s ? `${s.score}` : '—'}</text>
            </svg>
            <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 14 }}>
              <span style={{ display: 'flex', justifyContent: 'space-between' }}><span><span style={{ color: 'var(--ok)' }}>●</span> Yaxshi</span><b className="num">{okChecks}</b></span>
              <span style={{ display: 'flex', justifyContent: 'space-between' }}><span><span style={{ color: 'var(--warn)' }}>●</span> Diqqat</span><b className="num">{s ? s.checks.length - okChecks : '—'}</b></span>
              <span className="dim" style={{ fontSize: 12.5 }}>Ball 100 dan · Telegram ogohlantirish {s?.telegram ? 'yoqiq' : "o'chiq"}</span>
            </div>
          </div>
        </Card>

        <Card className="narrow" title="Bildirishnomalar" icon={Bell}>
          {!events.data ? <SkelRows n={3} h={26} /> : (
            <ul style={{ listStyle: 'none', margin: 0, padding: '0 20px 14px' }}>
              {events.data.events.filter((e) => e.kind !== 'metric').slice(0, 4).map((e) => (
                <li key={e.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 0' }}>
                  <span className={`chip ${e.severity === 'warn' || e.severity === 'crit' ? 'chip-warn' : 'chip-info'}`} style={{ width: 26, height: 26, padding: 0, justifyContent: 'center' }}>{e.severity === 'ok' ? '✓' : 'i'}</span>
                  <span className="grow truncate">{e.title}</span><span className="dim" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{ago(e.ts)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
