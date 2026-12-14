/** Command palette (Ctrl K) and the shortcuts sheet (?). Finds pages, projects, services, databases and actions
 *  in the chosen language and in English, so «loyiha», «проект» and "project" all work. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { tx, tf, useT } from './i18n';
import { navigate } from '../ui';
import { useSession } from '../session';
import { Ic, copyText, useDebounced } from './kit';
import { go, type View } from './nav';
import { openModal, setPrefs, getPrefs, usePrefs, type Lang } from './store';
import { tiny } from './tiny';
import { useWorkspace, type Proj, type Svc } from './model';
import { logout } from './Shell';

export const paletteOpen = tiny(false);
export const openPalette = () => paletteOpen.set(true);

interface Item { id: string; g: string; l: string; i: string; sub?: string; k?: string; kw?: string; deep?: boolean; run: () => void }

export function shortcutsSheet() {
  const L: [string, string][] = [['Ctrl K', 'Open command palette'], ['/', 'Search'], ['N', 'New project'], ['G then H', 'Go to the chat'], ['G then P', 'Go to projects'], ['G then T', 'Go to templates'], ['G then A', 'Go to activity'],
    ['G then U', 'Go to usage'], ['G then M', 'Go to people'], ['G then D', 'Go to databases'], ['G then V', 'Go to volumes'], ['G then O', 'Go to domains'], ['G then C', 'Go to cron jobs'], ['G then S', 'Go to settings'],
    ['F', 'Fit canvas to screen'], ['Ctrl Z', 'Undo on the canvas'], ['Shift Enter', 'Deploy staged changes'], ['Esc', 'Close dialogs, menus and panels'], ['?', 'Show this list']];
  openModal({
    title: 'Keyboard shortcuts',
    render: () => (
      <div style={{ display: 'grid', gap: 2 }}>
        {L.map(([k, l]) => (
          <div key={k} className="row" style={{ padding: '7px 0', borderBottom: '1px solid var(--line)' }}>
            <span style={{ flex: 1 }}>{tx(l)}</span>
            {k.split(' ').map((x, i) => x === 'then' ? <span key={i} className="dim sm">{tx('then')}</span> : <kbd key={i}>{x}</kbd>)}
          </div>
        ))}
      </div>
    ),
  });
}

const NAV: [View, string, string, string?][] = [['chat', 'Chat', 'chat', 'G H'], ['projects', 'Projects', 'grid', 'G P'], ['templates', 'Templates', 'layers', 'G T'], ['activity', 'Activity', 'activity', 'G A'], ['usage', 'Usage', 'chart', 'G U'],
  ['team', 'People', 'users', 'G M'], ['databases', 'Databases', 'db', 'G D'], ['volumes', 'Volumes', 'disk', 'G V'], ['domains', 'Domains', 'globe', 'G O'], ['crons', 'Cron jobs', 'clock', 'G C'], ['account', 'Account settings', 'gear', 'G S']];
/** Pages that live outside the console frame, plus settings tabs: hard to find from the sidebar alone. */
const MORE: [string, string, string][] = [['/deploys', 'All deploys', 'rocket'], ['/logs', 'All logs', 'term'], ['/guide', 'Guide', 'book'],
  ['/profile/appearance', 'Appearance', 'sun'], ['/profile/notifications', 'Notifications', 'bell'], ['/profile/devices', 'Devices', 'server'], ['/profile/mcp', 'API & MCP', 'key'], ['/profile/github', 'GitHub', 'github']];
const LANGS: [Lang, string][] = [['uz', 'O‘zbekcha'], ['ru', 'Русский'], ['en', 'English']];

const RECENT = 'itc-palette-recent';
const recent = (): string[] => { try { return JSON.parse(localStorage.getItem(RECENT) || '[]') as string[]; } catch { return []; } };
const remember = (id: string) => { try { localStorage.setItem(RECENT, JSON.stringify([id, ...recent().filter((x) => x !== id)].slice(0, 5))); } catch { /* private mode */ } };

/** `/project/<id>?s=<service>/<section>` on a board, `/projects/<service>/<section>` for a service without one. */
const svcPath = (p: Proj, s: Svc, section = '') => (p.gid ? `/project/${p.gid}?s=${encodeURIComponent(section ? `${s.name}/${section}` : s.name)}` : `/projects/${s.name}${section ? '/' + section : ''}`);
  ['metrics', 'Analytics', 'chart', 'G M'], ['databases', 'Databases', 'db', 'G D'], ['volumes', 'Volumes', 'disk', 'G V'], ['domains', 'Domains', 'globe', 'G O'], ['crons', 'Cron jobs', 'clock', 'G C'], ['account', 'Account settings', 'gear', 'G S']];

export function Palette({ onNew }: { onNew: () => void }) {
  const open = paletteOpen.use();
  const { lang } = usePrefs();
  const t = useT();
  const u = useSession().user;
  const ws = useWorkspace();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const inp = useRef<HTMLInputElement>(null);
  const dq = useDebounced(q, 60);
  const close = () => { paletteOpen.set(false); setQ(''); setSel(0); };

  const items = useMemo<Item[]>(() => {
    const dark = getPrefs().theme === 'dark';
    const it: Item[] = [
      { id: 'a:new', g: 'Actions', l: 'Create project', kw: 'new deploy yangi', i: 'plus', k: 'N', run: onNew },
      { id: 'a:theme', g: 'Actions', l: dark ? 'Switch to light theme' : 'Switch to dark theme', kw: 'theme mavzu', i: dark ? 'sun' : 'moon', run: () => setPrefs({ theme: dark ? 'light' : 'dark' }) },
      ...LANGS.filter(([l]) => l !== lang).map(([l, n]): Item => ({ id: `a:lang:${l}`, g: 'Actions', l: tf('Language: {0}', n), kw: 'language til язык', i: 'globe', run: () => setPrefs({ lang: l }) })),
      { id: 'a:keys', g: 'Actions', l: 'Keyboard shortcuts', kw: 'keys', i: 'kb', k: '?', run: shortcutsSheet },
      { id: 'a:me', g: 'Actions', l: 'My profile', kw: 'profile', i: 'user', run: () => navigate(`/u/${u.login}`) },
      { id: 'a:out', g: 'Actions', l: 'Sign out', kw: 'logout', i: 'logout', run: () => logout() },
      ...NAV.map(([v, l, i, k]): Item => ({ id: `n:${v}`, g: 'Go to', l, i, k, run: () => go(v) })),
      ...MORE.map(([to, l, i]): Item => ({ id: `n:${to}`, g: 'Go to', l, i, run: () => navigate(to) })),
    ];
    if (u.role === 'admin') it.push({ id: 'n:/admin', g: 'Go to', l: 'Admin panel', kw: 'admin', i: 'shield', run: () => navigate('/admin') });
    for (const p of ws.projects) {
      const open_ = () => (p.gid ? navigate(`/project/${p.gid}`) : navigate(p.route));
      it.push({ id: `p:${p.id}`, g: 'Projects', l: p.name, i: 'folder', sub: tf('{0}/{1} online', p.online, p.total), run: open_ });
      if (p.gid) {
        it.push({ deep: true, id: `p:${p.id}:logs`, g: 'Projects', l: tf('{0}: logs', p.name), kw: 'logs loglar', i: 'term', run: () => navigate(`/project/${p.gid}/logs`) });
        it.push({ deep: true, id: `p:${p.id}:set`, g: 'Projects', l: tf('{0}: settings', p.name), kw: 'settings sozlamalar', i: 'gear', run: () => navigate(`/project/${p.gid}/settings`) });
      }
      for (const s of p.services) {
        if (s.db) { it.push({ id: `d:${s.name}`, g: 'Databases', l: s.name, i: 'db', sub: `${s.sub} · ${p.name}`, run: () => (p.gid ? navigate(svcPath(p, s)) : go('databases')) }); continue; }
        it.push({ id: `s:${s.name}`, g: 'Services', l: s.name, i: 'box', sub: p.name, run: () => navigate(svcPath(p, s)) });
        it.push({ id: `s:${s.name}:logs`, g: 'Services', l: tf('{0}: logs', s.name), kw: 'logs loglar', i: 'term', sub: p.name, run: () => navigate(svcPath(p, s, 'logs')) });
        it.push({ id: `s:${s.name}:vars`, g: 'Services', l: tf('{0}: variables', s.name), kw: 'env variables o‘zgaruvchi', i: 'key', sub: p.name, run: () => navigate(svcPath(p, s, 'variables')) });
        if (s.app?.url) {
          const url = s.app.url;
          it.push({ id: `s:${s.name}:open`, g: 'Services', l: tf('Open {0} in a new tab', s.domain || s.name), kw: 'url site sayt', i: 'ext', sub: s.name, run: () => { window.open(url, '_blank', 'noopener'); } });
          it.push({ id: `s:${s.name}:copy`, g: 'Services', l: tf('Copy the address of {0}', s.name), kw: 'url copy nusxa', i: 'copy', sub: s.domain, run: () => { void copyText(url, 'Address copied'); } });
        }
      }
    }
    return it;
  }, [ws.projects, onNew, open, lang, u.login, u.role]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => {
    const s = dq.toLowerCase().trim();
    if (!s) {
      // nothing typed: recent picks first, then actions and pages (services only when searched)
      const byId = new Map(items.map((x) => [x.id, x]));
      const rec = recent().map((id) => byId.get(id)).filter((x): x is Item => !!x).map((x) => ({ ...x, g: 'Recent' }));
      return [...rec, ...items.filter((x) => !x.deep && x.g !== 'Services' && x.g !== 'Databases')].slice(0, 40);
    }
    const words = s.split(/\s+/);
    const hay = (x: Item) => `${tx(x.l)} ${x.l} ${x.sub || ''} ${x.kw || ''} ${tx(x.g)}`.toLowerCase();
    return items.filter((x) => { const h = hay(x); return words.every((w) => h.includes(w)); })
      .sort((a, b) => +!tx(b.l).toLowerCase().startsWith(s) - +!tx(a.l).toLowerCase().startsWith(s))
      .sort((a, b) => order(a.g) - order(b.g)).slice(0, 50);
  }, [items, dq]);

  useEffect(() => { if (open) setTimeout(() => inp.current?.focus(), 0); }, [open]);
  useEffect(() => { setSel((s) => Math.min(s, Math.max(0, list.length - 1))); }, [list.length]);
  useEffect(() => { document.querySelector('.po.act')?.scrollIntoView({ block: 'nearest' }); }, [sel]);
  if (!open) return null;
  const run = (i: number) => { const x = list[i]; if (!x) return; remember(x.id); close(); x.run(); };
  let g = '';
  return (
    <div className="bk" style={{ alignItems: 'start', paddingTop: '14vh' }} onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="pal" role="dialog" aria-label={t('Command palette')} onKeyDown={(e) => {
        if (e.key === 'Escape') { e.stopPropagation(); close(); }
        else if (e.key === 'ArrowDown') { setSel((s) => Math.min(list.length - 1, s + 1)); e.preventDefault(); }
        else if (e.key === 'ArrowUp') { setSel((s) => Math.max(0, s - 1)); e.preventDefault(); }
        else if (e.key === 'Enter') { e.preventDefault(); run(sel); }
      }}>
        <div className="pin"><Ic n="search" s={18} /><input id="pq" ref={inp} placeholder={t('Search projects, services, or type a command')} autoComplete="off" aria-label={t('Search')} role="combobox" aria-expanded="true" aria-controls="pres" aria-activedescendant={list[sel] ? `po-${sel}` : undefined} value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }} /><kbd>esc</kbd></div>
        <div className="pres" id="pres" role="listbox">
          {list.map((x, i) => {
            const head = x.g !== g ? <div className="pg" key={`g${x.g}${i}`}>{t(x.g)}</div> : null; g = x.g;
            return [head, <button key={x.g + x.id} id={`po-${i}`} className={`po ${i === sel ? 'act' : ''}`} role="option" aria-selected={i === sel} onMouseMove={() => setSel(i)} onClick={() => run(i)}>
              <Ic n={x.i} s={15} /><span>{t(x.l)}</span>{x.sub && <small>{x.sub}</small>}{x.k && <kbd style={{ marginLeft: x.sub ? 8 : 'auto' }}>{x.k}</kbd>}
            </button>];
          })}
          {!list.length && <div className="empty" style={{ padding: 28 }}><p>{tf('Nothing found for “{0}”.', dq)}</p><button className="btn sm" onClick={() => { close(); onNew(); }}><Ic n="plus" s={14} /> {t('Create project')}</button></div>}
        </div>
        <div className="pf"><span><kbd>↑</kbd><kbd>↓</kbd> {t('move')}</span><span><kbd>↵</kbd> {t('open')}</span><span><kbd>esc</kbd> {t('close')}</span></div>
      </div>
    </div>
  );
}
const ORDER = ['Recent', 'Actions', 'Go to', 'Projects', 'Services', 'Databases'];
const order = (g: string) => ORDER.indexOf(g);
