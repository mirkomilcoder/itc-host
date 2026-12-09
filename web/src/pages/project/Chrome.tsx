/** The project view's frame as the design draws it: top bar with project / environment pickers, the icon rail, a small menu. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Ic, Mark, Av } from '../../console/kit';
import { navigate } from '../../ui';

export type MenuEntry = '-' | { h: string } | { l: string; i?: string; on?: boolean; danger?: boolean; fn: () => void };

/** A dropdown under its button (or at a point, for a right click); kept on screen; closes on a click outside or Escape. */
export function PvMenu({ anchor, items, onClose }: { anchor: HTMLElement | { x: number; y: number }; items: MenuEntry[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const at = anchor instanceof HTMLElement ? (() => { const r = anchor.getBoundingClientRect(); return { x: r.left, y: r.bottom + 6, right: r.right }; })() : { x: anchor.x, y: anchor.y, right: anchor.x };
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const w = m.offsetWidth, h = m.offsetHeight;
    let x = at.x, y = at.y;
    if (x + w > innerWidth - 8) x = Math.max(8, at.right - w);
    if (y + h > innerHeight - 8) y = Math.max(8, innerHeight - h - 8);
    setPos({ x, y });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const inAnchor = (t: Node) => anchor instanceof HTMLElement && anchor.contains(t);
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !inAnchor(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', off); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', key); };
  }, [anchor, onClose]);
  return (
    <div className="menu" role="menu" ref={ref} style={{ left: pos?.x ?? at.x, top: pos?.y ?? at.y, visibility: pos ? 'visible' : 'hidden' }}>
      {items.map((it, i) => it === '-' ? <hr key={i} /> : 'h' in it ? <div key={i} className="mh">{it.h}</div> : (
        <button key={i} className={`mi ${it.danger ? 'danger' : ''}`} role="menuitem" onClick={() => { onClose(); it.fn(); }}>
          {it.i && <Ic n={it.i} s={15} />}<span>{it.l}</span>{it.on && <span className="chk" style={{ marginLeft: 'auto' }}><Ic n="check" s={14} /></span>}
        </button>
      ))}
    </div>
  );
}

/** Button that opens a PvMenu. */
export function MenuButton({ className, label, items, children }: { className: string; label: string; items: () => MenuEntry[]; children: ReactNode }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  return (
    <>
      <button className={className} aria-label={label} aria-haspopup="menu" aria-expanded={!!el} onClick={(e) => setEl(el ? null : e.currentTarget)}>{children}</button>
      {el && <PvMenu anchor={el} items={items()} onClose={() => setEl(null)} />}
    </>
  );
}

export function TopBar({ project, projects, env, envs, prod, onEnv, onAddEnv, right }: {
  project: { id: number; name: string } | null; projects: { id: number; name: string }[];
  env: { id: number; name: string } | null; envs: { id: number; name: string }[]; prod: boolean;
  onEnv: (id: number) => void; onAddEnv: (() => void) | null; right: ReactNode;
}) {
  return (
    <header className="ptop">
      <button className="ib" style={{ width: 'auto', padding: '0 4px' }} aria-label="Barcha loyihalar" onClick={() => navigate('/')}><Mark s={26} /></button>
      <span className="vsep" style={{ margin: '0 10px' }} />
      <MenuButton className="pdd" label="Loyihani tanlash" items={() => [{ h: 'Loyihalar' }, ...projects.map((p) => ({ l: p.name, on: p.id === project?.id, fn: () => navigate(`/project/${p.id}`) })), '-', { l: 'Barcha loyihalar', i: 'grid', fn: () => navigate('/') }]}>
        <span className="pav">{(project?.name || '?')[0].toUpperCase()}</span>{project?.name || '…'}<span className="chv"><Ic n="chevd" s={14} /></span>
      </MenuButton>
      <span className="slash" />
      <MenuButton className="pdd" label="Muhitni tanlash" items={() => [{ h: 'Muhitlar' }, ...envs.map((e) => ({ l: e.name, on: e.id === env?.id, fn: () => onEnv(e.id) })), ...(onAddEnv ? ['-' as const, { l: 'Yangi muhit', i: 'plus', fn: onAddEnv }] : [])]}>
        {prod && <span style={{ color: 'var(--warn)' }}><Ic n="lock" s={14} /></span>}{env?.name || '…'}<span className="chv"><Ic n="chevd" s={14} /></span>
      </MenuButton>
      <span className="sp" />
      {right}
    </header>
  );
}

/** The left rail: one button per project page, a sliding marker behind the open one, the account at the bottom. */
export function Rail<K extends string>({ items, on, onPick, me }: { items: [K, string, string][]; on: K; onPick: (k: K) => void; me: { login: string; name?: string; avatar?: string } }) {
  const ref = useRef<HTMLElement>(null);
  const [top, setTop] = useState<number | null>(null);
  useLayoutEffect(() => {
    const b = ref.current?.querySelector<HTMLElement>('button.on');
    setTop(b ? b.offsetTop : null);
  }, [on]);
  return (
    <nav className="rail" aria-label="Loyiha" ref={ref}>
      <span className="rind" style={{ top: top ?? 0, opacity: top == null ? 0 : 1 }} />
      {items.map(([k, i, l]) => <button key={k} className={on === k ? 'on' : ''} title={l} aria-label={l} aria-current={on === k ? 'page' : undefined} onClick={() => onPick(k)}><Ic n={i} s={20} /></button>)}
      <button className="bot" aria-label="Profil" title="Profil" onClick={() => navigate('/profile')}><Av u={me} sz={30} /></button>
    </nav>
  );
}

/** Underlined tabs with the design's sliding ink. */
export function InkTabs<K extends string>({ tabs, on, onPick, label }: { tabs: [K, string][]; on: K; onPick: (k: K) => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [ink, setInk] = useState<{ left: number; width: number }>({ left: 0, width: 0 });
  useLayoutEffect(() => {
    const b = ref.current?.querySelector<HTMLElement>('button.on');
    setInk(b ? { left: b.offsetLeft + 10, width: b.offsetWidth - 20 } : { left: 0, width: 0 });
  }, [on, tabs.length]);
  return (
    <div className="tabs" role="tablist" aria-label={label} ref={ref}>
      {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={on === k} className={on === k ? 'on' : ''} onClick={() => onPick(k)}>{l}</button>)}
      <i className="ink" style={{ left: ink.left, width: ink.width }} />
    </div>
  );
}
