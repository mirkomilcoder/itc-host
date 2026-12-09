/** Telegram bot, what it sends, the outage watch and the outage page. */
import { useState } from 'react';
import { post } from '../../api';
import { useData } from '../../data';
import { Ic, Switch } from '../kit';
import { confirmBox, openModal, toast } from '../store';
import { Card, Err, errText, Head, Pill, Skel } from './ui';

interface Bot { configured: boolean; enabled: boolean; username: string; name: string; token_hint: string; error: string; linked: number; notify: { deploys: boolean; alerts: boolean; power: boolean; logins: boolean } }
interface Watch { enabled: boolean; configured: boolean; target?: string; url?: string; chats?: number }
interface Outage { enabled: boolean; configured: boolean; hosts: string[]; routes?: number; title: string; html: string; skipped?: string[] }
const NOTIFY: [keyof Bot['notify'], string, string][] = [
  ['deploys', 'Loyiha hodisalari', "Yangi loyiha, deploy natijasi — loyiha a'zolariga va adminlarga"], ['alerts', 'Xatolar va ogohlantirishlar', 'Disk, xotira, harorat, servis xatolari — adminlarga'],
  ['power', "Tok o'chishi / qayta yoqilish", 'Server qayta yoqilganda adminlarga darhol xabar'], ['logins', 'Yangi kirishlar', "Har bir foydalanuvchiga o'z hisobiga kirilganda xabar"],
];
const BOT_ERR: Record<string, string> = { token: "Token formati noto'g'ri (masalan 123456789:AA…)", token_rejected: 'Telegram bu tokenni qabul qilmadi' };

export default function Notify() {
  const bot = useData<Bot>('/api/admin/bot', undefined, 30000);
  const watch = useData<Watch>('/api/admin/bot/watch', undefined, 60000);
  const out = useData<Outage>('/api/v1/tunnel/outage', undefined, 60000);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const b = bot.data, w = watch.data, o = out.data;
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); toast(ok, 'ok'); bot.reload(); watch.reload(); out.reload(); }
    catch (e) { const m = e instanceof Error ? e.message : String(e); toast(BOT_ERR[m] || errText(e), 'err'); } finally { setBusy(false); }
  };
  return (
    <div className="wrap">
      <Head title="Bildirishnomalar" sub="Telegram bot: loyihalar, grafiklar va ogohlantirishlar. Foydalanuvchilar o'z Telegramini profildan ulaydi." />
      <Err e={bot.error} retry={bot.reload} />
      <Card title="Telegram bot" i="bell" pad>
        {!b ? <Skel n={1} h={60} /> : <div className="row w" style={{ gap: 14 }}>
          <div style={{ flex: '1 1 260px', minWidth: 0 }}>{b.configured ? <><b style={{ fontSize: 17 }}>{b.name || 'Bot'} <span className="dim">@{b.username}</span></b><div className="mut sm">Token: <span className="mono">{b.token_hint}</span> · {b.linked} ta foydalanuvchi ulangan</div></>
            : <><b style={{ fontSize: 17 }}>Bot ulanmagan</b><div className="mut sm">Telegram'da @BotFather → /newbot → tokenni nusxalab shu yerga qo'ying.</div></>}
            {b.error && <div style={{ marginTop: 8 }}><Pill tone="err">{b.error}</Pill></div>}</div>
          {b.configured && <><Pill tone={b.enabled ? 'ok' : ''}>{b.enabled ? 'Ishlayapti' : "To'xtatilgan"}</Pill>
            <button className="btn" disabled={busy} onClick={() => { void run(() => post('/api/admin/bot/settings', { enabled: !b.enabled }), b.enabled ? "Bot to'xtatildi" : 'Bot yoqildi'); }}>{b.enabled ? "To'xtatish" : 'Yoqish'}</button>
            <a className="btn" href={`https://t.me/${encodeURIComponent(b.username)}`} target="_blank" rel="noopener noreferrer"><Ic n="ext" s={14} /> Ochish</a></>}
        </div>}
        <form className="row w" style={{ gap: 10, marginTop: 16, alignItems: 'flex-end' }} onSubmit={(e) => { e.preventDefault(); if (token.trim()) void run(async () => { await post('/api/admin/bot/token', { token: token.trim() }); setToken(''); }, 'Bot ulandi va ishga tushdi'); }}>
          <div className="fld" style={{ flex: '1 1 320px' }}><label htmlFor="bt">{b?.configured ? 'Tokenni almashtirish' : 'Bot tokeni'}</label><input id="bt" className="inp mono" type="password" autoComplete="off" placeholder="123456789:AA…" value={token} onChange={(e) => setToken(e.target.value)} />
            <span className="hint">Token faqat serverda saqlanadi va brauzerga hech qachon qaytarilmaydi.</span></div>
          <button className="btn pri" disabled={busy || !token.trim()}>Saqlash</button>
        </form>
      </Card>
      {b?.configured && <><div style={{ height: 14 }} /><Card title="Nimalar haqida xabar beriladi" i="bell" pad>
        {NOTIFY.map(([k, t, d]) => <div key={k} className="mperm"><div style={{ flex: 1 }}><b>{t}</b><p>{d}</p></div><Switch on={b.notify[k]} label={t} onChange={(v) => { void run(() => post('/api/admin/bot/settings', { notify: { [k]: v } }), 'Saqlandi'); }} /></div>)}
      </Card>
      <div style={{ height: 14 }} />
      <Card title="Server bilan aloqa uzilsa" i="zap" pad>
        <div className="mperm"><div style={{ flex: 1 }}><b>Uzilish ogohlantirishi</b><p>Cloudflare'dagi kichik kuzatuvchi (Worker) har daqiqada panelni tashqaridan tekshiradi. 2 daqiqa javob bo'lmasa super adminlarga «aloqa uzildi», qaytganda «tiklandi» xabari boradi.</p></div>
          <Switch on={!!w?.enabled} label="Uzilish ogohlantirishi" onChange={(v) => { if (w?.configured) void run(() => post('/api/admin/bot/watch', { enabled: v }), v ? 'Kuzatuvchi ishga tushdi' : "Uzilish ogohlantirishi o'chirildi"); }} /></div>
        {w && !w.configured && <div className="notice warn">Avval «Domenlar» sahifasida Cloudflare'ni ulang va panel domenini qo'shing.</div>}
        {w?.enabled && <p className="dim sm">Tekshiriladi: <span className="mono">{w.url}</span> · {w.chats} ta admin chatiga yuboriladi</p>}
      </Card></>}
      <div style={{ height: 14 }} />
      <Card title="Server internetsiz qolsa" i="globe" pad>
        <div className="mperm"><div style={{ flex: 1 }}><b>Uzilish sahifasi</b><p>Server internetsiz qolsa, loyihalar Cloudflare'ning «Error 1033» o'rniga «{o?.title || 'Vaqtinchalik server muammosi'}» sahifasini ko'rsatadi. Server ishlayotganda hech narsa o'zgarmaydi.</p></div>
          <Switch on={!!o?.enabled} label="Uzilish sahifasi" onChange={(v) => { if (o?.configured) void run(async () => { const r = await post<Outage>('/api/v1/tunnel/outage', { enabled: v }); if (v && r.skipped?.length) toast(`${r.skipped.length} ta manzilda boshqa Worker turibdi — tegilmadi`, 'info'); }, v ? 'Uzilish sahifasi yoqildi' : "Uzilish sahifasi o'chirildi"); }} /></div>
        {o && !o.configured && <div className="notice warn">Avval «Domenlar» sahifasida Cloudflare'ni ulang.</div>}
        {o?.configured && <div className="row w" style={{ gap: 8 }}><span className="dim sm" style={{ flex: 1 }}>{o.enabled ? `Faol · ${o.routes ?? o.hosts.length} ta loyiha manzili.` : `${o.hosts.length} ta loyiha manzili himoyalanadi.`}</span>
          <button className="btn sm" onClick={() => openModal({ title: "Uzilish sahifasi — ko'rinishi", render: () => <iframe title="Uzilish sahifasi" srcDoc={o.html} sandbox="" style={{ width: '100%', height: 440, border: '1px solid var(--line)', borderRadius: 10, background: '#0b0b10' }} /> })}><Ic n="eye" s={13} /> Ko'rinishi</button></div>}
      </Card>
      {b?.configured && <><div style={{ height: 14 }} /><Card title="Xavfli amallar" i="alert" pad><div className="mperm"><div style={{ flex: 1 }}><b>Botni o'chirish</b><p>Token o'chiriladi, bot javob bermay qo'yadi. Ulangan foydalanuvchilar saqlanadi.</p></div>
        <button className="btn danger" disabled={busy} onClick={async () => { if (await confirmBox({ title: "Botni o'chirish?", body: "Bot tokeni o'chiriladi.", ok: "O'chirish", danger: true })) void run(() => post('/api/admin/bot/delete'), "Bot o'chirildi"); }}>O'chirish</button></div></Card></>}
    </div>
  );
}
