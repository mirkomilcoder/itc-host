import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Database, FileText, Layers, Lock, Monitor, Plus } from 'lucide-react';
import { FrameworkLogo, frameworkName, frameworkOf } from '../framework';
import { get, post, type App, type Database as Db } from '../api';
import { ago, useData } from '../data';
import { navigate } from '../ui';
import { useSession } from '../App';
import { appState } from './groups';
import { DbDetail, kindLabel, SqliteView, type SqliteFile } from './DbTools';
import { Ic } from '../console/kit';
import { InkTabs, PvMenu, type MenuEntry } from './project/Chrome';
import { tx } from '../console/i18n';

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

/** Status line under a node, the design's way: a live dot, a spinner while it builds, an alert when it failed. */
function NodeState({ a }: { a: App }) {
  const st = appState(a);
  if (st === 'building') return <div className="rst ac"><span className="spin" /><span>Build{a.last_deploy?.started ? ` (${ago(a.last_deploy.started)})` : ''}…</span></div>;
  if (st === 'failed') return <div className="rst err"><Ic n="alert" s={15} /><span>Build xato{a.last_deploy?.started ? ` · ${ago(a.last_deploy.started)}` : ''}</span></div>;
  if (st === 'running') return <div className="rst ok"><span className="live" /><span>{tx('Online')}</span></div>;
  return <div className="rst"><Ic n="stop" s={15} /><span>To'xtagan</span></div>;
}

/** The phone list keeps its compact status pill. */
function ListState({ a }: { a: App }) {
  const st = appState(a);
  if (st === 'building') return <div className="pn-state pn-build"><span className="pn-spin" />Build</div>;
  if (st === 'failed') return <div className="pn-state pn-bad"><span className="pn-dot" />Xato</div>;
  if (st === 'running') return <div className="pn-state pn-ok"><span className="pn-dot" />{tx('Online')}</div>;
  return <div className="pn-state pn-off"><span className="pn-dot" />To'xtagan</div>;
}

/** Where the cards go when nobody placed them yet: services row by row, a database under the first service
 *  that uses it, never on top of a card that is already there.
 *  A saved spot is kept unless another card already stands there (an old drop, or a card added later):
 *  then the card moves to the nearest free spot, so no service ever hides behind a database.
 *  `first` (the card just dragged) keeps its spot; services come before databases; `loose` keeps overlaps
 *  while a card is being dragged, so the others don't jump around under the pointer. */
function layout(nodes: Node[], pos: Pos, first: string | null = null, loose = false): Pos {
  const out: Pos = {};
  const taken: [number, number][] = [];
  const rank = (n: Node) => (n.id === first ? 0 : n.kind === 'app' ? 1 : n.kind === 'db' ? 2 : 3);
  const order = [...nodes].sort((a, b) => rank(a) - rank(b));
  const bumped: Node[] = [];
  for (const n of order) {
    const p = pos[n.id];
    if (!p) continue;
    if (!loose && taken.some((t) => hits(t, p))) { bumped.push(n); continue; }
    out[n.id] = p; taken.push(p);
  }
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
  for (const n of bumped) put(n.id, pos[n.id]);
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

/** A wire between two cards, the design's geometry: side to side when they stand apart, else top to bottom. */
function wire(a: [number, number], b: [number, number]): string {
  if (b[0] >= a[0] + W + 24 || b[0] + W + 24 <= a[0]) {
    const h = b[0] > a[0] ? 1 : -1;
    const x1 = h > 0 ? a[0] + W : a[0], y1 = a[1] + H / 2, x2 = h > 0 ? b[0] : b[0] + W, y2 = b[1] + H / 2;
    const dx = Math.max(50, Math.abs(x2 - x1) / 2) * h;
    return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
  }
  const v = b[1] > a[1] ? 1 : -1;
  const x1 = a[0] + W / 2, y1 = v > 0 ? a[1] + H : a[1], x2 = b[0] + W / 2, y2 = v > 0 ? b[1] : b[1] + H;
  const dy = Math.max(40, Math.abs(y2 - y1) / 2) * v;
  return `M${x1},${y1} C${x1},${y1 + dy} ${x2},${y2 - dy} ${x2},${y2}`;
}

/** Railway-style board: service and database cards on dots, wired where a database is attached.
 *  Cards are dragged anywhere inside the board and stay there; opening the board shows all of them. */
export default function ProjectCanvas({ pid, envId, apps, dbNames, onAdd, selected, onSelect }: {
  pid: number; envId: number; apps: App[]; dbNames: string[]; onAdd: ((start?: 'repo' | 'db') => void) | null;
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
  const [mini, setMini] = useState(false);
  const [ctx, setCtx] = useState<{ x: number; y: number; items: MenuEntry[] } | null>(null);
  const [hist, setHist] = useState<{ u: Pos[]; r: Pos[] }>({ u: [], r: [] });
  const drag = useRef<{ id: string | null; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const lastDrag = useRef<string | null>(null); // the card dropped last keeps its spot when others overlap it
  const board = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  useEffect(() => { setPos(store(key)); setOpen(null); setHist({ u: [], r: [] }); lastDrag.current = null; }, [key]);
  /** Remember the board before a change, so Ctrl Z can put it back. */
  const snap = (before: Pos) => setHist((h) => ({ u: [...h.u.slice(-49), before], r: [] }));
  const apply = (p: Pos) => { setAnim(true); setPos(p); save(key, p); window.setTimeout(() => setAnim(false), 460); };
  function undo(dir: -1 | 1) {
    const from = dir < 0 ? hist.u : hist.r;
    if (!from.length) return;
    const prev = from[from.length - 1];
    setHist((h) => (dir < 0 ? { u: h.u.slice(0, -1), r: [...h.r, byId] } : { u: [...h.u, byId], r: h.r.slice(0, -1) }));
    apply(prev);
  }
  function relayout() { snap(byId); apply(layout(nodes, {})); window.setTimeout(() => fit(true), 120); }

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
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const byId = useMemo(() => layout(nodes, pos, lastDrag.current, !!drag.current?.moved), [nodes, pos]);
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
      const el = board.current, side = el?.parentElement?.querySelector('.spanel, .svc-side');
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
      if ((e.target as HTMLElement).closest('.spanel, .svc-side, .cvc, .cvadd, .cv-mini')) return;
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

  // F fits the board, Ctrl Z / Ctrl Shift Z undo and redo a move
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const t = e.target as HTMLElement;
    if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || document.querySelector('.overlay, .spanel')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(e.shiftKey ? 1 : -1); }
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'f') fit(true);
  };
  useEffect(() => { const h = (e: KeyboardEvent) => keys.current(e); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, []);

  const zoomBy = (f: number) => {
    const el = board.current;
    if (!el) return;
    const v = viewRef.current, px = el.clientWidth / 2, py = el.clientHeight / 2, z = clamp(+(v.z * f).toFixed(2), 0.4, 1.6);
    glide({ z, x: px - ((px - v.x) * z) / v.z, y: py - ((py - v.y) * z) / v.z });
  };

  function down(e: React.PointerEvent, id: string | null) {
    // menus live inside the board: grabbing the pointer here would swallow their clicks
    if (e.button !== 0 || (e.target as HTMLElement).closest('.menu')) return;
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
    if (d.id && d.moved) {
      lastDrag.current = d.id;
      snap({ ...byId, [d.id]: [d.ox, d.oy] });
      // dropped on another card: the other one steps aside, and the board is saved without overlaps
      setPos((p) => { const next = layout(nodes, { ...byId, ...p }, d.id); save(key, next); return next; });
    }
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
            <section className={`spanel${closing ? ' out' : ''}`} role="dialog" aria-label={`${sel.file.path} fayli`}>
              <div className="sph"><div className="t">
                <h2><Ic n="db" s={26} /><span>{sel.file.path.split('/').pop()}</span></h2>
                <button className="ib" aria-label="Yopish" title="Yopish" onClick={closeDb}><Ic n="x" s={20} /></button>
              </div><InkTabs tabs={[['data', "Ma'lumotlar"]]} on="data" onPick={() => {}} label="Bo'limlar" /></div>
              <div className="spb"><div className="svp-pane">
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
        {onAdd && <button className="btn pv-madd" onClick={() => onAdd()}><Plus size={16} />Qo'shish</button>}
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
                <ListState a={a} />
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
              <div className={`pn-state ${up ? 'pn-ok' : 'pn-off'}`}><span className="pn-dot" />{db ? (up ? tx('Online') : n.db.state) : 'Fayl'}</div>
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

  const live = (id: string) => { const n = nodes.find((x) => x.id === id); return !!n && (n.kind === 'app' ? appState(n.app) === 'running' : n.kind === 'db' ? n.db.state === 'running' : true); };
  const bad = (id: string) => { const n = nodes.find((x) => x.id === id); return n?.kind === 'app' && appState(n.app) === 'failed'; };
  const box = (() => {
    const pts = Object.values(byId);
    if (!pts.length) return { x: 0, y: 0, w: 700, h: 400 };
    const x = Math.min(...pts.map((p) => p[0])), y = Math.min(...pts.map((p) => p[1]));
    return { x, y, w: Math.max(...pts.map((p) => p[0])) + W - x, h: Math.max(...pts.map((p) => p[1])) + H - y };
  })();
  /** Right click: the design's node menu (only what the server really does), or board actions on empty space. */
  function menuAt(e: React.MouseEvent) {
    if ((e.target as HTMLElement).closest('.spanel, .svc-side, .cvc, .cvadd, .cv-mini')) return;
    e.preventDefault();
    if ((e.target as HTMLElement).closest('.menu')) return;
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-node]')?.dataset.node;
    const n = nodes.find((x) => x.id === id);
    const cp = (t: string) => { navigator.clipboard?.writeText(t).catch(() => {}); };
    let items: MenuEntry[];
    if (n?.kind === 'app') {
      const a = n.app, owner = (a.my_role ?? 'owner') === 'owner', dep = owner || a.my_role === 'deploy';
      items = [
        { h: a.name },
        { l: 'Servis ID ni nusxalash', i: 'copy', fn: () => cp(a.name) },
        ...(a.url ? [{ l: 'Ochiq manzilni nusxalash', i: 'link', fn: () => cp(a.url!) }] : []), '-',
        ...(owner ? [{ l: "O'zgaruvchilarni ko'rish", i: 'key', fn: () => onSelect(`${a.name}/variables`) }] : []),
        { l: "Metrikalarni ko'rish", i: 'chart', fn: () => onSelect(`${a.name}/metrics`) },
        { l: "Loglarni ko'rish", i: 'term', fn: () => onSelect(`${a.name}/logs`) },
        ...(owner ? [{ l: "Sozlamalarni ko'rish", i: 'gear', fn: () => onSelect(`${a.name}/settings`) }] : []), '-',
        ...(dep && a.last_deploy ? [{ l: 'Qayta deploy', i: 'restart', fn: () => { post(`/api/v1/apps/${a.name}/deploy`).then(() => onSelect(`${a.name}/deployments`), (x) => alert(x instanceof Error ? x.message : String(x))); } }] : []),
        ...(owner ? ['-' as const, { l: "Servisni o'chirish", i: 'trash', danger: true, fn: () => onSelect(`${a.name}/settings`) }] : []),
      ];
    } else if (n) {
      items = [{ h: n.kind === 'db' ? n.db.name : n.file.path }, { l: 'Ochish', i: 'db', fn: () => pick(n.id) }, ...(n.kind === 'db' ? [{ l: 'Nomini nusxalash', i: 'copy', fn: () => cp(n.db.name) }] : [])];
    } else {
      items = [...(onAdd ? [{ h: "Shu yerga qo'shish" }, { l: 'GitHub repozitoriy', i: 'github', fn: () => onAdd('repo') },
        { l: "Ma'lumotlar bazasi", i: 'db', fn: () => onAdd('db') }, { l: 'Boshqa…', i: 'plus', fn: () => onAdd() }, '-' as const] : []),
        { l: 'Avtomatik joylash', i: 'grid', fn: relayout }, { l: "Hammasini ko'rsatish", i: 'fit', fn: () => fit(true) }];
    }
    setCtx({ x: e.clientX, y: e.clientY, items });
  }
  const node = (id: string, cls: string, icon: React.ReactNode, name: string, sub: React.ReactNode, state: React.ReactNode) => {
    const [x, y] = byId[id];
    const on = id.startsWith('db:') || id.startsWith('sq:') ? open === id : selected === id;
    return (
      <div key={id} role="button" tabIndex={0} data-node={id} className={`rn ${cls}${on ? ' sel' : ''}${bad(id) ? ' bad' : ''}${drag.current?.id === id && drag.current.moved ? ' drag' : ''}`}
        style={{ left: x, top: y }} aria-pressed={on} aria-label={name}
        onPointerDown={(e) => down(e, id)} onKeyDown={(e) => e.key === 'Enter' && pick(id)}>
        <div className="rh"><span className="ric">{icon}</span><b>{name}</b></div>
        <div className="rsub">{sub}</div>
        {state}
      </div>
    );
  };
  return (
    <div ref={board} className={`cv${anim ? ' pv-anim' : ''}${drag.current && !drag.current.id && drag.current.moved ? ' panning' : ''}`} onPointerDown={(e) => down(e, null)} onPointerMove={move} onPointerUp={up} onContextMenu={menuAt}
      style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${22 * view.z}px ${22 * view.z}px` }}>
      <div className="cvw pv-layer" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
        <svg className="cve" aria-hidden="true">
          {edges.map(([a, b]) => byId[a] && byId[b] && (
            <g key={a + b} className={`eg${selected === a || open === b ? ' sel' : ''}${bad(a) ? ' bad' : ''}`}>
              <path className="el" d={wire(byId[a], byId[b])} />
              {live(a) && live(b) && !bad(a) && <path className="ef" d={wire(byId[a], byId[b])} />}
            </g>
          ))}
        </svg>
        {nodes.map((n) => {
          if (n.kind === 'sqlite') return node(n.id, 't-postgres', <Ic n="db" s={22} />, n.file.path.split('/').pop() || n.file.path, `SQLite · ${n.app} ichida`, <div className="rst ok"><span className="live" /><span>Fayl</span></div>);
          if (n.kind === 'db') {
            const up = n.db.state === 'running';
            return node(n.id, `t-${n.db.kind === 'redis' ? 'redis' : 'postgres'}`, <Ic n="db" s={22} />, n.db.name, `${kindLabel(n.db.kind)} · ichki tarmoq`,
              up ? <div className="rst ok"><span className="live" /><span>{tx('Online')}</span></div> : <div className="rst"><Ic n="stop" s={15} /><span>{n.db.state}</span></div>);
          }
          const a = n.app, Icon = appIcon(a);
          return node(n.id, `t-${a.public === 0 ? 'private' : 'web'}`, <FrameworkLogo type={frameworkOf(a)} size={24} fallback={<Icon size={20} strokeWidth={1.8} />} />, a.name,
            a.url ? host(a.url) : a.public === 0 ? 'ichki tarmoq' : (frameworkName(frameworkOf(a)) || a.current?.type || a.type || 'servis'), <NodeState a={a} />);
        })}
      </div>
      {onAdd && <div className="cvadd" onPointerDown={(e) => e.stopPropagation()}><button className="btn" onClick={() => onAdd()}><Ic n="plus" s={15} /> Qo'shish</button></div>}
      <div className="cvc" onPointerDown={(e) => e.stopPropagation()} role="toolbar" aria-label="Ko'rinish">
        <div className="grp"><button className="ib" aria-label="Avtomatik joylash" title="Avtomatik joylash" onClick={relayout}><Ic n="grid" s={17} /></button></div>
        <div className="grp">
          <button className="ib" aria-label="Kattalashtirish" title="Kattalashtirish" onClick={() => zoomBy(1.2)}><Ic n="plus" s={15} /></button>
          <button className="ib" aria-label="Kichiklashtirish" title="Kichiklashtirish" onClick={() => zoomBy(1 / 1.2)}><svg className="i" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"><path d="M5 12h14" /></svg></button>
          <button className="ib" aria-label="Hammasini ko'rsatish" title="Hammasini ko'rsatish  F" onClick={() => fit(true)}><Ic n="fit" s={17} /></button>
        </div>
        <div className="grp">
          <button className="ib" aria-label="Bekor qilish" title="Bekor qilish  Ctrl Z" disabled={!hist.u.length} onClick={() => undo(-1)}><Ic n="undo" s={17} /></button>
          <button className="ib" aria-label="Qaytarish" title="Qaytarish" disabled={!hist.r.length} style={{ transform: 'scaleX(-1)' }} onClick={() => undo(1)}><Ic n="undo" s={17} /></button>
        </div>
        <div className="grp"><button className={`ib${mini ? ' on' : ''}`} aria-label="Mini-xarita" title="Mini-xarita" onClick={() => setMini(!mini)}><Ic n="layers" s={17} /></button></div>
      </div>
      {mini && board.current && (() => {
        const el = board.current, pad = 160;
        const vw = { x: -view.x / view.z, y: -view.y / view.z, w: el.clientWidth / view.z, h: el.clientHeight / view.z };
        const ux = Math.min(box.x - pad, vw.x), uy = Math.min(box.y - pad, vw.y);
        const uw = Math.max(box.x + box.w + pad, vw.x + vw.w) - ux, uh = Math.max(box.y + box.h + pad, vw.y + vw.h) - uy;
        return (
          <svg className="cv-mini" aria-label="Mini-xarita" viewBox={`${ux} ${uy} ${uw} ${uh}`} preserveAspectRatio="none" onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); const wx = ux + ((e.clientX - r.left) / r.width) * uw, wy = uy + ((e.clientY - r.top) / r.height) * uh; glide({ ...view, x: el.clientWidth / 2 - wx * view.z, y: el.clientHeight / 2 - wy * view.z }); }}>
            {nodes.map((n) => <rect key={n.id} className={`mn${bad(n.id) ? ' bad' : ''}${selected === n.id || open === n.id ? ' sel' : ''}`} x={byId[n.id][0]} y={byId[n.id][1]} width={W} height={H} rx={18} />)}
            <rect className="vp" x={vw.x} y={vw.y} width={vw.w} height={vw.h} rx={12} vectorEffect="non-scaling-stroke" />
          </svg>
        );
      })()}
      {nodes.length === 0 && (
        <div className="pv-empty" onPointerDown={(e) => e.stopPropagation()}>
          <b>Bu muhit hali bo'sh</b>
          <span>GitHub repozitoriy, baza yoki mavjud servisni qo'shing.</span>
          {onAdd && <button className="btn btn-primary" onClick={() => onAdd()}><Plus size={16} />Qo'shish</button>}
        </div>
      )}
      {sidePanels()}
      {ctx && <PvMenu anchor={{ x: ctx.x, y: ctx.y }} items={ctx.items} onClose={() => setCtx(null)} />}
    </div>
  );
}

/** A database in the same side panel as a service: how to reach it, a console, which services use it. */
function DbPanel({ db, staff, leaving, onClose, onOpen, onChanged }: { db: Db; staff: boolean; leaving: boolean; onClose: () => void; onOpen: (app: string) => void; onChanged: () => void }) {
  const up = db.state === 'running';
  return (
    <section className={`spanel${leaving ? ' out' : ''}`} role="dialog" aria-label={`${db.name} bazasi`}>
      <div className="sph"><div className="t">
        <h2><span style={{ color: 'var(--c2)', display: 'grid' }}><Ic n="db" s={26} /></span><span>{db.name}</span></h2>
        <button className="ib" aria-label="Yopish" title="Yopish" onClick={onClose}><Ic n="x" s={20} /></button>
      </div><InkTabs tabs={[['db', 'Baza']]} on="db" onPick={() => {}} label="Bo'limlar" /></div>
      <div className="spb">
        <div className="svp-pane">
          <div className="svp-meta">
            <span className={`pn-state ${up ? 'pn-ok' : 'pn-off'}`}><span className="pn-dot" />{up ? tx('Online') : db.state}</span>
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
