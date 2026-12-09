/** Xavfsizlik: a score and a checklist of how the panel is protected, refused sign-ins, every live session. */
import { post, type Status } from '../../api';
import { useData } from '../../data';
import { useSession } from '../../session';
import { navigate } from '../../ui';
import { Ic } from '../kit';
import { ago } from '../fmt';
import { confirmBox, toast } from '../store';
import { useCan } from './AdminApp';
import type { Security as Sec } from './Overview';
import { Blank, Card, Err, errText, Head, Pill, Ring, Skel, device } from './ui';

interface SessionRow { sid: string; gh_id: number; login: string; created: number; last_seen: number; ip: string; ua: string; current: boolean; protected?: boolean }
interface Item { i: string; t: string; d: string; ok: boolean | null; fix?: [string, string] }

export default function Security() {
  const { user } = useSession();
  const can = useCan();
  const st = useData<Status>('/api/v1/status', undefined, 30000);
  const sec = useData<Sec>('/api/admin/security', undefined, 30000);
  const sess = useData<{ sessions: SessionRow[]; can_end: boolean }>('/api/sessions', undefined, 20000);
  const tun = useData<{ configured: boolean; panel_access?: boolean }>(can('domains') ? '/api/v1/tunnel' : null, undefined, 120000);
  const watch = useData<{ enabled: boolean }>(can('bot') ? '/api/admin/bot/watch' : null, undefined, 120000);
  const s = st.data, d = sec.data, pub = !!user.site?.public;
  const items: Item[] = [
    { i: 'github', t: 'Kirish faqat GitHub yoki ulangan Telegram orqali', d: "Parol yo'q. Faqat ro'yxatdagi GitHub hisoblari kiradi. Cookie: HttpOnly, Secure, SameSite=Strict.", ok: true },
    { i: 'lock', t: 'CSRF va Origin tekshiruvi', d: "Har bir o'zgartiruvchi so'rov sessiya tokeni va panel manzili bilan tekshiriladi. Sessiya bazada faqat xesh ko'rinishida saqlanadi.", ok: true },
    { i: 'term', t: 'Terminal server paroli bilan', d: "Server terminali har ochilganda Linux paroli so'raladi: 15 daqiqada 5 ta urinish, har biri jurnalga yoziladi.", ok: true },
    { i: 'net', t: 'Tailscale', d: s?.tailscale_ip ? `Ulangan · ${s.tailscale_ip}. Terminal, fayllar va server loglari faqat shu tarmoqdan ochiladi.` : "Tailscale ulanmagan yoki holati noma'lum.", ok: s ? !!s.tailscale_ip : null },
    { i: 'shield', t: 'Ochiq domen cheklovlari', d: pub ? 'Siz hozir ochiq domendasiz: terminal, fayllar va server loglari bu yerda yopiq.' : "Siz Tailscale orqali kirgansiz — hamma bo'lim ochiq.", ok: true },
    ...(tun.data?.configured ? [{ i: 'globe', t: 'Cloudflare 2FA (Access)', d: tun.data.panel_access ? "Panelga kirishdan oldin Cloudflare e-pochta kodi so'raydi." : "O'chiq: panel faqat GitHub bilan himoyalangan.", ok: !!tun.data.panel_access, fix: ['/admin/domains', 'Yoqish'] as [string, string] }] : []),
    ...(d ? [{ i: 'bell', t: 'Kirish ogohlantirishlari (Telegram)', ok: d.bot && d.no_telegram.length === 0, fix: ['/admin/notify', 'Sozlash'] as [string, string],
      d: !d.bot ? 'Bot ulanmagan — yangi kirishlar haqida hech kim xabar olmaydi.' : d.no_telegram.length ? `Telegram ulamagan adminlar: ${d.no_telegram.map((l) => '@' + l).join(', ')}.` : 'Har bir adminga kirish haqida xabar boradi.' }] : []),
    ...(watch.data ? [{ i: 'zap', t: 'Uzilish ogohlantirishi', d: watch.data.enabled ? "Server javob bermay qolsa, 2 daqiqada Telegram'ga xabar keladi." : "O'chiq: server o'chsa, buni bilmay qolasiz.", ok: watch.data.enabled, fix: ['/admin/notify', 'Yoqish'] as [string, string] }] : []),
    ...(d ? [{ i: 'alert', t: 'Rad etilgan kirishlar (24 soat)', d: d.denied_24h ? `${d.denied_24h} ta urinish: ro'yxatda yo'q GitHub hisoblari kirmoqchi bo'ldi.` : "Begona hisoblardan kirish urinishi bo'lmadi.", ok: d.denied_24h < 10 }] : []),
    ...(d ? [{ i: 'users', t: 'Super adminlar soni', d: `${d.supers} ta super admin (+ server egasi). Kamroq — xavfsizroq.`, ok: d.supers <= 4, fix: ['/admin/admins', 'Adminlar'] as [string, string] }] : []),
  ];
  const known = items.filter((i) => i.ok !== null);
  const score = known.length ? Math.round((known.filter((i) => i.ok).length / known.length) * 100) : null;
  const act = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast(ok, 'ok'); sess.reload(); sec.reload(); } catch (e) { toast(errText(e), 'err'); } };
  const endAll = async () => {
    if (!(await confirmBox({ title: 'Hamma sessiyalarni tugatish?', body: "Sizdan boshqa **hamma** foydalanuvchilar paneldan chiqariladi (adminlar ham). Ular qayta kirishlari kerak bo'ladi.", ok: 'Hammasini tugatish', danger: true, type: 'TUGATISH' }))) return;
    await act(async () => { const r = await post<{ ended: number }>('/api/sessions/end-all'); toast(`${r.ended} ta sessiya tugatildi`, 'ok'); }, 'Bajarildi');
  };
  return (
    <div className="wrap">
      <Head title="Xavfsizlik" sub="Panel qanday himoyalangan, kim kirmoqchi bo'ldi va hozir kim ichkarida." />
      <Err e={st.error || sec.error} retry={() => { st.reload(); sec.reload(); }} />
      <section className="ahero" style={{ marginBottom: 14 }}>
        <Ring score={score} label="xavfsizlik" />
        <div className="t"><h1 style={{ fontSize: 22 }}>{score == null ? 'Tekshirilmoqda…' : score >= 85 ? 'Yaxshi himoyalangan' : score >= 60 ? 'Yaxshilash mumkin' : "E'tibor bering"}</h1>
          <p>{known.filter((i) => !i.ok).length ? `${known.filter((i) => !i.ok).length} ta tavsiya bor — pastdagi ro'yxatdan tuzating.` : "Barcha tekshiruvlar o'tdi."}</p>
          {sess.data?.can_end && <div style={{ marginTop: 12 }}><button className="btn danger" onClick={endAll}><Ic n="logout" s={15} /> Hamma sessiyalarni tugatish</button></div>}</div>
      </section>
      <Card title="Tekshiruvlar" i="shield">
        {items.map((x) => <div key={x.t} className="arow"><Ic n={x.i} s={17} /><span className="m"><b>{x.t}</b><small style={{ whiteSpace: 'normal' }}>{x.d}</small></span>
          {!x.ok && x.fix && <button className="btn sm" onClick={() => navigate(x.fix![0])}>{x.fix[1]}</button>}<Pill tone={x.ok === null ? '' : x.ok ? 'ok' : 'warn'}>{x.ok === null ? '…' : x.ok ? 'Yaxshi' : 'Tavsiya'}</Pill></div>)}
      </Card>
      <div style={{ height: 14 }} />
      <Card title={`Faol sessiyalar · ${sess.data?.sessions.length ?? '…'}`} i="server" action={<span className="dim sm">Siz: @{user.login}</span>}>
        {!sess.data ? <Skel n={3} /> : sess.data.sessions.map((r) => (
          <div key={r.sid} className="arow"><Ic n={/iPhone|Android/.test(r.ua) ? 'zap' : 'server'} s={17} />
            <span className="m"><b>@{r.login}{r.current && <span className="apill ok" style={{ marginLeft: 8 }}>Siz</span>}{r.protected && <span className="apill" style={{ marginLeft: 8 }}>Server egasi</span>}</b>
              <small>{device(r.ua)} · <span className="mono">{r.ip}</span> · kirgan {ago(r.created)} · faol {ago(r.last_seen)}</small></span>
            {sess.data!.can_end && !r.current && !r.protected && <button className="btn sm" onClick={async () => { if (await confirmBox({ title: 'Sessiyani tugatish?', body: `@${r.login} qayta kirishi kerak bo'ladi.`, ok: 'Tugatish', danger: true })) await act(() => post('/api/sessions/revoke', { sid: r.sid }), 'Sessiya tugatildi'); }}>Tugatish</button>}
          </div>))}
      </Card>
      {d && <><div style={{ height: 14 }} /><Card title="Rad etilgan kirishlar · 24 soat" i="alert">
        {!d.denied.length ? <Blank i="check" t="Urinish yo'q">Begona GitHub hisoblari kirishga urinmadi.</Blank> : d.denied.map((r) => (
          <div key={r.id} className="arow"><span className="adot warn" /><span className="m"><b>@{r.login || '?'} <span style={{ fontWeight: 400, color: 'var(--tx2)' }}>kira olmadi</span></b></span><span className="mono dim sm">{r.ip}</span><span className="dim sm">{ago(r.ts)}</span></div>))}
      </Card></>}
      <p className="dim sm" style={{ marginTop: 12 }}>Sessiya 2 soat harakatsizlik yoki 12 soatdan keyin o'zi tugaydi. Har bir kirish va xavfsizlik amali «Faoliyat jurnali»ga yoziladi.</p>
    </div>
  );
}
