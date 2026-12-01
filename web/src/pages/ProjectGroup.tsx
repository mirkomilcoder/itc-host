import { lazy, Suspense, useEffect, useState } from 'react';
import { Activity, ArrowRightLeft, Bell, Boxes, Layers, List, Moon, Pencil, Plus, Search, Settings, Sun, Trash2, Workflow } from 'lucide-react';
import { post, type App, type Group } from '../api';
import { useSession } from '../App';
import { ago, useData } from '../data';
import { Card, Empty, ErrorBox, Link, Logo, Modal, navigate, setThemePref, SkelRows, useTheme } from '../ui';
import { errText, MoveDialog, ServiceTable } from './groups';
import ProjectCanvas from './ProjectCanvas';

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

function ProjectSettings({ g, onChanged }: { g: Group; onChanged: () => void }) {
  const [dialog, setDialog] = useState<null | { kind: 'project' } | { kind: 'env'; id: number; name: string }>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function run(fn: () => Promise<unknown>) {
    setBusy(true); setErr(null);
    try { await fn(); onChanged(); } catch (x) { setErr(errText(x)); } finally { setBusy(false); }
  }
  const services = g.envs.reduce((n, e) => n + e.apps.length, 0);
  return (
    <>
      <Card title="Umumiy" pad>
        <div className="form-row">
          <div><b>Loyiha nomi</b><span className="hint" style={{ display: 'block' }}>Faqat panelda ko'rinadi; servislar manzili o'zgarmaydi.</span></div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><span className="input" style={{ display: 'flex', alignItems: 'center' }}>{g.name}</span>
            {g.can_manage && <button className="btn" onClick={() => setDialog({ kind: 'project' })}><Pencil size={16} />O'zgartirish</button>}</div>
        </div>
        <div className="form-row">
          <div><b>Yaratgan</b></div>
          <span className="muted">@{g.created_login} · {ago(g.created_at)}</span>
        </div>
      </Card>
      <Card title="Muhitlar">
        {g.envs.map((e) => (
          <div key={e.id} className="row-line" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 20px' }}>
            <b className="grow truncate">{e.name}</b><span className="dim">{e.apps.length} ta servis</span>
            {g.can_manage && <>
              <button className="icon-btn" aria-label={`${e.name} nomini o'zgartirish`} onClick={() => setDialog({ kind: 'env', id: e.id, name: e.name })}><Pencil size={16} /></button>
              <button className="icon-btn" aria-label={`${e.name} muhitini o'chirish`} disabled={busy || g.envs.length < 2}
                onClick={() => confirm(`"${e.name}" muhiti o'chirilsinmi? Undagi servislar o'chmaydi — guruhlanmagan bo'lib qoladi.`) && run(() => post(`/api/projects/${g.id}/envs/${e.id}/delete`))}><Trash2 size={16} /></button>
            </>}
          </div>
        ))}
      </Card>
      {g.can_manage && (
        <Card title="Xavfli hudud" pad className="danger-card">
          <div className="form-row" style={{ borderTop: 0, paddingTop: 0 }}>
            <div><b>Loyihani o'chirish</b><span className="hint" style={{ display: 'block' }}>Loyiha va muhitlari o'chadi. {services} ta servis ishlashda davom etadi va guruhlanmagan servislarga o'tadi.</span></div>
            <button className="btn btn-danger" disabled={busy}
              onClick={() => confirm(`"${g.name}" loyihasi o'chirilsinmi? Servislar o'chmaydi.`) && run(async () => { await post(`/api/projects/${g.id}/delete`); navigate('/projects'); })}><Trash2 size={16} />Loyihani o'chirish</button>
          </div>
        </Card>
      )}
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
      {dialog?.kind === 'project' && <NameDialog title="Loyiha nomini o'zgartirish" label="Loyiha nomi" initial={g.name} action="Saqlash" onClose={() => setDialog(null)}
        onSave={async (name) => { await post(`/api/projects/${g.id}`, { name }); setDialog(null); onChanged(); }} />}
      {dialog?.kind === 'env' && <NameDialog title="Muhit nomini o'zgartirish" label="Muhit nomi" initial={dialog.name} action="Saqlash" onClose={() => setDialog(null)}
        onSave={async (name) => { await post(`/api/projects/${g.id}/envs/${dialog.id}`, { name }); setDialog(null); onChanged(); }} />}
    </>
  );
}

type View = 'canvas' | 'list' | 'settings';

/** Qo'shish menu at the canvas corner: new service, move one here, or another environment. */
function AddMenu({ env, onPick }: { env: number; onPick: (k: 'existing' | 'env') => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('.pv-addwrap')) setOpen(false); };
    document.addEventListener('mousedown', off);
    return () => document.removeEventListener('mousedown', off);
  }, [open]);
  return (
    <div className="pv-addwrap">
      <button className="btn" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}><Plus size={16} />Qo'shish</button>
      {open && (
        <div className="acct-menu pv-addmenu" role="menu">
          <button role="menuitem" onClick={() => navigate(`/new?env=${env}`)}><Plus size={16} />Yangi servis</button>
          <button role="menuitem" onClick={() => { setOpen(false); onPick('existing'); }}><ArrowRightLeft size={16} />Mavjud servisni ko'chirish</button>
          <button role="menuitem" onClick={() => { setOpen(false); onPick('env'); }}><Layers size={16} />Muhit qo'shish</button>
        </div>
      )}
    </div>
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
  const [q, setQ] = useState('');
  const [dialog, setDialog] = useState<null | 'env' | 'existing'>(null);
  const [moving, setMoving] = useState<App | null>(null);
  const [svc, setSvcState] = useState<string | null>(svcParam);
  const setSvc = (v: string | null) => {
    setSvcState(v);
    history.replaceState(null, '', `/project/${id}${v ? `?s=${encodeURIComponent(v)}` : ''}`);
  };
  const svcName = svc?.split('/')[0] ?? null;
  const p = g.data;
  const reload = () => { g.reload(); groups.reload(); apps.reload(); };
  useEffect(() => { document.getElementById('splash')?.remove(); }, []);

  const env = p?.envs.find((e) => e.id === envId) || p?.envs[0];
  const all = apps.data?.apps || [];
  const inEnv = env ? all.filter((a) => env.apps.includes(a.name)) : [];
  const shown = inEnv.filter((a) => !q || a.name.includes(q));
  const movable = env ? all.filter((a) => !env.apps.includes(a.name) && (a.my_role ?? 'owner') === 'owner' && a.mine !== false) : [];
  const RAIL: [View, string, typeof Workflow][] = [['canvas', 'Arxitektura', Workflow], ['list', 'Servislar', List], ['settings', 'Sozlamalar', Settings]];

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
        <div className="pv-main">
          {g.error && !p ? (
            <div className="pv-pad"><ErrorBox error={g.error === 'project' ? 'Loyiha topilmadi' : g.error} onRetry={g.reload} /><button className="btn" onClick={() => navigate('/')}>Loyihalarga qaytish</button></div>
          ) : !p || !env ? <div className="pv-pad"><Card><SkelRows n={3} /></Card></div>
            : view === 'settings' ? <div className="pv-pad"><ProjectSettings g={p} onChanged={reload} /></div>
            : view === 'list' ? (
              <div className="pv-pad">
                <div className="row-between">
                  <label className="search-box" style={{ flex: '1 1 280px' }}><Search size={18} aria-hidden="true" /><span className="sr-only">Qidirish</span>
                    <input placeholder={`${env.name} ichida qidirish`} value={q} onChange={(e) => setQ(e.target.value.toLowerCase())} /></label>
                  {p.can_manage && <AddMenu env={env.id} onPick={setDialog} />}
                </div>
                {inEnv.length ? <div className="card">{shown.length ? <ServiceTable apps={shown} onMove={p.can_manage ? setMoving : undefined} onOpen={(n) => setSvc(n)} /> : <Empty title="Topilmadi" />}</div>
                  : <Empty icon={Boxes} title={`${env.name} bo'sh`}><span>Yangi servis yarating yoki mavjud servisni shu muhitga ko'chiring.</span></Empty>}
              </div>
            ) : <ProjectCanvas pid={p.id} envId={env.id} apps={inEnv} addMenu={p.can_manage ? <AddMenu env={env.id} onPick={setDialog} /> : null}
                selected={svcName} onSelect={(n) => setSvc(n === svcName ? null : n)} />}
        </div>
        {svc && svcName && (
          <Suspense fallback={<div className="svc-side svc-side-pad"><SkelRows n={6} /></div>}>
            <Project key={svcName} path={svc} embed={{ go: (sub) => setSvc(sub && sub !== 'overview' ? `${svcName}/${sub}` : svcName), close: () => setSvc(null) }} />
          </Suspense>
        )}
      </div>

      {p && dialog === 'env' && <NameDialog title="Muhit qo'shish" label="Muhit nomi (masalan: Staging)" initial="" action="Qo'shish" onClose={() => setDialog(null)}
        onSave={async (name) => { const r = await post<{ id: number }>(`/api/projects/${p.id}/envs`, { name }); setDialog(null); setEnvId(r.id); reload(); }} />}
      {env && dialog === 'existing' && <MoveExisting env={env.id} envName={env.name} apps={movable} onClose={() => setDialog(null)} onDone={() => { setDialog(null); reload(); }} />}
      {moving && <MoveDialog app={moving.name} groups={groups.data?.projects || (p ? [p] : [])} current={env?.id ?? null} onClose={() => setMoving(null)} onMoved={() => { setMoving(null); reload(); }} />}
    </div>
  );
}
