/** Floating layer: menus, modals, confirm, toasts. Rendered once inside .cx (menus need the console's CSS variables). */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Ic, Rich } from './kit';
import { tx } from './i18n';
import { closeMenu, closeModal, dismissToast, useMenu, useModals, useToasts, type MenuItem } from './store';

export function ToastLayer() {
  const list = useToasts();
  const icn = { ok: 'check', err: 'alert', warn: 'alert', info: 'info' } as const;
  return (
    <div id="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <span className="ti"><Ic n={icn[t.kind]} /></span>
          <div className="tx"><Rich text={tx(t.msg)} />{t.action && <div><button className="btn sm" onClick={() => { dismissToast(t.id); t.action!.fn(); }}>{tx(t.action.l)}</button></div>}</div>
          <button className="ib sm" aria-label={tx('Dismiss')} onClick={() => dismissToast(t.id)}><Ic n="x" s={14} /></button>
        </div>
      ))}
    </div>
  );
}

function MenuView() {
  const m = useMenu();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    if (!m || !ref.current) { setPos(null); return; }
    const el = ref.current, w = el.offsetWidth, h = el.offsetHeight;
    let x = m.right && m.anchor ? m.anchor.right - w : m.x, y = m.y;
    x = Math.min(Math.max(8, x), innerWidth - w - 8);
    if (y + h > innerHeight - 8) y = Math.max(8, m.anchor ? m.anchor.top - h - 6 : y - h);
    setPos({ x, y });
    el.querySelector<HTMLElement>('.mi:not([disabled])')?.focus();
  }, [m]);
  useEffect(() => {
    if (!m) return;
    const down = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('.menu')) closeMenu(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { closeMenu(); return; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const items = [...(ref.current?.querySelectorAll<HTMLElement>('.mi:not([disabled])') || [])];
      const i = items.indexOf(document.activeElement as HTMLElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      e.preventDefault();
    };
    document.addEventListener('mousedown', down); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [m]);
  if (!m) return null;
  return (
    <div className="menu" role="menu" ref={ref} style={{ left: pos?.x ?? m.x, top: pos?.y ?? m.y, visibility: pos ? 'visible' : 'hidden' }}>
      {m.items.map((it: MenuItem, i) => it === '-' ? <hr key={i} /> : 'h' in it ? <div key={i} className="mh">{tx(it.h)}</div> : (
        <button key={i} className={`mi ${it.danger ? 'danger' : ''}`} role="menuitem" disabled={it.dis} onClick={() => { closeMenu(); it.fn?.(); }}>
          {it.i && <Ic n={it.i} s={15} />}<span>{tx(it.l)}</span>{it.on && <span className="chk"><Ic n="check" s={14} /></span>}{it.k && <kbd>{it.k}</kbd>}
        </button>
      ))}
    </div>
  );
}

function ConfirmBody({ id, c, title }: { id: number; c: NonNullable<ReturnType<typeof useModals>[number]['confirm']>; title: string }) {
  const [typed, setTyped] = useState('');
  const ok = !c.type || typed === c.type;
  const go = (v: boolean) => { c.done(v); closeModal(id); };
  return (
    <div className="modal" role="alertdialog" aria-modal="true" aria-label={title} onKeyDown={(e) => { if (e.key === 'Enter' && ok) { e.preventDefault(); go(true); } }}>
      <div className="mh"><h2 style={{ flex: 1 }}>{tx(title)}</h2><button className="ib" aria-label={tx('Close')} onClick={() => closeModal(id)}><Ic n="x" /></button></div>
      <div className="mb">
        <p className="mut"><Rich text={tx(c.body)} /></p>
        {c.type && <div className="fld"><label htmlFor="cfin">{tx('Type the name to confirm')}: <code>{c.type}</code></label><input id="cfin" className="inp mono" autoComplete="off" autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} /></div>}
      </div>
      <div className="mf"><span className="sp" /><button className="btn ghost" onClick={() => closeModal(id)}>{tx('Cancel')}</button><button className={`btn ${c.danger ? 'danger' : 'pri'}`} disabled={!ok} autoFocus={!c.type} onClick={() => go(true)}>{tx(c.ok)}</button></div>
    </div>
  );
}

function ModalView() {
  const list = useModals();
  useEffect(() => {
    if (!list.length) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); closeModal(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [list.length]);
  return <>{list.map((m) => (
    <div key={m.id} className="bk" onMouseDown={(e) => { if (e.target === e.currentTarget) closeModal(m.id); }}>
      {m.confirm ? <ConfirmBody id={m.id} c={m.confirm} title={m.title} /> : (
        <div className={`modal ${m.cls || ''}`} role="dialog" aria-modal="true" aria-label={m.title}>
          <div className="mh"><h2 style={{ flex: 1 }}>{tx(m.title)}</h2><button className="ib" aria-label={tx('Close')} onClick={() => closeModal(m.id)}><Ic n="x" /></button></div>
          <div className="mb">{m.render?.(() => closeModal(m.id)) as ReactNode}</div>
          {m.foot && <div className="mf">{m.foot(() => closeModal(m.id)) as ReactNode}</div>}
        </div>
      )}
    </div>
  ))}</>;
}

export function Layer({ children }: { children?: ReactNode }) {
  return <div id="layer"><MenuView /><ModalView />{children}</div>;
}
