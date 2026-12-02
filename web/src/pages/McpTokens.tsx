import { useState } from 'react';
import { Bot, Check, Copy, KeyRound, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { post } from '../api';
import { ago, stamp, useData } from '../data';
import { Modal } from '../ui';

interface Token { id: number; name: string; hint: string; scope: string; created_at: number; expires_at: number; last_used: number | null; last_ip: string | null }
interface Tokens { tokens: Token[]; scopes: string[]; days: number[]; url: string }

const SCOPE: Record<string, [string, string]> = {
  read: ["O'qish", "Servislar, holat, loglar, deploy loglari, kod fayllari. Hech narsani o'zgartirmaydi."],
  deploy: ['Deploy', "O'qish + deploy, qayta ishga tushirish, to'xtatish, orqaga qaytarish."],
  write: ["To'liq", "Deploy + kod fayllarini yozish va o'zgaruvchilarni o'rnatish (qiymatlarni o'qib bo'lmaydi)."],
};
const ERR: Record<string, string> = { too_many: "Ko'pi bilan 5 ta token. Keraksizini o'chiring.", name: 'Nom yozing', scope: "Ruxsat turini tanlang" };

function CopyLine({ text, label }: { text: string; label: string }) {
  const [ok, setOk] = useState(false);
  return (
    <div className="mcp-copy">
      <code className="mono">{text}</code>
      <button type="button" className="btn btn-sm tb-ico" aria-label={label} title={label}
        onClick={() => { navigator.clipboard?.writeText(text).then(() => { setOk(true); window.setTimeout(() => setOk(false), 1500); }).catch(() => undefined); }}>
        {ok ? <Check size={14} /> : <Copy size={14} />}
      </button>
    </div>
  );
}

function NewToken({ d, onClose, onMade }: { d: Tokens; onClose: () => void; onMade: () => void }) {
  const [name, setName] = useState('Claude Code');
  const [scope, setScope] = useState('read');
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [made, setMade] = useState<{ token: string; url: string } | null>(null);
  async function create() {
    setBusy(true); setErr(null);
    try { setMade(await post<{ token: string; url: string }>('/api/me/mcp-tokens', { name: name.trim(), scope, days })); onMade(); }
    catch (x) { const m = x instanceof Error ? x.message : String(x); setErr(ERR[m] || m); }
    finally { setBusy(false); }
  }
  if (made) {
    const cmd = `claude mcp add --transport http itc-host ${made.url} --header "Authorization: Bearer ${made.token}"`;
    return (
      <Modal title="Token tayyor" onClose={onClose}>
        <div className="notice notice-warn" role="status">Token faqat hozir ko'rinadi — nusxa oling. Serverda uning faqat xeshi saqlanadi.</div>
        <span className="hint">Terminalda Claude Code'ga ulang:</span>
        <CopyLine text={cmd} label="Buyruqdan nusxa olish" />
        <span className="hint">Yoki faqat token:</span>
        <CopyLine text={made.token} label="Tokendan nusxa olish" />
        <span className="hint">Keyin Claude Code'da: <span className="mono">«itc-host servislarimni ko'rsat»</span>, <span className="mono">«my-shop logini tekshir va xatoni tuzat»</span>.</span>
        <button className="btn btn-primary" style={{ alignSelf: 'flex-end' }} onClick={onClose}>Tayyor</button>
      </Modal>
    );
  }
  return (
    <Modal title="Yangi MCP token" onClose={onClose}>
      <label className="ac-fld">Nomi<input className="ac-inp" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Masalan: Noutbuk" /></label>
      <div className="ac-fld">Ruxsat
        <div className="mcp-scopes" role="radiogroup" aria-label="Ruxsat">
          {d.scopes.map((s) => (
            <button key={s} type="button" role="radio" aria-checked={scope === s} className={`mcp-scope${scope === s ? ' on' : ''}`} onClick={() => setScope(s)}>
              <b>{SCOPE[s]?.[0] || s}</b><span>{SCOPE[s]?.[1]}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="ac-fld">Muddati
        <div className="chips">{d.days.map((n) => <button key={n} type="button" aria-pressed={days === n} onClick={() => setDays(n)}>{n} kun</button>)}</div>
      </div>
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
      <button className="btn btn-primary" style={{ alignSelf: 'flex-end' }} disabled={busy || !name.trim()} onClick={create}><KeyRound size={15} />{busy ? 'Yaratilmoqda…' : 'Token yaratish'}</button>
    </Modal>
  );
}

/** Claude Code (MCP): personal tokens that let an AI client manage the person's own services. */
export default function McpTokens() {
  const t = useData<Tokens>('/api/me/mcp-tokens');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const d = t.data;
  async function revoke(x: Token) {
    if (!confirm(`«${x.name}» tokeni o'chirilsinmi? U bilan ulangan Claude Code darhol uziladi.`)) return;
    setBusy(x.id);
    try { await post(`/api/me/mcp-tokens/${x.id}/revoke`); } finally { setBusy(null); t.reload(); }
  }
  return (
    <section id="ac-mcp" className="card ac-card" aria-label="Claude Code (MCP)">
      <div className="ac-row">
        <div><h2>Claude Code (MCP)</h2><p>Claude Code'ni panelga ulang: servislaringizni ko'radi, loglarni o'qiydi, deploy qiladi va xatolarni tuzatadi.</p></div>
        <button className="btn btn-primary" disabled={!d} onClick={() => setOpen(true)}><Plus size={15} />Token</button>
      </div>
      <div className="mcp-safe">
        <ShieldCheck size={16} />
        <span>Token faqat <b>sizning</b> va sizga qo'shilgan servislarga ishlaydi. O'zgaruvchi qiymatlari hech qachon berilmaydi — loglarda <span className="mono">••••••</span>. Har bir amal jurnalga yoziladi; tokenni istalgan payt o'chirasiz.</span>
      </div>
      <div className="ac-box">
        {!d ? <div className="ac-item"><span className="ac-item-s">Yuklanmoqda…</span></div>
          : d.tokens.length === 0 ? <div className="ac-item"><Bot size={20} /><span className="ac-item-s">Hali token yo'q. «Token» tugmasini bosing va chiqqan buyruqni terminalga qo'ying.</span></div>
          : d.tokens.map((x) => (
            <div key={x.id} className="ac-item">
              <KeyRound size={20} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="ac-item-t">{x.name} <span className="lp-pill lp-ok" style={{ marginLeft: 6, height: 20 }}>{SCOPE[x.scope]?.[0] || x.scope}</span></div>
                <div className="ac-item-s">…{x.hint} · {x.last_used ? <>ishlatilgan {ago(x.last_used)}{x.last_ip ? ` · ${x.last_ip}` : ''}</> : 'hali ishlatilmagan'} · <span title={stamp(x.expires_at)}>{new Date(x.expires_at * 1000).toISOString().slice(0, 10)} gacha</span></div>
              </div>
              <button className="btn btn-danger-ghost" disabled={busy === x.id} onClick={() => revoke(x)} aria-label={`${x.name} tokenini o'chirish`}><Trash2 size={15} /></button>
            </div>
          ))}
      </div>
      {open && d && <NewToken d={d} onClose={() => setOpen(false)} onMade={t.reload} />}
    </section>
  );
}
