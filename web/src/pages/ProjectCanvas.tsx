import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Bot, Database, ExternalLink, Globe, Layers, Lock, Maximize2, Minus, Monitor, Plus, X } from 'lucide-react';
import { post, type App, type AppDetail, type Database as Db } from '../api';
import { ago, useData } from '../data';
import { navigate } from '../ui';
import { useSession } from '../App';
import { appState, errText } from './groups';

const W = 280, WDB = 240, H = 124;
type Pos = Record<string, [number, number]>;
type Node = { id: string; kind: 'app'; app: App } | { id: string; kind: 'db'; db: Db };

const store = (k: string): Pos => { try { return JSON.parse(localStorage.getItem(k) || '{}'); } catch { return {}; } };
const save = (k: string, p: Pos) => { try { localStorage.setItem(k, JSON.stringify(p)); } catch { /* private mode */ } };
const host = (u: string | null) => (u ? u.replace(/^https?:\/\//, '') : '');
const repoName = (r: string) => r.replace(/^(https:\/\/|git@)github\.com[/:]/, '').replace(/\.git$/, '');

function appIcon(a: App) {
  const t = a.current?.type || a.type;
  if (t === 'bot') return Bot;
  if (a.public === 0) return Lock;
  return t === 'static' ? Layers : Monitor;
}

/** Status line under a node, the design's way: a solid dot with a halo, or a spinning ring while it builds. */
function NodeState({ a }: { a: App }) {
  const st = appState(a);
  if (st === 'building') return <div className="pn-state pn-build"><span className="pn-spin" />Build{a.last_deploy?.started ? ` (${ago(a.last_deploy.started)})` : ''}</div>;
  if (st === 'failed') return <div className="pn-state pn-bad"><span className="pn-dot" />Xato</div>;
  if (st === 'running') return <div className="pn-state pn-ok"><span className="pn-dot" />Online</div>;
  return <div className="pn-state pn-off"><span className="pn-dot" />To'xtagan</div>;
}

/** Railway-style board (Project.dc.html): service cards on dots, dragged where you like, databases wired to their apps. */
export default function ProjectCanvas({ pid, envId, apps, addMenu }: { pid: number; envId: number; apps: App[]; addMenu: ReactNode }) {
  const admin = useSession().user.role === 'admin';
  const dbs = useData<{ databases: Db[] }>(admin ? '/api/v1/databases' : null, undefined, 30000);
  const key = `itc_canvas_${pid}_${envId}`;
  const [pos, setPos] = useState<Pos>(() => store(key));
  const [pan, setPan] = useState<[number, number]>([0, 0]);
  const [zoom, setZoom] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const drag = useRef<{ id: string | null; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);

  useEffect(() => { setPos(store(key)); setOpen(null); }, [key]);

  const names = apps.map((a) => a.name);
  const nodes: Node[] = useMemo(() => [
    ...apps.map((a) => ({ id: a.name, kind: 'app' as const, app: a })),
    ...(dbs.data?.databases || []).filter((d) => d.attached.some((n) => names.includes(n))).map((d) => ({ id: `db:${d.name}`, kind: 'db' as const, db: d })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [apps, dbs.data]);

  // not placed yet: services in two columns, databases in a third one to their right
  const at = (n: Node): [number, number] => {
    if (pos[n.id]) return pos[n.id];
    const appsN: Node[] = nodes.filter((x) => x.kind === 'app'), dbN: Node[] = nodes.filter((x) => x.kind === 'db');
    if (n.kind === 'app') { const j = appsN.indexOf(n); return [120 + (j % 2) * (W + 120), 120 + Math.floor(j / 2) * (H + 170)]; }
    // a database sits under the first service that uses it
    const owner = appsN.find((x) => n.db.attached.includes(x.id));
    const j = dbN.indexOf(n);
    if (owner) { const [ox, oy] = at(owner); const k = dbN.filter((x, i) => i < j && x.kind === 'db' && x.db.attached.includes(owner.id)).length; return [ox + k * (WDB + 40), oy + H + 110]; }
    return [120 + 2 * (W + 120), 120 + j * (H + 120)];
  };
  const byId = Object.fromEntries(nodes.map((n) => [n.id, at(n)]));
  const edges = nodes.flatMap((n) => (n.kind === 'db' ? n.db.attached.filter((a) => names.includes(a)).map((a) => [a, n.id] as const) : []));

  function down(e: React.PointerEvent, id: string | null) {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const [ox, oy] = id ? byId[id] : pan;
    drag.current = { id, sx: e.clientX, sy: e.clientY, ox, oy, moved: false };
  }
  function move(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
    d.moved = true;
    if (d.id) setPos((p) => ({ ...p, [d.id as string]: [Math.max(0, Math.round(d.ox + dx / zoom)), Math.max(0, Math.round(d.oy + dy / zoom))] }));
    else setPan([d.ox + dx, d.oy + dy]);
  }
  function up() {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.id && d.moved) setPos((p) => { save(key, p); return p; });
    else if (d.id) setOpen(d.id);
  }
  const sel = nodes.find((n) => n.id === open);

  return (
    <div className="pv-board" onPointerDown={(e) => down(e, null)} onPointerMove={move} onPointerUp={up}
      style={{ backgroundPosition: `${pan[0]}px ${pan[1]}px`, backgroundSize: `${22 * zoom}px ${22 * zoom}px` }}>
      <div className="pv-layer" style={{ transform: `translate(${pan[0]}px, ${pan[1]}px) scale(${zoom})` }}>
        <svg className="pv-edges" width="1" height="1" aria-hidden="true">
          {edges.map(([a, b]) => {
            const [x1, y1] = byId[a], [x2, y2] = byId[b];
            if (x2 >= x1 + W) { // to the right: side to side
              const ax = x1 + W, ay = y1 + H / 2, bx = x2, by = y2 + H / 2, mx = (ax + bx) / 2;
              return <path key={a + b} d={`M${ax} ${ay} C ${mx} ${ay}, ${mx} ${by}, ${bx} ${by}`} />;
            }
            const ax = x1 + W / 2, ay = y1 + H, bx = x2 + WDB / 2, by = y2, my = (ay + by) / 2;
            return <path key={a + b} d={`M${ax} ${ay} C ${ax} ${my}, ${bx} ${my}, ${bx} ${by}`} />;
          })}
        </svg>
        {nodes.map((n) => {
          const [x, y] = byId[n.id];
          if (n.kind === 'db') {
            return (
              <div key={n.id} role="button" tabIndex={0} className={`pv-node${open === n.id ? ' sel' : ''}`} style={{ left: x, top: y, width: WDB }}
                onPointerDown={(e) => down(e, n.id)} onKeyDown={(e) => e.key === 'Enter' && setOpen(n.id)}>
                <div className="pn-head"><span className="pn-ico"><Database size={18} strokeWidth={1.8} /></span><div className="pn-name truncate">{n.db.name}</div></div>
                <div className="pn-host">ichki tarmoq · {n.db.kind}</div>
                <div className={`pn-state ${n.db.state === 'running' ? 'pn-ok' : 'pn-off'}`}><span className="pn-dot" />{n.db.state === 'running' ? 'Online' : n.db.state}</div>
              </div>
            );
          }
          const a = n.app, Icon = appIcon(a);
          return (
            <div key={n.id} role="button" tabIndex={0} className={`pv-node${open === n.id ? ' sel' : ''}`} style={{ left: x, top: y, width: W }}
              onPointerDown={(e) => down(e, n.id)} onKeyDown={(e) => e.key === 'Enter' && setOpen(n.id)}>
              <div className="pn-head"><span className="pn-ico"><Icon size={18} strokeWidth={1.8} /></span><div className="pn-name truncate">{a.name}</div></div>
              <div className={`pn-host truncate${a.url ? ' mono' : ''}`}>{a.url ? host(a.url) : a.public === 0 ? 'ichki tarmoq' : (a.current?.type || a.type || 'servis')}</div>
              <NodeState a={a} />
            </div>
          );
        })}
      </div>
      <div className="pv-add" onPointerDown={(e) => e.stopPropagation()}>{addMenu}</div>
      <div className="pv-zoom" onPointerDown={(e) => e.stopPropagation()}>
        <button className="btn tb-ico" aria-label="Kattalashtirish" onClick={() => setZoom((z) => Math.min(1.5, +(z + 0.1).toFixed(2)))}><Plus size={16} /></button>
        <button className="btn tb-ico" aria-label="Kichiklashtirish" onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.1).toFixed(2)))}><Minus size={16} /></button>
        <button className="btn tb-ico" aria-label="Hammasini ko'rsatish" onClick={() => { setPan([0, 0]); setZoom(1); }}><Maximize2 size={15} /></button>
      </div>
      <div className="pv-hint">Kartalarni suring · bosib tafsilotlarni oching</div>
      {nodes.length === 0 && <div className="pv-empty">Bu muhitda hali servis yo'q. «Qo'shish» orqali qo'shing.</div>}
      {sel && <div onPointerDown={(e) => e.stopPropagation()}><Panel n={sel} onClose={() => setOpen(null)} /></div>}
    </div>
  );
}

type PTab = 'deploys' | 'vars' | 'metrics' | 'console' | 'settings';
const PTABS: [PTab, string][] = [['deploys', 'Deploylar'], ['vars', "O'zgaruvchilar"], ['metrics', 'Metrikalar'], ['console', 'Konsol'], ['settings', 'Sozlamalar']];

/** The service drawer: title, host, and the five tabs of the design. */
function Panel({ n, onClose }: { n: Node; onClose: () => void }) {
  const [tab, setTab] = useState<PTab>('deploys');
  useEffect(() => setTab('deploys'), [n.id]);
  if (n.kind === 'db') {
    return (
      <section className="pv-panel" aria-label="Baza tafsilotlari">
        <div className="pp-head">
          <div style={{ minWidth: 0 }}><h2>{n.db.name}</h2><div className="mono pp-host">{n.db.kind}://{n.db.host}:{n.db.port}</div></div>
          <button className="btn tb-ico" aria-label="Yopish" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="pp-body">
          <div className="pp-tiles">
            <div className="pp-tile"><span>Obraz</span><b className="mono">{n.db.image}</b></div>
            <div className="pp-tile"><span>RAM</span><b className="mono">{n.db.mem_mb} MB</b></div>
          </div>
          <div className="pp-note">Ulangan servislar: <b>{n.db.attached.join(', ') || '—'}</b>. Ulash satri ularning env'ida <span className="mono">DATABASE_URL</span> sifatida turadi.</div>
          <div><button className="btn" onClick={() => navigate('/databases')}>Bazalar sahifasi</button></div>
        </div>
      </section>
    );
  }
  const a = n.app;
  return (
    <section className="pv-panel" aria-label="Servis tafsilotlari">
      <div className="pp-head">
        <div style={{ minWidth: 0 }}>
          <h2 className="truncate">{a.name}</h2>
          <div className="mono pp-host">{a.url ? <a href={a.url} target="_blank" rel="noreferrer">{host(a.url)} <ExternalLink size={11} /></a> : repoName(a.repo)}</div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn" onClick={() => navigate(`/projects/${a.name}`)}>Ochish</button>
          <button className="btn tb-ico" aria-label="Yopish" onClick={onClose}><X size={16} /></button>
        </div>
      </div>
      <div className="pp-tabs" role="tablist">
        {PTABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={`pp-tab${tab === k ? ' on' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      <div className="pp-body"><PanelTab a={a} tab={tab} /></div>
    </section>
  );
}

function PanelTab({ a, tab }: { a: App; tab: PTab }) {
  const d = useData<AppDetail>(`/api/v1/apps/${a.name}`, undefined, tab === 'deploys' ? 5000 : 0);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const can = (a.my_role ?? 'owner') !== 'view';
  async function act(label: string, fn: () => Promise<unknown>) {
    setBusy(label); setMsg('');
    try { await fn(); d.reload(); } catch (x) { setMsg(errText(x)); } finally { setBusy(''); }
  }
  if (tab === 'deploys') {
    const list = d.data?.deploys || [];
    const live = d.data?.current?.deploy_id;
    return (
      <>
        {can && <div><button className="btn btn-primary" disabled={!!busy} onClick={() => act('deploy', () => post(`/api/v1/apps/${a.name}/deploy`, {}))}>{busy === 'deploy' ? 'Boshlanmoqda…' : 'Oxirgi commitni deploy qilish'}</button></div>}
        {msg && <div className="np-err">{msg}</div>}
        {!d.data ? <div className="pp-note">Yuklanmoqda…</div> : list.length === 0 ? <div className="pp-note">Hali deploy yo'q.</div> : (
          <div className="pp-deploys">
            {list.slice(0, 8).map((x) => {
              const on = x.id === live, run = x.state === 'running', bad = x.state === 'failed' || x.state === 'error';
              return (
                <div key={x.id} className={`pp-dep${on ? ' on' : ''}`}>
                  <span className={`pp-badge ${on ? 'b-ok' : run ? 'b-run' : bad ? 'b-bad' : 'b-old'}`}>{on ? 'FAOL' : run ? 'BUILD' : bad ? 'XATO' : 'ESKI'}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="truncate pp-dep-t">{x.message || x.error || 'Deploy'}</div>
                    <div className="pp-dep-s">{x.commit && <span className="mono">{x.commit.slice(0, 7)}</span>}{x.commit ? ' · ' : ''}{ago(x.started)} · {x.by}</div>
                  </div>
                  {!on && !run && !bad && can && x.image
                    ? <button className="btn" disabled={!!busy} onClick={() => act(x.id, () => post(`/api/v1/apps/${a.name}/rollback`, { deploy_id: x.id }))}>{busy === x.id ? '…' : 'Qaytarish'}</button>
                    : <button className="btn" onClick={() => navigate(`/projects/${a.name}/deployments/${x.id}`)}>Loglar</button>}
                </div>
              );
            })}
          </div>
        )}
      </>
    );
  }
  if (tab === 'vars') {
    const keys = d.data?.env || [];
    return (
      <>
        <div className="pp-note">Servis env'idagi kalitlar. Qiymatlar xavfsizlik uchun shu yerda ko'rsatilmaydi.</div>
        {!d.data ? <div className="pp-note">Yuklanmoqda…</div> : keys.length === 0 ? <div className="pp-note">O'zgaruvchi yo'q.</div> : keys.map((k) => (
          <div key={k.key} className="pp-var"><span className="mono">{k.key}</span><span className="mono pp-dim">{'•'.repeat(Math.min(12, k.length || 8))}</span></div>
        ))}
        <div><button className="btn btn-primary" onClick={() => navigate(`/projects/${a.name}/variables`)}>Tahrirlash</button></div>
      </>
    );
  }
  if (tab === 'metrics') {
    return (
      <div className="pp-tiles">
        <div className="pp-tile"><span>CPU</span><b className="mono">{a.stats?.cpu || '—'}</b></div>
        <div className="pp-tile"><span>RAM</span><b className="mono">{a.stats?.mem?.split('/')[0].trim() || '—'}</b></div>
        <div className="pp-tile"><span>Ajratilgan</span><b className="mono">{a.mem_mb} MB · {a.cpus} CPU</b></div>
      </div>
    );
  }
  if (tab === 'console') {
    return (
      <>
        <div className="pp-note">Servis konteyneri ichida buyruq bajaring (web terminal).</div>
        <div><button className="btn btn-primary" onClick={() => navigate(`/projects/${a.name}/terminal`)}>Konsolni ochish</button></div>
      </>
    );
  }
  return (
    <>
      <div className="pp-tiles">
        <div className="pp-tile"><span>Repo</span><b className="mono truncate">{repoName(a.repo)}</b></div>
        <div className="pp-tile"><span>Branch</span><b className="mono">{a.branch}</b></div>
        <div className="pp-tile"><span>Avto-deploy</span><b>{a.autodeploy ? 'Yoqilgan' : "O'chiq"}</b></div>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn btn-primary" onClick={() => navigate(`/projects/${a.name}/settings`)}>Sozlamalarni ochish</button>
        <button className="btn" onClick={() => navigate(`/projects/${a.name}/domains`)}><Globe size={15} />Domenlar</button>
      </div>
    </>
  );
}
