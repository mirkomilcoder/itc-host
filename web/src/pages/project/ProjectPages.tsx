/** The project's own pages in the design's form: Observability, Logs, Activity and Settings.
 *  They render inside a `.cx` box so the console's styles apply; every number comes from the server. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { get, post, type App, type AuditRow, type Group, type GroupEnv } from '../../api';
import { useData } from '../../data';
import { navigate, useCopy } from '../../ui';
import Select from '../../Select';
import { Ic, Seg, Empty } from '../../console/kit';
import { ActivityFeed } from '../../console/pages/Activity';
import { FrameworkLogo, frameworkOf } from '../../framework';
import { memText, planOf } from '../../plans';
import { errText } from '../groups';
import { levelOf } from './deploy';

type Range = '15m' | '1h' | '6h' | '24h' | '7d';
const RANGE_LABEL: Record<Range, string> = { '15m': 'oxirgi 15 daqiqa', '1h': 'oxirgi soat', '6h': 'oxirgi 6 soat', '24h': 'oxirgi 24 soat', '7d': 'oxirgi 7 kun' };

/** Page head: title, a line under it, actions on the right. */
function Head({ t, sub, right }: { t: string; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="row w" style={{ padding: '40px 56px 0', gap: 14 }}>
      <div style={{ flex: 1 }}><h1>{t}</h1>{sub && <p className="mut" style={{ marginTop: 6, fontSize: 15 }}>{sub}</p>}</div>
      {right}
    </div>
  );
}

/* ------------------------------------------------------------------ Observability */

const nice = (v: number) => { if (v <= 0) return 1; const e = 10 ** Math.floor(Math.log10(v)); const f = v / e; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * e; };
const hm = (t: number, long: boolean) => new Date(t * 1000).toLocaleString(undefined, long ? { day: 'numeric', month: 'short' } : { hour: '2-digit', minute: '2-digit', hour12: false });

/** Line chart with a y axis (4 steps) and 5 time labels, as the design draws metrics. */
function AxisChart({ pts, fmt, fill, long }: { pts: [number, number][]; fmt: (v: number) => string; fill: boolean; long: boolean }) {
  const W = 600, H = 150, L = 0;
  const top = nice(Math.max(...pts.map((p) => p[1]), 0) * 1.1 || 1);
  const t0 = pts[0][0], t1 = pts[pts.length - 1][0] || t0 + 1;
  const x = (t: number) => L + ((t - t0) / Math.max(1, t1 - t0)) * (W - L);
  const y = (v: number) => H - (v / top) * H;
  const line = pts.map(([t, v], i) => `${i ? 'L' : 'M'}${x(t).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const ticks = [0, 1, 2, 3].map((i) => (top / 3) * i);
  const times = [0, 1, 2, 3, 4].map((i) => t0 + ((t1 - t0) * i) / 4);
  return (
    <div className="axc">
      <div className="axy">{[...ticks].reverse().map((v) => <span key={v}>{fmt(v)}</span>)}</div>
      <div className="axp">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height={H} role="img" aria-label={`eng yuqori ${fmt(Math.max(...pts.map((p) => p[1])))}`}>
          {ticks.map((v) => <line key={v} x1="0" x2={W} y1={y(v)} y2={y(v)} stroke="var(--line)" vectorEffect="non-scaling-stroke" />)}
          {fill && <path d={`${line}L${x(t1)} ${H}L${x(t0)} ${H}Z`} fill="var(--ac)" opacity=".12" />}
          <path d={line} fill="none" stroke="var(--ac)" strokeWidth="1.6" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="axx">{times.map((t, i) => <span key={i}>{hm(t, long)}</span>)}</div>
      </div>
    </div>
  );
}

interface Metrics { cpu: [number, number][]; mem: [number, number][]; limit_mb?: number; cpus?: number }

function ServiceCharts({ a, range, onOpen }: { a: App; range: Range; onOpen: (path: string) => void }) {
  const m = useData<Metrics>(`/api/v1/apps/${encodeURIComponent(a.name)}/metrics`, { range }, 60000);
  const icon = <FrameworkLogo type={frameworkOf(a)} size={16} fallback={<Ic n="box" s={15} />} />;
  const long = range === '7d';
  const box = (kind: 'cpu' | 'mem') => {
    const raw = m.data?.[kind] || [];
    const pts: [number, number][] = kind === 'cpu' ? raw.map(([t, v]) => [t, v / 100]) : raw;
    const last = pts.length ? pts[pts.length - 1][1] : null;
    const fmt = kind === 'cpu' ? (v: number) => v.toFixed(v < 0.1 ? 2 : v < 1 ? 2 : 1) : (v: number) => `${Math.round(v)} MB`;
    return (
      <div className="mbox" key={kind}>
        <div className="mt">{icon}<b>{a.name}</b><span className="dim">· {kind === 'cpu' ? 'CPU' : 'Xotira'}</span>
          <span className="tipi" title={kind === 'cpu' ? "Protsessor: 1.00 = bitta yadro to'liq band" : `Ishlatilayotgan RAM; reja ${memText(a.mem_mb)}`}><Ic n="info" s={13} /></span>
          <span className="sp" /><button className="ib sm" aria-label={`${a.name} metrikalari`} title="Servis metrikalari" onClick={() => onOpen(`${a.name}/metrics`)}><Ic n="expand" s={14} /></button></div>
        <div className="mv">{last == null ? '—' : kind === 'cpu' ? last.toFixed(2) : `${Math.round(last)} MB`} {kind === 'cpu' && last != null && <span className="dim sm">vCPU</span>}</div>
        {!m.data ? <div className="skl" style={{ height: 172 }} /> : pts.length < 2
          ? <div className="dim" style={{ height: 172, display: 'grid', placeItems: 'center', fontSize: 13, textAlign: 'center' }}>Ma'lumot yig'ilmoqda — har daqiqada bitta nuqta.<br />Servis ishlab turganda bir necha daqiqada chiqadi.</div>
          : <AxisChart pts={pts} fmt={fmt} fill={kind === 'mem'} long={long} />}
      </div>
    );
  };
  return <>{box('cpu')}{box('mem')}</>;
}

export function Observe({ p, env, apps, onOpen }: { p: Group; env: GroupEnv; apps: App[]; onOpen: (path: string) => void }) {
  const [range, setRange] = useState<Range>('1h');
  const live = apps.filter((a) => a.current?.container);
  const resMem = apps.reduce((s, a) => s + a.mem_mb, 0), resCpu = apps.reduce((s, a) => s + a.cpus, 0);
  return (
    <>
      <Head t="Kuzatuv" sub={`${p.name} · ${env.name} · ${RANGE_LABEL[range]}`}
        right={<Seg label="Vaqt oralig'i" val={range} onChange={setRange} opts={(['15m', '1h', '6h', '24h', '7d'] as Range[]).map((r) => [r, r])} />} />
      <div style={{ padding: '24px 56px 60px' }}>
        <div className="stats" style={{ marginBottom: 18, gridTemplateColumns: "repeat(3,minmax(0,1fr))" }}>
          <div className="stat"><span className="sl">Servislar</span><span className="sv">{live.length} / {apps.length}</span><span className="dim sm">ishlab turibdi</span></div>
          <div className="stat"><span className="sl">Ajratilgan RAM</span><span className="sv">{memText(resMem)}</span><span className="dim sm">rejalar yig'indisi</span></div>
          <div className="stat"><span className="sl">Ajratilgan CPU</span><span className="sv">{+resCpu.toFixed(2)} vCPU</span><span className="dim sm">rejalar yig'indisi</span></div>
        </div>
        <div className="mgrid">
          {live.length ? live.map((a) => <ServiceCharts key={a.name} a={a} range={range} onOpen={onOpen} />)
            : <div style={{ gridColumn: '1 / -1' }}><Empty i="chart" t="Chizadigan narsa yo'q" p="Servisni deploy qiling — uning CPU va xotirasi shu yerda chiqadi." /></div>}
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ Logs */

type Lv = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';
interface Line { id: number; ts: number; lv: Lv; svc: string; msg: string }
const LV_OF: Record<string, Lv> = { debug: 'DEBUG', info: 'INFO', cmd: 'INFO', ok: 'INFO', warn: 'WARN', error: 'ERROR' };
const LV_COLOR: Record<Lv, string> = { DEBUG: 'var(--tx3)', INFO: 'var(--c2)', WARN: 'var(--warn)', ERROR: 'var(--err)' };
const TR: [string, string, number][] = [['live', 'Jonli oqim', 0], ['15m', 'Oxirgi 15 daqiqa', 15], ['1h', 'Oxirgi soat', 60], ['24h', 'Oxirgi 24 soat', 1440]];

export function Logs({ p, env, apps }: { p: Group; env: GroupEnv; apps: App[] }) {
  const [q, setQ] = useState('');
  const [lv, setLv] = useState<Record<Lv, boolean>>({ DEBUG: true, INFO: true, WARN: true, ERROR: true });
  const [svc, setSvc] = useState('');
  const [tr, setTr] = useState('live');
  const [paused, setPaused] = useState(false);
  const [auto, setAuto] = useState(true);
  const [open, setOpen] = useState<number | null>(null);
  const [lines, setLines] = useState<Line[] | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const live = apps.filter((a) => a.current?.container && (!svc || a.name === svc));
  const key = live.map((a) => a.name).join(',');
  useEffect(() => {
    let alive = true;
    const load = () => Promise.all(live.map((a) => get<{ text: string }>(`/api/v1/apps/${a.name}/logs`, { lines: 500 })
      .then((r) => r.text.split('\n').filter(Boolean).map((raw) => {
        const m = raw.match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)\s?(.*)$/);
        const ts = m ? Date.parse(m[1].replace(/(\.\d{3})\d+Z$/, '$1Z')) : 0;
        const msg = (m ? m[2] : raw).replace(/^(DEBUG|INFO|WARN(ING)?|ERROR)\s+/i, '');
        return { id: 0, ts, svc: a.name, msg, lv: LV_OF[levelOf(m ? m[2] : raw)] || 'INFO' } as Line;
      }), () => [] as Line[])))
      .then((all) => {
        if (!alive) return;
        const out = all.flat().sort((x, y) => x.ts - y.ts);
        out.forEach((l, i) => { l.id = i + 1; });
        setLines(out);
      });
    load();
    if (paused) return () => { alive = false; };
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 4000);
    return () => { alive = false; clearInterval(t); };
  }, [key, paused]); // eslint-disable-line react-hooks/exhaustive-deps
  const mins = TR.find((x) => x[0] === tr)?.[2] || 0;
  const pool = useMemo(() => (lines || []).filter((l) => !mins || !l.ts || l.ts >= Date.now() - mins * 60000), [lines, mins]);
  const vis = useMemo(() => pool.filter((l) => lv[l.lv] && (!q || l.msg.toLowerCase().includes(q.toLowerCase()) || l.svc.toLowerCase().includes(q.toLowerCase()))).slice(-800), [pool, lv, q]);
  useEffect(() => { if (auto && body.current) body.current.scrollTop = body.current.scrollHeight; }, [vis.length, auto]);
  const mark = (s: string) => {
    if (!q) return s;
    const i = s.toLowerCase().indexOf(q.toLowerCase());
    return i < 0 ? s : <>{s.slice(0, i)}<mark>{s.slice(i, i + q.length)}</mark>{s.slice(i + q.length)}</>;
  };
  const exportLog = () => {
    const blob = new Blob([vis.map((l) => `${new Date(l.ts).toISOString()} ${l.lv} ${l.svc} ${l.msg}`).join('\n')], { type: 'text/plain' });
    const u = URL.createObjectURL(blob); const el = document.createElement('a'); el.href = u; el.download = `${p.name}-${env.name}.log`; el.click(); URL.revokeObjectURL(u);
  };
  return (
    <>
      <Head t="Loglar" sub={`${p.name}, ${env.name} — barcha servislar`} />
      <div style={{ padding: '24px 56px 40px' }}>
        {!apps.length ? <Empty i="term" t="Hali servis yo'q" p="Servis qo'shing — uning chiqishi shu yerga oqib keladi." /> : (
          <div className="logs">
            <div className="lgbar">
              <div className="inpi"><Ic n="search" s={15} /><input className="inp" placeholder="Xabarlardan qidirish" value={q} aria-label="Loglardan qidirish" onChange={(e) => setQ(e.target.value)} /></div>
              {(['DEBUG', 'INFO', 'WARN', 'ERROR'] as Lv[]).map((k) => (
                <button key={k} className={`lv ${lv[k] ? 'on' : ''}`} aria-pressed={lv[k]} onClick={() => setLv({ ...lv, [k]: !lv[k] })}>
                  <i style={{ background: LV_COLOR[k] }} />{k} <span className="dim">{pool.filter((l) => l.lv === k).length}</span>
                </button>
              ))}
              <Select className="sel" style={{ width: 'auto', height: 30 }} aria-label="Servis" value={svc} onChange={(e) => setSvc(e.target.value)}>
                <option value="">Barcha servislar</option>
                {apps.map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}
              </Select>
              <Select className="sel" style={{ width: 'auto', height: 30 }} aria-label="Vaqt oralig'i" value={tr} onChange={(e) => setTr(e.target.value)}>
                {TR.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Select>
              <button className="btn sm" onClick={() => setPaused(!paused)}><Ic n={paused ? 'play' : 'pause'} s={13} /> {paused ? 'Davom ettirish' : 'Pauza'}</button>
              <button className={`btn sm ${auto ? '' : 'ghost'}`} aria-pressed={auto} title="Eng yangi qatorda turish" onClick={() => setAuto(!auto)}>Avto-skroll {auto ? 'yoqiq' : "o'chiq"}</button>
              <button className="ib" aria-label="Yuklab olish" title="Yuklab olish" onClick={exportLog}><Ic n="upload" s={15} className="flipy" /></button>
            </div>
            <div className="lgbody" ref={body}>
              {lines === null ? <div style={{ padding: 14, display: 'grid', gap: 8 }}>{Array.from({ length: 10 }, (_, i) => <div key={i} className="skl" />)}</div>
                : vis.length ? vis.map((l) => (
                  <div key={l.id}>
                    <div className={`lgln ${l.lv}`} role="button" tabIndex={0} aria-expanded={open === l.id} onClick={() => setOpen(open === l.id ? null : l.id)} onKeyDown={(e) => e.key === 'Enter' && setOpen(open === l.id ? null : l.id)}>
                      <time>{l.ts ? new Date(l.ts).toLocaleTimeString(undefined, { hour12: false }) : '—'}</time><b>{l.lv}</b><span className="lsv">{l.svc}</span><span className="lm">{mark(l.msg)}</span>
                    </div>
                    {open === l.id && <div className="lgx">
                      <div className="kvl"><span>vaqt</span><span>{l.ts ? new Date(l.ts).toISOString() : '—'}</span></div>
                      <div className="kvl"><span>daraja</span><span>{l.lv}</span></div>
                      <div className="kvl"><span>servis</span><span>{l.svc}</span></div>
                      <div className="row" style={{ marginTop: 6 }}><button className="btn sm" onClick={() => navigator.clipboard?.writeText(l.msg)}><Ic n="copy" s={13} /> Nusxalash</button></div>
                    </div>}
                  </div>
                )) : <Empty i="term" t={live.length ? 'Mos qator yo\'q' : "Ishlab turgan servis yo'q"} p={live.length ? "Boshqa darajalarni yoqing, vaqt oralig'ini kengaytiring yoki qidiruvni tozalang." : 'Loglar deploydan keyin chiqadi.'} />}
            </div>
            <div className="lgfoot"><span className={`conn ${paused ? 'p' : ''}`}><i />{paused ? "To'xtatilgan" : 'Ulangan · oqim'}</span><span>{vis.length} qator</span><span className="sp" /><span>Vaqtlar mahalliy zonada</span></div>
          </div>
        )}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ Activity */

/** What changed in the project: every service's deploys (by whoever made them) and your own project actions. */
export function Activity({ p, apps }: { p: Group; apps: App[] }) {
  const names = useMemo(() => p.envs.flatMap((e) => e.apps), [p]);
  const mine = useData<{ audit: AuditRow[] }>('/api/me/activity', undefined, 20000);
  const [deps, setDeps] = useState<AuditRow[] | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => Promise.all(names.map((n) => get<{ deploys: { id: string; by: string; state: string; started: number; message?: string; commit?: string; rollback?: boolean; error?: string }[] }>(`/api/v1/apps/${encodeURIComponent(n)}`)
      .then((d) => d.deploys.map((x, i): AuditRow => ({
        id: -(names.indexOf(n) * 1000 + i + 1), ts: x.started, gh_id: 0, login: x.by || '—', ip: '', ok: x.state !== 'failed' && x.state !== 'error',
        action: x.rollback ? 'api.rollback' : 'api.deploy', target: n,
        detail: [x.commit?.slice(0, 7), x.message || (x.state === 'running' ? 'ketmoqda…' : x.error)].filter(Boolean).join(' · '),
      })), () => [] as AuditRow[]))).then((all) => alive && setDeps(all.flat()));
    load();
    const t = setInterval(load, 30000);
    return () => { alive = false; clearInterval(t); };
  }, [names.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const own = (mine.data?.audit || []).filter((a) => !/deploy$|rollback$/.test(a.action) && (names.some((n) => a.target === n || a.target === `apps/${n}`) || a.target === String(p.id) || a.target === `projects/${p.id}` || a.target === p.name));
  const rows = deps ? [...deps, ...own] : null;
  void apps;
  return (
    <>
      <Head t="Faollik" sub={`${p.name} da nima o'zgardi, eng yangisi tepada.`}
        right={<span className="tag" style={{ height: 26, padding: '0 10px', background: 'var(--oks)', color: 'var(--ok)' }}><i className="live" style={{ width: 7, height: 7 }} />Jonli</span>} />
      <div style={{ padding: '18px 56px 60px' }}>{rows ? <ActivityFeed rows={rows} scope={p.name} /> : <div className="skl" style={{ height: 220 }} />}</div>
    </>
  );
}

/* ------------------------------------------------------------------ Settings */

type Sec = 'general' | 'usage' | 'envs' | 'domains' | 'danger';
const SECS: [Sec, string, string][] = [['general', 'Umumiy', 'gear'], ['usage', 'Resurslar', 'chart'], ['envs', 'Muhitlar', 'layers'], ['domains', 'Domenlar', 'globe'], ['danger', 'Xavfli zona', 'alert']];

export function Settings({ g, apps, onChanged, onAddEnv, onMove, onOpen }: {
  g: Group; apps: App[]; onChanged: () => void; onAddEnv: () => void; onMove: (a: App) => void; onOpen: (path: string) => void;
}) {
  const [sec, setSec] = useState<Sec>('general');
  const [name, setName] = useState(g.name);
  const [edit, setEdit] = useState<{ id: number; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, copy] = useCopy(1200);
  useEffect(() => setName(g.name), [g.name]);
  async function run(fn: () => Promise<unknown>, ok?: string) {
    setBusy(true); setMsg(null);
    try { await fn(); onChanged(); if (ok) setMsg({ ok: true, text: ok }); } catch (x) { setMsg({ ok: false, text: errText(x) }); } finally { setBusy(false); }
  }
  const mine = apps.filter((a) => g.envs.some((e) => e.apps.includes(a.name)));
  const resMem = mine.reduce((s, a) => s + a.mem_mb, 0), resCpu = mine.reduce((s, a) => s + a.cpus, 0);
  const services = g.envs.reduce((n, e) => n + e.apps.length, 0);
  const envOf = (n: string) => g.envs.find((e) => e.apps.includes(n))?.name || '';
  return (
    <>
      <div style={{ padding: '44px 56px 0', borderBottom: '1px solid var(--line)' }}><h1 style={{ marginBottom: 30 }}>Loyiha sozlamalari</h1></div>
      <div className="setlay" style={{ padding: '36px 56px 60px', gridTemplateColumns: '230px minmax(0,1fr)' }}>
        <nav className="setnav" aria-label="Sozlamalar bo'limlari">
          {SECS.map(([k, l, i]) => <button key={k} className={`dn ${sec === k ? 'on' : ''}`} aria-current={sec === k ? 'page' : undefined} style={k === 'danger' ? { color: 'var(--err)' } : undefined} onClick={() => { setSec(k); setMsg(null); }}><Ic n={i} s={18} /><span>{l}</span></button>)}
        </nav>
        <div className="fadein" key={sec} style={{ maxWidth: 960 }}>
          {msg && <div className={`notice ${msg.ok ? '' : 'err'}`} role="status" style={{ marginBottom: 14 }}><Ic n={msg.ok ? 'check' : 'alert'} /><span>{msg.text}</span></div>}
          {sec === 'general' && <>
            <div className="sec" style={{ paddingTop: 0 }}>
              <div><h2>Umumiy</h2><p>Nom faqat panelda ko'rinadi — servislar manzili o'zgarmaydi.</p></div>
              <div className="fs">
                <div className="fld"><label htmlFor="ps-name">Loyiha nomi</label><input id="ps-name" className="inp" maxLength={40} value={name} disabled={!g.can_manage} onChange={(e) => setName(e.target.value)} /></div>
                {g.can_manage && <div><button className="btn pri" disabled={busy || !name.trim() || name.trim() === g.name} onClick={() => run(() => post(`/api/projects/${g.id}`, { name: name.trim() }), 'Nomi saqlandi')}>{busy ? 'Saqlanmoqda…' : "O'zgarishlarni saqlash"}</button></div>}
              </div>
            </div>
            <div className="sec"><div><h2>Loyiha ID</h2><p>CLI va API bilan ishlatiladi.</p></div>
              <div className="fs"><div className="tok" style={{ borderColor: 'var(--line2)' }}><span style={{ flex: 1 }}>{g.id}</span><button className="ib sm" aria-label="Nusxalash" onClick={() => copy(String(g.id))}><Ic n={copied ? 'check' : 'copy'} s={14} /></button></div></div></div>
            <div className="sec"><div><h2>Yaratgan</h2><p>Loyihani kim va qachon ochgan.</p></div>
              <div className="fs"><span>@{g.created_login} · {new Date(g.created_at * 1000).toLocaleDateString()}</span></div></div>
          </>}
          {sec === 'usage' && <>
            <div className="stats" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
              <div className="stat"><span className="sl">Ajratilgan CPU</span><span className="sv">{+resCpu.toFixed(2)} vCPU</span></div>
              <div className="stat"><span className="sl">Ajratilgan RAM</span><span className="sv">{memText(resMem)}</span></div>
              <div className="stat"><span className="sl">Servislar</span><span className="sv">{mine.length}</span></div>
            </div>
            <p className="mut" style={{ margin: '14px 0 18px' }}>ITC-HOST'da to'lov yo'q. Har servis o'z rejasini oladi; rejani servis → Sozlamalar → Resurslar'da o'zgartirasiz.</p>
            <div className="card scroll"><table className="tb"><thead><tr><th>Servis</th><th>Muhit</th><th>Reja</th><th>Resurs</th><th /></tr></thead><tbody>
              {mine.length === 0 ? <tr><td colSpan={5} className="dim">Servis yo'q</td></tr> : mine.map((a) => {
                const plan = planOf(a.mem_mb, a.cpus);
                return (
                  <tr key={a.name}>
                    <td><button className="lnk" onClick={() => onOpen(`${a.name}/settings`)}><b>{a.name}</b></button></td><td className="mut">{envOf(a.name)}</td>
                    <td>{plan ? plan.name : 'Maxsus'}</td><td className="mono mut">{memText(a.mem_mb)} · {a.cpus} CPU</td>
                    <td style={{ textAlign: 'right' }}>{g.can_manage && (a.my_role ?? 'owner') === 'owner' && <button className="btn sm" onClick={() => onMove(a)}>Ko'chirish</button>}</td>
                  </tr>
                );
              })}
            </tbody></table></div>
          </>}
          {sec === 'envs' && <>
            <div className="row" style={{ marginBottom: 14 }}><div style={{ flex: 1 }}><h2>Muhitlar</h2><p className="mut" style={{ marginTop: 4 }}>Masalan Production va Staging. Har muhitning o'z servislari bor.</p></div>
              {g.can_manage && <button className="btn pri" onClick={onAddEnv}><Ic n="plus" s={15} /> Yangi muhit</button>}</div>
            <div className="card scroll"><table className="tb"><tbody>
              {g.envs.map((e) => (
                <tr key={e.id}>
                  <td style={{ width: '40%' }}>{edit?.id === e.id
                    ? <form className="row" onSubmit={(ev) => { ev.preventDefault(); run(() => post(`/api/projects/${g.id}/envs/${e.id}`, { name: edit.name.trim() }), 'Muhit nomi saqlandi').then(() => setEdit(null)); }}>
                        <input className="inp" autoFocus maxLength={40} value={edit.name} onChange={(ev) => setEdit({ id: e.id, name: ev.target.value })} aria-label="Muhit nomi" />
                        <button className="btn sm pri" disabled={busy || !edit.name.trim()}>Saqlash</button><button type="button" className="btn sm ghost" onClick={() => setEdit(null)}>Bekor</button></form>
                    : <b>{/^prod/i.test(e.name) && <span style={{ color: 'var(--warn)', marginRight: 6, verticalAlign: -2, display: 'inline-flex' }}><Ic n="lock" s={14} /></span>}{e.name}</b>}</td>
                  <td className="mut">{e.apps.length} ta servis{(e.dbs || []).length ? ` · ${(e.dbs || []).length} ta baza` : ''}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{g.can_manage && edit?.id !== e.id && <>
                    <button className="ib sm" aria-label={`${e.name} nomini o'zgartirish`} onClick={() => setEdit({ id: e.id, name: e.name })}><Ic n="edit" s={14} /></button>
                    <button className="ib sm" aria-label={`${e.name} muhitini o'chirish`} disabled={busy || g.envs.length < 2}
                      onClick={() => confirm(`"${e.name}" muhiti o'chirilsinmi? Undagi servislar o'chmaydi — guruhlanmagan bo'lib qoladi.`) && run(() => post(`/api/projects/${g.id}/envs/${e.id}/delete`), "Muhit o'chirildi")}><Ic n="trash" s={14} /></button>
                  </>}</td>
                </tr>
              ))}
            </tbody></table></div>
          </>}
          {sec === 'domains' && <>
            <div style={{ marginBottom: 14 }}><h2>Domenlar</h2><p className="mut" style={{ marginTop: 4 }}>Loyiha servislarining ochiq manzillari. Domen qo'shish yoki o'zgartirish — servis → «⋯» → Domenlar.</p></div>
            <div className="card scroll"><table className="tb"><thead><tr><th>Domen</th><th>Servis</th><th>Muhit</th><th /></tr></thead><tbody>
              {mine.filter((a) => a.url || a.domains?.length).length === 0 ? <tr><td colSpan={4} className="dim">Ochiq manzili bor servis yo'q</td></tr>
                : mine.flatMap((a) => (a.domains?.length ? a.domains : [a.url!.replace(/^https?:\/\//, '')]).map((d) => (
                  <tr key={a.name + d}>
                    <td><a href={`https://${d}`} target="_blank" rel="noopener noreferrer" className="mono">{d}</a></td>
                    <td>{a.name}</td><td className="mut">{envOf(a.name)}</td>
                    <td style={{ textAlign: 'right' }}><button className="btn sm" onClick={() => onOpen(`${a.name}/domains`)}>Boshqarish</button></td>
                  </tr>
                )))}
            </tbody></table></div>
          </>}
          {sec === 'danger' && (
            <div className="sec" style={{ paddingTop: 0 }}>
              <div><h2 style={{ color: 'var(--err)' }}>Loyihani o'chirish</h2><p>Loyiha va muhitlari o'chadi. {services} ta servis ishlashda davom etadi va guruhlanmagan servislarga o'tadi.</p></div>
              <div className="fs"><div><button className="btn danger" disabled={busy || !g.can_manage}
                onClick={() => confirm(`"${g.name}" loyihasi o'chirilsinmi? Servislar o'chmaydi.`) && run(async () => { await post(`/api/projects/${g.id}/delete`); navigate('/'); })}><Ic n="trash" s={15} /> Loyihani o'chirish</button></div></div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
