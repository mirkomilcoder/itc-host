import { useState } from 'react';
import { Activity } from 'lucide-react';
import type { History, Status } from '../api';
import { bytes, duration, ramText, rate, useData } from '../data';
import { AreaChart, Card, Skel } from '../ui';

type Metric = 'cpu' | 'mem' | 'disk' | 'rx_bps' | 'temp';
const METRICS: { key: Metric; label: string; color: string; unit: string; max?: number; hint: string }[] = [
  { key: 'cpu', label: 'Protsessor', color: '#8B5CF6', unit: '%', max: 100, hint: "Hozir qancha band" },
  { key: 'mem', label: 'Xotira (RAM)', color: '#22D3EE', unit: '%', max: 100, hint: 'Ishlatilgan operativ xotira' },
  { key: 'disk', label: 'Disk', color: '#F59E0B', unit: '%', max: 100, hint: "To'lgan joy" },
  { key: 'rx_bps', label: 'Internet (kirish)', color: '#4ADE80', unit: '', hint: 'Serverga kelayotgan trafik' },
  { key: 'temp', label: 'Harorat', color: '#F87171', unit: '°C', hint: 'Protsessor harorati' },
];
const RANGES: [string, string][] = [['1h', '1 soat'], ['24h', '24 soat'], ['7d', '7 kun']];

function level(m: Metric, v: number | null): [string, string] {
  if (v == null) return ['—', 'chip-mute'];
  const warn = m === 'temp' ? 75 : 80, bad = m === 'temp' ? 88 : 92;
  if (m === 'rx_bps') return ['Normal', 'chip-ok'];
  return v >= bad ? ['Yuqori!', 'chip-bad'] : v >= warn ? ["E'tibor bering", 'chip-warn'] : ['Normal', 'chip-ok'];
}

/** Big live server chart: pick a metric and a range; values refresh on their own. */
export default function LiveChart() {
  const [metric, setMetric] = useState<Metric>('cpu');
  const [range, setRange] = useState('1h');
  const status = useData<Status>('/api/v1/status', undefined, 5000);
  const hist = useData<History>('/api/v1/history', { range, metrics: 'cpu,mem,disk,rx_bps,temp' }, range === '1h' ? 15000 : 60000);
  const s = status.data;
  const m = METRICS.find((x) => x.key === metric)!;
  const now = (k: Metric) => (s ? (s.metrics[k] as number | null) : null);
  const fmt = (k: Metric, v: number | null) => (v == null ? '—' : k === 'rx_bps' ? rate(v) : `${v.toFixed(k === 'temp' ? 0 : 1)}${METRICS.find((x) => x.key === k)!.unit}`);
  const series = hist.data?.series[metric] || [];
  const vals = series.map((p) => p[1]);
  const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  const peak = vals.length ? Math.max(...vals) : null;
  const [lvl, lvlCls] = level(metric, now(metric));

  return (
    <Card title="Jonli server holati" icon={Activity}
      action={<span style={{ display: 'flex', alignItems: 'center', gap: 8 }} className="muted"><span className="pulse" />{s ? `Ishlayapti · ${duration(s.uptime)}` : 'Ulanmoqda…'}</span>}>
      <div style={{ padding: '0 20px 20px', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="live-legend" role="group" aria-label="Ko'rsatkich">
          {METRICS.filter((x) => x.key !== 'temp' || now('temp') != null).map((x) => (
            <button key={x.key} aria-pressed={metric === x.key} onClick={() => setMetric(x.key)} style={metric === x.key ? { borderColor: x.color, boxShadow: `0 0 0 1px ${x.color}55, 0 8px 24px ${x.color}22` } : undefined}>
              <span className="sw" style={{ background: x.color }} />
              <span><span className="muted" style={{ fontSize: 13 }}>{x.label}</span>{s ? <b className="num">{fmt(x.key, now(x.key))}</b> : <Skel w={60} h={22} />}</span>
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
          <span className="grow" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
            <b style={{ fontSize: 17 }}>{m.label}</b><span className={`chip ${lvlCls}`}>{lvl}</span>
            <span className="dim" style={{ fontSize: 14 }}>{m.hint}{avg != null && ` · o'rtacha ${fmt(metric, avg)} · eng yuqori ${fmt(metric, peak)}`}</span>
          </span>
          <div className="seg" role="group" aria-label="Vaqt oralig'i">
            {RANGES.map(([k, l]) => <button key={k} aria-pressed={range === k} onClick={() => setRange(k)}>{l}</button>)}
          </div>
        </div>
        {hist.data ? (
          <AreaChart key={metric + range} series={series} height={300} max={m.max} unit={m.unit} color={m.color}
            format={metric === 'rx_bps' ? (v) => rate(v) : undefined} />
        ) : <Skel h={300} r={12} />}
        {s && <div className="dim" style={{ fontSize: 13.5 }}>{s.metrics.cores} yadro · RAM {bytes(s.metrics.mem_used)} band · jami {ramText(s.metrics)} · yuklama {s.metrics.load1?.toFixed(2) ?? '—'}</div>}
      </div>
    </Card>
  );
}
