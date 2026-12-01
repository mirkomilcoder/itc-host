import { useState } from 'react';
import { Bot, Boxes, Globe, Layers, Lock, Monitor, Plus } from 'lucide-react';
import type { App, Group } from '../api';
import { ago, useData } from '../data';
import { Empty, navigate, Skel } from '../ui';
import { appState } from './groups';

const TYPE: Record<string, string> = {
  static: 'Statik sayt', django: 'Django', fastapi: 'FastAPI', flask: 'Flask', node: 'Node.js', dockerfile: 'Dockerfile', bot: 'Telegram bot',
};
const PILL: Record<string, [string, string]> = {
  running: ['Ishlayapti', 'lp-ok'], failed: ['Xato', 'lp-bad'], building: ['Build', 'lp-build'], stopped: ["To'xtagan", 'lp-off'],
};

function GithubMark() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.4-1.1-1.1-1.4-1.1-1.4-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.4-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-5 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.7 0 0 .8-.3 2.8 1a9.6 9.6 0 0 1 5 0c1.9-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.7.6.7 1 1.6 1 2.7 0 3.9-2.4 4.7-4.6 5 .4.3.7.9.7 1.9V21c0 .3.2.6.7.5A10 10 0 0 0 12 2z" /></svg>;
}
const repoName = (r: string) => r.replace(/^(https:\/\/|git@)[^/:]+[/:]/, '').replace(/\.git$/, '');
const host = (u: string | null) => (u ? u.replace(/^https?:\/\//, '') : '');
const memOf = (a: App) => a.stats?.mem?.split('/')[0].trim().replace('MiB', ' MB').replace('GiB', ' GB') || '';
const typeOf = (a: App) => a.current?.type || a.type || '';

function Pill({ state }: { state: string }) {
  const [l, c] = PILL[state] || PILL.stopped;
  return <span className={`lp-pill ${c}`}><i />{l}</span>;
}

/** One service, exactly as the design draws it: icon tile, name + host, state pill, repo · type · branch, deploy footer. */
function ServiceCard({ a }: { a: App }) {
  const st = appState(a), t = typeOf(a), d = a.last_deploy;
  const Icon = t === 'bot' ? Bot : a.public === 0 ? Lock : t === 'static' ? Layers : Monitor;
  const err = st === 'failed' ? d?.error || d?.message || 'Deploy xato bilan tugadi' : '';
  return (
    <div className="card lp-card" role="link" tabIndex={0} onClick={() => navigate(`/projects/${a.name}`)} onKeyDown={(e) => e.key === 'Enter' && navigate(`/projects/${a.name}`)}>
      <div className="lp-top">
        <div className="lp-id">
          <span className="lp-ico"><Icon size={18} strokeWidth={1.8} /></span>
          <div style={{ minWidth: 0 }}>
            <div className="lp-name truncate">{a.name}</div>
            <div className={`lp-sub truncate${a.url ? ' mono' : ''}`}>{a.url ? host(a.url) : TYPE[t] || 'Ichki servis'}</div>
          </div>
        </div>
        <Pill state={st} />
      </div>
      {err ? <div className="lp-err">{err}</div> : (
        <div className="lp-meta">
          <span className="truncate"><GithubMark />{repoName(a.repo)}</span>
          {t && <span>{TYPE[t] || t}</span>}
          <span>{a.branch}{d?.commit ? ` · ${d.commit.slice(0, 7)}` : ''}</span>
        </div>
      )}
      <div className="lp-foot">
        {err ? <><span>{d?.step ? `${d.step} · ` : ''}{ago(d?.finished || d?.started)}</span>
          <a href={`/projects/${a.name}/logs`} onClick={(e) => { e.preventDefault(); e.stopPropagation(); navigate(`/projects/${a.name}/logs`); }}>Loglar</a></>
          : <><span>{d ? `${ago(d.started)} deploy` : 'Hali deploy qilinmagan'}</span>
            {a.stats && <span className="mono">{memOf(a)} · {a.stats.cpu} CPU</span>}</>}
      </div>
    </div>
  );
}

/** A project (several services, maybe several environments) in the same card. */
function GroupCard({ g, apps }: { g: Group; apps: App[] }) {
  const names = g.envs.flatMap((e) => e.apps);
  const mine = apps.filter((a) => names.includes(a.name));
  const states = mine.map(appState);
  const st = states.includes('failed') ? 'failed' : states.includes('building') ? 'building' : states.length && states.every((s) => s === 'running') ? 'running' : 'stopped';
  const web = mine.find((a) => a.url);
  const last = mine.map((a) => a.last_deploy?.started || 0).reduce((x, y) => Math.max(x, y), 0);
  const running = states.filter((s) => s === 'running').length;
  return (
    <div className="card lp-card" role="link" tabIndex={0} onClick={() => navigate(`/project/${g.id}`)} onKeyDown={(e) => e.key === 'Enter' && navigate(`/project/${g.id}`)}>
      <div className="lp-top">
        <div className="lp-id">
          <span className="lp-ico"><Boxes size={18} strokeWidth={1.8} /></span>
          <div style={{ minWidth: 0 }}>
            <div className="lp-name truncate">{g.name}</div>
            <div className={`lp-sub truncate${web ? ' mono' : ''}`}>{web ? host(web.url) : `${g.envs.length === 1 ? g.envs[0].name : `${g.envs.length} ta muhit`}`}</div>
          </div>
        </div>
        {mine.length ? <Pill state={st} /> : <span className="lp-pill lp-off"><i />Bo'sh</span>}
      </div>
      <div className="lp-meta">
        {mine.length === 0 ? <span>Hali servis qo'shilmagan</span> : mine.slice(0, 4).map((a) => (
          <span key={a.name}>{a.url ? <Globe size={13} /> : <Layers size={13} />}{a.name}</span>
        ))}
        {mine.length > 4 && <span>+{mine.length - 4}</span>}
      </div>
      <div className="lp-foot">
        <span>{last ? `${ago(last)} deploy` : g.envs.map((e) => e.name).join(' · ')}</span>
        <span className="mono">{mine.length} servis · {running} ishlayapti</span>
      </div>
    </div>
  );
}

export default function Home() {
  const [filter, setFilter] = useState('all');
  const q = new URLSearchParams(location.search).get('q')?.toLowerCase() || '';
  const apps = useData<{ apps: App[]; domain: string }>('/api/v1/apps', undefined, 20000);
  const groups = useData<{ projects: Group[] }>('/api/projects', undefined, 30000);
  // staff see only what they created here; everyone's is under Loyihalar → Barcha loyihalar
  const all = (apps.data?.apps || []).filter((a) => a.mine !== false);
  const projects = groups.data?.projects || [];
  const grouped = new Set(projects.flatMap((g) => g.envs.flatMap((e) => e.apps)));
  const loose = all.filter((a) => !grouped.has(a.name));
  const hit = (s: string) => !q || s.toLowerCase().includes(q);
  const ok = (a: App) => filter === 'all' || appState(a) === filter;
  const gState = (g: Group) => all.filter((a) => g.envs.some((e) => e.apps.includes(a.name)));
  const shownGroups = projects.filter((g) => hit(g.name) && (filter === 'all' || gState(g).some(ok)));
  const shownApps = loose.filter((a) => hit(a.name) && ok(a));
  const items = projects.length + loose.length;
  const count = (f: string) => projects.filter((g) => gState(g).some((a) => appState(a) === f)).length + loose.filter((a) => appState(a) === f).length;
  const ready = !!apps.data && !!groups.data;

  return (
    <>
      <div className="lp-head">
        <div>
          <h1>Loyihalar</h1>
          <p>{ready ? <>{items} ta loyiha · {count('running')} tasi ishlayapti{apps.data?.domain ? <> · barchasi <span className="mono">*.{apps.data.domain}</span> da</> : null}</> : 'Yuklanmoqda…'}</p>
        </div>
        <div className="lp-filter" role="group" aria-label="Filtr">
          {([['all', 'Hammasi'], ['running', 'Ishlayapti'], ['failed', 'Xato']] as const).map(([k, l]) => (
            <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l} {ready ? (k === 'all' ? items : count(k)) : ''}</button>
          ))}
        </div>
      </div>

      <div className="lp-grid">
        {!ready && [0, 1, 2].map((i) => <Skel key={i} h={188} r={12} />)}
        {ready && shownGroups.map((g) => <GroupCard key={`g${g.id}`} g={g} apps={all} />)}
        {ready && shownApps.map((a) => <ServiceCard key={a.name} a={a} />)}
        {ready && (
          <button className="lp-new" onClick={() => navigate('/new')}>
            <span className="lp-ico"><Plus size={18} strokeWidth={2} /></span>
            <b>Yangi loyiha</b>
            <span>GitHub repo, Docker yoki ma'lumotlar bazasi</span>
          </button>
        )}
      </div>
      {ready && items > 0 && shownGroups.length + shownApps.length === 0 && <Empty title={q ? `"${q}" bo'yicha hech narsa topilmadi` : "Bu filtr bo'yicha loyiha yo'q"} />}
    </>
  );
}
