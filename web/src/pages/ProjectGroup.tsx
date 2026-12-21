import { lazy, Suspense, useEffect, useState } from 'react';
import { post, type App, type Database, type Group } from '../api';
import { useSession } from '../App';
import { useData } from '../data';
import { Card, Empty, ErrorBox, Modal, navigate, setThemePref, SkelRows, useTheme } from '../ui';
import { errText, MoveDialog } from './groups';
import ProjectCanvas from './ProjectCanvas';
import { Activity, Logs, Observe, Settings } from './project/ProjectPages';
import AddPalette from './project/AddPalette';
import { Rail, TopBar } from './project/Chrome';
import { Ic } from '../console/kit';
import '../pvx.css';

const Project = lazy(() => import('./Project'));

/** The open service (`name[/section[/id]]`), kept in `?s=` so a reload or a shared link opens it again. */
const svcParam = () => new URLSearchParams(location.search).get('s') || null;
const VIEWS = ['canvas', 'metrics', 'logs', 'activity', 'settings'] as const;
/** The board's view from the address: `/project/12/logs` -> logs. */
const viewParam = (): View => { const v = location.pathname.split('/')[3] as View; return VIEWS.includes(v) ? v : 'canvas'; };

/** Small one-field dialog: add / rename an environment, rename the project. */
function NameDialog({ title, label, initial, action, onClose, onSave }: {
  title: string; label: string; initial: string; action: string; onClose: () => void; onSave: (name: string) => Promise<void>;
}) {
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { await onSave(v); } catch (x) { setErr(errText(x)); setBusy(false); }
  }
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="field"><label htmlFor="nd-v">{label}</label><input id="nd-v" className="input" autoFocus maxLength={40} value={v} onChange={(e) => setV(e.target.value)} /></div>
        {err && <div className="notice notice-bad" role="alert">{err}</div>}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between' }}>
          <button type="button" className="btn" onClick={onClose}>Bekor qilish</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !v.trim() || v.trim() === initial}>{busy ? 'Saqlanmoqda…' : action}</button>
        </div>
      </form>
    </Modal>
  );
}

/** "Move existing services": tick services that aren't in this environment yet. */
function MoveExisting({ env, envName, apps, onClose, onDone }: { env: number; envName: string; apps: App[]; onClose: () => void; onDone: () => void }) {
  const [pick, setPick] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    setBusy(true); setErr(null);
    try { for (const app of pick) await post('/api/projects/place', { app, env }); onDone(); }
    catch (x) { setErr(errText(x)); setBusy(false); }
  }
  return (
    <Modal title={`${envName} ga servislarni ko'chirish`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Bekor qilish</button>
      <button className="btn btn-primary" disabled={busy || !pick.length} onClick={save}>{busy ? "Ko'chirilmoqda…" : `Ko'chirish${pick.length ? ` (${pick.length})` : ''}`}</button>
    </>}>
      {apps.length === 0 ? <Empty title="Ko'chirish mumkin bo'lgan servis yo'q"><span>Faqat o'zingiz egasi bo'lgan servislarni ko'chira olasiz.</span></Empty> : (
        <div className="pick-list">
          {apps.map((a) => (
            <label key={a.name} className="pick-row">
              <input type="checkbox" checked={pick.includes(a.name)} onChange={(e) => { const on = e.target.checked; setPick((p) => (on ? [...p, a.name] : p.filter((x) => x !== a.name))); }} />
              <b className="grow truncate">{a.name}</b><span className="dim mono" style={{ fontSize: 12.5 }}>{a.branch}</span>
            </label>
          ))}
        </div>
      )}
      <span className="hint">Servis boshqa loyihada bo'lsa, u yerdan chiqib shu muhitga o'tadi. Manzil va konteyner o'zgarmaydi.</span>
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
    </Modal>
  );
}


/** Railway-style project settings: a short menu on the left, one plain section at a time on the right. */

type View = 'canvas' | 'metrics' | 'logs' | 'activity' | 'settings';

/** "Mavjud bazani qo'shish": put a database already on the server onto this environment's board. */
function MoveDb({ env, envName, here, onClose, onDone }: { env: number; envName: string; here: string[]; onClose: () => void; onDone: () => void }) {
  const dbs = useData<{ databases: Database[] }>('/api/me/databases');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const list = (dbs.data?.databases || []).filter((d) => !here.includes(d.name));
  async function place(name: string) {
    setBusy(name); setErr(null);
    try { await post('/api/projects/place', { db: name, env }); onDone(); } catch (x) { setErr(errText(x)); setBusy(null); }
  }
  return (
    <Modal title={`${envName} ga baza qo'shish`} onClose={onClose}>
      {!dbs.data ? <SkelRows n={3} /> : list.length === 0 ? <Empty title="Qo'shiladigan baza yo'q"><span>Yangi baza: «Qo'shish» → «Ma'lumotlar bazasi».</span></Empty> : (
        <div className="pick-list">
          {list.map((d) => (
            <button key={d.name} className="pick-row" disabled={!!busy} onClick={() => place(d.name)}>
              <b className="grow truncate" style={{ textAlign: 'left' }}>{d.name}</b><span className="dim mono" style={{ fontSize: 12.5 }}>{d.kind}</span>
              <span className="btn btn-sm">{busy === d.name ? "Qo'shilmoqda…" : "Qo'shish"}</span>
            </button>
          ))}
        </div>
      )}
      <span className="hint">Baza boshqa loyihada bo'lsa, u yerdan chiqib shu muhitga o'tadi. Ulanishlar o'zgarmaydi.</span>
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
    </Modal>
  );
}

export default function ProjectGroup({ id }: { id: string }) {
  const me = useSession().user;
  const [, theme] = useTheme();
  const g = useData<Group>(`/api/projects/${id}`, undefined, 30000);
  const groups = useData<{ projects: Group[] }>('/api/projects');
  const apps = useData<{ apps: App[] }>('/api/v1/apps', undefined, 15000);
  // `/project/<id>/<view>` opens that view, so a project's logs or settings can be linked and searched (Ctrl K)
  const [view, setViewState] = useState<View>(viewParam);
  const setView = (v: View) => {
    setViewState(v);
    history.replaceState(null, '', `/project/${id}${v === 'canvas' ? '' : '/' + v}${location.search}`);
  };
  const [envId, setEnvId] = useState<number | null>(null);
  const [dialog, setDialog] = useState<null | 'env' | 'existing' | 'db' | 'add'>(null);
  const [addAt, setAddAt] = useState<'repo' | 'db' | undefined>();
  const [moving, setMoving] = useState<App | null>(null);
  const [svc, setSvcState] = useState<string | null>(svcParam);
  const setSvc = (v: string | null) => {
    setSvcState(v);
    history.replaceState(null, '', `${location.pathname}${v ? `?s=${encodeURIComponent(v)}` : ''}`);
  };
  const svcName = svc?.split('/')[0] ?? null;
  const openSvc = (path: string) => { setView('canvas'); setSvc(path); };
  // the panel slides out before it goes away
  const [leaving, setLeaving] = useState(false);
  const closeSvc = () => { setLeaving(true); window.setTimeout(() => { setLeaving(false); setSvc(null); }, 180); };
  const p = g.data;
  const reload = () => { g.reload(); groups.reload(); apps.reload(); };
  useEffect(() => { document.getElementById('splash')?.remove(); }, []);

  const env = p?.envs.find((e) => e.id === envId) || p?.envs[0];
  const all = apps.data?.apps || [];
  const inEnv = env ? all.filter((a) => env.apps.includes(a.name)) : [];
  const movable = env ? all.filter((a) => !env.apps.includes(a.name) && (a.my_role ?? 'owner') === 'owner' && a.mine !== false) : [];

  const RAIL: [View, string, string][] = [['canvas', 'net', 'Arxitektura'], ['metrics', 'chart', 'Metrikalar'], ['logs', 'term', 'Loglar'], ['activity', 'history', 'Faollik'], ['settings', 'gear', 'Loyiha sozlamalari']];
  const prod = !!env && /^prod/i.test(env.name);

  return (
    <div className="pvx">
    <div className="psh">
      <TopBar project={p ? { id: p.id, name: p.name } : null} projects={(groups.data?.projects || []).map((x) => ({ id: x.id, name: x.name }))}
        env={env || null} envs={p?.envs || []} prod={prod} onEnv={setEnvId} onAddEnv={p?.can_manage ? () => setDialog('env') : null}
        right={<>
          {me.role === 'admin' && <button className="ib hidem" style={{ width: 40, height: 40 }} aria-label="Faollik" title="Faollik" onClick={() => navigate('/admin/audit')}><Ic n="activity" s={19} /></button>}
          <button className="ib" style={{ width: 40, height: 40 }} aria-label={theme === 'dark' ? "Yorug' rejim" : "Qorong'i rejim"} title={theme === 'dark' ? "Yorug' rejim" : "Qorong'i rejim"} onClick={() => setThemePref(theme === 'dark' ? 'light' : 'dark')}><Ic n={theme === 'dark' ? 'sun' : 'moon'} s={19} /></button>
          {me.role === 'admin' && <button className="ib" style={{ width: 40, height: 40 }} aria-label="Bildirishnomalar" onClick={() => navigate('/admin/monitoring')}><Ic n="bell" s={19} /></button>}
        </>} />
      <div className="pbody">
        <Rail items={RAIL} on={view} onPick={setView} me={me} />
        <main className={`pmain${view === 'canvas' ? '' : ' scrolly'}`}>
          {g.error && !p ? (
            <div className="pv-pad pv-missing"><ErrorBox error={g.error === 'project' ? "Loyiha topilmadi: u o'chirilgan yoki sizga ochilmagan bo'lishi mumkin" : g.error} onRetry={g.error === 'project' ? undefined : g.reload} /><button className="btn pri" onClick={() => navigate('/')}>Loyihalarga qaytish</button></div>
          ) : !p || !env ? <div className="pv-pad"><Card><SkelRows n={3} /></Card></div>
            : view !== 'canvas' ? (
              <div className={`cx cx-in${theme === 'light' ? ' light' : ''}`}>
                {view === 'metrics' ? <Observe p={p} env={env} apps={inEnv} onOpen={openSvc} />
                  : view === 'logs' ? <Logs p={p} env={env} apps={inEnv} />
                  : view === 'activity' ? <Activity p={p} apps={inEnv} />
                  : <Settings g={p} apps={all} onChanged={reload} onAddEnv={() => setDialog('env')} onMove={setMoving} onOpen={openSvc} />}
              </div>)
            : <>
              <ProjectCanvas pid={p.id} envId={env.id} apps={inEnv} dbNames={env.dbs || []} onAdd={p.can_manage ? (k) => { setAddAt(k); setDialog('add'); } : null}
                selected={svcName} onSelect={(n) => (n ? setSvc(n) : svcName && closeSvc())} />
              {/* the service opens over the board from the right; the board keeps its size */}
              {svc && svcName && (
                <Suspense fallback={<section className="spanel"><div className="spb"><SkelRows n={6} /></div></section>}>
                  <Project key={svcName} path={svc} embed={{ go: (sub) => setSvc(sub && sub !== 'overview' ? `${svcName}/${sub}` : svcName), close: closeSvc, leaving }} />
                </Suspense>
              )}
            </>}
        </main>
      </div>
    </div>

      {p && dialog === 'env' && <NameDialog title="Muhit qo'shish" label="Muhit nomi (masalan: Staging)" initial="" action="Qo'shish" onClose={() => setDialog(null)}
        onSave={async (name) => { const r = await post<{ id: number }>(`/api/projects/${p.id}/envs`, { name }); setDialog(null); setEnvId(r.id); reload(); }} />}
      {env && dialog === 'add' && <AddPalette env={env.id} staff={me.role === 'admin'} start={addAt} onClose={() => setDialog(null)} onPick={setDialog} />}
      {env && dialog === 'db' && <MoveDb env={env.id} envName={env.name} here={env.dbs || []} onClose={() => setDialog(null)} onDone={() => { setDialog(null); reload(); }} />}
      {env && dialog === 'existing' && <MoveExisting env={env.id} envName={env.name} apps={movable} onClose={() => setDialog(null)} onDone={() => { setDialog(null); reload(); }} />}
      {moving && <MoveDialog app={moving.name} groups={groups.data?.projects || (p ? [p] : [])} current={env?.id ?? null} onClose={() => setMoving(null)} onMoved={() => { setMoving(null); reload(); }} />}
    </div>
  );
}
