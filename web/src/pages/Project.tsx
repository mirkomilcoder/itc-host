import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  Boxes, ChevronDown, Copy, Database as DbIcon, ExternalLink, FileText, FolderOpen, GitBranch, GitCommitHorizontal, Github, Globe, KeyRound, LayoutDashboard, Gauge, Maximize2, Play, RotateCcw, Rocket,
  Settings as SettingsIcon, Square, SquareTerminal, X,
} from 'lucide-react';
import { FrameworkLogo, frameworkName, frameworkOf } from '../framework';
import { post, type App, type AppDetail, type Group, type MemberRole } from '../api';
import { useData } from '../data';
import { ErrorBox, navigate, Skel, SkelRows, useCopy } from '../ui';
import { useSession } from '../App';
import { KINDS, kindOf, placeOf, runtimeOf } from './groups';
import { SubLayout, type SubItem } from './subnav';
import { deployLine, deployState, repoShort, repoWeb, shortId, took } from './project/deploy';
import { Flash, Status } from './project/parts';
import Overview from './project/Overview';
import Deployments from './project/Deployments';
import DeploymentDetail from './project/DeploymentDetail';
import RuntimeLogs from './project/RuntimeLogs';
import Variables from './project/Variables';
import ProjectDomains from './project/ProjectDomains';
import ProjectSettings from './project/ProjectSettings';
import { PanelDeploys, PanelMetrics } from './project/Panel';
import StopDeploy from './project/StopDeploy';
import { memText, planOf } from '../plans';

const ProjectTerminal = lazy(() => import('./ProjectTerminal'));
const ProjectFiles = lazy(() => import('./ProjectFiles'));
const ProjectData = lazy(() => import('./project/ProjectData'));

type Tab = 'overview' | 'deployments' | 'logs' | 'variables' | 'domains' | 'files' | 'data' | 'terminal' | 'settings' | 'metrics';
const TABS: Tab[] = ['overview', 'deployments', 'logs', 'variables', 'domains', 'files', 'data', 'terminal', 'settings', 'metrics'];

/** Everything a service screen needs: data, the caller's rights and the shared actions. */
export interface ProjectCtx {
  name: string; app: AppDetail; live: App | undefined; role: MemberRole; admin: boolean;
  canDeploy: boolean; isOwner: boolean; reload: () => void;
  /** POST + flash message + reload; resolves to the response (throws on error after flashing it). */
  act: <T = unknown>(label: string, path: string, body?: unknown) => Promise<T>;
  /** Deploy the branch head. `keepEdits`: keep the panel's file edits when auto-deploy is off (env "redeploy now"). */
  deploy: (keepEdits?: boolean) => Promise<void>;
  busy: string | null;
  go: (sub: string) => void;
  groups: Group[]; reloadGroups: () => void;
}

/** "Qo'lda deploy ▾": deploy and container actions in one menu, like Render's Manual Deploy. */
function DeployMenu({ disabled, running, act }: { disabled: boolean; running: boolean; act: (op: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', off); return () => document.removeEventListener('mousedown', off);
  }, [open]);
  const item = (op: string, label: string, Icon: typeof Play, off = false) => (
    <button role="menuitem" disabled={off} onClick={() => { setOpen(false); act(op); }}><Icon size={16} />{label}</button>
  );
  return (
    <div className="menu-wrap" ref={ref}>
      <button className="btn btn-primary" disabled={disabled} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Rocket size={17} /><span className="dm-long">{running ? 'Deploy ketmoqda…' : "Qo'lda deploy"}</span><span className="dm-short">{running ? 'Build…' : 'Deploy'}</span><ChevronDown size={16} />
      </button>
      {open && (
        <div className="menu-pop" role="menu">
          {item('deploy', running ? 'Deploy allaqachon ketmoqda' : "Oxirgi commitni deploy qilish", Rocket, running)}
          {item('restart', 'Servisni qayta ishga tushirish', RotateCcw)}
          {item('stop', "Servisni to'xtatish", Square)}
          {item('start', 'Servisni ishga tushirish', Play)}
        </div>
      )}
    </div>
  );
}

/** Shown inside the project canvas instead of as its own page: sections switch in place, × closes it. */
export interface Embed { go: (sub: string) => void; close: () => void; leaving?: boolean }

/** `/projects/<service>[/<section>[/<deploy id>]]` — a page, or the side panel of the project canvas (`embed`). */
export default function Project({ path, embed }: { path: string; embed?: Embed }) {
  const [rawName, rawTab = 'overview', sub] = path.split('/');
  const name = decodeURIComponent(rawName);
  // the canvas panel opens on Deploylar, like Railway; the page opens on Umumiy
  const tab: Tab = TABS.includes(rawTab as Tab) ? (embed && rawTab === 'overview' ? 'deployments' : rawTab as Tab) : embed ? 'deployments' : 'overview';
  const me = useSession().user;
  const admin = me.role === 'admin';
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, copy] = useCopy(1200);
  const [fast, setFast] = useState(false);
  const [drawerOut, setDrawerOut] = useState(false);
  const detail = useData<AppDetail>(`/api/v1/apps/${encodeURIComponent(name)}`, undefined, fast ? 3000 : 10000);
  const list = useData<{ apps: App[] }>('/api/v1/apps', undefined, 20000);
  const groups = useData<{ projects: Group[] }>('/api/projects');
  // where the service sits — asked by name: staff opening someone else's service don't have that project in their list
  const where = useData<{ project: number | null; env: number | null; mine: boolean }>(embed ? null : '/api/projects/where', { app: name });
  const a = detail.data;
  const latest = a?.deploys?.[0];
  const running = latest?.state === 'running';
  useEffect(() => { setFast(running); }, [running]);

  const role: MemberRole = admin ? 'owner' : a?.my_role || 'view';
  const canDeploy = role === 'owner' || role === 'deploy';
  const isOwner = role === 'owner';
  const base = `/projects/${encodeURIComponent(name)}`;
  const go = (s: string) => (embed ? embed.go(s) : navigate(s && s !== 'overview' ? `${base}/${s}` : base));
  const place = placeOf(groups.data?.projects, name);
  // a service lives on its project's board (Railway): the old full page sends you there.
  // A service in no project yet gets one of its own first, named after it.
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    if (embed || !where.data || !a) return;
    const open = (pid: number) => {
      const rest = [rawTab === 'overview' ? '' : rawTab, sub].filter(Boolean).join('/');
      const keep = location.search ? `&${location.search.slice(1)}` : ''; // e.g. ?keyerr= from a new private repo
      history.replaceState(null, '', `/project/${pid}?s=${encodeURIComponent(rest ? `${name}/${rest}` : name)}${keep}`);
      dispatchEvent(new PopStateEvent('popstate'));
    };
    if (where.data.project) { open(where.data.project); return; }
    // only its own maker gets a project made for it: never pull someone else's service into yours
    if (moving || !where.data.mine) return;
    setMoving(true);
    (async () => {
      try {
        const r = await post<{ project: Group }>('/api/projects', { name, env: 'Production' });
        await post('/api/projects/place', { app: name, env: r.project.envs[0].id });
        open(r.project.id);
      } catch { setMoving(false); }
    })();
  }, [embed, where.data, a]); // eslint-disable-line react-hooks/exhaustive-deps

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
  async function deploy(keepEdits = false) {
    const local = keepEdits && !!a?.local_edits && !a?.autodeploy;
    if (a?.local_edits && !local && !confirm("Paneldagi fayl tahrirlari bor. Bu deploy kodni GitHub'dan qayta yuklaydi va tahrirlar o'chadi. Davom etilsinmi?\n\n(Tahrirlarni saqlab deploy qilish: Fayllar → «Saqlash va deploy»)")) return;
    try {
      const r = await act<{ deploy_id?: string }>('Deploy', `/api/v1/apps/${name}/deploy`, local ? { local: true } : undefined);
      setMsg(null);
      if (r?.deploy_id) go(`deployments/${r.deploy_id}`);
    } catch { /* shown in the flash */ }
  }
  const menuAct = (op: string) => {
    if (op === 'deploy') { if (!running) deploy(); return; }
    if (op === 'stop' && !confirm(`«${name}» servisi to'xtatilsinmi? Sayt yoki bot qayta ishga tushirilmaguncha ishlamaydi.`)) return;
    const label = { restart: 'Qayta ishga tushirish', stop: "Servisni to'xtatish", start: 'Ishga tushirish' }[op] || op;
    act(label, `/api/v1/apps/${name}/control`, { op }).catch(() => {});
  };

  const back = place ? `/project/${place.group.id}` : '/projects';
  const backLabel = place ? place.group.name : 'Loyihalar';
  if (detail.error && !a) return <div className={embed ? 'svc-side svc-side-pad' : undefined}><ErrorBox error={detail.error} onRetry={detail.reload} /><button className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => (embed ? embed.close() : navigate(back))}>{embed ? 'Yopish' : backLabel}</button></div>;

  const K = KINDS[a ? kindOf(a) : 'web'];
  const items: SubItem[] = [['overview', 'Umumiy', LayoutDashboard], ['deployments', 'Deploylar', Rocket], ['logs', 'Loglar', FileText]];
  const manage: SubItem[] = [];
  if (isOwner && !a?.env_admin?.hidden) manage.push(['variables', "O'zgaruvchilar", KeyRound]);
  manage.push(['domains', 'Domenlar', Globe]);
  const shellOk = canDeploy && !a?.env_admin?.hidden; // the shell's `env` would show what the owner keeps private
  if (canDeploy) manage.push(['files', 'Fayllar', FolderOpen], ['data', "Ma'lumotlar", DbIcon]);
  if (shellOk) manage.push(['terminal', 'Shell', SquareTerminal]);
  if (isOwner) manage.push(['settings', 'Sozlamalar', SettingsIcon]);
  const allowed = [...items, ...manage].some(([k]) => k === tab);
  const live = list.data?.apps.find((x) => x.name === name);
  const web = a ? repoWeb(a.repo) : null;
  const ctx: ProjectCtx | null = a ? {
    name, app: a, live, role, admin, canDeploy, isOwner, act, deploy, busy, go,
    reload: () => { detail.reload(); list.reload(); }, groups: groups.data?.projects || [], reloadGroups: groups.reload,
  } : null;

  const body = (
    <>
      {place && !embed && <div className="svc-crumbs"><Boxes size={16} /><span>{place.group.name}</span><span className="dim">›</span><span>{place.env.name}</span><span className="dim">›</span><K.icon size={15} /><span>{name}</span></div>}

      <header className="svc-head">
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="svc-caps"><K.icon size={15} />{K.caps}</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
            <h1 className="truncate">{name}</h1>
            {a && <span className="chip chip-mute">{runtimeOf(a)}</span>}
            {a && <span className="chip chip-info num">{a.mem_mb} MB · {a.cpus} CPU</span>}
          </div>
          <div className="svc-meta">
            <span>Servis ID: <span className="mono">{name}</span>
              <button className="copy-btn" aria-label="Nusxalash" onClick={() => copy(name)}><Copy size={14} /></button>
              {copied && <span className="dim" style={{ fontSize: 12 }}>nusxalandi</span>}
            </span>
            {a ? (web ? <a href={web} target="_blank" rel="noopener noreferrer"><Github size={15} />{repoShort(a.repo)}</a> : <span><Github size={15} />{repoShort(a.repo)}</span>) : <Skel w={200} h={14} />}
            {a && <span><GitBranch size={15} />{a.branch}</span>}
            {a?.url && <a href={a.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} />{a.url.replace(/^https?:\/\//, '')}</a>}
          </div>
        </div>
        {ctx && running && <StopDeploy c={ctx} d={latest} size="md" />}
        {canDeploy && <DeployMenu disabled={!!busy || !a} running={running} act={menuAct} />}
      </header>

      {latest && (
        <button className="svc-status" onClick={() => go(`deployments/${latest.id}`)} title="Deployni ochish">
          <Status tone={deployState(latest).tone} label={deployState(latest).label} pulse={running} />
          <span className="mono">{shortId(latest.id)}</span>
          <span className="grow truncate dim">{deployLine(latest)}</span>
          {latest.commit && <span className="chip chip-mute mono"><GitCommitHorizontal size={14} />{latest.commit.slice(0, 7)}</span>}
          <span className="mono dim">{took(latest)}</span>
        </button>
      )}
      <Flash msg={msg} onClose={() => setMsg(null)} />

      {!ctx ? <SkelRows n={5} h={52} /> : !allowed ? (
        <div className="empty"><b>Bu bo'lim uchun huquqingiz yo'q</b><span>Loyiha egasi sizga faqat {role === 'view' ? "ko'rish" : 'deploy'} huquqini bergan.</span></div>
      ) : (
        <div className="project">
          {tab === 'overview' && <Overview c={ctx} />}
          {tab === 'deployments' && (sub ? <DeploymentDetail c={ctx} id={sub} /> : <Deployments c={ctx} />)}
          {tab === 'logs' && <RuntimeLogs c={ctx} />}
          {tab === 'variables' && !a?.env_admin?.hidden && <Variables c={ctx} />}
          {tab === 'domains' && <ProjectDomains c={ctx} />}
          {tab === 'files' && (
            <Suspense fallback={<SkelRows n={6} />}>
              <ProjectFiles app={name} canEdit={isOwner && !a?.env_admin?.hidden} onDeploy={() => { ctx.reload(); go('deployments'); }} />
            </Suspense>
          )}
          {tab === 'data' && <Suspense fallback={<SkelRows n={4} />}><ProjectData app={name} isOwner={isOwner && !a?.env_admin?.hidden} /></Suspense>}
          {tab === 'terminal' && <Suspense fallback={<SkelRows n={4} />}><ProjectTerminal app={name} /></Suspense>}
          {tab === 'settings' && <ProjectSettings c={ctx} />}
        </div>
      )}
    </>
  );
  if (!embed) {
    return <SubLayout back={back} backLabel={backLabel} title={name} icon={K.icon} active={tab} onPick={go} groups={[['', items], ['Boshqaruv', manage]]}>{body}</SubLayout>;
  }
  // Railway's service panel: name and actions on top, a few plain tabs, the content under them
  const ptabs: SubItem[] = [['deployments', 'Deploylar', Rocket]];
  if (isOwner && !a?.env_admin?.hidden) ptabs.push(['variables', "O'zgaruvchilar", KeyRound]);
  ptabs.push(['logs', 'Loglar', FileText], ['metrics', 'Metrikalar', Gauge]);
  if (canDeploy) ptabs.push(['data', "Ma'lumotlar", DbIcon]);
  if (canDeploy && !a?.env_admin?.hidden) ptabs.push(['terminal', 'Konsol', SquareTerminal]);
  if (isOwner) ptabs.push(['settings', 'Sozlamalar', SettingsIcon]);
  const plan = a ? planOf(a.mem_mb, a.cpus) : undefined;
  const closeDrawer = () => { setDrawerOut(true); window.setTimeout(() => { setDrawerOut(false); go('deployments'); }, 180); };
  const pub = a ? (a.url ? 'Ochiq servis' : 'Ichki servis') : '';
  return (
    <section className={`svc-side${embed.leaving ? ' out' : ''}`} aria-label={`${name} boshqaruvi`}>
      <header className="svp-head">
        <span className="svp-ico"><FrameworkLogo type={frameworkOf(a)} size={34} fallback={<K.icon size={20} strokeWidth={1.8} />} /></span>
        <h2 className="truncate">{name}</h2>
        <span className="grow" />
        {ctx && running && <StopDeploy c={ctx} d={latest} size="md" />}
        {canDeploy && <DeployMenu disabled={!!busy || !a} running={running} act={menuAct} />}
        <button className="btn tb-ico svp-max" aria-label="To'liq sahifada ochish" title="To'liq sahifada ochish" onClick={() => navigate(`${base}/${tab}`)}><Maximize2 size={15} /></button>
        <button className="btn tb-ico svp-x" aria-label="Yopish" title="Yopish" onClick={embed.close}><X size={18} /></button>
      </header>
      <nav className="svp-tabs" role="tablist" aria-label={`${name} bo'limlari`}>
        {ptabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => go(k)}>{l}</button>)}
      </nav>
      <div className="svp-body">
        {a && (
          <div className="svp-meta">
            <span>{pub}</span>
            <span>{plan ? `${plan.name} · ` : ''}{memText(a.mem_mb)} · {a.cpus} CPU</span>
            {a.url && <a href={a.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} />{a.url.replace(/^https?:\/\//, '')}</a>}
            <span className="svp-fw" title="Til / freymvork"><FrameworkLogo type={frameworkOf(a)} size={18} fallback={null} />{frameworkName(frameworkOf(a)) || runtimeOf(a)}</span>
            {web && <a href={web} target="_blank" rel="noopener noreferrer"><Github size={13} />{repoShort(a.repo)}</a>}
          </div>
        )}
        <Flash msg={msg} onClose={() => setMsg(null)} />
        {!ctx ? <SkelRows n={4} h={64} /> : (
          <div className="svp-pane" key={tab}>
            {tab === 'deployments' && <PanelDeploys c={ctx} />}
            {tab === 'metrics' && <PanelMetrics c={ctx} />}
            {tab === 'logs' && <RuntimeLogs c={ctx} embedded />}
            {tab === 'variables' && isOwner && !a?.env_admin?.hidden && <Variables c={ctx} />}
            {tab === 'data' && canDeploy && <Suspense fallback={<SkelRows n={4} />}><ProjectData app={name} isOwner={isOwner && !a?.env_admin?.hidden} /></Suspense>}
            {tab === 'terminal' && canDeploy && <Suspense fallback={<SkelRows n={4} />}><ProjectTerminal app={name} /></Suspense>}
            {tab === 'settings' && isOwner && <ProjectSettings c={ctx} />}
            {tab === 'domains' && <ProjectDomains c={ctx} />}
            {tab === 'files' && canDeploy && <Suspense fallback={<SkelRows n={6} />}><ProjectFiles app={name} canEdit={isOwner && !a?.env_admin?.hidden} onDeploy={() => { ctx.reload(); go('deployments'); }} /></Suspense>}
          </div>
        )}
      </div>
      {/* Railway: a deploy opens over the panel, the list stays under it */}
      {ctx && tab === 'deployments' && sub && <DeploymentDetail key={sub} c={ctx} id={sub} drawer={{ onClose: closeDrawer, leaving: drawerOut }} />}
    </section>
  );
}
