import { useState } from 'react';
import { Bot, ExternalLink, KeyRound, Power, RefreshCw, Send, Trash2, Unplug } from 'lucide-react';
import { post } from '../api';
import { useData } from '../data';
import { Card, ErrorBox, PageHead, Skel } from '../ui';
import OutageCard from './OutageCard';

interface BotInfo {
  configured: boolean; enabled: boolean; username: string; name: string; token_hint: string; error: string; linked: number;
  notify: { deploys: boolean; alerts: boolean; power: boolean; logins: boolean };
}

const NOTIFY: [keyof BotInfo['notify'], string, string][] = [
  ['deploys', 'Loyiha hodisalari', "Yangi loyiha, deploy natijasi — loyiha a'zolariga va adminlarga"],
  ['alerts', 'Xatolar va ogohlantirishlar', 'Disk, xotira, harorat, servis xatolari — adminlarga'],
  ['power', "Tok o'chishi / qayta yoqilish", 'Server qayta yoqilganda adminlarga darhol xabar'],
  ['logins', 'Yangi kirishlar', "Har bir foydalanuvchiga o'z hisobiga kirilganda xabar (xavfsizlik)"],
];
interface Watch { enabled: boolean; configured: boolean; target?: string; url?: string; chats?: number; at?: number; error?: string }

const ERR: Record<string, string> = { token: "Token formati noto'g'ri (masalan 123456789:AA…)", token_rejected: 'Telegram bu tokenni qabul qilmadi' };

export default function AdminBot() {
  const bot = useData<BotInfo>('/api/admin/bot', undefined, 30000);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const b = bot.data;
  const watch = useData<Watch>('/api/admin/bot/watch', undefined, 60000);
  const w = watch.data;

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true); setMsg(null);
    try { await fn(); setMsg({ ok: true, text: ok }); bot.reload(); watch.reload(); }
    catch (e) { const m = e instanceof Error ? e.message : String(e); setMsg({ ok: false, text: ERR[m] || m }); }
    finally { setBusy(false); }
  }
  const saveToken = () => run(async () => { await post('/api/admin/bot/token', { token: token.trim() }); setToken(''); }, 'Bot ulandi va ishga tushdi');
  const toggle = (patch: object) => run(() => post('/api/admin/bot/settings', patch), 'Saqlandi');

  return (
    <>
      <PageHead icon={Bot} title="Telegram bot" sub="Foydalanuvchilar o'z Telegramini profildan ulaydi — bot loyihalar, grafik va ogohlantirishlarni yuboradi" />
      {bot.error && <ErrorBox error={bot.error} onRetry={bot.reload} />}
      {msg && <div className={`notice ${msg.ok ? 'notice-ok' : 'notice-bad'}`} role="status">{msg.text}</div>}

      <Card title="Bot" icon={Send} pad>
        {!b ? <Skel h={80} /> : (
          <div className="tg-card">
            <span className="tg-logo"><Bot size={28} /></span>
            <div style={{ flex: '1 1 240px', minWidth: 0 }}>
              {b.configured ? <>
                <b style={{ fontSize: 18 }}>{b.name || 'Bot'} <span className="muted">@{b.username}</span></b>
                <div className="muted">Token: <span className="mono">{b.token_hint}</span> · {b.linked} ta foydalanuvchi ulangan</div>
              </> : <>
                <b style={{ fontSize: 18 }}>Bot ulanmagan</b>
                <div className="muted">Telegram'da @BotFather → /newbot → tokenni nusxalab shu yerga qo'ying.</div>
              </>}
              {b.error && <div className="chip chip-bad" style={{ marginTop: 8 }}>{b.error}</div>}
            </div>
            {b.configured && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <span className={`chip ${b.enabled ? 'chip-ok' : 'chip-mute'}`} style={{ height: 40 }}>{b.enabled ? 'Ishlayapti' : "To'xtatilgan"}</span>
              <button className="btn" disabled={busy} onClick={() => toggle({ enabled: !b.enabled })}><Power size={18} />{b.enabled ? "To'xtatish" : 'Yoqish'}</button>
              <a className="btn" href={`https://t.me/${b.username}`} target="_blank" rel="noopener noreferrer"><ExternalLink size={18} />Ochish</a>
            </div>}
          </div>
        )}
        <div className="setting-row" style={{ marginTop: 16 }}>
          <div className="field" style={{ flex: '1 1 320px' }}>
            <label htmlFor="bot-token">{b?.configured ? 'Tokenni almashtirish' : 'Bot tokeni'}</label>
            <input id="bot-token" className="input mono" type="password" autoComplete="off" placeholder="123456789:AA…" value={token} onChange={(e) => setToken(e.target.value)} />
            <span className="hint">Token faqat serverda (faqat gateway o'qiy oladigan faylda) saqlanadi va brauzerga hech qachon qaytarilmaydi.</span>
          </div>
          <button className="btn btn-primary" disabled={busy || !token.trim()} onClick={saveToken}><KeyRound size={18} />{busy ? 'Tekshirilmoqda…' : 'Saqlash'}</button>
        </div>
      </Card>

      {b?.configured && (
        <Card title="Bildirishnomalar" pad>
          {NOTIFY.map(([k, t, sub]) => (
            <div key={k} className="setting-row">
              <span className="grow" style={{ flex: '1 1 260px' }}><b style={{ display: 'block', fontSize: 16 }}>{t}</b><span className="muted">{sub}</span></span>
              <button className="switch" role="switch" aria-checked={b.notify[k]} aria-label={t} disabled={busy} onClick={() => toggle({ notify: { [k]: !b.notify[k] } })} />
            </div>
          ))}
        </Card>
      )}

      {b?.configured && (
        <Card title="Server bilan aloqa uzilsa" icon={Unplug} pad>
          <div className="setting-row" style={{ borderTop: 0, paddingTop: 0 }}>
            <span className="grow" style={{ flex: '1 1 300px' }}>
              <b style={{ display: 'block', fontSize: 16 }}>Uzilish ogohlantirishi</b>
              <span className="muted">O'chgan server o'zi xabar bera olmaydi — shuning uchun Cloudflare'dagi kichik kuzatuvchi (Worker) har daqiqada panelni
                tashqaridan tekshiradi. 2 daqiqa javob bo'lmasa super adminlarga <b>«🔴 aloqa uzildi»</b>, qaytganda <b>«🟢 tiklandi»</b> va uzilish davomiyligini yuboradi.</span>
            </span>
            <button className="switch" role="switch" aria-checked={!!w?.enabled} aria-label="Uzilish ogohlantirishi" disabled={busy || !w?.configured}
              onClick={() => run(() => post('/api/admin/bot/watch', { enabled: !w?.enabled }), w?.enabled ? "Uzilish ogohlantirishi o'chirildi" : 'Kuzatuvchi ishga tushdi — har daqiqada tekshiradi')} />
          </div>
          {!w ? <Skel h={18} w={260} /> : !w.configured ? (
            <div className="notice notice-warn">Avval <b>Domenlar</b> sahifasida Cloudflare'ni ulang va panel domenini qo'shing — kuzatuvchi shu domen orqali tekshiradi.</div>
          ) : w.enabled ? (
            <div className="hint" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <span className="grow">Tekshiriladi: <span className="mono">{w.url}</span> · {w.chats} ta admin chatiga yuboriladi</span>
              <button className="btn btn-sm" disabled={busy} onClick={() => run(() => post('/api/admin/bot/watch', { enabled: true }), 'Yangilandi')}><RefreshCw size={15} />Yangilash</button>
            </div>
          ) : (
            <span className="hint">Kerak: Cloudflare tokenida <b>Account · Workers Scripts · Edit</b> va <b>Account · Workers KV Storage · Edit</b> ruxsatlari (bepul reja yetarli).
              {w.target && <> Tekshiriladigan manzil: <span className="mono">{w.target}</span></>}</span>
          )}
        </Card>
      )}

      <OutageCard />

      {b?.configured && (
        <Card title="Xavfli amallar" pad>
          <div className="setting-row" style={{ borderTop: 0 }}>
            <span className="grow"><b style={{ display: 'block' }}>Botni o'chirish</b><span className="muted">Token o'chiriladi, bot javob bermay qo'yadi. Ulangan foydalanuvchilar saqlanadi — yangi bot ulansa qayta /start bosishlari kifoya.</span></span>
            <button className="btn btn-danger" disabled={busy} onClick={() => { if (confirm("Bot tokeni o'chirilsinmi?")) run(() => post('/api/admin/bot/delete'), "Bot o'chirildi"); }}><Trash2 size={18} />O'chirish</button>
          </div>
        </Card>
      )}
    </>
  );
}
