/** The server's own shell. Asks the server (Linux) password on every open; the ticket works once. */
import { useState } from 'react';
import { ApiError, post } from '../../api';
import { TerminalView } from '../../pages/Terminal';
import { Ic } from '../kit';
import { Head, Pill } from './ui';

export default function Terminal() {
  const [ticket, setTicket] = useState<string | null>(null);
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function unlock(e: React.FormEvent) {
    e.preventDefault();
    if (!pw || busy) return;
    setBusy(true); setErr('');
    try { const r = await post<{ ticket: string }>('/api/terminal/unlock', { password: pw }); setTicket(r.ticket); }
    catch (x) { setErr(x instanceof ApiError && x.status === 429 ? "Juda ko'p noto'g'ri urinish. 15 daqiqadan keyin qayta urinib ko'ring." : x instanceof ApiError && x.message === 'password' ? "Parol noto'g'ri." : x instanceof Error ? x.message : 'Xato'); }
    finally { setPw(''); setBusy(false); }
  }
  return (
    <div className="wrap" style={{ maxWidth: 1600 }}>
      <Head title="Terminal" sub="Serverdagi foydalanuvchingiz nomidan haqiqiy Linux shell. sudo alohida parol so'raydi.">
        {ticket && <button className="btn" onClick={() => setTicket(null)}><Ic n="lock" s={15} /> Yopish</button>}
      </Head>
      <div className="notice warn"><Ic n="alert" s={16} /><span>Ehtiyot bo'ling: tailscaled, ssh va ufw sozlamalarini o'zgartirish serverga kirish yo'lini yopishi mumkin. 30 daqiqa harakatsiz qolsa sessiya yopiladi.</span></div>
      {!ticket ? (
        <form className="apanel alock" onSubmit={unlock}>
          <span className="row" style={{ gap: 10 }}><Ic n="lock" s={20} /><b style={{ fontSize: 17 }}>Server paroli</b><span className="sp" /><Pill tone="ac">Har safar</Pill></span>
          <span className="mut sm">Terminal har ochilganda serverdagi Linux foydalanuvchingiz paroli so'raladi. Parol tekshiriladi va hech qayerda saqlanmaydi. Har bir urinish jurnalga yoziladi.</span>
          <input className="inp" type="password" autoComplete="current-password" autoFocus aria-label="Server paroli" maxLength={512} value={pw} onChange={(e) => setPw(e.target.value)} />
          {err && <span role="alert" style={{ color: 'var(--err)', fontSize: 13.5 }}>{err}</span>}
          <button className="btn pri" disabled={!pw || busy}>{busy ? 'Tekshirilmoqda…' : 'Terminalni ochish'}</button>
        </form>
      ) : (
        <div className="aterm"><TerminalView path={`/api/terminal?ticket=${encodeURIComponent(ticket)}`} /></div>
      )}
    </div>
  );
}
