import { useState } from 'react';
import { Ban, Check, Cpu, Crown, HardDrive, MemoryStick, Pencil, Plus, Trash2, UserPlus, Users } from 'lucide-react';
import { cores, post, type App, type Developer, type Limits, type Perm } from '../api';
import { useSession } from '../App';
import { ago, useData } from '../data';
import { usePresence } from '../presence';
import { Card, Empty, ErrorBox, Modal, NumInput, numOk, PageHead, SkelRows } from '../ui';
import { DEFAULT_PERMS, LevelPerms, errText as staffErr, type StaffLevel } from './AdminAdmins';

const ERR: Record<string, string> = {
  login: "GitHub login noto'g'ri", github_user: 'Bunday GitHub foydalanuvchi topilmadi', github: "GitHub javob bermadi, keyinroq urinib ko'ring",
  owner: "Bu siz — server egasi, dasturchi qilib qo'shib bo'lmaydi", limit_cpu_pct: 'CPU: 0.1 – 4 yadro', limit_mem_mb: 'RAM: 128–16384 MB', limit_disk_gb: 'Disk: 1–200 GB',
};
const errText = (e: unknown) => { const m = e instanceof Error ? e.message : String(e); return ERR[m] || m; };

// CPU in cores (stored as % of one core): what a developer's services and terminal may use together
const CPU_CHOICES: [number, string][] = [[25, '¼'], [50, '½'], [100, '1'], [150, '1.5'], [200, '2'], [300, '3'], [400, '4']];
const MEM_CHOICES: [number, string][] = [[512, '512 MB'], [1024, '1 GB'], [2048, '2 GB'], [3072, '3 GB'], [4096, '4 GB']];

function LimitFields({ v, set }: { v: Limits; set: (l: Limits) => void }) {
  const f = (k: keyof Limits, label: string, min: number, max: number) => (
    <div className="field">
      <label htmlFor={`lim-${k}`}>{label}</label>
      <NumInput id={`lim-${k}`} className="input num" min={min} max={max} value={v[k]} onChange={(n) => set({ ...v, [k]: n })} />
    </div>
  );
  return (
    <div className="lim-fields">
      <div className="field">
        <label>CPU — protsessor yadrosi</label>
        <div className="chips lim-chips" role="radiogroup" aria-label="CPU yadro">
          {CPU_CHOICES.map(([pct, l]) => (
            <button key={pct} type="button" role="radio" aria-checked={v.cpu_pct === pct} aria-pressed={v.cpu_pct === pct} onClick={() => set({ ...v, cpu_pct: pct })}>{l} yadro</button>
          ))}
        </div>
        <span className="dim" style={{ fontSize: 12.5 }}>
          Hozir: <b>{cores(v.cpu_pct)}</b>. 1 yadro — bitta protsessor yadrosining to'liq quvvati; dasturchining barcha servislari va terminali shu ulushni birga ishlatadi.
          Oddiy sayt yoki bot uchun ½ yadro yetadi, og'ir ilovalarga 1–2 yadro.
        </span>
      </div>
      <div className="field">
        <label>RAM</label>
        <div className="chips lim-chips" role="radiogroup" aria-label="RAM">
          {MEM_CHOICES.map(([mb, l]) => (
            <button key={mb} type="button" role="radio" aria-checked={v.mem_mb === mb} aria-pressed={v.mem_mb === mb} onClick={() => set({ ...v, mem_mb: mb })}>{l}</button>
          ))}
        </div>
      </div>
      <div className="grid g2" style={{ gap: 12 }}>
        {f('mem_mb', 'RAM (MB, aniq qiymat)', 128, 16384)}{f('disk_gb', 'Disk (GB)', 1, 200)}
      </div>
    </div>
  );
}

/** All three limits typed in and inside the gateway's bounds (people.py LIMITS). */
const limitsOk = (l: Limits) => numOk([l.cpu_pct, 10, 400], [l.mem_mb, 128, 16384], [l.disk_gb, 1, 200]);

function AddDev({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [login, setLogin] = useState('');
  const [lim, setLim] = useState<Limits>({ cpu_pct: 100, mem_mb: 1024, disk_gb: 5 });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function save() {
    setBusy(true); setErr('');
    try { await post('/api/admin/users', { login: login.trim(), ...lim }); onDone(); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Dasturchi qo'shish" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Bekor qilish</button>
      <button className="btn btn-primary" disabled={busy || !login.trim() || !limitsOk(lim)} onClick={save}><UserPlus size={17} />{busy ? 'Tekshirilmoqda…' : "Qo'shish"}</button>
    </>}>
      <div className="field">
        <label htmlFor="dev-login">GitHub login</label>
        <input id="dev-login" className="input" placeholder="masalan: octocat" autoFocus value={login} onChange={(e) => setLogin(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && login.trim()) save(); }} />
        <span className="dim" style={{ fontSize: 12.5 }}>U shu GitHub hisobi bilan panelga kira oladi — faqat o'ziga ulashilgan loyihalarni ko'radi.</span>
      </div>
      <LimitFields v={lim} set={setLim} />
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
    </Modal>
  );
}

function EditDev({ d, apps, onClose, onDone }: { d: Developer; apps: App[]; onClose: () => void; onDone: () => void }) {
  const [lim, setLim] = useState<Limits>({ cpu_pct: d.cpu_pct, mem_mb: d.mem_mb, disk_gb: d.disk_gb });
  const [shared, setShared] = useState(d.projects);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function share(app: string, role: string) {
    setErr('');
    try { await post('/api/admin/share', { app, gh_id: d.gh_id, role }); setShared((s) => { const n = { ...s }; if (role === 'none') delete n[app]; else n[app] = role as 'view'; return n; }); }
    catch (e) { setErr(errText(e)); }
  }
  async function save() {
    setBusy(true); setErr('');
    try { await post(`/api/admin/users/${d.gh_id}`, lim); onDone(); } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  }
  return (
    <Modal title={`@${d.login}`} onClose={() => { onClose(); }} footer={<>
      <button className="btn" onClick={onClose}>Yopish</button>
      <button className="btn btn-primary" disabled={busy || !limitsOk(lim)} onClick={save}><Check size={17} />Limitlarni saqlash</button>
    </>}>
      <LimitFields v={lim} set={setLim} />
      <div>
        <b style={{ display: 'block', marginBottom: 8 }}>Loyihalarga ruxsat</b>
        {apps.length === 0 ? <span className="dim">Hali loyiha yo'q</span> : apps.map((a) => (
          <div key={a.name} className="row-line" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0' }}>
            <span className="grow truncate"><b>{a.name}</b></span>
            {shared[a.name] === 'owner' ? <span className="chip chip-info">Egasi (o'zi yaratgan)</span> : <div className="seg" role="group" aria-label={`${a.name} ruxsati`}>
              {[['none', "Yo'q"], ['view', "Ko'rish"], ['deploy', 'Deploy']].map(([k, l]) => (
                <button key={k} aria-pressed={(shared[a.name] || 'none') === k} onClick={() => share(a.name, k)}>{l}</button>
              ))}
            </div>}
          </div>
        ))}
      </div>
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
    </Modal>
  );
}

function Promote({ d, canSuper, onClose, onDone }: { d: Developer; canSuper: boolean; onClose: () => void; onDone: () => void }) {
  const [level, setLevel] = useState<StaffLevel>('admin');
  const [perms, setPerms] = useState<Perm[]>(DEFAULT_PERMS);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function save() {
    setBusy(true); setErr('');
    try { await post(`/api/admin/users/${d.gh_id}/promote`, { level, perms }); onDone(); }
    catch (e) { setErr(staffErr(e)); } finally { setBusy(false); }
  }
  return (
    <Modal title={`@${d.login} — adminga o'tkazish`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Bekor qilish</button>
      <button className="btn btn-primary" disabled={busy} onClick={save}><Crown size={17} />{busy ? 'Saqlanmoqda…' : "O'tkazish"}</button>
    </>}>
      <span className="muted">U dasturchilar ro'yxatidan chiqadi va shaxsiy muhiti qulflanadi. Qayta kirganda yangi huquqlar bilan kiradi.</span>
      <LevelPerms level={level} setLevel={setLevel} perms={perms} setPerms={setPerms} canSuper={canSuper} />
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
    </Modal>
  );
}

export default function AdminUsers() {
  const devs = useData<{ developers: Developer[] }>('/api/admin/users', undefined, 30000);
  const apps = useData<{ apps: App[] }>('/api/v1/apps', undefined, 60000);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Developer | null>(null);
  const [msg, setMsg] = useState('');
  const list = devs.data?.developers || [];
  const level = useSession().user.level;
  const canPromote = level === 'owner' || level === 'super';
  const [promoting, setPromoting] = useState<Developer | null>(null);
  const pr = usePresence();
  const isOn = (d: Developer) => (pr.live ? pr.online.has(d.gh_id) : d.online);
  const lastSeen = (d: Developer) => pr.seen[d.gh_id] || d.last_login;

  async function toggle(d: Developer) {
    try { await post(`/api/admin/users/${d.gh_id}`, { disabled: !d.disabled }); devs.reload(); } catch (e) { setMsg(errText(e)); }
  }
  async function remove(d: Developer) {
    if (!confirm(`@${d.login} butunlay o'chirilsinmi? Uning sessiyalari yopiladi va loyihalarga ruxsati olinadi.`)) return;
    try { await post(`/api/admin/users/${d.gh_id}/delete`); devs.reload(); } catch (e) { setMsg(errText(e)); }
  }

  return (
    <>
      <PageHead icon={Users} title="Dasturchilar" sub="Kim panelga kira oladi, qancha resurs oladi va qaysi loyihalarni ko'radi">
        <button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={18} />Dasturchi qo'shish</button>
      </PageHead>
      <div className="notice notice-warn">Dasturchilar faqat o'zlariga ulashilgan loyihalarni ko'radi. Terminal, fayllar, server loglari va sozlamalar ularga yopiq.</div>
      {msg && <div className="notice notice-bad" role="alert">{msg}</div>}
      {devs.error && <ErrorBox error={devs.error} onRetry={devs.reload} />}
      <Card title={`Dasturchilar${devs.data ? ` · ${list.length}` : ''}`}>
        {!devs.data ? <SkelRows n={3} h={56} /> : list.length === 0 ? (
          <Empty icon={UserPlus} title="Hali dasturchi yo'q"><button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={17} />GitHub orqali qo'shish</button></Empty>
        ) : list.map((d) => (
          <div key={d.gh_id} className="row-line" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, padding: '14px 20px', opacity: d.disabled ? 0.55 : 1 }}>
            <span className="avatar" style={{ width: 42, height: 42 }}>{d.avatar ? <img src={d.avatar} alt="" /> : d.login[0].toUpperCase()}</span>
            <span className="grow" style={{ minWidth: 180 }}>
              <b style={{ display: 'block' }}>{d.name || d.login} {isOn(d) ? <span className="chip chip-ok" style={{ marginLeft: 6 }}><span className="pulse" style={{ width: 7, height: 7 }} />Onlayn</span> : <span className="chip chip-mute" style={{ marginLeft: 6 }}>Offlayn</span>}{d.disabled && <span className="chip chip-bad" style={{ marginLeft: 6 }}>Bloklangan</span>}</b>
              <span className="dim" style={{ fontSize: 12.5 }}>@{d.login} · {isOn(d) ? 'hozir panelda' : lastSeen(d) ? `oxirgi faollik ${ago(lastSeen(d))}` : 'hali kirmagan'} · {Object.keys(d.projects).length} loyiha</span>
            </span>
            <span className="chip chip-mute num" title={`${d.cpu_pct}% bitta yadrodan`}><Cpu size={13} />{cores(d.cpu_pct)}</span>
            <span className="chip chip-mute num"><MemoryStick size={13} />{d.mem_mb} MB</span>
            <span className="chip chip-mute num"><HardDrive size={13} />{d.disk_gb} GB</span>
            <button className="btn btn-sm" onClick={() => setEditing(d)}><Pencil size={14} />Sozlash</button>
            {canPromote && <button className="btn btn-sm" onClick={() => setPromoting(d)}><Crown size={14} />Adminga o'tkazish</button>}
            <button className="btn btn-sm" onClick={() => toggle(d)}>{d.disabled ? <><Check size={14} />Faollashtirish</> : <><Ban size={14} />Bloklash</>}</button>
            <button className="btn btn-sm btn-danger" onClick={() => remove(d)} aria-label={`@${d.login} ni o'chirish`}><Trash2 size={14} /></button>
          </div>
        ))}
      </Card>
      {promoting && <Promote d={promoting} canSuper={level === 'owner'} onClose={() => setPromoting(null)} onDone={() => { setPromoting(null); setMsg(''); devs.reload(); }} />}
      {adding && <AddDev onClose={() => setAdding(false)} onDone={() => { setAdding(false); devs.reload(); }} />}
      {editing && <EditDev d={editing} apps={apps.data?.apps || []} onClose={() => { setEditing(null); devs.reload(); }} onDone={() => { setEditing(null); devs.reload(); }} />}
    </>
  );
}
