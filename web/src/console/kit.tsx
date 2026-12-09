/** Small building blocks shared by every console screen. Class names match the approved prototype's CSS. */
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react';
import { ICONS } from './icons.data';

export const EASE = 'cubic-bezier(.16,1,.3,1)';
export const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Ic({ n, s = 16, className = '' }: { n: string; s?: number; className?: string }) {
  return <svg className={`i ${className}`} width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS[n] || '' }} />;
}

/** The ITC-HOST mark: cloud with an italic "H" and two speed lines, cyan -> blue -> purple. */
export function Mark({ s = 26, anim = false }: { s?: number; anim?: boolean }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg className={`lgm ${anim ? 'anim' : ''}`} viewBox="0 0 140 100" width={Math.round(s * 1.4)} height={s} aria-hidden="true">
      <defs>
        <linearGradient id={`${id}a`} x1="0" y1="0" x2="1" y2=".4"><stop offset="0" stopColor="#16d3f7" /><stop offset=".5" stopColor="#2b4ff2" /><stop offset="1" stopColor="#a42df2" /></linearGradient>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#3f7bff" /><stop offset="1" stopColor="#3a22e6" /></linearGradient>
        <linearGradient id={`${id}c`} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#9fb2ff" stopOpacity=".45" /><stop offset="1" stopColor="#5b74ff" /></linearGradient>
      </defs>
      <path className="lg-cloud" d="M26 58C27 44 37 36 50 36C54 20 66 11 80 11C95 11 107 21 110 36C124 39 133 50 133 63C133 79 121 89 105 89H78" fill="none" stroke={`url(#${id}a)`} strokeWidth="12" strokeLinecap="round" />
      <path className="lg-h" d="M58 38H70L61.2 56H83.2L92 38H104L79 89H67L77.3 68H55.3L45 89H33Z" fill={`url(#${id}b)`} stroke={`url(#${id}b)`} strokeWidth="2.5" strokeLinejoin="round" />
      <path className="lg-sp" d="M11 56H42L38.5 64H7.5Z" fill={`url(#${id}c)`} stroke={`url(#${id}c)`} strokeWidth="2.5" strokeLinejoin="round" />
      <path className="lg-sp lg-sp2" d="M17 70H34L30.5 78H13.5Z" fill={`url(#${id}c)`} stroke={`url(#${id}c)`} strokeWidth="2.5" strokeLinejoin="round" />
    </svg>
  );
}
export const Word = ({ fs = 17 }: { fs?: number }) => <span className="lgw" style={{ fontSize: fs }}>ITC-<span className="lgg">Host</span></span>;

export interface Person { login: string; name?: string; avatar?: string }
const AVC = ['#9aacff', '#7fd8c8', '#f4b183', '#c4a5ff', '#ff9bb0', '#9bd6ff'];
const colorOf = (u: string) => AVC[[...u].reduce((a, c) => a + c.charCodeAt(0), 0) % AVC.length];
export function Av({ u, sz = 24 }: { u: Person | string; sz?: number }) {
  const p = typeof u === 'string' ? { login: u } : u;
  const label = (p.name || p.login || '?').trim();
  const ini = (p.name ? p.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('') : p.login.slice(0, 2)).toUpperCase();
  const st: CSSProperties & Record<string, string | number> = { '--avc': colorOf(p.login), width: sz, height: sz, fontSize: Math.round(sz * 0.4) };
  return <span className="av" style={st} title={label}>{p.avatar ? <img src={p.avatar} alt="" width={sz} height={sz} style={{ width: '100%', height: '100%', borderRadius: 'inherit', objectFit: 'cover' }} loading="lazy" /> : ini}</span>;
}

export const STATUS: Record<string, [string, string]> = {
  active: ['Online', 'ok'], online: ['Online', 'ok'], building: ['Building', 'ac'], deploying: ['Deploying', 'ac'], crashed: ['Crashed', 'err'], failed: ['Failed', 'err'],
  stopped: ['Stopped', ''], sleeping: ['Sleeping', ''], healthy: ['Healthy', 'ok'], attention: ['Needs attention', 'err'], new: ['New', 'ac'],
  success: ['Active', 'ok'], cancelled: ['Cancelled', ''], replaced: ['Replaced', ''], rolledback: ['Rolled back', 'warn'], queued: ['Queued', ''],
};
export const Badge = ({ s }: { s: string }) => { const [l, c] = STATUS[s] || [s, '']; return <span className={`bdg ${c}`}><i />{l}</span>; };

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button className={`sw ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}><i /></button>;
}

export function Seg<T extends string>({ opts, val, onChange, label }: { opts: [T, ReactNode, string?][]; val: T; onChange: (v: T) => void; label?: string }) {
  return <div className="seg" role="group" aria-label={label}>{opts.map(([v, l, a]) => <button key={v} className={v === val ? 'on' : ''} aria-pressed={v === val} aria-label={a} onClick={() => onChange(v)}>{l}</button>)}</div>;
}

export function Empty({ i, t, p, children }: { i: string; t: string; p: string; children?: ReactNode }) {
  return <div className="empty"><div className="eic"><Ic n={i} s={22} /></div><h2>{t}</h2><p>{p}</p>{children && <div className="row" style={{ marginTop: 6 }}>{children}</div>}</div>;
}

/** Tab strip with a sliding ink bar under the active tab (transform-free left/width on a 2px element). */
export function Tabs<T extends string>({ tabs, val, onChange, className = '' }: { tabs: [T, ReactNode][]; val: T; onChange: (v: T) => void; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [ink, setInk] = useState<{ left: number; width: number }>({ left: 0, width: 0 });
  useLayoutEffect(() => {
    const on = ref.current?.querySelector<HTMLElement>('button.on');
    if (on) setInk({ left: on.offsetLeft + 10, width: on.offsetWidth - 20 });
  }, [val, tabs.length]);
  return (
    <div className={`tabs ${className}`} role="tablist" ref={ref}>
      {tabs.map(([v, l]) => <button key={v} role="tab" aria-selected={v === val} className={v === val ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>)}
      <i className="ink" style={{ left: ink.left, width: ink.width }} />
    </div>
  );
}

/** Keeps `fn` fresh without re-subscribing listeners. */
export function useLatest<T>(v: T) { const r = useRef(v); r.current = v; return r; }

export function useKey(handler: (e: KeyboardEvent) => void) {
  const h = useLatest(handler);
  useEffect(() => { const f = (e: KeyboardEvent) => h.current(e); window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f); }, [h]);
}

export const typing = (e: Event) => { const t = e.target as HTMLElement | null; return !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)); };

export function useDebounced<T>(v: T, ms = 160) {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

export async function copyText(text: string, msg = 'Copied') {
  const { toast } = await import('./store');
  try { await navigator.clipboard.writeText(text); toast(msg, 'ok'); } catch { toast('Could not copy. Select the text and press Ctrl C.', 'warn'); }
}

/** Plain text with **bold** and `code` only: user data can be put in a message without being parsed as HTML. */
export function Rich({ text }: { text: string }) {
  return <>{text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((p, i) => p.startsWith('**') ? <b key={i}>{p.slice(2, -2)}</b> : p.startsWith('`') ? <code key={i}>{p.slice(1, -1)}</code> : p)}</>;
}
