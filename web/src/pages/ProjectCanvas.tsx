import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Database, FileText, Layers, Lock, Maximize, Minus, Monitor, Plus, X } from 'lucide-react';
import { FrameworkLogo, frameworkName, frameworkOf } from '../framework';
import { get, type App, type Database as Db } from '../api';
import { ago, useData } from '../data';
import { navigate } from '../ui';
import { useSession } from '../App';
import { appState } from './groups';
import { DbDetail, kindLabel, SqliteView, type SqliteFile } from './DbTools';

const W = 280, H = 128, GAP_X = 96, GAP_Y = 88, PAD = 72;
type Pos = Record<string, [number, number]>;
type Node = { id: string; kind: 'app'; app: App } | { id: string; kind: 'db'; db: Db } | { id: string; kind: 'sqlite'; app: string; file: SqliteFile };
type View = { x: number; y: number; z: number };

const store = (k: string): Pos => { try { return JSON.parse(localStorage.getItem(k) || '{}'); } catch { return {}; } };
const save = (k: string, p: Pos) => { try { localStorage.setItem(k, JSON.stringify(p)); } catch { /* private mode */ } };
const host = (u: string | null) => (u ? u.replace(/^https?:\/\//, '') : '');
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const hits = (a: [number, number], b: [number, number]) => Math.abs(a[0] - b[0]) < W + 24 && Math.abs(a[1] - b[1]) < H + 24;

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

/** Where the cards go when nobody placed them yet: services row by row, a database under the first service
 *  that uses it, never on top of a card that is already there. */
function layout(nodes: Node[], pos: Pos): Pos {
  const out: Pos = {};
  const taken: [number, number][] = [];
  for (const n of nodes) if (pos[n.id]) { out[n.id] = pos[n.id]; taken.push(pos[n.id]); }
  const free = (want: [number, number]): [number, number] => {
    const [x0, y0] = want;
    for (let r = 0; r < 60; r++) {
      for (let c = 0; c <= r; c++) {
        for (const [dx, dy] of [[r, c], [c, r]]) { // side by side first, then the next row
          const p: [number, number] = [x0 + dx * (W + GAP_X), y0 + dy * (H + GAP_Y)];
          if (!taken.some((t) => hits(t, p))) return p;
        }
      }
    }
    return [x0, y0 + taken.length * (H + GAP_Y)];
  };
  const put = (id: string, want: [number, number]) => { const p = free(want); out[id] = p; taken.push(p); };
  for (const n of nodes) if (n.kind === 'app' && !out[n.id]) put(n.id, [0, 0]);
  // wired databases first, so each gets the spot under its service
  const dbs = nodes.filter((n) => n.kind === 'db').sort((a, b) => Number(!(a.kind === 'db' && a.db.attached.length)) - Number(!(b.kind === 'db' && b.db.attached.length)));
  for (const n of dbs) {
    if (n.kind !== 'db' || out[n.id]) continue;
    const owner = n.db.attached.find((a) => out[a]);
    put(n.id, owner ? [out[owner][0], out[owner][1] + H + GAP_Y] : [0, H + GAP_Y]);
  }
  for (const n of nodes) {
    if (n.kind !== 'sqlite' || out[n.id]) continue;
    put(n.id, out[n.app] ? [out[n.app][0], out[n.app][1] + H + GAP_Y] : [0, H + GAP_Y]);
  }
  return out;
}

/** SQLite files inside the board's running services (looked up once, then every 2 minutes). */
function useSqlite(apps: App[]): Record<string, SqliteFile[]> {
  const [found, setFound] = useState<Record<string, SqliteFile[]>>({});
  const names = apps.filter((a) => appState(a) === 'running' && (a.my_role ?? 'owner') !== 'view').map((a) => a.name).join(',');
  useEffect(() => {
    let live = true;
    const scan = () => Promise.all(names.split(',').filter(Boolean).map((n) =>
      get<{ files: SqliteFile[] }>(`/api/v1/apps/${n}/sqlite`, { tables: 0 }).then((r) => [n, r.files || []] as const, () => [n, []] as const)))
      .then((all) => { if (live) setFound(Object.fromEntries(all)); });
    scan();
    const t = window.setInterval(scan, 120000);
    return () => { live = false; window.clearInterval(t); };
  }, [names]);
  return found;
}

/** Phones (and the Telegram Mini App): the board turns into a list — a canvas of tiny cards helps nobody there. */
function useNarrow(): boolean {
  const q = '(max-width: 640px)';
  const [narrow, setNarrow] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setNarrow(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}

/** A wire between two cards: out of the facing sides, a soft S-curve between them. */
function wire(a: [number, number], b: [number, number]): string {
  const [ax, ay] = [a[0] + W / 2, a[1] + H / 2], [bx, by] = [b[0] + W / 2, b[1] + H / 2];
  if (Math.abs(bx - ax) > Math.abs(by - ay)) {
    const s = Math.sign(bx - ax), x1 = ax + (s * W) / 2, x2 = bx - (s * W) / 2, m = (x1 + x2) / 2;
    return `M${x1} ${ay} C ${m} ${ay}, ${m} ${by}, ${x2} ${by}`;
  }
  const s = Math.sign(by - ay) || 1, y1 = ay + (s * H) / 2, y2 = by - (s * H) / 2, m = (y1 + y2) / 2;
  return `M${ax} ${y1} C ${ax} ${m}, ${bx} ${m}, ${bx} ${y2}`;
}

/** Railway-style board: service and database cards on dots, wired where a database is attached.
 *  Cards are dragged anywhere inside the board and stay there; opening the board shows all of them. */
export default function ProjectCanvas({ pid, envId, apps, dbNames, onAdd, selected, onSelect }: {
  pid: number; envId: number; apps: App[]; dbNames: string[]; onAdd: (() => void) | null;
  selected: string | null; onSelect: (name: string | null) => void;
}) {
  const staff = useSession().user.role === 'admin';
  const dbs = useData<{ databases: Db[] }>('/api/me/databases', undefined, 30000);
  const sqlite = useSqlite(apps);
  const narrow = useNarrow();
  const key = `itc_canvas_${pid}_${envId}`;
  const [pos, setPos] = useState<Pos>(() => store(key));
  const [view, setView] = useState<View>({ x: PAD, y: PAD, z: 1 });
  const [anim, setAnim] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const drag = useRef<{ id: string | null; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const board = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  useEffect(() => { setPos(store(key)); setOpen(null); }, [key]);

  const names = apps.map((a) => a.name);
  const nodes: Node[] = useMemo(() => [
    ...apps.map((a) => ({ id: a.name, kind: 'app' as const, app: a })),
    // a database belongs here when it was put in this environment, or one of its services is here
    ...(dbs.data?.databases || []).filter((d) => dbNames.includes(d.name) || d.attached.some((n) => names.includes(n)))
      .map((d) => ({ id: `db:${d.name}`, kind: 'db' as const, db: d })),
    // a SQLite file the service's own code made shows as its database too
    ...apps.flatMap((a) => (sqlite[a.name] || []).map((f) => ({ id: `sq:${a.name}:${f.path}`, kind: 'sqlite' as const, app: a.name, file: f }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [apps, dbs.data, dbNames.join(), sqlite]);
  const byId = useMemo(() => layout(nodes, pos), [nodes, pos]);
  const edges = nodes.flatMap((n) => (n.kind === 'db' ? n.db.attached.filter((a) => names.includes(a)).map((a) => [a, n.id] as const)
    : n.kind === 'sqlite' ? [[n.app, n.id] as const] : []));

  /** Glide the view instead of jumping. */
  const glide = useCallback((v: View) => { setAnim(true); setView(v); window.setTimeout(() => setAnim(false), 380); }, []);

  /** Every card in view, centred; never zoomed in past 100%. */
  const fit = useCallback((smooth: boolean) => {
    const el = board.current;
    const pts = Object.values(byId);
    if (!el || !pts.length) return;
    const bw = el.clientWidth, bh = el.clientHeight;
    const x0 = Math.min(...pts.map((p) => p[0])), y0 = Math.min(...pts.map((p) => p[1]));
    const x1 = Math.max(...pts.map((p) => p[0])) + W, y1 = Math.max(...pts.map((p) => p[1])) + H;
    const z = clamp(Math.min((bw - PAD * 2) / (x1 - x0), (bh - PAD * 2) / (y1 - y0)), 0.4, 1);
    const v = { z, x: (bw - (x1 - x0) * z) / 2 - x0 * z, y: (bh - (y1 - y0) * z) / 2 - y0 * z };
    if (smooth) glide(v); else setView(v);
  }, [byId, glide]);

  // a new set of cards (first load, another environment, a card added or gone): show them all
  const ids = nodes.map((n) => n.id).join('|');
  useEffect(() => { fit(false); }, [ids, envId]); // eslint-disable-line react-hooks/exhaustive-deps

  // the side panel covers the right of the board: glide the chosen card into the strip still visible
  useEffect(() => {
    const id = selected ?? open;
    if (!id) return;
    const t = window.setTimeout(() => {
      const el = board.current, side = el?.parentElement?.querySelector('.svc-side');
      const xy = byId[id];
      if (!el || !xy) return;
      const v = viewRef.current;
      const edge = side ? side.getBoundingClientRect().left - el.getBoundingClientRect().left : el.clientWidth;
      const left = v.x + xy[0] * v.z, right = left + W * v.z, top = v.y + xy[1] * v.z;
      const room = edge - 32;
      let x = v.x;
      if (right > room || left < 24) x = Math.max(24, (room - W * v.z) / 2) - xy[0] * v.z;
      const y = top < 24 || top + H * v.z > el.clientHeight - 24 ? (el.clientHeight - H * v.z) / 2 - xy[1] * v.z : v.y;
      if (x !== v.x || y !== v.y) glide({ ...v, x, y });
    }, 30);
    return () => window.clearTimeout(t);
  }, [selected, open]); // eslint-disable-line react-hooks/exhaustive-deps

  // wheel pans the board, ctrl/⌘ + wheel (and a trackpad pinch) zooms around the pointer
  useEffect(() => {
    const el = board.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('.svc-side, .pv-ctl, .pv-add')) return;
      e.preventDefault();
      setView((v) => {
        if (!e.ctrlKey && !e.metaKey) return { ...v, x: v.x - e.deltaX, y: v.y - e.deltaY };
        const r = el.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
        const z = clamp(v.z * Math.exp(-e.deltaY * 0.0025), 0.4, 1.6);
        return { z, x: px - ((px - v.x) * z) / v.z, y: py - ((py - v.y) * z) / v.z };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const zoomBy = (f: number) => {
    const el = board.current;
    if (!el) return;
    const v = viewRef.current, px = el.clientWidth / 2, py = el.clientHeight / 2, z = clamp(+(v.z * f).toFixed(2), 0.4, 1.6);
    glide({ z, x: px - ((px - v.x) * z) / v.z, y: py - ((py - v.y) * z) / v.z });
  };

  function down(e: React.PointerEvent, id: string | null) {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const [ox, oy] = id ? byId[id] : [view.x, view.y];
    drag.current = { id, sx: e.clientX, sy: e.clientY, ox, oy, moved: false };
  }
  function move(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
    d.moved = true;
    if (!d.id) { setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy })); return; }
    // a card stays inside the visible board: it can't be dropped somewhere you'd have to hunt for it
    const el = board.current!, v = viewRef.current;
    const x = clamp(d.ox + dx / v.z, (8 - v.x) / v.z, (el.clientWidth - 8 - v.x) / v.z - W);
    const y = clamp(d.oy + dy / v.z, (8 - v.y) / v.z, (el.clientHeight - 8 - v.y) / v.z - H);
    setPos((p) => ({ ...p, [d.id as string]: [Math.round(x), Math.round(y)] }));
  }
  function up() {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.id && d.moved) setPos((p) => { save(key, { ...byId, ...p }); return { ...byId, ...p }; });
    else if (d.id) pick(d.id);
  }
  const closeDb = () => { setClosing(true); window.setTimeout(() => { setClosing(false); setOpen(null); }, 180); };
  function pick(id: string) {
    if (id.startsWith('db:') || id.startsWith('sq:')) { onSelect(null); setOpen(open === id ? null : id); return; }
    setOpen(null);
    onSelect(selected === id ? null : id);
  }
  const sel = nodes.find((n) => n.id === open);

  function sidePanels() {
    return (
      <>
      {sel?.kind === 'db' && <div onPointerDown={(e) => e.stopPropagation()}><DbPanel db={sel.db} staff={staff} leaving={closing} onClose={closeDb} onOpen={(a) => { setOpen(null); onSelect(a); }} onChanged={dbs.reload} /></div>}
        {sel?.kind === 'sqlite' && (
          <div onPointerDown={(e) => e.stopPropagation()}>
            <section className={`svc-side${closing ? ' out' : ''}`} aria-label={`${sel.file.path} fayli`}>
              <header className="svp-head">
                <span className="svp-ico pn-ico-db pn-ico-sq"><FileText size={20} strokeWidth={1.8} /></span>
                <h2 className="truncate">{sel.file.path.split('/').pop()}</h2>
                <span className="grow" />
                <button className="btn tb-ico svp-x" aria-label="Yopish" title="Yopish" onClick={closeDb}><X size={18} /></button>
              </header>
              <div className="svp-body"><div className="svp-pane">
                <div className="svp-meta"><span>SQLite</span><span className="mono">{sel.file.path}</span>
                  <button className="btn btn-sm" onClick={() => { setOpen(null); onSelect(sel.app); }}><Monitor size={14} />{sel.app}</button></div>
                <SqliteView app={sel.app} focus={sel.file.path} />
              </div></div>
            </section>
          </div>
        )}
      </>
    );
  }

  if (narrow) {
    // each service, then what it uses (its databases and SQLite files) right under it
    const used = new Set<string>();
    const rows: { n: Node; child: boolean }[] = [];
    for (const n of nodes) {
      if (n.kind !== 'app') continue;
      rows.push({ n, child: false });
      for (const m of nodes) {
        if ((m.kind === 'db' && m.db.attached.includes(n.id)) || (m.kind === 'sqlite' && m.app === n.id)) {
          if (!used.has(m.id)) { used.add(m.id); rows.push({ n: m, child: true }); }
        }
      }
    }
    for (const n of nodes) if (n.kind !== 'app' && !used.has(n.id)) rows.push({ n, child: false });
    return (
      <div className="pv-mlist">
        {onAdd && <button className="btn pv-madd" onClick={onAdd}><Plus size={16} />Qo'shish</button>}
        {rows.map(({ n, child }) => {
          const on = n.kind === 'app' ? selected === n.id : open === n.id;
          const cls = `pv-mcard${child ? ' child' : ''}${on ? ' sel' : ''}`;
          if (n.kind === 'app') {
            const a = n.app, Icon = appIcon(a);
            return (
              <button key={n.id} className={cls} onClick={() => pick(n.id)}>
                <span className="pn-ico"><FrameworkLogo type={frameworkOf(a)} size={30} fallback={<Icon size={18} strokeWidth={1.8} />} /></span>
                <span className="grow"><b className="truncate">{a.name}</b>
                  <small className={`truncate${a.url ? ' mono' : ''}`}>{a.url ? host(a.url) : frameworkName(frameworkOf(a)) || 'ichki servis'}</small></span>
                <NodeState a={a} />
              </button>
            );
          }
          const db = n.kind === 'db';
          const up = db ? n.db.state === 'running' : true;
          return (
            <button key={n.id} className={cls} onClick={() => pick(n.id)}>
              <span className={`pn-ico pn-ico-db${db ? '' : ' pn-ico-sq'}`}>{db ? <Database size={18} strokeWidth={1.8} /> : <FileText size={18} strokeWidth={1.8} />}</span>
              <span className="grow"><b className="truncate">{db ? n.db.name : n.file.path.split('/').pop()}</b>
                <small className="truncate">{db ? `${kindLabel(n.db.kind)} · ichki tarmoq` : `SQLite · ${n.app} ichida`}</small></span>
              <div className={`pn-state ${up ? 'pn-ok' : 'pn-off'}`}><span className="pn-dot" />{db ? (up ? 'Online' : n.db.state) : 'Fayl'}</div>
            </button>
          );
        })}
        {nodes.length === 0 && (
          <div className="pv-empty pv-empty-m">
            <b>Bu muhit hali bo'sh</b>
            <span>GitHub repozitoriy, baza yoki mavjud servisni qo'shing.</span>
          </div>
        )}
        {sidePanels()}
      </div>
    );
  }

  return (
    <div ref={board} className={`pv-board${anim ? ' pv-anim' : ''}`} onPointerDown={(e) => down(e, null)} onPointerMove={move} onPointerUp={up}
      style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${22 * view.z}px ${22 * view.z}px` }}>
      <div className="pv-layer" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
        <svg className="pv-edges" width="1" height="1" aria-hidden="true">
          {edges.map(([a, b]) => byId[a] && byId[b] && (
            <g key={a + b} className={selected === a || open === b ? 'on' : ''}>
              <path d={wire(byId[a], byId[b])} />
            </g>
          ))}
        </svg>
        {nodes.map((n) => {
          const [x, y] = byId[n.id];
          const on = n.kind === 'app' ? selected === n.id : open === n.id;
          if (n.kind === 'sqlite') {
            return (
              <div key={n.id} role="button" tabIndex={0} className={`pv-node pv-node-db${on ? ' sel' : ''}`} style={{ left: x, top: y, width: W, minHeight: H }} aria-pressed={on}
                onPointerDown={(e) => down(e, n.id)} onKeyDown={(e) => e.key === 'Enter' && pick(n.id)}>
                <div className="pn-head"><span className="pn-ico pn-ico-db pn-ico-sq"><FileText size={18} strokeWidth={1.8} /></span><div className="pn-name truncate">{n.file.path.split('/').pop()}</div></div>
                <div className="pn-host truncate">SQLite · {n.app} ichida</div>
                <div className="pn-state pn-ok"><span className="pn-dot" />Fayl</div>
              </div>
            );
          }
          if (n.kind === 'db') {
            const up = n.db.state === 'running';
            return (
              <div key={n.id} role="button" tabIndex={0} className={`pv-node pv-node-db${on ? ' sel' : ''}`} style={{ left: x, top: y, width: W, minHeight: H }} aria-pressed={on}
                onPointerDown={(e) => down(e, n.id)} onKeyDown={(e) => e.key === 'Enter' && pick(n.id)}>
                <div className="pn-head"><span className="pn-ico pn-ico-db"><Database size={18} strokeWidth={1.8} /></span><div className="pn-name truncate">{n.db.name}</div></div>
                <div className="pn-host">{kindLabel(n.db.kind)} · ichki tarmoq</div>
                <div className={`pn-state ${up ? 'pn-ok' : 'pn-off'}`}><span className="pn-dot" />{up ? 'Online' : n.db.state}</div>
              </div>
            );
          }
          const a = n.app, Icon = appIcon(a);
          return (
            <div key={n.id} role="button" tabIndex={0} className={`pv-node${on ? ' sel' : ''}`} style={{ left: x, top: y, width: W, minHeight: H }} aria-pressed={on}
              onPointerDown={(e) => down(e, n.id)} onKeyDown={(e) => e.key === 'Enter' && pick(n.id)}>
              <div className="pn-head"><span className="pn-ico"><FrameworkLogo type={frameworkOf(a)} size={30} fallback={<Icon size={18} strokeWidth={1.8} />} /></span><div className="pn-name truncate">{a.name}</div></div>
              <div className={`pn-host truncate${a.url ? ' mono' : ''}`}>{a.url ? host(a.url) : a.public === 0 ? 'ichki tarmoq' : (frameworkName(frameworkOf(a)) || a.current?.type || a.type || 'servis')}</div>
              <NodeState a={a} />
            </div>
          );
        })}
      </div>
      {onAdd && <div className="pv-add" onPointerDown={(e) => e.stopPropagation()}><button className="btn pv-addbtn" onClick={onAdd}><Plus size={16} />Qo'shish</button></div>}
      <div className="pv-ctl" onPointerDown={(e) => e.stopPropagation()} role="toolbar" aria-label="Ko'rinish">
        <button aria-label="Kattalashtirish" title="Kattalashtirish" onClick={() => zoomBy(1.2)}><Plus size={16} /></button>
        <button aria-label="Kichiklashtirish" title="Kichiklashtirish" onClick={() => zoomBy(1 / 1.2)}><Minus size={16} /></button>
        <button aria-label="Hammasini ko'rsatish" title="Hammasini ko'rsatish" onClick={() => fit(true)}><Maximize size={15} /></button>
      </div>
      {nodes.length === 0 && (
        <div className="pv-empty" onPointerDown={(e) => e.stopPropagation()}>
          <b>Bu muhit hali bo'sh</b>
          <span>GitHub repozitoriy, baza yoki mavjud servisni qo'shing.</span>
          {onAdd && <button className="btn btn-primary" onClick={onAdd}><Plus size={16} />Qo'shish</button>}
        </div>
      )}
      {sidePanels()}
    </div>
  );
}

/** A database in the same side panel as a service: how to reach it, a console, which services use it. */
function DbPanel({ db, staff, leaving, onClose, onOpen, onChanged }: { db: Db; staff: boolean; leaving: boolean; onClose: () => void; onOpen: (app: string) => void; onChanged: () => void }) {
  const up = db.state === 'running';
  return (
    <section className={`svc-side${leaving ? ' out' : ''}`} aria-label={`${db.name} bazasi`}>
      <header className="svp-head">
        <span className="svp-ico pn-ico-db"><Database size={20} strokeWidth={1.8} /></span>
        <h2 className="truncate">{db.name}</h2>
        <span className="grow" />
        <button className="btn tb-ico svp-x" aria-label="Yopish" title="Yopish" onClick={onClose}><X size={18} /></button>
      </header>
      <div className="svp-body">
        <div className="svp-pane">
          <div className="svp-meta">
            <span className={`pn-state ${up ? 'pn-ok' : 'pn-off'}`}><span className="pn-dot" />{up ? 'Online' : db.state}</span>
            <span>{kindLabel(db.kind)}</span><span className="mono">{db.image}</span><span>{db.mem_mb} MB RAM</span>
            <span>{db.owner_login || db.created_by}, {ago(db.created_at)}</span>
          </div>
          <div className="svp-card">
            <div className="svp-card-h">Ulangan servislar</div>
            {db.attached.length === 0 ? <div className="svp-card-empty">Hali hech qaysi servisga ulanmagan — «Sozlamalar» bo'limida ulang.</div>
              : db.attached.map((a) => <button key={a} className="svp-link-row" onClick={() => onOpen(a)}><Monitor size={15} /><span className="grow truncate">{a}</span><span className="dim">ochish →</span></button>)}
          </div>
          <DbDetail db={db} onChanged={onChanged} onDeleted={() => { onChanged(); onClose(); }} />
          {staff && <div><button className="btn" onClick={() => navigate('/admin/databases')}>Barcha bazalar</button></div>}
        </div>
      </div>
    </section>
  );
}
