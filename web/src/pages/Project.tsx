import { lazy, Suspense, useEffect, useState } from 'react';
import { ChevronRight, ExternalLink, GitBranch, Github, Play, RotateCcw } from 'lucide-react';
import { post, type App, type AppDetail, type MemberRole } from '../api';
import { useData } from '../data';
import { ErrorBox, Link, navigate, Skel, SkelRows } from '../ui';
import { useSession } from '../App';
import { repoShort, repoWeb, serviceState } from './project/deploy';
import { Flash, Status } from './project/parts';
import Overview from './project/Overview';
import Deployments from './project/Deployments';
import DeploymentDetail from './project/DeploymentDetail';
import RuntimeLogs from './project/RuntimeLogs';
import Variables from './project/Variables';
import ProjectDomains from './project/ProjectDomains';
import ProjectSettings from './project/ProjectSettings';

const ProjectTerminal = lazy(() => import('./ProjectTerminal'));

type Tab = 'overview' | 'deployments' | 'logs' | 'variables' | 'domains' | 'terminal' | 'settings';
const TABS: [Tab, string][] = [
  ['overview', 'Umumiy'], ['deployments', 'Deploylar'], ['logs', 'Loglar'], ['variables', "O'zgaruvchilar"],
  ['domains', 'Domenlar'], ['terminal', 'Terminal'], ['settings', 'Sozlamalar'],
];

/** Everything a project screen needs: data, the caller's rights and the shared actions. */
export interface ProjectCtx {
  name: string; app: AppDetail; live: App | undefined; role: MemberRole; admin: boolean;
  canDeploy: boolean; isOwner: boolean; reload: () => void;
  /** POST + flash message + reload; resolves to the response (throws on error after flashing it). */
  act: <T = unknown>(label: string, path: string, body?: unknown) => Promise<T>;
  deploy: () => Promise<void>;
  busy: string | null;
  go: (sub: string) => void;
}

/** `/projects/<name>[/<tab>[/<id>]]` */
export default function Project({ path }: { path: string }) {
  const [rawName, rawTab = 'overview', sub] = path.split('/');
  const name = decodeURIComponent(rawName);
  const tab = (TABS.some(([k]) => k === rawTab) ? rawTab : 'overview') as Tab;
  const me = useSession().user;
  const admin = me.role === 'admin';
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [fast, setFast] = useState(false);
  const detail = useData<AppDetail>(`/api/v1/apps/${encodeURIComponent(name)}`, undefined, fast ? 3000 : 10000);
  const list = useData<{ apps: App[] }>('/api/v1/apps', undefined, 20000);
  const a = detail.data;
  const building = a?.deploys?.[0]?.state === 'running';
  useEffect(() => { setFast(building); }, [building]);

  const role: MemberRole = admin ? 'owner' : a?.my_role || 'view';
  const canDeploy = role === 'owner' || role === 'deploy';
  const isOwner = role === 'owner';
  const visible = TABS.filter(([k]) => (k === 'variables' || k === 'settings' ? isOwner : k === 'terminal' ? canDeploy : true));
  const base = `/projects/${encodeURIComponent(name)}`;
  const go = (s: string) => navigate(s ? `${base}/${s}` : base);

  async function act<T>(label: string, p: string, body?: unknown): Promise<T> {
    setBusy(label); setMsg(null);
    try {
      const r = await post<T>(p, body);
      setMsg({ ok: true, text: `${label}: bajarildi` });
      detail.reload(); list.reload();
      return r;
    } catch (e) {
      setMsg({ ok: false, text: `${label}: ${e instanceof Error ? e.message : String(e)}` });
      throw e;
    } finally { setBusy(null); }
  }
  async function deploy() {
    try {
      const r = await act<{ deploy_id?: string }>('Deploy', `/api/v1/apps/${name}/deploy`);
      setMsg(null);
      if (r?.deploy_id) go(`deployments/${r.deploy_id}`);
    } catch { /* shown in the flash */ }
  }

  if (detail.error && !a) {
    return (
      <>
        <nav className="crumbs"><Link to="/projects">Loyihalar</Link><ChevronRight size={14} /><span>{name}</span></nav>
        <ErrorBox error={detail.error} onRetry={detail.reload} />
      </>
    );
  }

  const live = list.data?.apps.find((x) => x.name === name);
  const st = a ? serviceState({ ...a, stats: live?.stats ?? null }, a.deploys) : null;
  const web = a ? repoWeb(a.repo) : null;
  const ctx: ProjectCtx | null = a ? { name, app: a, live, role, admin, canDeploy, isOwner, reload: () => { detail.reload(); list.reload(); }, act, deploy, busy, go } : null;

  return (
    <div className="project">
      <nav className="crumbs" aria-label="Yo'l"><Link to="/projects">Loyihalar</Link><ChevronRight size={14} /><Link to={base}>{name}</Link>
        {tab !== 'overview' && <><ChevronRight size={14} /><span>{TABS.find(([k]) => k === tab)?.[1]}</span></>}</nav>

      <header className="phead">
        <span className="phead-mark" aria-hidden="true">{name.slice(0, 2).toUpperCase()}</span>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="phead-title"><h1 className="truncate">{name}</h1>{st && <Status tone={st.tone} label={st.label} pulse={st.tone === 'warn' || st.tone === 'ok'} />}</div>
          <div className="phead-meta">
            {!a ? <Skel w={300} h={14} /> : <>
              {web ? <a href={web} target="_blank" rel="noopener noreferrer"><Github size={14} />{repoShort(a.repo)}</a> : <span className="mono"><Github size={14} />{repoShort(a.repo)}</span>}
              <span><GitBranch size={14} /><span className="mono">{a.branch}</span></span>
              {a.url && <a href={a.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} />{a.url.replace(/^https?:\/\//, '')}</a>}
            </>}
          </div>
        </div>
        <div className="phead-actions">
          {a?.url && <a className="btn btn-sm" href={a.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} />Saytni ochish</a>}
          {canDeploy && a?.current?.container && <button className="btn btn-sm" disabled={!!busy} onClick={() => act('Qayta ishga tushirish', `/api/v1/apps/${name}/control`, { op: 'restart' }).catch(() => {})}><RotateCcw size={15} />Restart</button>}
          {canDeploy && <button className="btn btn-sm btn-primary" disabled={!!busy || building || !a} onClick={deploy}><Play size={15} />{building ? 'Deploy ketmoqda…' : 'Deploy'}</button>}
        </div>
      </header>

      <nav className="ptabs" role="tablist" aria-label="Loyiha bo'limlari">
        {visible.map(([k, l]) => (
          <a key={k} role="tab" aria-selected={tab === k} href={k === 'overview' ? base : `${base}/${k}`}
            onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(k === 'overview' ? '' : k); }}>{l}</a>
        ))}
      </nav>

      <Flash msg={msg} onClose={() => setMsg(null)} />

      {!ctx ? <SkelRows n={5} h={52} /> : !visible.some(([k]) => k === tab) ? (
        <div className="empty"><b>Bu bo'lim uchun huquqingiz yo'q</b><span>Loyiha egasi sizga faqat {role === 'view' ? "ko'rish" : 'deploy'} huquqini bergan.</span></div>
      ) : (
        <>
          {tab === 'overview' && <Overview c={ctx} />}
          {tab === 'deployments' && (sub ? <DeploymentDetail c={ctx} id={sub} /> : <Deployments c={ctx} />)}
          {tab === 'logs' && <RuntimeLogs c={ctx} />}
          {tab === 'variables' && <Variables c={ctx} />}
          {tab === 'domains' && <ProjectDomains c={ctx} />}
          {tab === 'terminal' && <Suspense fallback={<SkelRows n={4} />}><ProjectTerminal app={name} /></Suspense>}
          {tab === 'settings' && <ProjectSettings c={ctx} />}
        </>
      )}
    </div>
  );
}
