import Select from '../Select';
import { useEffect, useMemo, useState } from 'react';
import { Clock, Gauge } from 'lucide-react';
import { get, type App } from '../api';
import { useData } from '../data';
import { Empty, Sparkline } from '../ui';
import { memText, planOf } from '../plans';
import { appState } from './groups';
import { levelOf, type LogLine } from './project/deploy';
import LogViewer from './project/LogViewer';

const RANGES: [number, string][] = [[15, 'Oxirgi 15 daq'], [60, 'Oxirgi 1 soat'], [1440, 'Oxirgi 24 soat']];

/** Every service of the environment in one log stream, like Railway's project "Logs": search, service, time range. */
export function ProjectLogs({ apps }: { apps: App[] }) {
  const [svc, setSvc] = useState('');
  const [mins, setMins] = useState(60);
  const [paused, setPaused] = useState(false);
  const [lines, setLines] = useState<LogLine[] | null>(null);
  const live = apps.filter((a) => a.current?.container && (!svc || a.name === svc));
  const key = live.map((a) => a.name).join(',');
  useEffect(() => {
    let alive = true;
    const load = () => Promise.all(live.map((a) => get<{ text: string }>(`/api/v1/apps/${a.name}/logs`, { lines: 500 })
      .then((r) => r.text.split('\n').filter(Boolean).map((raw) => {
        const m = raw.match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)\s?(.*)$/);
        const ts = m ? Date.parse(m[1].replace(/(\.\d{3})\d+Z$/, '$1Z')) : undefined;
        const msg = m ? m[2] : raw;
        return { n: 0, ts, text: live.length > 1 || !svc ? `${a.name}  ${msg}` : msg, level: levelOf(msg) } as LogLine;
      })).catch(() => [] as LogLine[])))
      .then((all) => {
        if (!alive) return;
        const out = all.flat().sort((x, y) => (x.ts ?? 0) - (y.ts ?? 0));
        out.forEach((l, i) => { l.n = i + 1; });
        setLines(out);
      });
    load();
    if (paused) return () => { alive = false; };
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [key, paused]); // eslint-disable-line react-hooks/exhaustive-deps
  const since = Date.now() - mins * 60_000;
  const shown = useMemo(() => (lines ?? []).filter((l) => !l.ts || l.ts >= since), [lines, since]);
  return (
    <div className="pv-pad pv-wide">
      {apps.length === 0 ? <Empty title="Bu muhitda servis yo'q" /> : (
        <LogViewer lines={shown} loading={lines === null} live={{ paused, toggle: () => setPaused((p) => !p) }} height="calc(100dvh - 210px)"
          filename="loyiha-loglari.log" empty={live.length ? "Bu vaqt oralig'ida log yo'q" : 'Ishlab turgan servis yo\'q — loglar deploydan keyin chiqadi'}
          extra={<>
            <Select className="input input-sm" aria-label="Servis" value={svc} onChange={(e) => setSvc(e.target.value)}>
              <option value="">Barcha servislar</option>
              {apps.map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}
            </Select>
            <label className="pv-range"><Clock size={14} aria-hidden="true" /><span className="sr-only">Vaqt oralig'i</span>
              <Select className="input input-sm" value={mins} onChange={(e) => setMins(Number(e.target.value))}>
                {RANGES.map(([m, l]) => <option key={m} value={m}>{l}</option>)}
              </Select>
            </label>
          </>} />
      )}
    </div>
  );
}

const memMB = (s?: string) => {
  const m = s?.split('/')[0].trim().match(/^([\d.]+)\s*([KMG])i?B$/i);
  return m ? parseFloat(m[1]) * ({ K: 1 / 1024, M: 1, G: 1024 } as Record<string, number>)[m[2].toUpperCase()] : null;
};

/** CPU and RAM of every service in the environment, live; reserved plans add up at the top. */
export function ProjectMetrics({ apps }: { apps: App[] }) {
  const data = useData<{ apps: App[] }>('/api/v1/apps', undefined, 5000);
  const names = apps.map((a) => a.name);
  const now = (data.data?.apps ?? apps).filter((a) => names.includes(a.name));
  const [hist, setHist] = useState<Record<string, { cpu: number[]; mem: number[] }>>({});
  useEffect(() => {
    if (!data.data) return;
    setHist((h) => {
      const out = { ...h };
      for (const a of now) {
        if (!a.stats) continue;
        const p = out[a.name] ?? { cpu: [], mem: [] };
        out[a.name] = { cpu: [...p.cpu, parseFloat(a.stats.cpu || '0')].slice(-60), mem: [...p.mem, memMB(a.stats.mem) ?? 0].slice(-60) };
      }
      return out;
    });
  }, [data.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const running = now.filter((a) => a.stats).length;
  const usedMem = now.reduce((s, a) => s + (memMB(a.stats?.mem) ?? 0), 0);
  const resMem = now.reduce((s, a) => s + a.mem_mb, 0);
  const resCpu = now.reduce((s, a) => s + a.cpus, 0);
  return (
    <div className="pv-pad pv-wide">
      <div className="dp-card dp-kpis pm-kpis">
        <div><span>Servislar</span><b>{running} / {now.length}</b><small>ishlayapti</small></div>
        <div><span>RAM hozir</span><b>{Math.round(usedMem)} MB</b><small>ajratilgan {memText(resMem)}</small></div>
        <div><span>CPU ajratilgan</span><b>{+resCpu.toFixed(2)} yadro</b><small>rejalar yig'indisi</small></div>
      </div>
      {now.length === 0 ? <Empty icon={Gauge} title="Bu muhitda servis yo'q" /> : (
        <div className="pm-grid">
          {now.map((a) => {
            const h = hist[a.name], plan = planOf(a.mem_mb, a.cpus), mem = memMB(a.stats?.mem);
            const st = appState(a);
            return (
              <section key={a.name} className="dp-card pm-card" aria-label={a.name}>
                <div className="dp-between"><b className="truncate">{a.name}</b><span className={`dp-pill ${st === 'running' ? 'ok' : st === 'failed' ? 'bad' : 'off'}`}><i />{st === 'running' ? 'Online' : st === 'failed' ? 'Xato' : st === 'building' ? 'Build' : "To'xtagan"}</span></div>
                <small className="dim">{plan ? plan.name : 'Maxsus'} · {memText(a.mem_mb)} · {a.cpus} CPU</small>
                {a.stats ? <>
                  <div className="pm-row"><span>CPU</span><b className="mono">{a.stats.cpu}</b></div>
                  <Sparkline values={h && h.cpu.length > 1 ? h.cpu : [0, parseFloat(a.stats.cpu || '0')]} w={260} h={40} color="#7C5CFF" />
                  <div className="pm-row"><span>RAM</span><b className="mono">{mem != null ? `${Math.round(mem)} / ${a.mem_mb} MB` : '—'}</b></div>
                  <Sparkline values={h && h.mem.length > 1 ? h.mem : [0, mem ?? 0]} w={260} h={40} color="#3B82F6" />
                </> : <p className="hint" style={{ margin: '8px 0 0' }}>Konteyner ishlamayapti — metrika yo'q.</p>}
              </section>
            );
          })}
        </div>
      )}
      <p className="hint" style={{ margin: 0 }}>Grafiklar sahifa ochiq turganda har 5 soniyada to'planadi.</p>
    </div>
  );
}
