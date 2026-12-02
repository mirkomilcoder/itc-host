import { useState } from 'react';
import { CloudOff, Eye } from 'lucide-react';
import { post } from '../api';
import { useData } from '../data';
import { Card, Modal, Skel } from '../ui';

interface Outage { enabled: boolean; configured: boolean; hosts: string[]; routes?: number; title: string; text: string; html: string; skipped?: string[] }

/** The page every project shows while the server has no internet (a Cloudflare Worker in front of them). */
export default function OutageCard() {
  const o = useData<Outage>('/api/v1/tunnel/outage', undefined, 60000);
  const d = o.data;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [preview, setPreview] = useState(false);

  async function set(enabled: boolean) {
    setBusy(true); setMsg(null);
    try {
      const r = await post<Outage>('/api/v1/tunnel/outage', { enabled });
      const skip = r.skipped?.length ? ` (${r.skipped.length} ta manzilda sizning boshqa Worker'ingiz turibdi — tegilmadi)` : '';
      setMsg({ ok: true, text: enabled ? `Yoqildi: ${r.routes ?? 0} ta loyiha manzili himoyalandi${skip}` : "O'chirildi — Cloudflare'ning odatiy xato sahifasi qaytdi" });
      o.reload();
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(false); }
  }

  return (
    <Card title="Server internetsiz qolsa" icon={CloudOff} pad>
      <div className="setting-row" style={{ borderTop: 0, paddingTop: 0 }}>
        <span className="grow" style={{ flex: '1 1 300px' }}>
          <b style={{ display: 'block', fontSize: 16 }}>Uzilish sahifasi</b>
          <span className="muted">Server internetsiz qolsa yoki o'chsa, barcha loyihalar (saytlar, API va webhook botlar) Cloudflare'ning «Error 1033» o'rniga
            <b> «{d?.title || 'Vaqtinchalik server muammosi'}»</b> sahifasini ko'rsatadi: muammo loyihada emas, hostingda ekani aytiladi.
            Server ishlab turganda hech narsa o'zgarmaydi — loyihaning o'z xatolari yashirilmaydi.</span>
        </span>
        <button className="switch" role="switch" aria-checked={!!d?.enabled} aria-label="Uzilish sahifasi" disabled={busy || !d?.configured} onClick={() => set(!d?.enabled)} />
      </div>
      {!d ? <Skel h={18} w={260} /> : !d.configured ? (
        <div className="notice notice-warn">Avval <b>Domenlar</b> sahifasida Cloudflare'ni ulang.</div>
      ) : (
        <div className="hint" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <span className="grow">
            {d.enabled ? <>Faol · {d.routes ?? d.hosts.length} ta loyiha manzili. Yangi loyihalar o'zi qo'shiladi.</>
              : <>{d.hosts.length} ta loyiha manzili himoyalanadi. Tokenda <b>Zone · Workers Routes · Edit</b> va <b>Account · Workers Scripts · Edit</b> kerak.</>}
            {' '}API va webhook'larga JSON (503) qaytadi — Telegram xabarlarni keyin qayta yuboradi.
          </span>
          <button className="btn btn-sm" onClick={() => setPreview(true)}><Eye size={15} />Ko'rinishi</button>
          {d.enabled && <button className="btn btn-sm" disabled={busy} onClick={() => set(true)}>Qayta sinxronlash</button>}
        </div>
      )}
      {msg && <div className={`notice ${msg.ok ? 'notice-ok' : 'notice-bad'}`} role="status" style={{ marginTop: 12 }}>{msg.text}</div>}
      {preview && d && (
        <Modal title="Uzilish sahifasi — ko'rinishi" onClose={() => setPreview(false)}>
          <iframe title="Uzilish sahifasi" srcDoc={d.html} sandbox="" style={{ width: '100%', height: 460, border: '1px solid var(--line)', borderRadius: 12, background: '#0b0b10' }} />
        </Modal>
      )}
    </Card>
  );
}
