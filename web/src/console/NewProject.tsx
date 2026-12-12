/** "New" — the command-palette style creator: GitHub repo, template, database, empty project. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { post, type App, type Group } from '../api';
import { useSession } from '../session';
import { nameFor, quickDeploy } from '../pages/NewPicker';
import { useData } from '../data';
import { Ic } from './kit';
import { go, goProject } from './nav';
import { createDatabase, TEMPLATES, type DbKind } from './templates';
import { openTemplate } from './pages/Templates';
import { toast } from './store';
import { tf, tx, useT } from './i18n';
import { tiny } from './tiny';

export const newProjectOpen = tiny<{ pid?: number | null } | null>(null);
export const openNewProject = (pid?: number | null) => newProjectOpen.set({ pid });

type Pane = 'root' | 'repo' | 'url' | 'db' | 'template' | 'empty';
/** A public repository address someone pasted: https://github.com/owner/repo(.git) or any https Git URL. */
const GIT_URL = /^https:\/\/[\w.-]+\/[\w.-]+\/[\w.-]+?(\.git)?\/?$/;
interface Repo { full_name: string; private: boolean; branch: string; pushed_at: string | null }
interface Opt { k: string; l: string; i: string; sub?: boolean; s?: string; dis?: boolean }

export function NewProjectPalette() {
  const st = newProjectOpen.use();
  const [pane, setPane] = useState<Pane>('root');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [busy, setBusy] = useState(false);
  const inp = useRef<HTMLInputElement>(null);
  const repos = useData<{ repos: Repo[]; ready?: boolean }>(st && pane === 'repo' ? '/api/me/github/repos' : null);
  // one click deploys: name, type, port and domain are worked out by the server; a project is made for it
  const apps = useData<{ apps: App[] }>(st && (pane === 'repo' || pane === 'url') ? '/api/v1/apps' : null);
  const t = useT();
  const groups = useData<{ projects: Group[] }>(st && st.pid ? '/api/projects' : null);
  const small = !!useSession().user.limits;
  const [deploying, setDeploying] = useState('');
  const close = () => { newProjectOpen.set(null); setPane('root'); setQ(''); setSel(0); };
  useEffect(() => { if (st) setTimeout(() => inp.current?.focus(), 0); }, [st, pane]);

  const opts = useMemo<Opt[]>(() => {
    const s = q.toLowerCase().trim();
    if (pane === 'root') return ([['repo', 'GitHub Repository', 'github', true], ['url', 'Public repository URL', 'link', true], ['db', 'Database', 'db', true], ['template', 'Template', 'layers', true], ['empty', 'Empty Project', 'plus', false]] as const)
      .filter((o) => `${o[1]} ${tx(o[1])}`.toLowerCase().includes(s)).map(([k, l, i, sub]) => ({ k, l: tx(l), i, sub }));
    if (pane === 'url') return GIT_URL.test(q.trim()) ? [{ k: q.trim().replace(/\/+$/, ''), l: tf('Deploy {0}', q.trim().replace(/^https:\/\//, '').replace(/\/+$/, '')), i: 'rocket' }] : [];
    if (pane === 'repo') return (repos.data?.repos || []).filter((r) => r.full_name.toLowerCase().includes(s)).slice(0, 30).map((r) => ({ k: r.full_name, l: r.full_name, i: 'github', s: r.private ? 'private' : r.branch }));
    if (pane === 'db') return ([['postgres', 'PostgreSQL'], ['mongodb', 'MongoDB'], ['redis', 'Redis']] as const).filter((o) => o[1].toLowerCase().includes(s)).map(([k, l]) => ({ k, l, i: 'db' }));
    if (pane === 'template') return TEMPLATES.filter((t) => t.n.toLowerCase().includes(s)).map((t) => ({ k: t.id, l: t.n, i: t.i }));
    return [];
  }, [pane, q, repos.data]);

  if (!st) return null;
  const pid = st.pid;
  const pick = (i: number) => {
    const o = opts[i]; if (!o || o.dis) return;
    if (pane === 'root') { setPane(o.k as Pane); setQ(''); setSel(0); return; }
    if (pane === 'repo') { void deployRepo(o.k); return; }
    if (pane === 'url') { void deployUrl(o.k); return; }
    if (pane === 'db') { void makeDb(o.k as DbKind, o.l); return; }
    if (pane === 'template') { const t = TEMPLATES.find((x) => x.id === o.k)!; close(); openTemplate(t, envOf() || undefined); }
  };
  const envOf = () => (pid && groups.data?.projects.find((g) => g.id === pid)?.envs[0]?.id) || 0;
  async function makeDb(kind: DbKind, label: string) {
    if (deploying) return;
    setDeploying(kind);
    try { const g = await createDatabase(kind, envOf()); close(); toast(tf('**{0}** is starting', label), 'ok'); if (g) goProject(g); }
    catch (e) { toast(e instanceof Error ? e.message : tx('Could not create the database'), 'err'); }
    finally { setDeploying(''); }
  }
  async function deployRepo(full: string) {
    const r = repos.data?.repos.find((x) => x.full_name === full);
    if (!r || deploying) return;
    setDeploying(full);
    const taken = new Set((apps.data?.apps || []).map((a) => a.name));
    const env = envOf();
    try {
      await quickDeploy(r.private ? `git@github.com:${full}.git` : `https://github.com/${full}`, nameFor(full, taken), r.branch, r.private ? full : null, small, env);
      close(); toast(tf('Deploying **{0}**: type, port and domain are detected automatically', full.split('/')[1]), 'ok');
    } catch (e) { toast(e instanceof Error ? e.message : tx('Could not start the deploy'), 'err'); }
    finally { setDeploying(''); }
  }
  async function deployUrl(url: string) {
    if (deploying) return;
    setDeploying(url);
    const taken = new Set((apps.data?.apps || []).map((a) => a.name));
    try { await quickDeploy(url, nameFor(url, taken), 'main', null, small, envOf()); close(); toast(tf('Deploying **{0}**: type, port and domain are detected automatically', url.split('/').pop()!.replace(/\.git$/, '')), 'ok'); }
    catch (e) { toast(e instanceof Error ? e.message : tx('Could not start the deploy'), 'err'); }
    finally { setDeploying(''); }
  }
  const create = async () => {
    const name = q.trim();
    if (!name || busy) return;
    setBusy(true);
    try { const r = await post<{ project: Group }>('/api/projects', { name, env: 'Production' }); close(); toast(tf('Created **{0}**', name), 'ok'); goProject(r.project.id); }
    catch (e) { toast(e instanceof Error ? e.message : tx('Could not create the project'), 'err'); } finally { setBusy(false); }
  };
  const ph = t({ root: 'What would you like to create?', repo: 'Search repositories...', url: 'https://github.com/owner/repo', db: 'Search databases...', template: 'Search templates...', empty: 'Name your project, then press Enter' }[pane]);
  return (
    <div className="bk npbk" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="addm np" role="dialog" aria-label={t('New project')} onKeyDown={(e) => {
        if (e.key === 'Escape') { e.stopPropagation(); if (pane !== 'root') { setPane('root'); setQ(''); } else close(); }
        else if (e.key === 'ArrowDown') { setSel((s) => Math.min(opts.length - 1, s + 1)); e.preventDefault(); }
        else if (e.key === 'ArrowUp') { setSel((s) => Math.max(0, s - 1)); e.preventDefault(); }
        else if (e.key === 'Enter') { e.preventDefault(); pane === 'empty' ? create() : pick(sel); }
        else if (e.key === 'Backspace' && !q && pane !== 'root') setPane('root');
      }}>
        <div className="pane">
          <div className="ain">{pane === 'root' ? <Ic n="zap" s={17} /> : <button aria-label={t('Back')} onClick={() => { setPane('root'); setQ(''); }}><Ic n="chev" s={17} className="flip" /></button>}
            <input id="npq" ref={inp} placeholder={ph} value={q} autoComplete="off" aria-label={ph} onChange={(e) => { setQ(e.target.value); setSel(0); }} /></div>
          {pane === 'empty' ? <p className="dim sm" style={{ padding: '6px 14px 12px' }}>{t(busy ? 'Creating…' : 'An empty project is a blank canvas. You add services when you are ready.')}</p> : (
            <div className="list" role="listbox">
              {pane === 'repo' && repos.data && repos.data.ready === false && <div className="ao" style={{ fontSize: 14, color: 'var(--tx3)' }}><Ic n="github" s={17} /><span>{t('Connect GitHub to list your repositories')}</span><a className="btn sm" href="/auth/github/connect?back=%2F" style={{ marginLeft: 'auto' }}>{t('Connect')}</a></div>}
              {pane === 'repo' && !repos.data && !repos.error && <div className="ao"><span className="spin" /><span>{t('Loading repositories…')}</span></div>}
              {pane === 'repo' && deploying && <div className="ao"><span className="spin" /><span>{tf('Deploying {0}…', deploying)}</span></div>}
              {opts.map((o, i) => (
                <button key={o.k} className={`ao ${i === sel ? 'act' : ''}`} disabled={o.dis || !!deploying} role="option" aria-selected={i === sel} onMouseMove={() => setSel(i)} onClick={() => pick(i)}>
                  <Ic n={o.i} s={19} /><span>{o.l}</span>{o.s && <small>{o.s}</small>}{o.sub && <span className="chev"><Ic n="chev" s={16} /></span>}
                </button>
              ))}
              {pane === 'repo' && repos.error && <div className="ao" style={{ color: 'var(--err)' }}><Ic n="alert" s={18} /><span>{repos.error}</span><button className="btn sm" style={{ marginLeft: 'auto' }} onClick={repos.reload}>{t('Try again')}</button></div>}
              {pane === 'url' && !opts.length && <div className="ao" style={{ fontSize: 14, color: 'var(--tx3)' }}><Ic n="info" s={17} /><span>{t('Paste the address of a public Git repository. The main branch is deployed.')}</span></div>}
              {!opts.length && pane !== 'url' && !(pane === 'repo' && (!repos.data || repos.error)) && <div className="ao"><Ic n="search" s={18} /><span>{t('Nothing found. Try a different search.')}</span></div>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
void go;
