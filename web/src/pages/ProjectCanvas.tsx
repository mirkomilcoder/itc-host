import { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Database, ExternalLink, GitBranch, Github, Globe, Lock, Maximize2, Minus, Plus, RotateCw, X } from 'lucide-react';
import { post, type App, type Database as Db } from '../api';
import { ago, useData } from '../data';
import { navigate } from '../ui';
import { useSession } from '../App';
import { appState, errText } from './groups';

const W = 232, H = 100;
const STATE: Record<string, [string, string]> = {
  running: ['Ishlayapti', 'var(--ok)'], failed: ['Xato', 'var(--bad)'], building: ['Build…', 'var(--accent)'], stopped: ["To'xtagan", 'var(--dim)'],
};
type Pos = Record<string, [number, number]>;
type Node = { id: string; kind: 'app'; app: App } | { id: string; kind: 'db'; db: Db };

const store = (k: string): Pos => { try { return JSON.parse(localStorage.getItem(k) || '{}'); } catch { return {}; } };
const save = (k: string, p: Pos) => { try { localStorage.setItem(k, JSON.stringify(p)); } catch { /* private mode */ } };

function appIcon(a: App) {
  if (a.type === 'bot') return Bot;
  if (a.public === 0) return Lock;
  return Globe;
}

/** Railway-style canvas: services as cards on a dotted board, dragged where you like, databases wired to their apps. */
export default function ProjectCanvas({ pid, envId, apps }: { pid: number; envId: number; apps: App[] }) {
  const admin = useSession().user.role === 'admin';
  const dbs = useData<{ databases: Db[] }>(admin ? '/api/v1/databases' : null, undefined, 30000);
  const key = `itc_canvas_${pid}_${envId}`;
  const [pos, setPos] = useState<Pos>(() => store(key));
  const [pan, setPan] = useState<[number, number]>([0, 0]);
  const [zoom, setZoom] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const board = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string | null; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);

  useEffect(() => { setPos(store(key)); setOpen(null); }, [key]);

  const names = apps.map((a) => a.name);
  const nodes: Node[] = useMemo(() => [
    ...apps.map((a) => ({ id: a.name, kind: 'app' as const, app: a })),
    ...(dbs.data?.databases || []).filter((d) => d.attached.some((n) => names.includes(n))).map((d) => ({ id: `db:${d.name}`, kind: 'db' as const, db: d })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [apps, dbs.data]);

  // nodes nobody placed yet: apps on a row, databases below them
  const at = (n: Node): [number, number] => {
    if (pos[n.id]) return pos[n.id];
    const apps_ = nodes.filter((x) => x.kind === 'app'), dbs_ = nodes.filter((x) => x.kind === 'db');
    const row: Node[] = n.kind === 'app' ? apps_ : dbs_;
    const j = row.indexOf(n);
    return [64 + (j % 3) * (W + 72), (n.kind === 'app' ? 56 : 56 + Math.ceil(apps_.length / 3) * (H + 80)) + Math.floor(j / 3) * (H + 56)];
  };
  const edges = nodes.flatMap((n) => (n.kind === 'db' ? n.db.attached.filter((a) => names.includes(a)).map((a) => [a, n.id] as const) : []));
  const byId = Object.fromEntries(nodes.map((n) => [n.id, at(n)]));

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
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (!d.moved) return;
    if (d.id) setPos((p) => ({ ...p, [d.id as string]: [Math.round(d.ox + dx / zoom), Math.round(d.oy + dy / zoom)] }));
    else setPan([d.ox + dx, d.oy + dy]);
  }
  function up() {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.id && d.moved) setPos((p) => { save(key, p); return p; });
    else if (d.id) setOpen(d.id);
    else if (!d.moved) setOpen(null);
  }
  const reset = () => { setPos({}); save(key, {}); setPan([0, 0]); setZoom(1); };
  const sel = nodes.find((n) => n.id === open);

  return (
    <div className="pc-wrap">
      <div ref={board} className="pc-board" onPointerDown={(e) => down(e, null)} onPointerMove={move} onPointerUp={up}
        style={{ backgroundPosition: `${pan[0]}px ${pan[1]}px`, backgroundSize: `${22 * zoom}px ${22 * zoom}px` }}>
        <div className="pc-layer" style={{ transform: `translate(${pan[0]}px, ${pan[1]}px) scale(${zoom})` }}>
          <svg className="pc-edges" width="1" height="1" aria-hidden="true">
            {edges.map(([a, b]) => {
              const [x1, y1] = byId[a], [x2, y2] = byId[b];
              const ax = x1 + W / 2, ay = y1 + H, bx = x2 + W / 2, by = y2, my = (ay + by) / 2;
              return <path key={a + b} d={`M${ax},${ay} C${ax},${my} ${bx},${my} ${bx},${by}`} />;
            })}
          </svg>
          {nodes.map((n) => {
            const [x, y] = byId[n.id];
            if (n.kind === 'db') {
              return (
                <button key={n.id} className={`pc-node${open === n.id ? ' on' : ''}`} style={{ left: x, top: y, width: W }}
                  onPointerDown={(e) => down(e, n.id)} onKeyDown={(e) => e.key === 'Enter' && setOpen(n.id)}>
                  <span className="pc-head"><span className="pc-ico"><Database size={16} /></span><b className="truncate">{n.db.name}</b></span>
                  <span className="pc-sub dim mono">{n.db.kind}</span>
                  <span className="pc-state"><span className="dot" style={{ background: n.db.state === 'running' ? 'var(--ok)' : 'var(--dim)' }} />{n.db.state === 'running' ? 'Ishlayapti' : n.db.state}</span>
                </button>
              );
            }
            const a = n.app, [label, color] = STATE[appState(a)] || STATE.stopped, Icon = appIcon(a);
            return (
              <button key={n.id} className={`pc-node${open === n.id ? ' on' : ''}`} style={{ left: x, top: y, width: W }}
                onPointerDown={(e) => down(e, n.id)} onKeyDown={(e) => e.key === 'Enter' && setOpen(n.id)}>
                <span className="pc-head"><span className="pc-ico"><Icon size={16} /></span><b className="truncate">{a.name}</b></span>
                <span className="pc-sub dim truncate">{a.url ? a.url.replace(/^https?:\/\//, '') : a.repo.replace(/^(https:\/\/|git@)github\.com[/:]/, '').replace(/\.git$/, '')}</span>
                <span className="pc-state"><span className="dot" style={{ background: color }} />{label}{a.last_deploy && <span className="dim"> · {ago(a.last_deploy.started)}</span>}</span>
              </button>
            );
          })}
        </div>
        <div className="pc-tools" onPointerDown={(e) => e.stopPropagation()}>
          <button className="icon-btn" aria-label="Kattalashtirish" onClick={() => setZoom((z) => Math.min(1.5, +(z + 0.1).toFixed(2)))}><Plus size={16} /></button>
          <button className="icon-btn" aria-label="Kichraytirish" onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.1).toFixed(2)))}><Minus size={16} /></button>
          <button className="icon-btn" aria-label="Markazga qaytarish" onClick={() => { setPan([0, 0]); setZoom(1); }}><Maximize2 size={15} /></button>
          <button className="icon-btn" aria-label="Joylashuvni tiklash" title="Joylashuvni tiklash" onClick={reset}><RotateCw size={15} /></button>
        </div>
        <span className="pc-hint dim">Tugunlarni sudrab joylang · fonni sudrab suring</span>
      </div>
      {sel && <Panel n={sel} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Panel({ n, onClose }: { n: Node; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  if (n.kind === 'db') {
    return (
      <aside className="pc-panel" aria-label={n.db.name}>
        <div className="pc-panel-head"><Database size={18} /><b className="grow truncate">{n.db.name}</b><button className="icon-btn" aria-label="Yopish" onClick={onClose}><X size={16} /></button></div>
        <dl className="pc-dl">
          <dt>Turi</dt><dd className="mono">{n.db.image}</dd>
          <dt>Ichki manzil</dt><dd className="mono">{n.db.host}:{n.db.port}</dd>
          <dt>Ulangan</dt><dd>{n.db.attached.join(', ') || '—'}</dd>
          <dt>RAM</dt><dd>{n.db.mem_mb} MB</dd>
        </dl>
        <button className="btn" onClick={() => navigate('/databases')}>Bazalar sahifasi</button>
      </aside>
    );
  }
  const a = n.app, [label, color] = STATE[appState(a)] || STATE.stopped;
  const repo = a.repo.replace(/^(https:\/\/|git@)github\.com[/:]/, '').replace(/\.git$/, '');
  return (
    <aside className="pc-panel" aria-label={a.name}>
      <div className="pc-panel-head"><b className="grow truncate">{a.name}</b><button className="icon-btn" aria-label="Yopish" onClick={onClose}><X size={16} /></button></div>
      <span className="pc-state"><span className="dot" style={{ background: color }} />{label}</span>
      {a.url && <a className="pc-url" href={a.url} target="_blank" rel="noreferrer">{a.url.replace(/^https?:\/\//, '')}<ExternalLink size={13} /></a>}
      <dl className="pc-dl">
        <dt>Repo</dt><dd className="truncate"><Github size={13} /> {repo}{a.repo.startsWith('git@') && <Lock size={12} className="dim" />}</dd>
        <dt>Branch</dt><dd className="mono"><GitBranch size={13} /> {a.branch}</dd>
        <dt>Oxirgi deploy</dt><dd>{a.last_deploy ? `${ago(a.last_deploy.started)}${a.last_deploy.commit ? ` · ${a.last_deploy.commit.slice(0, 7)}` : ''}` : '—'}</dd>
        <dt>Resurs</dt><dd>{a.mem_mb} MB · {a.cpus} CPU{a.stats?.mem ? ` · ${a.stats.mem.split('/')[0].trim()}` : ''}</dd>
      </dl>
      {msg && <div className="notice notice-bad" role="alert">{msg}</div>}
      <div className="pc-actions">
        <button className="btn btn-primary" onClick={() => navigate(`/projects/${a.name}`)}>Servisni ochish</button>
        {(a.my_role ?? 'owner') !== 'view' && <button className="btn" disabled={busy} onClick={async () => {
          setBusy(true); setMsg(null);
          try { await post(`/api/v1/apps/${a.name}/deploy`, {}); navigate(`/projects/${a.name}/deployments`); } catch (x) { setMsg(errText(x)); setBusy(false); }
        }}>{busy ? 'Boshlanmoqda…' : 'Deploy'}</button>}
      </div>
    </aside>
  );
}
