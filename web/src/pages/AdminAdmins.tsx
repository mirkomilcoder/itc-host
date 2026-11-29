import { useState } from 'react';
import { Crown, ShieldCheck, Trash2, UserPlus } from 'lucide-react';
import { post, type AdminRow } from '../api';
import { useSession } from '../App';
import { ago, useData } from '../data';
import { usePresence } from '../presence';
import { Card, ErrorBox, Modal, PageHead, SkelRows } from '../ui';

const ERR: Record<string, string> = {
  login: "GitHub login noto'g'ri", github_user: 'Bunday GitHub foydalanuvchi topilmadi', github: "GitHub javob bermadi, keyinroq urinib ko'ring",
  admins_full: "Super adminlar soni to'lgan (ko'pi bilan 2 ta)", already_admin: 'Bu foydalanuvchi allaqachon super admin', owner_only: "Adminlarni faqat server egasi boshqaradi",
};
const errText = (e: unknown) => { const m = e instanceof Error ? e.message : String(e); return ERR[m] || m; };

export default function AdminAdmins() {
  const me = useSession().user;
  const data = useData<{ owner_ids: number[]; admins: AdminRow[]; max: number; can_manage: boolean }>('/api/admin/admins', undefined, 30000);
  const [adding, setAdding] = useState(false);
  const [login, setLogin] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const d = data.data;
  const pr = usePresence();
  const total = d ? d.owner_ids.length + d.admins.length : 0;
  const full = d ? total >= d.max : true;

  async function add() {
    setBusy(true); setErr('');
    try { await post('/api/admin/admins', { login: login.trim() }); setAdding(false); setLogin(''); data.reload(); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  }
  async function remove(a: AdminRow) {
    if (!confirm(`@${a.login} super adminlikdan olinsinmi? Uning sessiyalari darhol yopiladi.`)) return;
    try { await post(`/api/admin/admins/${a.gh_id}/delete`); data.reload(); } catch (e) { setErr(errText(e)); }
  }

  return (
    <>
      <PageHead icon={ShieldCheck} title="Adminlar" sub="Super adminlar — serverning hamma qismini boshqaradi. Ko'pi bilan 2 kishi.">
        {d?.can_manage && <button className="btn btn-primary" disabled={full} onClick={() => { setErr(''); setAdding(true); }}><UserPlus size={18} />Admin qo'shish</button>}
      </PageHead>
      {d && !d.can_manage && <div className="notice notice-warn">Adminlarni faqat server egasi qo'sha yoki o'chira oladi.</div>}
      {err && !adding && <div className="notice notice-bad" role="alert">{err}</div>}
      {data.error && <ErrorBox error={data.error} onRetry={data.reload} />}
      <Card title={d ? `Super adminlar · ${total}/${d.max}` : 'Super adminlar'}>
        {!d ? <SkelRows n={2} h={56} /> : <>
          {d.owner_ids.map((id) => (
            <div key={id} className="row-line" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, padding: '16px 20px' }}>
              <span className="avatar" style={{ width: 44, height: 44 }}>{id === me.id && me.avatar ? <img src={me.avatar} alt="" /> : <Crown size={20} />}</span>
              <span className="grow"><b style={{ display: 'block' }}>{id === me.id ? `${me.name} (siz)` : `GitHub id ${id}`}</b><span className="dim" style={{ fontSize: 13 }}>{id === me.id ? `@${me.login} · ` : ''}server sozlamasidan (o'chirib bo'lmaydi)</span></span>
              <span className="chip chip-warn"><Crown size={13} />Server egasi</span>
            </div>
          ))}
          {d.admins.map((a) => (
            <div key={a.gh_id} className="row-line" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, padding: '16px 20px' }}>
              <span className="avatar" style={{ width: 44, height: 44 }}>{a.avatar ? <img src={a.avatar} alt="" /> : a.login[0].toUpperCase()}</span>
              <span className="grow"><b style={{ display: 'block' }}>{a.name || a.login} {(pr.live ? pr.online.has(a.gh_id) : a.online) ? <span className="chip chip-ok" style={{ marginLeft: 6 }}><span className="pulse" style={{ width: 7, height: 7 }} />Onlayn</span> : <span className="chip chip-mute" style={{ marginLeft: 6 }}>Offlayn</span>}</b>
                <span className="dim" style={{ fontSize: 13 }}>@{a.login} · qo'shgan: @{a.added_by} {ago(a.added_at)} · {a.last_login ? `oxirgi kirish ${ago(a.last_login)}` : 'hali kirmagan'}</span></span>
              <span className="chip chip-info"><ShieldCheck size={13} />Super admin</span>
              {d.can_manage && <button className="btn btn-sm btn-danger" onClick={() => remove(a)}><Trash2 size={14} />Olib tashlash</button>}
            </div>
          ))}
          {!full && d.can_manage && (
            <button className="row-line" onClick={() => setAdding(true)} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '16px 20px', width: '100%', border: 0, background: 'transparent', color: 'var(--muted)', textAlign: 'left' }}>
              <span className="avatar" style={{ width: 44, height: 44, border: '2px dashed #362C60', background: 'transparent' }}><UserPlus size={18} /></span>
              <span><b style={{ color: 'var(--text)' }}>Ikkinchi super admin</b><br /><span style={{ fontSize: 13 }}>GitHub login orqali qo'shing</span></span>
            </button>
          )}
        </>}
      </Card>
      {adding && (
        <Modal title="Super admin qo'shish" onClose={() => setAdding(false)} footer={<>
          <button className="btn" onClick={() => setAdding(false)}>Bekor qilish</button>
          <button className="btn btn-primary" disabled={busy || !login.trim()} onClick={add}><UserPlus size={17} />{busy ? 'Tekshirilmoqda…' : "Qo'shish"}</button>
        </>}>
          <div className="notice notice-warn">Super admin hamma narsani ko'radi va boshqaradi: terminal, fayllar, loglar, dasturchilar, domenlar. Faqat to'liq ishonadigan odamni qo'shing.</div>
          <div className="field">
            <label htmlFor="adm-login">GitHub login</label>
            <input id="adm-login" className="input" autoFocus placeholder="masalan: octocat" value={login} onChange={(e) => setLogin(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && login.trim()) add(); }} />
          </div>
          {err && <div className="notice notice-bad" role="alert">{err}</div>}
        </Modal>
      )}
    </>
  );
}
