/** Command palette (Ctrl K) and the shortcuts sheet (?). */
import { useEffect, useMemo, useRef, useState } from 'react';
import { tx } from './i18n';
import { navigate } from '../ui';
import { Ic, useDebounced } from './kit';
import { go, goProject, type View } from './nav';
import { openModal, setPrefs, getPrefs } from './store';
import { tiny } from './tiny';
import { useWorkspace } from './model';

export const paletteOpen = tiny(false);
export const openPalette = () => paletteOpen.set(true);

interface Item { g: string; l: string; i: string; sub?: string; k?: string; run: () => void }

export function shortcutsSheet() {
  const L: [string, string][] = [['Ctrl K', 'Open command palette'], ['/', 'Search'], ['N', 'New project'], ['G then H', 'Go to the chat'], ['G then E', 'Go to explore'], ['G then P', 'Go to projects'], ['G then T', 'Go to templates'], ['G then A', 'Go to activity'],
    ['G then U', 'Go to usage'], ['G then M', 'Go to people'], ['G then D', 'Go to databases'], ['G then V', 'Go to volumes'], ['G then O', 'Go to domains'], ['G then C', 'Go to cron jobs'], ['G then S', 'Go to settings'],
    ['F', 'Fit canvas to screen'], ['Ctrl Z', 'Undo on the canvas'], ['Shift Enter', 'Deploy staged changes'], ['Esc', 'Close dialogs, menus and panels'], ['?', 'Show this list']];
  openModal({
    title: tx("Keyboard shortcuts"),
    render: () => (
      <div style={{ display: 'grid', gap: 2 }}>
        {L.map(([k, l]) => (
          <div key={k} className="row" style={{ padding: '7px 0', borderBottom: '1px solid var(--line)' }}>
            <span style={{ flex: 1 }}>{l}</span>
            {k.split(' ').map((x, i) => x === 'then' ? <span key={i} className="dim sm">then</span> : <kbd key={i}>{x}</kbd>)}
          </div>
        ))}
      </div>
    ),
  });
}

const NAV: [View, string, string, string?][] = [['chat', 'Chat', 'chat', 'G H'], ['explore', 'Explore', 'compass', 'G E'], ['projects', 'Projects', 'grid', 'G P'], ['templates', 'Templates', 'layers', 'G T'], ['activity', 'Activity', 'activity', 'G A'], ['usage', 'Usage', 'chart', 'G U'],
  ['team', 'People', 'users', 'G M'], ['databases', 'Databases', 'db', 'G D'], ['volumes', 'Volumes', 'disk', 'G V'], ['domains', 'Domains', 'globe', 'G O'], ['crons', 'Cron jobs', 'clock', 'G C'], ['account', 'Account settings', 'gear', 'G S']];

export function Palette({ onNew }: { onNew: () => void }) {
  const open = paletteOpen.use();
  const ws = useWorkspace();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const inp = useRef<HTMLInputElement>(null);
  const dq = useDebounced(q, 60);
  const close = () => { paletteOpen.set(false); setQ(''); setSel(0); };

  const items = useMemo<Item[]>(() => {
    const light = getPrefs().theme === 'dark';
    const it: Item[] = [
      { g: 'Actions', l: 'Create project', i: 'plus', k: 'N', run: onNew },
      { g: 'Actions', l: `Switch to ${light ? 'light' : 'dark'} theme`, i: light ? 'sun' : 'moon', run: () => setPrefs({ theme: light ? 'light' : 'dark' }) },
      { g: 'Actions', l: 'Keyboard shortcuts', i: 'kb', k: '?', run: shortcutsSheet },
      ...NAV.map(([v, l, i, k]): Item => ({ g: 'Go to', l, i, k, run: () => go(v) })),
    ];
    for (const p of ws.projects) {
      it.push({ g: 'Projects', l: p.name, i: 'folder', sub: `${p.online}/${p.total} online`, run: () => (p.gid ? goProject(p.gid) : navigate(p.route)) });
      for (const s of p.services) it.push({ g: 'Services', l: s.name, i: s.db ? 'db' : 'globe', sub: p.name, run: () => (s.app ? navigate(`/projects/${s.app.name}`) : p.gid && goProject(p.gid)) });
    }
    return it;
  }, [ws.projects, onNew, open]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => {
    const s = dq.toLowerCase().trim();
    return items.filter((x) => (s ? `${x.l} ${x.sub || ''} ${x.g}`.toLowerCase().includes(s) : x.g !== 'Services')).slice(0, 40);
  }, [items, dq]);

  useEffect(() => { if (open) setTimeout(() => inp.current?.focus(), 0); }, [open]);
  useEffect(() => { setSel((s) => Math.min(s, Math.max(0, list.length - 1))); }, [list.length]);
  useEffect(() => { document.querySelector('.po.act')?.scrollIntoView({ block: 'nearest' }); }, [sel]);
  if (!open) return null;
  const run = (i: number) => { const x = list[i]; if (!x) return; close(); x.run(); };
  let g = '';
  return (
    <div className="bk" style={{ alignItems: 'start', paddingTop: '14vh' }} onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="pal" role="dialog" aria-label={tx("Command palette")} onKeyDown={(e) => {
        if (e.key === 'Escape') { e.stopPropagation(); close(); }
        else if (e.key === 'ArrowDown') { setSel((s) => Math.min(list.length - 1, s + 1)); e.preventDefault(); }
        else if (e.key === 'ArrowUp') { setSel((s) => Math.max(0, s - 1)); e.preventDefault(); }
        else if (e.key === 'Enter') { e.preventDefault(); run(sel); }
      }}>
        <div className="pin"><Ic n="search" s={18} /><input id="pq" ref={inp} placeholder={tx("Search projects, services, or type a command")} autoComplete="off" aria-label={tx("Search")} value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }} /><kbd>esc</kbd></div>
        <div className="pres" role="listbox">
          {list.map((x, i) => {
            const head = x.g !== g ? <div className="pg" key={`g${x.g}`}>{x.g}</div> : null; g = x.g;
            return [head, <button key={x.g + x.l + i} className={`po ${i === sel ? 'act' : ''}`} role="option" aria-selected={i === sel} onMouseMove={() => setSel(i)} onClick={() => run(i)}>
              <Ic n={x.i} s={15} /><span>{x.l}</span>{x.sub && <small>{x.sub}</small>}{x.k && <kbd style={{ marginLeft: x.sub ? 8 : 'auto' }}>{x.k}</kbd>}
            </button>];
          })}
          {!list.length && <div className="empty" style={{ padding: 28 }}><p>Nothing found for “{dq}”.</p></div>}
        </div>
        <div className="pf"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> open</span><span><kbd>esc</kbd> close</span></div>
      </div>
    </div>
  );
}
