import { Component, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Inbox, X, type LucideIcon } from 'lucide-react';
import { bytes, type Memory, type MemPart } from './data';
import { getPrefs, setPrefs } from './console/store';

/** Copy text; `copied` holds it for a moment so the button can show a ✓. */
export function useCopy(ms = 1400): [string, (text: string) => void] {
  const [copied, setCopied] = useState('');
  const copy = (text: string) => { navigator.clipboard?.writeText(text).then(() => { setCopied(text); setTimeout(() => setCopied(''), ms); }, () => undefined); };
  return [copied, copy];
}

// ---------- router (path based; the gateway serves index.html for every panel route) ----------
const routeListeners = new Set<() => void>();
export function navigate(to: string, replace = false) {
  if (to === location.pathname + location.search) return;
  if (replace) history.replaceState(null, '', to); else history.pushState(null, '', to);
  routeListeners.forEach((l) => l());
  window.scrollTo(0, 0);
}
export function usePath(): string {
  const [p, setP] = useState(location.pathname);
  useEffect(() => {
    const on = () => setP(location.pathname);
    routeListeners.add(on); window.addEventListener('popstate', on);
    return () => { routeListeners.delete(on); window.removeEventListener('popstate', on); };
  }, []);
  return p;
}
export function Link({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  return <a href={to} className={className} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); navigate(to); }}>{children}</a>;
}

/** A page that throws while rendering shows this instead of blanking the whole panel (menu stays usable). */
export class PageBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: unknown) { return { error: e instanceof Error ? e.message : String(e) }; }
  componentDidCatch(e: unknown) { console.error('page crashed:', e); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="empty" role="alert">
        <AlertTriangle size={30} strokeWidth={1.7} />
        <b style={{ color: 'var(--text)' }}>Bu sahifani ochishda xato yuz berdi</b>
        <span className="mono" style={{ fontSize: 13 }}>{this.state.error.slice(0, 200)}</span>
        <button className="btn btn-sm" onClick={() => location.reload()}>Qayta yuklash</button>
      </div>
    );
  }
}

// ---------- brand ----------
/** The ITC-HOST mark: a cloud outline with a ">_" prompt and two speed lines. */
export function Logo({ size = 46 }: { size?: number }) {
  const id = useId();
  return (
    <svg width={size} height={Math.round(size * 0.72)} viewBox="0 0 64 46" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}c`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#8B44FF" /><stop offset="1" stopColor="#4A1BD0" /></linearGradient>
        <linearGradient id={`${id}p`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#19C2F5" /><stop offset="1" stopColor="#3D55EE" /></linearGradient>
      </defs>
      <path d="M9 29.5C8 22 13 18.5 18 18.6 19.4 10 25.5 5 33 5c7.5 0 13 5 14.3 11.6 7.2.2 12.2 5.6 12.2 12.1 0 7-5.4 12.3-12.6 12.3H24"
        fill="none" stroke={`url(#${id}c)`} strokeWidth="5.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M15 31.5h11.5l-3 3.6H12z M4 36.5h14l-3 3.6H1z" fill="#6A22F0" />
      <path d="M27.5 18.5l6.2 6-6.2 6" fill="none" stroke={`url(#${id}p)`} strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="36.5" y="27" width="11" height="4.2" rx="2.1" fill="#3D55EE" />
    </svg>
  );
}

// ---------- theme: dark (default) / light / system, per browser ----------
export type ThemePref = 'dark' | 'light' | 'system';
const themeListeners = new Set<() => void>();
export function themePref(): ThemePref { return getPrefs().theme; }
export function applyTheme() {
  document.documentElement.dataset.theme = getPrefs().theme;
}
/** One theme for the whole app: the console owns it (saved per person on the server), classic pages follow. */
export function setThemePref(p: ThemePref) {
  const t = p === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : p;
  setPrefs({ theme: t });
  applyTheme(); themeListeners.forEach((l) => l());
}
export function useTheme(): [ThemePref, 'dark' | 'light'] {
  const [, bump] = useState(0);
  useEffect(() => {
    const on = () => bump((n) => n + 1);
    const mq = matchMedia('(prefers-color-scheme: light)');
    const sys = () => { if (themePref() === 'system') { applyTheme(); on(); } };
    themeListeners.add(on); mq.addEventListener('change', sys);
    return () => { themeListeners.delete(on); mq.removeEventListener('change', sys); };
  }, []);
  return [themePref(), document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'];
}

// ---------- layout pieces ----------
export function PageHead({ icon: Icon, title, sub, children }: { icon: LucideIcon; title: string; sub: string; children?: ReactNode }) {
  return (
    <div className="page-head">
      <span className="ph-icon"><Icon size={24} strokeWidth={1.9} /></span>
      <div className="grow"><h1>{title}</h1><p>{sub}</p></div>
      {children}
    </div>
  );
}

export function Card({ title, icon: Icon, action, children, className = '', pad = false }: { title?: string; icon?: LucideIcon; action?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={`card ${className}`} aria-label={title}>
      {title && <div className="card-head">{Icon && <Icon size={20} strokeWidth={1.9} />}<h2>{title}</h2>{action}</div>}
      {pad ? <div className="card-pad" style={title ? { paddingTop: 0 } : undefined}>{children}</div> : children}
    </section>
  );
}

export function Skel({ w = '100%', h = 14, r = 8, style }: { w?: number | string; h?: number | string; r?: number; style?: React.CSSProperties }) {
  return <span className="skel" style={{ display: 'block', width: w, height: h, borderRadius: r, ...style }} aria-hidden="true" />;
}

export function SkelRows({ n = 4, h = 44 }: { n?: number; h?: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '6px 20px 18px' }} aria-busy="true" aria-label="Yuklanmoqda">
      {Array.from({ length: n }, (_, i) => <Skel key={i} h={h} r={10} />)}
    </div>
  );
}

export function Empty({ icon: Icon = Inbox, title, children }: { icon?: LucideIcon; title: string; children?: ReactNode }) {
  return <div className="empty"><Icon size={30} strokeWidth={1.7} /><b style={{ color: 'var(--text)' }}>{title}</b>{children}</div>;
}

export function ErrorBox({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div className="notice notice-bad" role="alert">
      <AlertTriangle size={18} style={{ flex: 'none', marginTop: 2 }} />
      <span className="grow">{error}</span>
      {onRetry && <button className="btn btn-sm" onClick={onRetry}>Qayta urinish</button>}
    </div>
  );
}

const STATE_MAP: Record<string, [string, string]> = {
  running: ['chip-ok', 'Ishlayapti'], ok: ['chip-ok', 'Tayyor'], success: ['chip-ok', 'Tayyor'], done: ['chip-ok', 'Tayyor'],
  exited: ['chip-mute', "To'xtagan"], stopped: ['chip-mute', "To'xtagan"], created: ['chip-mute', 'Yaratildi'],
  failed: ['chip-bad', 'Xato'], error: ['chip-bad', 'Xato'], dead: ['chip-bad', 'Xato'], missing: ['chip-bad', 'Topilmadi'],
  restarting: ['chip-warn', 'Qayta yonmoqda'], building: ['chip-warn', 'Yig\'ilmoqda'], queued: ['chip-warn', 'Navbatda'],
  cancelled: ['chip-mute', "To'xtatildi"],
};
export function StateChip({ state, label }: { state: string; label?: string }) {
  const [cls, text] = STATE_MAP[state] || ['chip-mute', state];
  return <span className={`chip ${cls}`}>{label || text}</span>;
}

export function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  // portal: page sections keep a transform from their entry animation, which would trap a fixed overlay inside them
  return createPortal(
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="dialog" role="dialog" aria-modal="true" aria-label={title}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <h2 className="grow" style={{ fontSize: 20 }}>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Yopish"><X size={18} /></button>
        </div>
        {children}
        {footer && <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>{footer}</div>}
      </section>
    </div>,
    document.querySelector('.lg') || document.body,
  );
}

// ---------- charts ----------
type Pt = [number, number];

/** Catmull-Rom → cubic Bézier: a smooth line through every point (no overshoot past the frame). */
function smoothPath(pts: Pt[]): string {
  if (!pts.length) return '';
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}

function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(120, Math.round(e.contentRect.width))));
    ro.observe(ref.current); return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Area chart with grid, axis labels and a hover readout. Values are 0..max (default 100). */
export function AreaChart({ series, height = 240, max, unit = '%', color = '#8B5CF6', format }: {
  series: [number, number][]; height?: number; max?: number; unit?: string; color?: string; format?: (v: number) => string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const gid = useId();
  const [hover, setHover] = useState<number | null>(null);
  const padL = 46, padR = 12, padT = 14, padB = 28;
  const W = width, H = height;
  const vals = series.map((p) => p[1]);
  const top = max ?? Math.max(1, ...vals) * 1.15;
  const fmt = format || ((v: number) => `${v.toFixed(v < 10 ? 1 : 0)}${unit}`);
  const pts: Pt[] = useMemo(() => series.map((p, i) => [
    padL + (W - padL - padR) * (series.length > 1 ? i / (series.length - 1) : 0.5),
    padT + (H - padT - padB) * (1 - Math.min(p[1], top) / top),
  ]), [series, W, H, top]);
  const line = smoothPath(pts);
  const area = pts.length ? `${line} L${pts[pts.length - 1][0].toFixed(1)} ${H - padB} L${pts[0][0].toFixed(1)} ${H - padB} Z` : '';
  const grid = [1, 0.75, 0.5, 0.25, 0];
  const xTicks = series.length > 1 ? [0, 0.2, 0.4, 0.6, 0.8, 1].map((f) => Math.round(f * (series.length - 1))) : [];
  const tLabel = (ts: number) => {
    const span = series.length > 1 ? series[series.length - 1][0] - series[0][0] : 0;
    const d = new Date(ts * 1000);
    return span > 2 * 86400 ? d.toLocaleDateString('uz-UZ', { day: '2-digit', month: '2-digit' }) : d.toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit', hour12: false });
  };
  const hi = hover != null ? pts[hover] : null;
  return (
    <div ref={ref} style={{ position: 'relative', width: '100%' }}>
      <svg width={W} height={H} role="img" aria-label="Grafik" style={{ display: 'block', touchAction: 'pan-y' }}
        onPointerLeave={() => setHover(null)}
        onPointerMove={(e) => {
          if (!pts.length) return;
          const x = e.clientX - (e.currentTarget.getBoundingClientRect().left);
          let best = 0; pts.forEach((p, i) => { if (Math.abs(p[0] - x) < Math.abs(pts[best][0] - x)) best = i; });
          setHover(best);
        }}>
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity="0.38" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {grid.map((g) => {
          const y = padT + (H - padT - padB) * (1 - g);
          return <g key={g}><line x1={padL} x2={W - padR} y1={y} y2={y} style={{ stroke: 'var(--line)' }} /><text x={padL - 8} y={y + 4} textAnchor="end" style={{ fill: 'var(--dim)' }} fontSize="11.5">{fmt(top * g)}</text></g>;
        })}
        {xTicks.map((i) => <text key={i} x={pts[i][0]} y={H - 8} textAnchor="middle" style={{ fill: 'var(--dim)' }} fontSize="11.5">{tLabel(series[i][0])}</text>)}
        {area && <path d={area} fill={`url(#${gid})`} />}
        {line && <path d={line} fill="none" stroke={color} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />}
        {hi && hover != null && (
          <g>
            <line x1={hi[0]} x2={hi[0]} y1={padT} y2={H - padB} stroke="#A78BFA" strokeDasharray="3 4" />
            <circle cx={hi[0]} cy={hi[1]} r="5" fill="#C4B1FF" style={{ stroke: 'var(--card)' }} strokeWidth="3" />
          </g>
        )}
      </svg>
      {hi && hover != null && (
        <div style={{ position: 'absolute', left: Math.min(Math.max(hi[0] - 60, 0), W - 130), top: Math.max(hi[1] - 58, 0), width: 120, padding: '6px 10px', borderRadius: 9, background: 'var(--pop)', border: '1px solid var(--line-2)', fontSize: 12, pointerEvents: 'none', textAlign: 'center' }}>
          <b className="num" style={{ fontSize: 14 }}>{fmt(series[hover][1])}</b><br /><span className="muted">{tLabel(series[hover][0])}</span>
        </div>
      )}
      {!series.length && <div className="muted" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>Hali ma'lumot yo'q</div>}
    </div>
  );
}

export function Sparkline({ values, w = 96, h = 36, color = '#7C4DFF' }: { values: number[]; w?: number; h?: number; color?: string }) {
  if (values.length < 2) return <svg width={w} height={h} aria-hidden="true" />;
  const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
  // a flat series sits in the middle, not on the floor, so "nothing changed" doesn't read as "zero"
  const y = (v: number) => (hi === lo ? h / 2 : 3 + (h - 6) * (1 - (v - lo) / span));
  const pts: Pt[] = values.map((v, i) => [(w * i) / (values.length - 1), y(v)]);
  const line = smoothPath(pts);
  // the viewBox lets CSS stretch the line to the card's full width without thickening it
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={`${line} L${w},${h} L0,${h} Z`} fill={color} opacity="0.1" />
      <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function Ring({ value, size = 104, stroke = 10, color = '#8B5CF6', label }: { value: number | null; size?: number; stroke?: number; color?: string; label?: string }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, v = Math.max(0, Math.min(100, value ?? 0));
  return (
    <svg width={size} height={size} role="img" aria-label={`${label || ''} ${value == null ? '—' : v.toFixed(0) + '%'}`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" style={{ stroke: 'var(--sel)' }} strokeWidth={stroke} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
        strokeDasharray={`${(c * v) / 100} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: 'stroke-dasharray .5s ease' }} />
      <text x="50%" y="50%" dy="0.36em" textAnchor="middle" style={{ fill: 'var(--text)' }} fontSize={size * 0.2} fontWeight="700" className="num">{value == null ? '—' : `${v.toFixed(0)}%`}</text>
    </svg>
  );
}

/**
 * A number the user can clear and retype: focusing selects it (typing replaces a 0 instead of
 * appending after it), empty is allowed while typing and reported as NaN, with "Son yozing" under it.
 * Callers keep save buttons disabled while `numOk` says no.
 */
export function NumInput({ id, value, onChange, min, max, className = 'input', style, label }: {
  id?: string; value: number; onChange: (n: number) => void; min?: number; max?: number; className?: string; style?: React.CSSProperties; label?: string;
}) {
  const show = (n: number) => (Number.isFinite(n) ? String(n) : '');
  const [text, setText] = useState(show(value));
  useEffect(() => { if (!(text.trim() === '' && Number.isNaN(value)) && Number(text) !== value) setText(show(value)); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const empty = text.trim() === '';
  const n = Number(text);
  const out = !empty && (!Number.isFinite(n) || (min != null && n < min) || (max != null && n > max));
  return (
    <span className="num-field" style={style}>
      <input id={id} className={className} type="text" inputMode="decimal" autoComplete="off" aria-label={label} aria-invalid={empty || out}
        value={text} onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => { const t = e.target.value.replace(',', '.').replace(/[^0-9.]/g, ''); setText(t); onChange(t.trim() === '' ? NaN : Number(t)); }}
        onBlur={() => { if (!empty && Number.isFinite(n)) setText(String(n)); }} />
      {empty && <span className="num-hint">Son yozing</span>}
      {out && <span className="num-hint">{min ?? ''}–{max ?? ''} oralig'ida yozing</span>}
    </span>
  );
}

/** True when every value is a real number inside its range (see NumInput). */
export const numOk = (...vals: [number, number?, number?][]) => vals.every(([v, lo, hi]) => Number.isFinite(v) && (lo == null || v >= lo) && (hi == null || v <= hi));

/* RAM + SWAP bar: one segment per storage sized by its capacity; solid = used, tint = free.
   SWAP's used part is striped — it lives on disk, it is not RAM. */
export function MemBar({ m }: { m: Memory }) {
  const seg = (kind: 'ram' | 'swap', p: MemPart, grow: number) => (
    <span className={`membar-seg membar-${kind}`} style={{ flexGrow: grow }} title={`${kind.toUpperCase()} ${p.pct.toFixed(0)}% · ${bytes(p.used)} / ${bytes(p.total)}`}>
      <i style={{ width: `${Math.min(100, Math.max(0, p.pct))}%` }} />
    </span>
  );
  return (
    <span className="membar" role="img" aria-label={`RAM ${m.ram.pct.toFixed(0)}%${m.hasSwap ? `, SWAP ${m.swap.pct.toFixed(0)}%` : ''}`}>
      {seg('ram', m.ram, m.hasSwap ? m.ramShare : 100)}
      {m.hasSwap && seg('swap', m.swap, 100 - m.ramShare)}
    </span>
  );
}

/** Band / Bo'sh / Jami for RAM and SWAP. */
export function MemTable({ m }: { m: Memory }) {
  const row = (name: string, kind: 'ram' | 'swap', p: MemPart) => (
    <>
      <span className="memtable-name"><b className={`memtable-sw membar-${kind}`} />{name}</span>
      <span>{bytes(p.used)}</span><span>{bytes(p.free)}</span><span>{bytes(p.total)}</span>
    </>
  );
  return (
    <div className="memtable">
      <span className="memtable-h" /><span className="memtable-h">Band</span><span className="memtable-h">Bo'sh</span><span className="memtable-h">Jami</span>
      {row('RAM', 'ram', m.ram)}
      {m.hasSwap ? row('SWAP', 'swap', m.swap) : (
        <><span className="memtable-name dim">SWAP</span><span className="memtable-off">{m.swapKnown ? "o'chirilgan" : '—'}</span></>
      )}
    </div>
  );
}
