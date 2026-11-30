import { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowLeft, ExternalLink, GitBranch, Play, RotateCcw, Rocket, Save, Square, Trash2 } from 'lucide-react';
import { get, post, type AppDetail, type Deploy } from '../api';
import { ago, useData } from '../data';
import { Card, Empty, ErrorBox, navigate, Skel, SkelRows, StateChip } from '../ui';
import { useSession } from '../App';
import EnvEditor from './EnvEditor';

const ProjectTerminal = lazy(() => import('./ProjectTerminal'));
const ProjectFiles = lazy(() => import('./ProjectFiles'));

const TABS: [string, string][] = [['overview', 'Umumiy'], ['deploys', 'Deploylar'], ['logs', 'Loglar'], ['files', 'Fayllar'], ['terminal', 'Terminal'], ['env', 'Env'], ['settings', 'Sozlamalar']];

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
    <Card className="wide danger-card" title="Loyihani o'chirish" icon={Trash2} pad>
      <p className="muted" style={{ marginTop: 0 }}>Konteyner, sayt manzili, barcha deploylar, obrazlar, env va paneldagi tahrirlar butunlay o'chadi. GitHub'dagi repo o'zgarmaydi. Buni qaytarib bo'lmaydi.</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
        <label className="field" style={{ flex: '1 1 240px' }}><span>Tasdiqlash uchun loyiha nomini yozing: <b className="mono">{name}</b></span>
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

function Settings({ app, onSaved }: { app: AppDetail; onSaved: () => void }) {
  const [f, setF] = useState({ branch: app.branch, root_dir: app.root_dir || '', mem_mb: app.mem_mb, cpus: app.cpus });
  const [busy, setBusy] = useState(false);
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
  return (
    <div className="split">
      <Card className="wide" title="Avtomatik deploy" pad>
        <div className="setting-row" style={{ borderTop: 0, paddingTop: 0 }}>
          <span className="grow">
            <b>GitHub'ga push → avtomatik qayta deploy</b>
            <span className="hint" style={{ display: 'block' }}><GitBranch size={14} style={{ verticalAlign: -2 }} /> <span className="mono">{app.branch}</span> branchi har daqiqada tekshiriladi; yangi commit bo'lsa o'zi tortib olib deploy qiladi. Xato bo'lsa eski versiya ishlashda davom etadi.</span>
          </span>
          <button className="switch" role="switch" aria-checked={auto} aria-label="Avtomatik deploy" disabled={busy}
            onClick={() => save({ autodeploy: !auto }, auto ? "Avto-deploy o'chirildi" : 'Avto-deploy yoqildi')} />
        </div>
      </Card>
      <Card className="narrow" title="Build va resurslar" pad>
        <label className="field"><span>Branch</span><input className="input mono" value={f.branch} onChange={(e) => setF({ ...f, branch: e.target.value.trim() })} /></label>
        <label className="field"><span>Loyiha papkasi (ixtiyoriy)</span><input className="input mono" placeholder="masalan: backend" value={f.root_dir} onChange={(e) => setF({ ...f, root_dir: e.target.value.trim() })} /></label>
        <label className="field"><span>RAM: {f.mem_mb} MB{lim && <span className="dim"> / ulushingiz {maxMem} MB</span>}</span><input type="range" min={128} max={Math.max(maxMem, 128)} step={64} value={Math.min(f.mem_mb, maxMem)} onChange={(e) => setF({ ...f, mem_mb: +e.target.value })} /></label>
        <label className="field"><span>CPU: {f.cpus}{lim && <span className="dim"> / ulushingiz {maxCpu}</span>}</span><input type="range" min={0.1} max={Math.max(maxCpu, 0.1)} step={0.1} value={Math.min(f.cpus, maxCpu)} onChange={(e) => setF({ ...f, cpus: +e.target.value })} /></label>
        <span className="hint">O'zgarishlar keyingi deploydan kuchga kiradi.</span>
        <button className="btn btn-primary" style={{ marginTop: 14, width: '100%' }} disabled={busy || !dirty}
          onClick={() => save(f, 'Saqlandi — kuchga kirishi uchun qayta deploy qiling')}><Save size={17} />Saqlash</button>
      </Card>
      {msg && <div className={`notice ${msg.ok ? 'notice-ok' : 'notice-bad'} wide`} role="status">{msg.text}</div>}
      <DeleteProject name={app.name} />
    </div>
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
  return <pre className="code" style={{ borderRadius: 12 }}>{text === null ? 'Yuklanmoqda…' : text || "Log bo'sh"}</pre>;
}

export default function Project({ name }: { name: string }) {
  const me = useSession().user;
  const admin = me.role === 'admin';
  const app = useData<AppDetail>(`/api/v1/apps/${encodeURIComponent(name)}`, undefined, 10000);
  const myRole = admin ? 'owner' : app.data?.my_role;
  const canDeploy = myRole === 'owner' || myRole === 'deploy';
  const tabs = TABS.filter(([k]) => (k === 'env' || k === 'settings' ? myRole === 'owner' : k === 'terminal' || k === 'files' ? canDeploy : true));
  const back = '/projects';
  const [tab, setTab] = useState('overview');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [openDeploy, setOpenDeploy] = useState<string | null>(null);
  const logs = useData<{ text: string }>(tab === 'logs' ? `/api/v1/apps/${encodeURIComponent(name)}/logs` : null, { lines: 300 }, 5000);
  const a = app.data;

  async function act(label: string, path: string, body?: unknown) {
    setBusy(label); setMsg(null);
    try { await post(path, body); setMsg({ ok: true, text: `${label}: bajarildi` }); app.reload(); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(null); }
  }

  if (app.error && !a) return <><button className="btn" onClick={() => navigate(back)}><ArrowLeft size={18} />Loyihalar</button><ErrorBox error={app.error} onRetry={app.reload} /></>;

  const running = a?.deploys?.[0]?.state === 'running';
  return (
    <>
      <div className="page-head">
        <button className="icon-btn" onClick={() => navigate(back)} aria-label="Loyihalarga qaytish"><ArrowLeft size={20} /></button>
        <span className="ph-icon"><Rocket size={24} /></span>
        <div className="grow">
          <h1 className="truncate">{name}</h1>
          <p className="truncate">{a ? `${a.current?.type || a.type || 'auto'} · ${a.repo.replace('https://github.com/', '')} · ${a.branch}` : <Skel w={280} h={14} />}</p>
        </div>
        {a?.url && <a className="btn" href={a.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={17} />Saytni ochish</a>}
        {canDeploy && <button className="btn" disabled={!!busy} onClick={() => act('Qayta ishga tushirish', `/api/v1/apps/${name}/control`, { op: 'restart' })}><RotateCcw size={17} />Qayta ishga tushirish</button>}
        {canDeploy && <button className="btn btn-primary" disabled={!!busy || running} onClick={() => {
          if (a?.local_edits && !confirm("Paneldagi fayl tahrirlari bor. Bu deploy kodni GitHub'dan qayta yuklaydi va tahrirlar o'chadi. Davom etilsinmi?\n\n(Tahrirlarni saqlab deploy qilish: Fayllar → «Saqlash va deploy»)")) return;
          act('Deploy', `/api/v1/apps/${name}/deploy`);
        }}><Play size={17} />{running ? 'Deploy ketmoqda…' : a?.local_edits ? "GitHub'dan deploy" : 'Deploy'}</button>}
      </div>
      {msg && <div className={`notice ${msg.ok ? 'notice-ok' : 'notice-bad'}`} role="status">{msg.text}</div>}

      <div className="tabs" role="tablist">
        {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
      </div>

      {tab === 'overview' && (
        <div className="split">
          <Card className="wide" title="So'nggi deploylar">
            {!a ? <SkelRows n={3} /> : a.deploys.length === 0 ? <Empty title="Hali deploy yo'q" /> : a.deploys.slice(0, 6).map((d) => (
              <div key={d.id} className="row-line" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: '12px 20px' }}>
                <StateChip state={d.state === 'running' ? 'building' : d.state} />
                <span className="grow"><span className="mono">{d.id}</span><span className="dim" style={{ fontSize: 12.5, display: 'block' }}>{d.step} · {d.by} · {ago(d.started)}{d.commit ? ` · ${d.commit.slice(0, 7)}` : ''}</span></span>
                <button className="btn btn-sm" onClick={() => { setOpenDeploy(d.id); setTab('deploys'); }}>Log</button>
                {canDeploy && d.state === 'success' && d !== a.deploys[0] && <button className="btn btn-sm" disabled={!!busy} onClick={() => act('Orqaga qaytarish', `/api/v1/apps/${name}/rollback`, { deploy_id: d.id })}>Orqaga qaytarish</button>}
              </div>
            ))}
          </Card>
          <Card className="narrow" title="Ma'lumot" pad>
            {!a ? <SkelRows n={4} h={20} /> : (
              <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', gap: '10px 16px' }}>
                {[['Holat', a.current?.container ? 'Konteyner ishlayapti' : "To'xtagan"], ['Port', String(a.port || 'auto')], ['Xotira', `${a.mem_mb} MB`], ['CPU', String(a.cpus)],
                  ['Avto-deploy', a.autodeploy ? 'Yoqiq' : "O'chiq"], ['Webhook', a.hook ? 'Ulangan' : "Yo'q"], ['Yaratgan', `${a.created_by} · ${ago(a.created_at)}`]].map(([k, v]) => (
                  <div key={k} style={{ display: 'contents' }}><dt className="dim">{k}</dt><dd className="truncate" style={{ margin: 0 }}>{v}</dd></div>
                ))}
              </dl>
            )}
            {a && canDeploy && <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <button className="btn btn-sm" disabled={!!busy} onClick={() => act("To'xtatish", `/api/v1/apps/${name}/control`, { op: 'stop' })}><Square size={14} />To'xtatish</button>
              <button className="btn btn-sm" disabled={!!busy} onClick={() => act('Ishga tushirish', `/api/v1/apps/${name}/control`, { op: 'start' })}><Play size={14} />Ishga tushirish</button>
            </div>}
          </Card>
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

      {tab === 'settings' && a && <Settings app={a} onSaved={app.reload} />}

      {tab === 'deploys' && (
        <Card title="Deploylar tarixi">
          {!a ? <SkelRows n={4} /> : a.deploys.map((d) => (
            <div key={d.id} className="row-line">
              <button onClick={() => setOpenDeploy(openDeploy === d.id ? null : d.id)} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 20px', width: '100%', border: 0, background: 'transparent', color: 'var(--text)', textAlign: 'left' }}>
                <StateChip state={d.state === 'running' ? 'building' : d.state} /><span className="mono grow">{d.id}</span><span className="dim">{ago(d.started)}</span>
              </button>
              {openDeploy === d.id && <div style={{ padding: '0 20px 16px' }}><DeployLog app={name} d={d} /></div>}
            </div>
          ))}
        </Card>
      )}
    </>
  );
}
