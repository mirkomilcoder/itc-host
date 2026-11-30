import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  Boxes, ChevronDown, Copy, ExternalLink, FileText, FolderOpen, GitBranch, GitCommitHorizontal, Github, KeyRound, Play, RotateCcw, Rocket, Save, Settings as SettingsIcon, Square, SquareTerminal, Trash2,
} from 'lucide-react';
import { get, post, type AppDetail, type Deploy, type Group } from '../api';
import { ago, useData } from '../data';
import { Card, Empty, ErrorBox, navigate, Skel, SkelRows, StateChip } from '../ui';
import { useSession } from '../App';
import EnvEditor from './EnvEditor';
import { KINDS, kindOf, MoveDialog, placeOf, runtimeOf } from './groups';
import { SubLayout, type SubItem } from './subnav';

const ProjectTerminal = lazy(() => import('./ProjectTerminal'));
const ProjectFiles = lazy(() => import('./ProjectFiles'));

function DeleteProject({ name }: { name: string }) {
  const [confirmName, setConfirmName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function remove() {
    setBusy(true); setErr('');
    try { await post(`/api/v1/apps/${name}/delete`, { confirm: confirmName }); navigate('/projects'); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  return (
    <Card className="danger-card" title="Servisni o'chirish" icon={Trash2} pad>
      <p className="muted" style={{ marginTop: 0 }}>Konteyner, sayt manzili, barcha deploylar, obrazlar, env va paneldagi tahrirlar butunlay o'chadi. GitHub'dagi repo o'zgarmaydi. Buni qaytarib bo'lmaydi.</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
        <label className="field" style={{ flex: '1 1 240px' }}><span>Tasdiqlash uchun servis nomini yozing: <b className="mono">{name}</b></span>
          <input className="input mono" value={confirmName} onChange={(e) => setConfirmName(e.target.value.trim())} autoComplete="off" /></label>
        <button className="btn btn-danger" disabled={busy || confirmName !== name} onClick={remove}><Trash2 size={17} />{busy ? "O'chirilmoqda…" : "Butunlay o'chirish"}</button>
      </div>
      {err && <div className="notice notice-bad" role="alert" style={{ marginTop: 12 }}>{err}</div>}
    </Card>
  );
}

const QUOTA_ERR: Record<string, string> = {
  over_quota_mem: "RAM ulushingiz yetmaydi — boshqa loyihalaringiz bilan birga ulushdan oshib ketadi",
  over_quota_cpu: "CPU ulushingiz yetmaydi — boshqa loyihalaringiz bilan birga ulushdan oshib ketadi",
};

function Settings({ app, groups, envId, onSaved }: { app: AppDetail; groups: Group[]; envId: number | null; onSaved: () => void }) {
  const [f, setF] = useState({ branch: app.branch, root_dir: app.root_dir || '', mem_mb: app.mem_mb, cpus: app.cpus });
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function save(body: object, note: string) {
    setBusy(true); setMsg(null);
    try { await post(`/api/v1/apps/${app.name}/settings`, body); setMsg({ ok: true, text: note }); onSaved(); }
    catch (e) { const m = e instanceof Error ? e.message : String(e); setMsg({ ok: false, text: QUOTA_ERR[m] || m }); } finally { setBusy(false); }
  }
  const lim = useSession().user.limits; // a developer's project never gets more than the developer's own share
  const maxMem = lim?.mem_mb ?? 8192;
  const maxCpu = lim ? lim.cpu_pct / 100 : 4;
  const auto = !!app.autodeploy;
  const dirty = f.branch !== app.branch || f.root_dir !== (app.root_dir || '') || f.mem_mb !== app.mem_mb || f.cpus !== app.cpus;
  const place = placeOf(groups, app.name);
  return (
    <>
      <Card title="Umumiy" pad>
        <div className="form-row" style={{ borderTop: 0, paddingTop: 0 }}>
          <div><b>Loyiha</b><span className="hint" style={{ display: 'block' }}>Servis qaysi loyiha va muhitda ko'rinishi. Manzil va konteyner o'zgarmaydi.</span></div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="grow">{place ? `${place.group.name} / ${place.env.name}` : <span className="dim">Loyihasiz</span>}</span>
            <button className="btn btn-sm" onClick={() => setMoving(true)}>Ko'chirish</button>
          </div>
        </div>
        <div className="form-row">
          <div><b>Avtomatik deploy</b><span className="hint" style={{ display: 'block' }}><GitBranch size={13} style={{ verticalAlign: -2 }} /> <span className="mono">{app.branch}</span> har daqiqada tekshiriladi; yangi commit bo'lsa o'zi deploy qiladi. Xato bo'lsa eski versiya ishlashda davom etadi.</span></div>
          <button className="switch" role="switch" aria-checked={auto} aria-label="Avtomatik deploy" disabled={busy}
            onClick={() => save({ autodeploy: !auto }, auto ? "Avto-deploy o'chirildi" : 'Avto-deploy yoqildi')} />
        </div>
      </Card>
      <Card title="Build va resurslar" pad>
        <div className="form-row" style={{ borderTop: 0, paddingTop: 0 }}>
          <div><b>Tarmoq (branch)</b></div>
          <input className="input mono" aria-label="Branch" value={f.branch} onChange={(e) => setF({ ...f, branch: e.target.value.trim() })} />
        </div>
        <div className="form-row">
          <div><b>Ildiz papka</b><span className="hint" style={{ display: 'block' }}>Ixtiyoriy: kod repo ichidagi papkada bo'lsa.</span></div>
          <input className="input mono" aria-label="Ildiz papka" placeholder="masalan: backend" value={f.root_dir} onChange={(e) => setF({ ...f, root_dir: e.target.value.trim() })} />
        </div>
        <div className="form-row">
          <div><b>RAM: <span className="num">{f.mem_mb} MB</span></b>{lim && <span className="hint" style={{ display: 'block' }}>Ulushingiz: {maxMem} MB</span>}</div>
          <input type="range" aria-label="RAM" min={128} max={Math.max(maxMem, 128)} step={64} value={Math.min(f.mem_mb, maxMem)} onChange={(e) => setF({ ...f, mem_mb: +e.target.value })} />
        </div>
        <div className="form-row">
          <div><b>CPU: <span className="num">{f.cpus}</span></b><span className="hint" style={{ display: 'block' }}>{lim ? `Ulushingiz: ${maxCpu}. ` : ''}O'zgarishlar keyingi deploydan kuchga kiradi.</span></div>
          <input type="range" aria-label="CPU" min={0.1} max={Math.max(maxCpu, 0.1)} step={0.1} value={Math.min(f.cpus, maxCpu)} onChange={(e) => setF({ ...f, cpus: +e.target.value })} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
          <button className="btn btn-primary" disabled={busy || !dirty} onClick={() => save(f, 'Saqlandi — kuchga kirishi uchun qayta deploy qiling')}><Save size={17} />O'zgarishlarni saqlash</button>
        </div>
      </Card>
      {msg && <div className={`notice ${msg.ok ? 'notice-ok' : 'notice-bad'}`} role="status">{msg.text}</div>}
      <DeleteProject name={app.name} />
      {moving && <MoveDialog app={app.name} groups={groups} current={envId} onClose={() => setMoving(false)} onMoved={() => { setMoving(false); onSaved(); }} />}
    </>
  );
}

function DeployLog({ app, d }: { app: string; d: Deploy }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let alive = true; let offset = 0; let acc = '';
    const tick = async () => {
      try {
        const r = await get<{ status: Deploy; text: string; next: number }>(`/api/v1/apps/${app}/deploys/${d.id}`, { offset });
        acc += r.text; offset = r.next;
        if (alive) setText(acc);
        if (alive && r.status?.state === 'running') setTimeout(tick, 2000);
      } catch { if (alive) setText((t) => t ?? ''); }
    };
    tick();
    return () => { alive = false; };
  }, [app, d.id]);
  return <pre className="code" style={{ borderRadius: 12, margin: 0 }}>{text === null ? 'Yuklanmoqda…' : text || "Log bo'sh"}</pre>;
}

const took = (d: Deploy) => {
  const s = Math.max(0, (d.finished || Math.floor(Date.now() / 1000)) - d.started);
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
};
const TRIGGER: Record<string, string> = { auto: 'Yangi commit', webhook: 'GitHub webhook' };

/** "Qo'lda deploy ▾": deploy and container actions in one menu, like Render's Manual Deploy. */
function DeployMenu({ disabled, running, act }: { disabled: boolean; running: boolean; act: (op: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', off); return () => document.removeEventListener('mousedown', off);
  }, [open]);
  const item = (op: string, label: string, Icon: typeof Play) => (
    <button role="menuitem" onClick={() => { setOpen(false); act(op); }}><Icon size={16} />{label}</button>
  );
  return (
    <div className="menu-wrap" ref={ref}>
      <button className="btn btn-primary" disabled={disabled} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Rocket size={17} />{running ? 'Deploy ketmoqda…' : "Qo'lda deploy"}<ChevronDown size={16} />
      </button>
      {open && (
        <div className="menu-pop" role="menu">
          {item('deploy', "Oxirgi commitni deploy qilish", Rocket)}
          {item('restart', 'Qayta ishga tushirish', RotateCcw)}
          {item('stop', "To'xtatish", Square)}
          {item('start', 'Ishga tushirish', Play)}
        </div>
      )}
    </div>
  );
}

export default function Project({ name }: { name: string }) {
  const me = useSession().user;
  const admin = me.role === 'admin';
  const app = useData<AppDetail>(`/api/v1/apps/${encodeURIComponent(name)}`, undefined, 10000);
  const groups = useData<{ projects: Group[] }>('/api/projects');
  const myRole = admin ? 'owner' : app.data?.my_role;
  const canDeploy = myRole === 'owner' || myRole === 'deploy';
  const [tab, setTab] = useState('deploys');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [openDeploy, setOpenDeploy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const logs = useData<{ text: string }>(tab === 'logs' ? `/api/v1/apps/${encodeURIComponent(name)}/logs` : null, { lines: 300 }, 5000);
  const a = app.data;
  const place = placeOf(groups.data?.projects, name);

  async function act(label: string, path: string, body?: unknown) {
    setBusy(label); setMsg(null);
    try { await post(path, body); setMsg({ ok: true, text: `${label}: bajarildi` }); app.reload(); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(null); }
  }
  const menuAct = (op: string) => {
    if (op === 'deploy') {
      if (a?.local_edits && !confirm("Paneldagi fayl tahrirlari bor. Bu deploy kodni GitHub'dan qayta yuklaydi va tahrirlar o'chadi. Davom etilsinmi?\n\n(Tahrirlarni saqlab deploy qilish: Fayllar → «Saqlash va deploy»)")) return;
      setTab('deploys'); act('Deploy', `/api/v1/apps/${name}/deploy`); return;
    }
    const label = { restart: 'Qayta ishga tushirish', stop: "To'xtatish", start: 'Ishga tushirish' }[op] || op;
    act(label, `/api/v1/apps/${name}/control`, { op });
  };

  const back = place ? `/project/${place.group.id}` : '/projects';
  const backLabel = place ? place.group.name : 'Loyihalar';
  if (app.error && !a) return <><ErrorBox error={app.error} onRetry={app.reload} /><button className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => navigate(back)}>{backLabel}</button></>;

  const K = KINDS[a ? kindOf(a) : 'web'];
  const items: SubItem[] = [['deploys', 'Deploylar', Rocket], ['logs', 'Loglar', FileText]];
  const manage: SubItem[] = [];
  if (myRole === 'owner') manage.push(['env', 'Environment', KeyRound]);
  if (canDeploy) manage.push(['files', 'Fayllar', FolderOpen], ['terminal', 'Shell', SquareTerminal]);
  if (myRole === 'owner') manage.push(['settings', 'Sozlamalar', SettingsIcon]);
  const latest = a?.deploys?.[0];
  const running = latest?.state === 'running';

  return (
    <SubLayout back={back} backLabel={backLabel} title={name} icon={K.icon} active={tab} onPick={setTab}
      groups={[['', items], ...(manage.length ? [['Boshqaruv', manage] as [string, SubItem[]]] : [])]}>
      {place && <div className="svc-crumbs"><Boxes size={16} /><span>{place.group.name}</span><span className="dim">›</span><span>{place.env.name}</span><span className="dim">›</span><K.icon size={15} /><span>{name}</span></div>}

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
              <button className="copy-btn" aria-label="Nusxalash" onClick={() => { navigator.clipboard?.writeText(name).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); }, () => undefined); }}><Copy size={14} /></button>
              {copied && <span className="dim" style={{ fontSize: 12 }}>nusxalandi</span>}
            </span>
            {a ? <a href={a.repo} target="_blank" rel="noopener noreferrer"><Github size={15} />{a.repo.replace('https://github.com/', '')}</a> : <Skel w={200} h={14} />}
            {a && <span><GitBranch size={15} />{a.branch}</span>}
            {a?.url && <a href={a.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} />{a.url.replace(/^https?:\/\//, '')}</a>}
          </div>
        </div>
        {canDeploy && <DeployMenu disabled={!!busy || running} running={running} act={menuAct} />}
      </header>

      {latest && (
        <div className="svc-status">
          <StateChip state={latest.state === 'running' ? 'building' : latest.state} />
          <span className="grow truncate dim">{latest.step}</span>
          {latest.commit && <span className="chip chip-mute mono"><GitCommitHorizontal size={14} />{latest.commit.slice(0, 7)}</span>}
          <span className="mono dim">{took(latest)}</span>
        </div>
      )}
      {msg && <div className={`notice ${msg.ok ? 'notice-ok' : 'notice-bad'}`} role="status">{msg.text}</div>}

      {tab === 'deploys' && (
        <div className="card">
          <div className="deploy-head"><span>DEPLOY {a && <span className="count-pill num">{a.deploys.length}</span>}</span><span>SABAB</span><span>DAVOMIYLIGI</span></div>
          {!a ? <SkelRows n={4} /> : a.deploys.length === 0 ? <Empty icon={Rocket} title="Hali deploy yo'q" /> : a.deploys.map((d, i) => (
            <div key={d.id} className="row-line">
              <div className="deploy-row">
                <button className="deploy-main" onClick={() => setOpenDeploy(openDeploy === d.id ? null : d.id)} aria-expanded={openDeploy === d.id}>
                  <span className={`deploy-dot ${d.state}`} aria-hidden="true" />
                  <span style={{ minWidth: 0 }}>
                    <b className="truncate" style={{ display: 'block' }}>{d.message || d.error || (d.state === 'running' ? 'Deploy ketmoqda' : `Deploy ${d.id}`)}</b>
                    <span className="dim" style={{ fontSize: 13 }}>{d.commit && <span className="mono" style={{ color: '#B49BFF' }}>{d.commit.slice(0, 7)} · </span>}{d.state === 'success' ? 'Deploy qilindi' : d.state === 'running' ? 'Boshlandi' : 'Urinildi'} {ago(d.started)}</span>
                  </span>
                </button>
                <span className="dim truncate">{TRIGGER[d.by] || d.by || '—'}</span>
                <span className="mono dim" style={{ display: 'flex', alignItems: 'center', gap: 10, justifyContent: 'space-between' }}>{took(d)}
                  {canDeploy && d.state === 'success' && i > 0 && <button className="btn btn-sm" disabled={!!busy} onClick={() => act('Orqaga qaytarish', `/api/v1/apps/${name}/rollback`, { deploy_id: d.id })}>Qaytarish</button>}
                </span>
              </div>
              {openDeploy === d.id && <div style={{ padding: '0 20px 16px' }}><DeployLog app={name} d={d} /></div>}
            </div>
          ))}
        </div>
      )}

      {tab === 'logs' && (
        <Card title="Ilova loglari (oxirgi 300 qator, har 5 soniyada yangilanadi)">
          {logs.data ? <pre className="code">{logs.data.text || "Log bo'sh"}</pre> : logs.error ? <div style={{ padding: 20 }}><ErrorBox error={logs.error} /></div> : <SkelRows n={6} h={18} />}
        </Card>
      )}

      {tab === 'env' && (a ? <EnvEditor app={name} keys={a.env} canEdit={myRole === 'owner'} onSaved={app.reload}
        onRedeploy={() => { setTab('deploys'); act('Deploy', `/api/v1/apps/${name}/deploy`, { local: !!a.local_edits && !a.autodeploy }); }} /> : <Card><SkelRows n={3} /></Card>)}

      {tab === 'terminal' && canDeploy && (
        <Suspense fallback={<Card><SkelRows n={4} /></Card>}><ProjectTerminal app={name} /></Suspense>
      )}

      {tab === 'files' && canDeploy && (
        <Suspense fallback={<Card><SkelRows n={6} /></Card>}>
          <ProjectFiles app={name} canEdit={myRole === 'owner'} onDeploy={() => { app.reload(); setTab('deploys'); }} />
        </Suspense>
      )}

      {tab === 'settings' && a && <Settings app={a} groups={groups.data?.projects || []} envId={place?.env.id ?? null} onSaved={() => { app.reload(); groups.reload(); }} />}
    </SubLayout>
  );
}
