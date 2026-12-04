import { useState } from 'react';
import { Crown, KeyRound, Pencil, ShieldCheck, Trash2, UserCog, UserPlus } from 'lucide-react';
import { PERMS, post, type AdminRow, type Perm } from '../api';
import { useSession } from '../App';
import { ago, useData } from '../data';
import { usePresence } from '../presence';
import { Card, Empty, ErrorBox, Modal, PageHead, SkelRows } from '../ui';

const ERR: Record<string, string> = {
  login: "GitHub login noto'g'ri", github_user: 'Bunday GitHub foydalanuvchi topilmadi', github: "GitHub javob bermadi, keyinroq urinib ko'ring",
  admins_full: "Super adminlar soni to'lgan (egalardan tashqari ko'pi bilan 4 ta)", staff_full: "Adminlar soni chegarasiga yetdi",
  already_admin: 'Bu foydalanuvchi allaqachon admin yoki super admin', owner_only: 'Super adminlarni faqat server egasi boshqaradi',
  super_only: 'Buni faqat super admin qila oladi',
};
export const errText = (e: unknown) => { const m = e instanceof Error ? e.message : String(e); return ERR[m] || m; };
export const DEFAULT_PERMS: Perm[] = ['projects', 'monitoring'];
export type StaffLevel = 'super' | 'admin';

interface AdminsData { owner_ids: number[]; admins: AdminRow[]; max: number; can_manage_supers: boolean; can_manage_admins: boolean }

/** Admin / super admin switch plus the permission list an admin gets. Shared with the developers page. */
export function LevelPerms({ level, setLevel, perms, setPerms, canSuper }: {
  level: StaffLevel; setLevel: (l: StaffLevel) => void; perms: Perm[]; setPerms: (p: Perm[]) => void; canSuper: boolean;
}) {
  const toggle = (p: Perm) => setPerms(perms.includes(p) ? perms.filter((x) => x !== p) : [...perms, p]);
  return (
    <>
      <div className="field">
        <span className="label">Daraja</span>
        <div className="seg" role="group" aria-label="Daraja" style={{ alignSelf: 'flex-start' }}>
          <button type="button" aria-pressed={level === 'admin'} onClick={() => setLevel('admin')}><UserCog size={16} />Admin</button>
          <button type="button" aria-pressed={level === 'super'} disabled={!canSuper} onClick={() => setLevel('super')} title={canSuper ? undefined : 'Faqat server egasi'}><ShieldCheck size={16} />Super admin</button>
        </div>
      </div>
      {level === 'super' ? (
        <div className="notice notice-warn">Super admin hamma narsani qiladi: terminal, fayllar, domenlar, dasturchilar va adminlar. Faqat super adminlarni boshqara olmaydi. To'liq ishonadigan odamni tanlang.</div>
      ) : (
        <div className="perm-list" role="group" aria-label="Huquqlar">
          {PERMS.map(([k, label, hint]) => (
            <label key={k} className="perm-row">
              <span className="grow"><b>{label}</b><span className="dim">{hint}</span></span>
              <button type="button" role="switch" className="switch" aria-checked={perms.includes(k)} aria-label={label} onClick={() => toggle(k)} />
            </label>
          ))}
        </div>
      )}
    </>
  );
}

function PermChips({ a }: { a: AdminRow }) {
  if (a.perms.length === 0) return <span className="chip chip-bad">Huquq berilmagan</span>;
  return <>{PERMS.filter(([k]) => a.perms.includes(k)).map(([k, l]) => <span key={k} className="chip chip-mute">{l}</span>)}</>;
}

function AddStaff({ canSuper, onClose, onDone }: { canSuper: boolean; onClose: () => void; onDone: () => void }) {
  const [login, setLogin] = useState('');
  const [level, setLevel] = useState<StaffLevel>('admin');
  const [perms, setPerms] = useState<Perm[]>(DEFAULT_PERMS);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function add() {
    setBusy(true); setErr('');
    try { await post('/api/admin/admins', { login: login.trim(), level, perms }); onDone(); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Admin qo'shish" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Bekor qilish</button>
      <button className="btn btn-primary" disabled={busy || !login.trim()} onClick={add}><UserPlus size={17} />{busy ? 'Tekshirilmoqda…' : "Qo'shish"}</button>
    </>}>
      <div className="field">
        <label htmlFor="adm-login">GitHub login</label>
        <input id="adm-login" className="input" autoFocus placeholder="masalan: octocat" value={login} onChange={(e) => setLogin(e.target.value)} />
        <span className="hint">Dasturchi bo'lsa — dasturchilar ro'yxatidan chiqib, shu darajaga o'tadi.</span>
      </div>
      <LevelPerms level={level} setLevel={setLevel} perms={perms} setPerms={setPerms} canSuper={canSuper} />
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
    </Modal>
  );
}

function EditStaff({ a, canSuper, onClose, onDone }: { a: AdminRow; canSuper: boolean; onClose: () => void; onDone: () => void }) {
  const [level, setLevel] = useState<StaffLevel>(a.level);
  const [perms, setPerms] = useState<Perm[]>(a.level === 'admin' ? a.perms : DEFAULT_PERMS);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function save() {
    setBusy(true); setErr('');
    try { await post(`/api/admin/admins/${a.gh_id}`, level === 'admin' ? { level, perms } : { level }); onDone(); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  }
  return (
    <Modal title={`@${a.login} — huquqlar`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Bekor qilish</button>
      <button className="btn btn-primary" disabled={busy} onClick={save}><KeyRound size={17} />{busy ? 'Saqlanmoqda…' : 'Saqlash'}</button>
    </>}>
      <LevelPerms level={level} setLevel={setLevel} perms={perms} setPerms={setPerms} canSuper={canSuper} />
      <span className="hint">O'zgarish darhol kuchga kiradi — menyu u sahifani yangilaganda moslashadi.</span>
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
    </Modal>
  );
}

export default function AdminAdmins() {
  const me = useSession().user;
  const data = useData<AdminsData>('/api/admin/admins', undefined, 30000);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<AdminRow | null>(null);
  const [err, setErr] = useState('');
  const d = data.data;
  const pr = usePresence();
  const supers = d?.admins.filter((a) => a.level === 'super') || [];
  const admins = d?.admins.filter((a) => a.level === 'admin') || [];
  const superTotal = d ? d.owner_ids.length + supers.length : 0;

  async function remove(a: AdminRow) {
    if (!confirm(`@${a.login} ${a.level === 'super' ? 'super adminlikdan' : 'adminlikdan'} olinsinmi? Uning sessiyalari darhol yopiladi.`)) return;
    try { await post(`/api/admin/admins/${a.gh_id}/delete`); setErr(''); data.reload(); } catch (e) { setErr(errText(e)); }
  }
  const online = (a: AdminRow) => (pr.live ? pr.online.has(a.gh_id) : a.online);
  const mayEdit = (a: AdminRow) => (a.level === 'super' ? d?.can_manage_supers : d?.can_manage_admins);

  const row = (a: AdminRow) => (
    <div key={a.gh_id} className="row-line staff-row">
      <span className="avatar" style={{ width: 44, height: 44 }}>{a.avatar ? <img src={a.avatar} alt="" /> : a.login[0].toUpperCase()}</span>
      <span className="grow" style={{ minWidth: 200 }}>
        <b style={{ display: 'block' }}>{a.name || a.login}{a.gh_id === me.id && ' (siz)'} {online(a) ? <span className="chip chip-ok" style={{ marginLeft: 6 }}><span className="pulse" style={{ width: 7, height: 7 }} />Onlayn</span> : <span className="chip chip-mute" style={{ marginLeft: 6 }}>Offlayn</span>}</b>
        <span className="dim" style={{ fontSize: 13 }}>@{a.login} · qo'shgan: @{a.added_by} {ago(a.added_at)} · {a.last_login ? `oxirgi kirish ${ago(a.last_login)}` : 'hali kirmagan'}</span>
        {a.level === 'admin' && <span className="chip-wrap"><PermChips a={a} /></span>}
      </span>
      {mayEdit(a) && <span className="row-actions">
        <button className="btn btn-sm" onClick={() => setEditing(a)}><Pencil size={14} />{a.level === 'admin' ? 'Huquqlar' : 'Darajasi'}</button>
        <button className="btn btn-sm btn-danger" onClick={() => remove(a)} aria-label={`@${a.login} ni olib tashlash`}><Trash2 size={14} /></button>
      </span>}
    </div>
  );

  return (
    <>
      <PageHead icon={ShieldCheck} title="Adminlar" sub="Super admin — hamma narsa (super adminlardan tashqari). Admin — faqat siz bergan huquqlar.">
        {d?.can_manage_admins && <button className="btn btn-primary" onClick={() => { setErr(''); setAdding(true); }}><UserPlus size={18} />Admin qo'shish</button>}
      </PageHead>
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
      {data.error && <ErrorBox error={data.error} onRetry={data.reload} />}

      <Card title={d ? `Server egasi va super adminlar · ${superTotal}/${d.max}` : 'Super adminlar'} icon={Crown}>
        {!d ? <SkelRows n={2} h={56} /> : <>
          {d.owner_ids.map((id) => (
            <div key={id} className="row-line staff-row">
              <span className="avatar" style={{ width: 44, height: 44 }}>{id === me.id && me.avatar ? <img src={me.avatar} alt="" /> : <Crown size={20} />}</span>
              <span className="grow"><b style={{ display: 'block' }}>{id === me.id ? `${me.name} (siz)` : `GitHub id ${id}`}</b><span className="dim" style={{ fontSize: 13 }}>{id === me.id ? `@${me.login} · ` : ''}server sozlamasidan (o'chirib bo'lmaydi)</span></span>
              <span className="chip chip-warn"><Crown size={13} />Server egasi</span>
            </div>
          ))}
          {supers.map(row)}
          {!d.can_manage_supers && <div className="hint" style={{ padding: '12px 20px' }}>Super adminlarni faqat server egasi qo'shadi va olib tashlaydi.</div>}
        </>}
      </Card>

      <Card title={d ? `Adminlar · ${admins.length}` : 'Adminlar'} icon={UserCog}>
        {!d ? <SkelRows n={2} h={56} /> : admins.length === 0 ? (
          <Empty icon={UserCog} title="Hali admin yo'q">
            <span>Admin — faqat siz yoqqan bo'limlarni ko'radi (masalan, faqat loyihalar va monitoring).</span>
            {d.can_manage_admins && <button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}><UserPlus size={16} />Admin qo'shish</button>}
          </Empty>
        ) : admins.map(row)}
      </Card>

      {adding && <AddStaff canSuper={!!d?.can_manage_supers} onClose={() => setAdding(false)} onDone={() => { setAdding(false); data.reload(); }} />}
      {editing && <EditStaff a={editing} canSuper={!!d?.can_manage_supers} onClose={() => setEditing(null)} onDone={() => { setEditing(null); data.reload(); }} />}
    </>
  );
}
