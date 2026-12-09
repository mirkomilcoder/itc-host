import { useState } from 'react';
import { post, type App, type Developer, type Limits, type MemberRole, type Perm } from '../../api';
import { useData } from '../../data';
import { usePresence } from '../../presence';
import { useSession } from '../../session';
import { Av, Ic, Seg } from '../kit';
import { ago } from '../fmt';
import { closeModal, confirmBox, openModal, showMenu, toast } from '../store';
import { cores, DEFAULT_PERMS, LevelPerms, LimitFields, limitsOk, type StaffLevel } from './staff';
import { Blank, Card, Err, errText, Head, Pill, Skel } from './ui';

function AddForm({ done }: { done: () => void }) {
  const [login, setLogin] = useState('');
  const [lim, setLim] = useState<Limits>({ cpu_pct: 100, mem_mb: 1024, disk_gb: 5 });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => { setBusy(true); setErr(''); try { await post('/api/admin/users', { login: login.trim(), ...lim }); toast(`@${login.trim()} qo'shildi`, 'ok'); closeModal(); done(); } catch (e) { setErr(errText(e)); } finally { setBusy(false); } };
  return (
    <form style={{ display: 'grid', gap: 16 }} onSubmit={(e) => { e.preventDefault(); if (login.trim() && limitsOk(lim)) void save(); }}>
      <div className="fld"><label htmlFor="dl">GitHub login</label><input id="dl" className="inp" autoFocus placeholder="masalan: octocat" maxLength={39} value={login} onChange={(e) => setLogin(e.target.value)} /><span className="hint">U shu GitHub hisobi bilan kiradi va faqat o'ziga ulashilgan loyihalarni ko'radi.</span></div>
      <LimitFields v={lim} set={setLim} />
      {err && <div className="notice err" role="alert">{err}</div>}
      <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}><button type="button" className="btn ghost" onClick={() => closeModal()}>Bekor qilish</button><button className="btn pri" disabled={busy || !login.trim() || !limitsOk(lim)}>{busy ? 'Tekshirilmoqda…' : "Qo'shish"}</button></div>
    </form>
  );
}

function EditForm({ d, apps, done }: { d: Developer; apps: App[]; done: () => void }) {
  const [lim, setLim] = useState<Limits>({ cpu_pct: d.cpu_pct, mem_mb: d.mem_mb, disk_gb: d.disk_gb });
  const [shared, setShared] = useState<Record<string, MemberRole>>(d.projects);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const share = async (app: string, role: string) => {
    const prev = shared; setErr('');
    setShared((s) => { const n = { ...s }; if (role === 'none') delete n[app]; else n[app] = role as MemberRole; return n; }); // optimistic
    try { await post('/api/admin/share', { app, gh_id: d.gh_id, role }); done(); } catch (e) { setShared(prev); setErr(errText(e)); }
  };
  const save = async () => { setBusy(true); setErr(''); try { await post(`/api/admin/users/${d.gh_id}`, lim); toast(`@${d.login} limitlari saqlandi`, 'ok'); closeModal(); done(); } catch (e) { setErr(errText(e)); } finally { setBusy(false); } };
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <LimitFields v={lim} set={setLim} />
      <div><b style={{ display: 'block', marginBottom: 6 }}>Loyihalarga ruxsat</b>
        {!apps.length ? <span className="dim">Hali servis yo'q</span> : <div style={{ maxHeight: 260, overflow: 'auto' }}>{apps.map((a) => (
          <div key={a.name} className="mperm"><b style={{ flex: 1 }}>{a.name}</b>{shared[a.name] === 'owner' ? <Pill tone="ac">Egasi</Pill>
            : <Seg label={`${a.name} ruxsati`} opts={[['none', "Yo'q"], ['view', "Ko'rish"], ['deploy', 'Deploy']]} val={shared[a.name] || 'none'} onChange={(v) => { void share(a.name, v); }} />}</div>))}</div>}
      </div>
      {err && <div className="notice err" role="alert">{err}</div>}
      <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}><button className="btn ghost" onClick={() => closeModal()}>Yopish</button><button className="btn pri" disabled={busy || !limitsOk(lim)} onClick={() => { void save(); }}>Limitlarni saqlash</button></div>
    </div>
  );
}

function PromoteForm({ d, canSuper, done }: { d: Developer; canSuper: boolean; done: () => void }) {
  const [level, setLevel] = useState<StaffLevel>('admin');
  const [perms, setPerms] = useState<Perm[]>(DEFAULT_PERMS);
  const [err, setErr] = useState('');
  const save = async () => { setErr(''); try { await post(`/api/admin/users/${d.gh_id}/promote`, { level, perms }); toast(`@${d.login} adminga o'tkazildi`, 'ok'); closeModal(); done(); } catch (e) { setErr(errText(e)); } };
  return <div style={{ display: 'grid', gap: 14 }}><span className="mut">U dasturchilar ro'yxatidan chiqadi va shaxsiy muhiti qulflanadi. Qayta kirganda yangi huquqlar bilan kiradi.</span>
    <LevelPerms level={level} setLevel={setLevel} perms={perms} setPerms={setPerms} canSuper={canSuper} />{err && <div className="notice err" role="alert">{err}</div>}
    <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}><button className="btn ghost" onClick={() => closeModal()}>Bekor qilish</button><button className="btn pri" onClick={() => { void save(); }}>O'tkazish</button></div></div>;
}

export default function Developers() {
  const devs = useData<{ developers: Developer[] }>('/api/admin/users', undefined, 30000);
  const apps = useData<{ apps: App[] }>('/api/v1/apps', undefined, 60000);
  const lvl = useSession().user.level;
  const canPromote = lvl === 'owner' || lvl === 'super';
  const pr = usePresence();
  const [q, setQ] = useState('');
  const list = (devs.data?.developers || []).filter((d) => !q || `${d.login} ${d.name}`.toLowerCase().includes(q.toLowerCase()));
  const on = (d: Developer) => (pr.live ? pr.online.has(d.gh_id) : d.online);
  const seen = (d: Developer) => pr.seen[d.gh_id] || d.last_login;
  const add = () => openModal({ title: "Dasturchi qo'shish", render: () => <AddForm done={devs.reload} /> });
  const act = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast(ok, 'ok'); devs.reload(); } catch (e) { toast(errText(e), 'err'); } };
  const menu = (el: Element, d: Developer) => showMenu(el, [
    { l: 'Limitlar va ruxsatlar', i: 'gear', fn: () => openModal({ title: `@${d.login}`, render: () => <EditForm d={d} apps={apps.data?.apps || []} done={devs.reload} /> }) },
    ...(canPromote ? [{ l: "Adminga o'tkazish", i: 'shield', fn: () => openModal({ title: `@${d.login} — adminga o'tkazish`, render: () => <PromoteForm d={d} canSuper={lvl === 'owner'} done={devs.reload} /> }) }] : []),
    { l: d.disabled ? 'Faollashtirish' : 'Bloklash', i: d.disabled ? 'unlock' : 'lock', fn: () => { void act(() => post(`/api/admin/users/${d.gh_id}`, { disabled: !d.disabled }), d.disabled ? `@${d.login} faollashtirildi` : `@${d.login} bloklandi`); } },
    '-', { l: "O'chirish", i: 'trash', danger: true, fn: async () => { if (await confirmBox({ title: "Dasturchini o'chirish?", body: `**@${d.login}** sessiyalari yopiladi va loyihalarga ruxsati olinadi.`, ok: "O'chirish", danger: true, type: d.login })) void act(() => post(`/api/admin/users/${d.gh_id}/delete`), `@${d.login} o'chirildi`); } },
  ], { right: true });
  return (
    <div className="wrap">
      <Head title="Dasturchilar" sub="Kim panelga kira oladi, qancha resurs oladi va qaysi loyihalarni ko'radi."><button className="btn pri" onClick={add}><Ic n="plus" /> Dasturchi qo'shish</button></Head>
      <div className="notice"><Ic n="info" s={16} /><span>Dasturchilar faqat o'zlariga ulashilgan loyihalarni ko'radi. Server terminali, fayllar, server loglari va sozlamalar ularga yopiq.</span></div>
      <Err e={devs.error} retry={devs.reload} />
      <Card title={`Dasturchilar${devs.data ? ` · ${devs.data.developers.length}` : ''}`} i="users" action={<div className="inpi" style={{ width: 220 }}><Ic n="search" s={14} /><input className="inp" style={{ height: 32 }} placeholder="Qidirish" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Qidirish" /></div>}>
        {!devs.data ? <Skel n={3} h={52} /> : !list.length ? <Blank i="users" t={q ? 'Topilmadi' : "Hali dasturchi yo'q"}>{!q && <button className="btn pri sm" onClick={add}>GitHub orqali qo'shish</button>}</Blank> : list.map((d) => (
          <div key={d.gh_id} className="arow" style={{ opacity: d.disabled ? 0.55 : 1, flexWrap: 'wrap' }}>
            <Av u={{ login: d.login, avatar: d.avatar }} sz={38} />
            <span className="m" style={{ minWidth: 180 }}><b>{d.name || d.login} {on(d) ? <Pill tone="ok"><i className="live" style={{ width: 6, height: 6 }} />Onlayn</Pill> : d.disabled ? <Pill tone="err">Bloklangan</Pill> : null}</b>
              <small>@{d.login} · {on(d) ? 'hozir panelda' : seen(d) ? `oxirgi faollik ${ago(seen(d))}` : 'hali kirmagan'} · {Object.keys(d.projects).length} loyiha</small></span>
            <Pill><Ic n="cpu" s={12} />{cores(d.cpu_pct)}</Pill><Pill><Ic n="gauge" s={12} />{d.mem_mb} MB</Pill><Pill><Ic n="disk" s={12} />{d.disk_gb} GB</Pill>
            <button className="ib sm" aria-label={`@${d.login} amallari`} onClick={(e) => menu(e.currentTarget, d)}><Ic n="more" /></button>
          </div>))}
      </Card>
    </div>
  );
}
