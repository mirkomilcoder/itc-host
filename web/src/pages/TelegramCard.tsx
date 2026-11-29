import { useEffect, useState } from 'react';
import { ExternalLink, Link2, Send, Unlink } from 'lucide-react';
import { post } from '../api';
import { ago, useData } from '../data';
import { Card, Skel } from '../ui';

interface TgState { linked: { username: string; linked_at: number } | null; bot: { ready: boolean; username: string } }

/** Profile: link this panel account to the user's own Telegram (one-time link), unlink, relink. */
export default function TelegramCard() {
  const tg = useData<TgState>('/api/me/telegram', undefined, 0);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const d = tg.data;

  // while a link is open, watch for the /start to land
  useEffect(() => {
    if (!url || d?.linked) return;
    const t = setInterval(tg.reload, 3000);
    const stop = setTimeout(() => setUrl(null), 15 * 60 * 1000);
    return () => { clearInterval(t); clearTimeout(stop); };
  }, [url, d?.linked, tg.reload]);
  useEffect(() => { if (d?.linked) setUrl(null); }, [d?.linked]);

  async function link() {
    setBusy(true); setErr('');
    try {
      const r = await post<{ url: string }>('/api/me/telegram/link');
      setUrl(r.url);
      window.open(r.url, '_blank', 'noopener,noreferrer');
    } catch (e) {
      setErr((e instanceof Error ? e.message : String(e)) === 'bot_not_configured' ? "Bot hali sozlanmagan — super admin Telegram bot bo'limida tokenni kiritishi kerak" : String(e));
    } finally { setBusy(false); }
  }
  async function unlink() {
    if (!confirm("Telegram paneldan uzilsinmi? Xabarlar kelmay qoladi.")) return;
    setBusy(true);
    try { await post('/api/me/telegram/unlink'); tg.reload(); } finally { setBusy(false); }
  }

  return (
    <Card title="Telegram" icon={Send} pad>
      {!d ? <Skel h={64} /> : (
        <div className="tg-card">
          <span className="tg-logo"><Send size={26} /></span>
          <div style={{ flex: '1 1 240px', minWidth: 0 }}>
            {d.linked ? <>
              <b style={{ fontSize: 17 }}>Ulangan{d.linked.username ? `: @${d.linked.username}` : ''}</b>
              <div className="muted">{ago(d.linked.linked_at)} ulangan · loyihalar, xatolar va server ogohlantirishlari shu yerga keladi</div>
            </> : <>
              <b style={{ fontSize: 17 }}>Telegramni ulang</b>
              <div className="muted">Bot sizni ismingiz bilan kutib oladi, loyihalaringiz, grafik va xabarlarni yuboradi. Istalgan payt uzishingiz mumkin.</div>
            </>}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            {d.linked ? <>
              <button className="btn" disabled={busy} onClick={link}><Link2 size={18} />Qayta ulash</button>
              <button className="btn btn-danger" disabled={busy} onClick={unlink}><Unlink size={18} />Uzish</button>
            </> : <button className="btn btn-primary" disabled={busy || !d.bot.ready} onClick={link}><Link2 size={18} />Telegramni ulash</button>}
          </div>
        </div>
      )}
      {d && !d.bot.ready && !d.linked && <div className="hint" style={{ marginTop: 12 }}>Bot hali sozlanmagan — super admin <b>Telegram bot</b> bo'limida tokenni kiritadi.</div>}
      {url && !d?.linked && (
        <div className="notice notice-ok" style={{ marginTop: 14, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="grow">Telegram ochildi — u yerda <b>START</b> tugmasini bosing. Havola 15 daqiqa amal qiladi va faqat bir marta ishlaydi.</span>
          <a className="btn btn-sm" href={url} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} />Telegramni ochish</a>
        </div>
      )}
      {err && <div className="notice notice-bad" role="alert" style={{ marginTop: 14 }}>{err}</div>}
    </Card>
  );
}
