import { useState } from 'react';
import { ArrowRightLeft, Boxes, LayoutDashboard, List, Pencil, Plus, Search, Settings, Trash2, Workflow } from 'lucide-react';
import { post, type App, type Group } from '../api';
import { ago, useData } from '../data';
import { Card, Empty, ErrorBox, Modal, navigate, SkelRows } from '../ui';
import { errText, MoveDialog, ServiceTable } from './groups';
import { SubLayout } from './subnav';
import ProjectCanvas from './ProjectCanvas';

const viewPref = () => { try { return localStorage.getItem('itc_project_view') === 'list' ? 'list' : 'canvas'; } catch { return 'canvas'; } };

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

export default function ProjectGroup({ id }: { id: string }) {
  const g = useData<Group>(`/api/projects/${id}`, undefined, 30000);
  const groups = useData<{ projects: Group[] }>('/api/projects');
  const apps = useData<{ apps: App[] }>('/api/v1/apps', undefined, 20000);
  const [section, setSection] = useState('overview');
  const [envId, setEnvId] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const [view, setViewRaw] = useState<'canvas' | 'list'>(viewPref);
  const setView = (v: 'canvas' | 'list') => { setViewRaw(v); try { localStorage.setItem('itc_project_view', v); } catch { /* private mode */ } };
  const [dialog, setDialog] = useState<null | 'env' | 'existing'>(null);
  const [moving, setMoving] = useState<App | null>(null);
  const p = g.data;
  const reload = () => { g.reload(); groups.reload(); apps.reload(); };

  if (g.error && !p) return <><ErrorBox error={g.error === 'project' ? 'Loyiha topilmadi' : g.error} onRetry={g.reload} /><button className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => navigate('/projects')}>Loyihalarga qaytish</button></>;

  const env = p?.envs.find((e) => e.id === envId) || p?.envs[0];
  const all = apps.data?.apps || [];
  const inEnv = env ? all.filter((a) => env.apps.includes(a.name)) : [];
  const shown = inEnv.filter((a) => !q || a.name.includes(q));
  const movable = env ? all.filter((a) => !env.apps.includes(a.name) && (a.my_role ?? 'owner') === 'owner' && a.mine !== false) : [];

  return (
    <SubLayout back="/projects" backLabel="Loyihalar" title={p?.name || '…'} icon={Boxes} active={section} onPick={setSection}
      groups={[['', [['overview', "Umumiy ko'rinish", LayoutDashboard]]], ['Boshqaruv', [['settings', 'Sozlamalar', Settings]]]]}>
      <div className="svc-crumbs">
        <Boxes size={16} /><span>{p?.name || '…'}</span><span className="dim">›</span>
        {p && p.envs.length > 1
          ? <select className="svc-crumb-select" aria-label="Muhit" value={env?.id} onChange={(e) => setEnvId(Number(e.target.value))}>{p.envs.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
          : <span>{env?.name}</span>}
      </div>

      {!p ? <Card><SkelRows n={3} /></Card> : section === 'settings' ? <ProjectSettings g={p} onChanged={reload} /> : env && <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
          <div className="seg" role="tablist" aria-label="Muhitlar">
            {p.envs.map((e) => <button key={e.id} role="tab" aria-selected={e.id === env.id} onClick={() => setEnvId(e.id)}>{e.name} <span className="num" style={{ opacity: 0.7 }}>({e.apps.length})</span></button>)}
          </div>
          <span className="grow" />
          {inEnv.length > 0 && <div className="seg" role="group" aria-label="Ko'rinish">
            <button aria-pressed={view === 'canvas'} onClick={() => setView('canvas')}><Workflow size={15} />Canvas</button>
            <button aria-pressed={view === 'list'} onClick={() => setView('list')}><List size={15} />Ro'yxat</button>
          </div>}
          {p.can_manage && inEnv.length > 0 && <>
            <button className="btn" onClick={() => setDialog('existing')}><ArrowRightLeft size={17} />Mavjud servisni ko'chirish</button>
            <button className="btn btn-primary" onClick={() => navigate(`/new?env=${env.id}`)}><Plus size={17} />Yangi servis</button>
          </>}
        </div>
        {view === 'list' && inEnv.length > 0 && <label className="search-box">
          <Search size={18} aria-hidden="true" /><span className="sr-only">Qidirish</span>
          <input placeholder={`${env.name} ichida qidirish`} value={q} onChange={(e) => setQ(e.target.value.toLowerCase())} />
        </label>}
        {inEnv.length > 0 && view === 'canvas' ? <ProjectCanvas pid={p.id} envId={env.id} apps={inEnv} /> : inEnv.length > 0 ? (
          <div className="card">{shown.length ? <ServiceTable apps={shown} onMove={p.can_manage ? setMoving : undefined} /> : <Empty title="Topilmadi" />}</div>
        ) : !apps.data ? <Card><SkelRows n={2} /></Card> : (
          <div className="env-empty">
            <b>{env.name} bo'sh</b>
            <span className="muted">Yangi servis yarating yoki mavjud servisni shu muhitga ko'chiring.</span>
            {p.can_manage && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'center', marginTop: 6 }}>
              <button className="btn btn-primary" onClick={() => navigate(`/new?env=${env.id}`)}><Plus size={17} />Yangi servis yaratish</button>
              <button className="btn" onClick={() => setDialog('existing')}><ArrowRightLeft size={17} />Mavjud servislarni ko'chirish</button>
            </div>}
          </div>
        )}
        {p.can_manage && <button className="add-env" onClick={() => setDialog('env')}><Plus size={18} />Muhit qo'shish</button>}
      </>}

      {p && dialog === 'env' && <NameDialog title="Muhit qo'shish" label="Muhit nomi (masalan: Staging)" initial="" action="Qo'shish" onClose={() => setDialog(null)}
        onSave={async (name) => { const r = await post<{ id: number }>(`/api/projects/${p.id}/envs`, { name }); setDialog(null); setEnvId(r.id); reload(); }} />}
      {env && dialog === 'existing' && <MoveExisting env={env.id} envName={env.name} apps={movable} onClose={() => setDialog(null)} onDone={() => { setDialog(null); reload(); }} />}
      {moving && <MoveDialog app={moving.name} groups={groups.data?.projects || (p ? [p] : [])} current={env?.id ?? null} onClose={() => setMoving(null)} onMoved={() => { setMoving(null); reload(); }} />}
    </SubLayout>
  );
}
