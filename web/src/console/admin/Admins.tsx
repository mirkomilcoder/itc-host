import { useState } from 'react';
import { post, PERMS, type AdminRow, type Perm } from '../../api';
import { useData } from '../../data';
import { usePresence } from '../../presence';
import { useSession } from '../../session';
import { Av, Ic } from '../kit';
import { ago } from '../fmt';
import { closeModal, confirmBox, openModal, toast } from '../store';
import { DEFAULT_PERMS, LevelPerms, type StaffLevel } from './staff';
import { Blank, Card, Err, errText, Head, Pill, Skel } from './ui';

interface Data { owner_ids: number[]; admins: AdminRow[]; max: number; can_manage_supers: boolean; can_manage_admins: boolean }

function Form({ a, canSuper, done }: { a?: AdminRow; canSuper: boolean; done: () => void }) {
  const [login, setLogin] = useState('');
  const [level, setLevel] = useState<StaffLevel>(a?.level || 'admin');
  const [perms, setPerms] = useState<Perm[]>(a?.level === 'admin' ? a.perms : DEFAULT_PERMS);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    setBusy(true); setErr('');
    try {
      if (a) await post(`/api/admin/admins/${a.gh_id}`, level === 'admin' ? { level, perms } : { level });
      else await post('/api/admin/admins', { login: login.trim(), level, perms });
      toast(a ? `@${a.login} huquqlari saqlandi` : `@${login.trim()} qo'shildi`, 'ok'); closeModal(); done();
    } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {!a && <div className="fld"><label htmlFor="al">GitHub login</label><input id="al" className="inp" autoFocus placeholder="masalan: octocat" maxLength={39} value={login} onChange={(e) => setLogin(e.target.value)} /><span className="hint">Dasturchi bo'lsa — dasturchilar ro'yxatidan chiqib, shu darajaga o'tadi.</span></div>}
      <LevelPerms level={level} setLevel={setLevel} perms={perms} setPerms={setPerms} canSuper={canSuper} />
      {err && <div className="notice err" role="alert">{err}</div>}
      <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}><button className="btn ghost" onClick={() => closeModal()}>Bekor qilish</button><button className="btn pri" disabled={busy || (!a && !login.trim())} onClick={() => { void save(); }}>{busy ? 'Saqlanmoqda…' : a ? 'Saqlash' : "Qo'shish"}</button></div>
    </div>
  );
}

export default function Admins() {
  const me = useSession().user;
  const data = useData<Data>('/api/admin/admins', undefined, 30000);
  const pr = usePresence();
  const d = data.data;
  const supers = d?.admins.filter((a) => a.level === 'super') || [];
  const admins = d?.admins.filter((a) => a.level === 'admin') || [];
  const online = (a: AdminRow) => (pr.live ? pr.online.has(a.gh_id) : a.online);
  const mayEdit = (a: AdminRow) => (a.level === 'super' ? d?.can_manage_supers : d?.can_manage_admins);
  const remove = async (a: AdminRow) => {
    if (!(await confirmBox({ title: 'Adminlikdan olish?', body: `**@${a.login}** ${a.level === 'super' ? 'super adminlikdan' : 'adminlikdan'} olinadi, sessiyalari darhol yopiladi.`, ok: 'Olib tashlash', danger: true, type: a.login }))) return;
    try { await post(`/api/admin/admins/${a.gh_id}/delete`); toast(`@${a.login} olib tashlandi`, 'ok'); data.reload(); } catch (e) { toast(errText(e), 'err'); }
  };
  const row = (a: AdminRow) => (
    <div key={a.gh_id} className="arow" style={{ flexWrap: 'wrap' }}>
      <Av u={{ login: a.login, avatar: a.avatar }} sz={38} />
      <span className="m" style={{ minWidth: 200 }}><b>{a.name || a.login}{a.gh_id === me.id && ' (siz)'} {online(a) && <Pill tone="ok"><i className="live" style={{ width: 6, height: 6 }} />Onlayn</Pill>}</b>
        <small>@{a.login} · qo'shgan @{a.added_by} {ago(a.added_at)} · {a.last_login ? `oxirgi kirish ${ago(a.last_login)}` : 'hali kirmagan'}</small>
        {a.level === 'admin' && <span className="row w" style={{ gap: 4, marginTop: 6 }}>{a.perms.length ? PERMS.filter(([k]) => a.perms.includes(k)).map(([k, l]) => <span key={k} className="tag">{l}</span>) : <Pill tone="err">Huquq berilmagan</Pill>}</span>}</span>
      {mayEdit(a) && <><button className="btn sm" onClick={() => openModal({ title: `@${a.login} — huquqlar`, render: () => <Form a={a} canSuper={!!d?.can_manage_supers} done={data.reload} /> })}><Ic n="edit" s={13} /> {a.level === 'admin' ? 'Huquqlar' : 'Daraja'}</button>
        <button className="ib sm" aria-label={`@${a.login} ni olib tashlash`} onClick={() => { void remove(a); }}><Ic n="trash" s={15} /></button></>}
    </div>
  );
  return (
    <div className="wrap">
      <Head title="Adminlar" sub="Super admin — hamma narsa (super adminlardan tashqari). Admin — faqat siz bergan huquqlar.">
        {d?.can_manage_admins && <button className="btn pri" onClick={() => openModal({ title: "Admin qo'shish", render: () => <Form canSuper={!!d.can_manage_supers} done={data.reload} /> })}><Ic n="plus" /> Admin qo'shish</button>}
      </Head>
      <Err e={data.error} retry={data.reload} />
      <Card title={d ? `Server egalari va super adminlar · ${d.owner_ids.length + supers.length}/${d.max}` : 'Super adminlar'} i="shield">
        {!d ? <Skel n={2} h={52} /> : <>
          {d.owner_ids.map((id) => <div key={id} className="arow"><span className="sic" style={{ width: 38, height: 38, borderRadius: 19, display: 'grid', placeItems: 'center', background: 'var(--warns)', color: 'var(--warn)' }}><Ic n="shield" s={17} /></span>
            <span className="m"><b>{id === me.id ? `${me.name || me.login} (siz)` : `GitHub id ${id}`}</b><small>Server sozlamasidan — o'chirib bo'lmaydi</small></span><Pill tone="warn">Server egasi</Pill></div>)}
          {supers.map(row)}
          {!d.can_manage_supers && <div className="dim sm" style={{ padding: '10px 16px' }}>Super adminlarni faqat server egasi qo'shadi va olib tashlaydi.</div>}
        </>}
      </Card>
      <div style={{ height: 14 }} />
      <Card title={`Adminlar${d ? ` · ${admins.length}` : ''}`} i="users">
        {!d ? <Skel n={2} h={52} /> : !admins.length ? <Blank i="users" t="Hali admin yo'q">Admin — faqat siz yoqqan bo'limlarni ko'radi (masalan, faqat loyihalar va monitoring).</Blank> : admins.map(row)}
      </Card>
    </div>
  );
}
