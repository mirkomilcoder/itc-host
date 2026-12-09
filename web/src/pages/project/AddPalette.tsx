import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRightLeft, ChevronRight, Database, Github, Layers, Search, type LucideIcon } from 'lucide-react';
import { navigate } from '../../ui';
import { DB_KINDS, KINDS, type Kind } from '../groups';

type Item = { id: string; icon: LucideIcon; label: string; about?: string; go?: () => void; sub?: Item[] };

/** Railway's "What would you like to create?": one search box over everything that can go on the board.
 *  ↑/↓ choose, Enter opens, Backspace in an empty box goes back, Esc closes. */
export default function AddPalette({ env, staff, start, onClose, onPick }: {
  env: number; staff: boolean; start?: 'repo' | 'db'; onClose: () => void; onPick: (k: 'existing' | 'env' | 'db') => void;
}) {
  const [q, setQ] = useState('');
  const [path, setPath] = useState<Item | null>(null);
  const opened = useRef(false);
  const [at, setAt] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const close = () => { setLeaving(true); window.setTimeout(onClose, 140); };
  const run = (fn: () => void) => { onClose(); fn(); };

  const root: Item[] = useMemo(() => {
    const repo: Item = {
      id: 'repo', icon: Github, label: 'GitHub repozitoriy', about: "Repodan servis: sayt, API, bot",
      sub: (Object.keys(KINDS) as Kind[]).map((k) => ({ id: `repo-${k}`, icon: KINDS[k].icon, label: KINDS[k].label, about: KINDS[k].about, go: () => navigate(`/new/${k}?env=${env}`) })),
    };
    const db: Item = {
      id: 'db', icon: Database, label: "Ma'lumotlar bazasi", about: 'Postgres yoki Redis — shu loyiha ichida',
      sub: [
        ...DB_KINDS.map(([k, icon, label, about]) => ({ id: `db-${k}`, icon, label, about, go: () => navigate(`/new/db-${k}?env=${env}`) })),
        // moving someone else's database here is for staff only
        ...(staff ? [{ id: 'db-existing', icon: ArrowRightLeft, label: 'Mavjud bazani qo\'shish', about: 'Serverdagi bazani shu muhitga joylash', go: () => onPick('db') }] : []),
      ],
    };
    return [
      repo,
      db,
      { id: 'existing', icon: ArrowRightLeft, label: "Mavjud servisni ko'chirish", about: 'Boshqa loyihadagi servisni shu yerga', go: () => onPick('existing') },
      { id: 'env', icon: Layers, label: "Muhit qo'shish", about: 'Masalan Staging', go: () => onPick('env') },
    ];
  }, [env, staff, onPick]);

  // typing searches everything, sub-items included; otherwise the current level
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return path?.sub || root;
    const flat = root.flatMap((i) => (i.sub ? i.sub.map((x) => ({ ...x, about: `${i.label} · ${x.label}` })) : [i]));
    return flat.filter((i) => `${i.label} ${i.about || ''}`.toLowerCase().includes(s));
  }, [q, path, root]);
  // a right click on the board can open straight at "GitHub repository" or "Database"
  useEffect(() => { if (start && !opened.current) { opened.current = true; setPath(root.find((i) => i.id === start) || null); } }, [start, root]);
  useEffect(() => setAt(0), [q, path]);
  useEffect(() => { input.current?.focus(); }, [path]);

  const open = (i: Item | undefined) => {
    if (!i) return;
    if (i.sub) { setPath(i); setQ(''); return; }
    if (i.go) run(i.go);
  };
  function key(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setAt((n) => (n + 1) % Math.max(1, list.length)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((n) => (n - 1 + list.length) % Math.max(1, list.length)); }
    else if (e.key === 'Enter') { e.preventDefault(); open(list[at]); }
    else if (e.key === 'Escape') { e.preventDefault(); if (path) setPath(null); else close(); }
    else if (e.key === 'Backspace' && !q && path) { e.preventDefault(); setPath(null); }
  }

  return createPortal(
    <div className={`cmdk-overlay${leaving ? ' out' : ''}`} onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="cmdk" role="dialog" aria-modal="true" aria-label="Qo'shish" onKeyDown={key}>
        <div className="cmdk-search">
          {path ? <button className="cmdk-back" aria-label="Orqaga" onClick={() => setPath(null)}><ArrowLeft size={17} /></button> : <Search size={17} className="dim" />}
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={path ? `${path.label}: qaysi biri?` : 'Nima qo\'shmoqchisiz?'}
            aria-label="Qidirish" aria-controls="cmdk-list" aria-activedescendant={list[at] ? `cmdk-${list[at].id}` : undefined} />
        </div>
        <div className="cmdk-list" id="cmdk-list" role="listbox" key={path?.id || 'root'}>
          {list.length === 0 && <div className="cmdk-none">Hech narsa topilmadi</div>}
          {list.map((i, n) => (
            <button key={i.id} id={`cmdk-${i.id}`} role="option" aria-selected={n === at} className="cmdk-item"
              onMouseMove={() => setAt(n)} onClick={() => open(i)}>
              <i.icon size={18} strokeWidth={1.8} />
              <span className="grow"><b>{i.label}</b>{i.about && <small>{i.about}</small>}</span>
              {i.sub && <ChevronRight size={16} className="dim" />}
            </button>
          ))}
        </div>
        <div className="cmdk-foot"><span><kbd>↑</kbd><kbd>↓</kbd> tanlash</span><span><kbd>Enter</kbd> ochish</span><span><kbd>Esc</kbd> yopish</span></div>
      </div>
    </div>,
    document.querySelector('.lg') || document.body,
  );
}
