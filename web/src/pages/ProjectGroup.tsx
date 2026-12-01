import { lazy, Suspense, useEffect, useState } from 'react';
import { Activity, AlertTriangle, BarChart3, Bell, Copy, FileText, Gauge, Layers, Moon, Pencil, Plus, Settings, Sun, Trash2, Workflow } from 'lucide-react';
import { post, type App, type Database, type Group } from '../api';
import { useSession } from '../App';
import { ago, useData } from '../data';
import { Card, Empty, ErrorBox, Link, Logo, Modal, navigate, setThemePref, SkelRows, useTheme } from '../ui';
import { errText, MoveDialog } from './groups';
import ProjectCanvas from './ProjectCanvas';
import { ProjectLogs, ProjectMetrics } from './ProjectViews';
import AddPalette from './project/AddPalette';
import { memText, planOf } from '../plans';

const Project = lazy(() => import('./Project'));

/** The open service (`name[/section[/id]]`), kept in `?s=` so a reload or a shared link opens it again. */
const svcParam = () => new URLSearchParams(location.search).get('s') || null;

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

type SetSec = 'general' | 'services' | 'envs' | 'danger';
const SET_NAV: [SetSec, string, typeof Settings][] = [
  ['general', 'Umumiy', Settings], ['services', 'Servislar va resurslar', Gauge], ['envs', 'Muhitlar', Layers], ['danger', 'Xavfli zona', AlertTriangle],
];

/** Railway-style project settings: a short menu on the left, one plain section at a time on the right. */
function ProjectSettings({ g, apps, onChanged, onAddEnv, onMove }: { g: Group; apps: App[]; onChanged: () => void; onAddEnv: () => void; onMove: (a: App) => void }) {
  const [sec, setSec] = useState<SetSec>('general');
  const [name, setName] = useState(g.name);
  const [dialog, setDialog] = useState<null | { id: number; name: string }>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => setName(g.name), [g.name]);
  async function run(fn: () => Promise<unknown>, ok?: string) {
    setBusy(true); setMsg(null);
    try { await fn(); onChanged(); if (ok) setMsg({ ok: true, text: ok }); } catch (x) { setMsg({ ok: false, text: errText(x) }); } finally { setBusy(false); }
  }
  const services = g.envs.reduce((n, e) => n + e.apps.length, 0);
  const mine = apps.filter((a) => g.envs.some((e) => e.apps.includes(a.name)));
  const resMem = mine.reduce((s, a) => s + a.mem_mb, 0), resCpu = mine.reduce((s, a) => s + a.cpus, 0);
  return (
    <div className="ps">
      <h1 className="ps-title">Loyiha sozlamalari</h1>
      <div className="ps-grid">
        <nav className="ps-nav" aria-label="Sozlamalar bo'limlari">
          {SET_NAV.map(([k, l, I]) => <button key={k} aria-current={sec === k ? 'page' : undefined} className={k === 'danger' ? 'danger' : ''} onClick={() => { setSec(k); setMsg(null); }}><I size={17} strokeWidth={1.8} />{l}</button>)}
        </nav>
        <div className="ps-body">
          {msg && <div className={`notice ${msg.ok ? 'notice-ok' : 'notice-bad'}`} role="status">{msg.text}</div>}
          {sec === 'general' && (
            <section className="ps-sec" aria-label="Loyiha ma'lumoti">
              <h2>Loyiha ma'lumoti</h2>
              <div className="ps-field">
                <label htmlFor="ps-name">Nomi</label>
                <input id="ps-name" className="input" maxLength={40} value={name} disabled={!g.can_manage} onChange={(e) => setName(e.target.value)} />
                <span className="hint">Faqat panelda ko'rinadi — servislar manzili o'zgarmaydi.</span>
              </div>
              <div className="ps-field">
                <label>Loyiha ID</label>
                <div className="ps-copy"><span className="mono">{g.id}</span>
                  <button className="icon-btn sm" aria-label="Nusxalash" onClick={() => navigator.clipboard?.writeText(String(g.id)).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); }).catch(() => {})}>{copied ? '✓' : <Copy size={14} />}</button></div>
              </div>
              <div className="ps-field"><label>Yaratgan</label><span>@{g.created_login} · {ago(g.created_at)}</span></div>
              {g.can_manage && <div><button className="btn btn-primary" disabled={busy || !name.trim() || name.trim() === g.name}
                onClick={() => run(() => post(`/api/projects/${g.id}`, { name: name.trim() }), 'Nomi saqlandi')}>{busy ? 'Saqlanmoqda…' : 'Saqlash'}</button></div>}
            </section>
          )}
          {sec === 'services' && (
            <section className="ps-sec" aria-label="Servislar va resurslar">
              <h2>Servislar va resurslar</h2>
              <p className="hint" style={{ margin: 0 }}>Har bir servis o'z resurs rejasini oladi; rejalar egasining umumiy ulushidan ayiriladi. Rejani servis → Sozlamalar → Resurs rejasi bo'limida o'zgartirasiz.</p>
              <div className="ps-table">
                {mine.length === 0 ? <Empty title="Servis yo'q" /> : mine.map((a) => {
                  const plan = planOf(a.mem_mb, a.cpus);
                  return (
                    <div key={a.name} className="ps-row">
                      <b className="truncate">{a.name}</b>
                      <span>{plan ? plan.name : 'Maxsus'}</span>
                      <span className="mono dim">{memText(a.mem_mb)} · {a.cpus} CPU</span>
                      {g.can_manage && (a.my_role ?? 'owner') === 'owner' ? <button className="btn btn-sm" onClick={() => onMove(a)}>Ko'chirish</button> : <span />}
                    </div>
                  );
                })}
                {mine.length > 0 && <div className="ps-row ps-total"><b>Jami</b><span>{mine.length} ta servis</span><span className="mono">{memText(resMem)} · {+resCpu.toFixed(2)} CPU</span><span /></div>}
              </div>
            </section>
          )}
          {sec === 'envs' && (
            <section className="ps-sec" aria-label="Muhitlar">
              <div className="dp-between"><h2>Muhitlar</h2>{g.can_manage && <button className="btn btn-sm" onClick={onAddEnv}><Plus size={15} />Muhit qo'shish</button>}</div>
              <p className="hint" style={{ margin: 0 }}>Masalan Production va Staging. Har muhitning o'z servislari bor.</p>
              <div className="ps-table">
                {g.envs.map((e) => (
                  <div key={e.id} className="ps-row ps-env">
                    <b className="truncate">{e.name}</b><span className="dim">{e.apps.length} ta servis</span>
                    {g.can_manage ? <span className="ps-acts">
                      <button className="icon-btn" aria-label={`${e.name} nomini o'zgartirish`} onClick={() => setDialog({ id: e.id, name: e.name })}><Pencil size={15} /></button>
                      <button className="icon-btn" aria-label={`${e.name} muhitini o'chirish`} disabled={busy || g.envs.length < 2}
                        onClick={() => confirm(`"${e.name}" muhiti o'chirilsinmi? Undagi servislar o'chmaydi — guruhlanmagan bo'lib qoladi.`) && run(() => post(`/api/projects/${g.id}/envs/${e.id}/delete`))}><Trash2 size={15} /></button>
                    </span> : <span />}
                  </div>
                ))}
              </div>
            </section>
          )}
          {sec === 'danger' && (
            <section className="ps-sec ps-danger" aria-label="Xavfli zona">
              <h2>Xavfli zona</h2>
              <div className="ps-dz">
                <div><b>Loyihani o'chirish</b><span className="hint" style={{ display: 'block' }}>Loyiha va muhitlari o'chadi. {services} ta servis ishlashda davom etadi va guruhlanmagan servislarga o'tadi.</span></div>
                <button className="btn btn-danger" disabled={busy || !g.can_manage}
                  onClick={() => confirm(`"${g.name}" loyihasi o'chirilsinmi? Servislar o'chmaydi.`) && run(async () => { await post(`/api/projects/${g.id}/delete`); navigate('/'); })}><Trash2 size={16} />O'chirish</button>
              </div>
            </section>
          )}
        </div>
      </div>
      {dialog && <NameDialog title="Muhit nomini o'zgartirish" label="Muhit nomi" initial={dialog.name} action="Saqlash" onClose={() => setDialog(null)}
        onSave={async (n) => { await post(`/api/projects/${g.id}/envs/${dialog.id}`, { name: n }); setDialog(null); onChanged(); }} />}
    </div>
  );
}

type View = 'canvas' | 'metrics' | 'logs' | 'settings';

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
  const [view, setView] = useState<View>('canvas');
  const [envId, setEnvId] = useState<number | null>(null);
  const [dialog, setDialog] = useState<null | 'env' | 'existing' | 'db' | 'add'>(null);
  const [moving, setMoving] = useState<App | null>(null);
  const [svc, setSvcState] = useState<string | null>(svcParam);
  const setSvc = (v: string | null) => {
    setSvcState(v);
    history.replaceState(null, '', `/project/${id}${v ? `?s=${encodeURIComponent(v)}` : ''}`);
  };
  const svcName = svc?.split('/')[0] ?? null;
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
  const RAIL: [View, string, typeof Workflow][] = [['canvas', 'Arxitektura', Workflow], ['metrics', 'Metrikalar', BarChart3], ['logs', 'Loglar', FileText], ['settings', 'Sozlamalar', Settings]];

  return (
    <div className="pv">
      <header className="pv-head">
        <div className="pv-crumbs">
          <Link to="/" className="focus-logo" aria-label="Loyihalar"><Logo size={30} /></Link>
          <span className="focus-sep">/</span><b className="truncate">{p?.name || '…'}</b>
          <span className="focus-sep">/</span>
          {p && p.envs.length > 1
            ? <select className="pv-env" aria-label="Muhit" value={env?.id} onChange={(e) => setEnvId(Number(e.target.value))}>{p.envs.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
            : <span className="pv-env">{env?.name || '…'}</span>}
        </div>
        <div className="pv-tools">
          {me.role === 'admin' && <button className="btn tb-ico" aria-label="Faollik" title="Faollik" onClick={() => navigate('/admin/audit')}><Activity size={17} /></button>}
          {me.role === 'admin' && <button className="btn tb-ico" aria-label="Bildirishnomalar" onClick={() => navigate('/admin/monitoring')}><Bell size={17} /></button>}
          <button className="btn tb-ico" aria-label={theme === 'dark' ? "Yorug' rejim" : "Qorong'i rejim"} onClick={() => setThemePref(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}</button>
          <button className="pv-av" aria-label="Profil" onClick={() => navigate('/profile')}>{me.avatar ? <img src={me.avatar} alt="" /> : me.login[0]?.toUpperCase()}</button>
        </div>
      </header>
      <div className="pv-body">
        <nav aria-label="Loyiha" className="pv-rail">
          {RAIL.map(([k, l, Icon]) => <button key={k} className={`pv-rail-i${view === k ? ' on' : ''}`} aria-label={l} title={l} aria-current={view === k ? 'true' : undefined} onClick={() => setView(k)}><Icon size={19} strokeWidth={1.8} /></button>)}
        </nav>
        <div className={`pv-main${view === 'canvas' ? ' pv-main-canvas' : ''}`}>
          {g.error && !p ? (
            <div className="pv-pad"><ErrorBox error={g.error === 'project' ? 'Loyiha topilmadi' : g.error} onRetry={g.reload} /><button className="btn" onClick={() => navigate('/')}>Loyihalarga qaytish</button></div>
          ) : !p || !env ? <div className="pv-pad"><Card><SkelRows n={3} /></Card></div>
            : view === 'settings' ? <div className="pv-pad pv-wide"><ProjectSettings g={p} apps={all} onChanged={reload} onAddEnv={() => setDialog('env')} onMove={setMoving} /></div>
            : view === 'metrics' ? <ProjectMetrics apps={inEnv} />
            : view === 'logs' ? <ProjectLogs apps={inEnv} />
            : <>
              <ProjectCanvas pid={p.id} envId={env.id} apps={inEnv} dbNames={env.dbs || []} onAdd={p.can_manage ? () => setDialog('add') : null}
                selected={svcName} onSelect={(n) => (n ? setSvc(n) : svcName && closeSvc())} />
              {/* Railway: the service opens over the board from the right; the board keeps its size */}
              {svc && svcName && (
                <Suspense fallback={<div className="svc-side svc-side-pad"><SkelRows n={6} /></div>}>
                  <Project key={svcName} path={svc} embed={{ go: (sub) => setSvc(sub && sub !== 'overview' ? `${svcName}/${sub}` : svcName), close: closeSvc, leaving }} />
                </Suspense>
              )}
            </>}
        </div>
      </div>

      {p && dialog === 'env' && <NameDialog title="Muhit qo'shish" label="Muhit nomi (masalan: Staging)" initial="" action="Qo'shish" onClose={() => setDialog(null)}
        onSave={async (name) => { const r = await post<{ id: number }>(`/api/projects/${p.id}/envs`, { name }); setDialog(null); setEnvId(r.id); reload(); }} />}
      {env && dialog === 'add' && <AddPalette env={env.id} staff={me.role === 'admin'} onClose={() => setDialog(null)} onPick={setDialog} />}
      {env && dialog === 'db' && <MoveDb env={env.id} envName={env.name} here={env.dbs || []} onClose={() => setDialog(null)} onDone={() => { setDialog(null); reload(); }} />}
      {env && dialog === 'existing' && <MoveExisting env={env.id} envName={env.name} apps={movable} onClose={() => setDialog(null)} onDone={() => { setDialog(null); reload(); }} />}
      {moving && <MoveDialog app={moving.name} groups={groups.data?.projects || (p ? [p] : [])} current={env?.id ?? null} onClose={() => setMoving(null)} onMoved={() => { setMoving(null); reload(); }} />}
    </div>
  );
}
