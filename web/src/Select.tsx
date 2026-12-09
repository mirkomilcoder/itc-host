/** A drop-in for <select>: same props (value / defaultValue, onChange(e.target.value), <option> children), but the
 *  list is our own styled popup in both themes instead of the browser's grey native menu. Keyboard: arrows, Enter,
 *  Escape, Home/End and type-to-jump. The popup is portalled to <body> so cards and modals never clip it. */
import { Children, isValidElement, useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './select.css';

interface Opt { v: string; l: ReactNode; text: string; dis?: boolean }
type OptProps = { value?: string | number; children?: ReactNode; disabled?: boolean };

const textOf = (n: ReactNode): string => (typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(textOf).join('') : isValidElement<{ children?: ReactNode }>(n) ? textOf(n.props.children) : '');
function optsOf(children: ReactNode, out: Opt[] = []): Opt[] {
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return;
    const el = c as ReactElement<OptProps>;
    if (el.type === 'option') {
      const text = textOf(el.props.children);
      out.push({ v: el.props.value != null ? String(el.props.value) : text, l: el.props.children, text, dis: el.props.disabled });
    } else optsOf(el.props.children, out); // fragments
  });
  return out;
}

export interface SelectProps {
  value?: string | number; defaultValue?: string | number; onChange?: (e: ChangeEvent<HTMLSelectElement>) => void;
  children?: ReactNode; className?: string; style?: CSSProperties; id?: string; disabled?: boolean; 'aria-label'?: string;
}

export default function Select({ value, defaultValue, onChange, children, className = '', style, id, disabled, 'aria-label': label }: SelectProps) {
  const opts = optsOf(children);
  const [own, setOwn] = useState(defaultValue != null ? String(defaultValue) : opts[0]?.v ?? '');
  const cur = value != null ? String(value) : own;
  const sel = opts.find((o) => o.v === cur);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [pos, setPos] = useState<{ x: number; y: number; w: number; up: boolean; light: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const typed = useRef({ s: '', t: 0 });

  const choose = (o: Opt) => {
    if (o.dis) return;
    setOpen(false); btn.current?.focus();
    if (o.v === cur) return;
    if (value == null) setOwn(o.v);
    onChange?.({ target: { value: o.v }, currentTarget: { value: o.v } } as unknown as ChangeEvent<HTMLSelectElement>);
  };
  const place = () => {
    const el = btn.current; if (!el) return;
    const r = el.getBoundingClientRect();
    const h = Math.min(320, opts.length * 38 + 12);
    const up = r.bottom + h + 8 > innerHeight && r.top > h + 8;
    setPos({ x: r.left, y: up ? r.top - h - 6 : r.bottom + 6, w: r.width, up, light: !!el.closest('.light,[data-theme="light"]') });
  };
  useLayoutEffect(() => { if (open) { place(); setHi(Math.max(0, opts.findIndex((o) => o.v === cur))); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { const t = e.target as Node; if (!pop.current?.contains(t) && !btn.current?.contains(t)) setOpen(false); };
    const away = () => setOpen(false);
    const scroll = (e: Event) => { if (!pop.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', down);
    addEventListener('resize', away); addEventListener('scroll', scroll, true);
    return () => { document.removeEventListener('mousedown', down); removeEventListener('resize', away); removeEventListener('scroll', scroll, true); };
  }, [open]);
  useEffect(() => { if (open) pop.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' }); }, [hi, open]);

  const key = (e: React.KeyboardEvent) => {
    const step = (d: number) => { let i = hi; for (let k = 0; k < opts.length; k++) { i = (i + d + opts.length) % opts.length; if (!opts[i].dis) break; } setHi(i); };
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); setOpen(true); }
      return;
    }
    if (e.key === 'Escape' || e.key === 'Tab') { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); } setOpen(false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
    else if (e.key === 'Home') { e.preventDefault(); setHi(0); }
    else if (e.key === 'End') { e.preventDefault(); setHi(opts.length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (opts[hi]) choose(opts[hi]); }
    else if (e.key.length === 1) {
      const t = typed.current, now = Date.now();
      t.s = (now - t.t < 700 ? t.s : '') + e.key.toLowerCase(); t.t = now;
      const i = opts.findIndex((o) => o.text.toLowerCase().startsWith(t.s));
      if (i >= 0) setHi(i);
    }
  };

  return (
    <>
      <button ref={btn} type="button" id={id} className={`xsel ${className}`} style={style} disabled={disabled} aria-label={label}
        aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)} onKeyDown={key}>
        <span className="xsel-v">{sel ? sel.l : opts[0]?.l ?? ''}</span>
        <svg className="xsel-c" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m7 15 5 5 5-5M7 9l5-5 5 5" /></svg>
      </button>
      {open && pos && createPortal(
        <div ref={pop} className={`xsel-pop ${pos.light ? 'light' : ''} ${pos.up ? 'up' : ''}`} role="listbox" aria-label={label}
          style={{ left: Math.min(pos.x, innerWidth - Math.max(pos.w, 180) - 8), top: pos.y, minWidth: Math.max(pos.w, 180) }} onKeyDown={key}>
          {opts.map((o, i) => (
            <div key={o.v + i} data-i={i} role="option" aria-selected={o.v === cur} aria-disabled={o.dis || undefined}
              className={`xsel-o ${i === hi ? 'hi' : ''} ${o.v === cur ? 'on' : ''} ${o.dis ? 'dis' : ''}`}
              onMouseEnter={() => setHi(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(o)}>
              <span>{o.l}</span>
              {o.v === cur && <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>}
            </div>
          ))}
        </div>, document.body)}
    </>
  );
}
