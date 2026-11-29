import { useEffect, useMemo, useState } from 'react';
import { ClipboardPaste, Eye, EyeOff, Plus, Rocket, Save, Trash2, Undo2 } from 'lucide-react';
import { post, type EnvKey } from '../api';
import { Card, Empty, Modal } from '../ui';

interface Row { id: number; key: string; value: string; loaded: boolean; changed: boolean; length: number; orig: string | null }
const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
let seq = 0;

/** Vercel-style env editor: values stay hidden until revealed; unchanged secrets are kept by key. */
export default function EnvEditor({ app, keys, canEdit, onSaved, onRedeploy }: {
  app: string; keys: EnvKey[]; canEdit: boolean; onSaved: () => void; onRedeploy: () => void;
}) {
  const fromKeys = (ks: EnvKey[]): Row[] => ks.map((k) => ({ id: ++seq, key: k.key, value: '', loaded: false, changed: false, length: k.length, orig: k.key }));
  const [rows, setRows] = useState<Row[]>(() => fromKeys(keys));
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; redeploy?: boolean } | null>(null);
  const [paste, setPaste] = useState<string | null>(null);
  const keySig = keys.map((k) => k.key).join(',');
  const dirty = useMemo(() => rows.some((r) => r.changed || !r.orig) || rows.length !== keys.length, [rows, keys.length]);
  useEffect(() => { if (!dirty) setRows(fromKeys(keys)); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [keySig]);

  const dupes = new Set(rows.map((r) => r.key.trim()).filter((k, i, a) => a.indexOf(k) !== i));
  const invalid = rows.some((r) => !KEY_RE.test(r.key.trim()) || r.key.trim().toUpperCase() === 'PORT' || r.value.includes('\n')) || dupes.size > 0;

  async function reveal() {
    if (shown) { setShown(false); return; }
    setBusy(true);
    try {
      const r = await post<{ env: { key: string; value: string }[] }>(`/api/v1/apps/${app}/env/reveal`);
      const vals = new Map(r.env.map((e) => [e.key, e.value]));
      setRows((rs) => rs.map((x) => (x.orig && !x.changed && vals.has(x.orig) ? { ...x, value: vals.get(x.orig)!, loaded: true } : x)));
      setShown(true);
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); }
  }
  const edit = (id: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch, changed: true } : r)));

  function applyPaste(text: string) {
    const add: Row[] = [];
    const next = [...rows];
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const m = line.replace(/^export\s+/, '').match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m) continue;
      let v = m[2];
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      const at = next.findIndex((r) => r.key === m[1]);
      if (at >= 0) next[at] = { ...next[at], value: v, loaded: true, changed: true };
      else add.push({ id: ++seq, key: m[1], value: v, loaded: true, changed: true, length: v.length, orig: null });
    }
    setRows([...next, ...add]);
    setShown(true);
    setPaste(null);
  }

  async function save() {
    setBusy(true); setMsg(null);
    const env: Record<string, string> = {};
    const keep: string[] = [];
    for (const r of rows) {
      const k = r.key.trim();
      if (r.changed || !r.orig || k !== r.orig) {
        if (!r.loaded && r.orig && k !== r.orig) { setMsg({ ok: false, text: `${r.orig} nomini o'zgartirish uchun avval qiymatlarni ko'rsating` }); setBusy(false); return; }
        env[k] = r.value;
      } else keep.push(k);
    }
    try {
      await post(`/api/v1/apps/${app}/env`, { env, keep });
      setMsg({ ok: true, text: "Saqlandi. O'zgarishlar keyingi deploydan kuchga kiradi.", redeploy: true });
      setShown(false);
      onSaved();
      setRows((rs) => rs.map((r) => ({ ...r, key: r.key.trim(), orig: r.key.trim(), changed: false, loaded: false, value: '', length: r.value.length || r.length })));
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); }
  }

  return (
    <Card title="Muhit o'zgaruvchilari (.env)" pad action={
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {rows.some((r) => r.orig) && canEdit && <button className="btn btn-sm" disabled={busy} onClick={reveal}>{shown ? <><EyeOff size={15} />Yashirish</> : <><Eye size={15} />Qiymatlarni ko'rsatish</>}</button>}
        {canEdit && <button className="btn btn-sm" onClick={() => setPaste('')}><ClipboardPaste size={15} />.env joylash</button>}
      </div>}>
      <p className="hint" style={{ marginTop: 0 }}>Qiymatlar serverda shifrlangan faylda (0600) saqlanadi; har bir ko'rish jurnalga yoziladi. <span className="mono">PORT</span> avtomatik beriladi.</p>
      {rows.length === 0 && <Empty title="O'zgaruvchi yo'q"><span>Masalan: <span className="mono">DATABASE_URL</span>, <span className="mono">SECRET_KEY</span>, <span className="mono">BOT_TOKEN</span></span></Empty>}
      {rows.map((r) => {
        const kOk = KEY_RE.test(r.key.trim()) && r.key.trim().toUpperCase() !== 'PORT' && !dupes.has(r.key.trim());
        return (
          <div key={r.id} className="setting-row env-row">
            <input className="input mono" style={{ flex: '1 1 200px', borderColor: r.key && !kOk ? 'var(--bad)' : undefined }} aria-label="Kalit" placeholder="KALIT_NOMI"
              value={r.key} disabled={!canEdit} onChange={(e) => edit(r.id, { key: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_') })} />
            <input className="input mono" style={{ flex: '2 1 260px' }} aria-label={`${r.key} qiymati`}
              type={shown || !r.orig || r.changed ? 'text' : 'password'} autoComplete="off" disabled={!canEdit}
              placeholder={r.orig && !r.loaded && !r.changed ? '•'.repeat(Math.min(r.length || 8, 24)) : 'qiymat'}
              value={r.loaded || r.changed || !r.orig ? r.value : ''} onChange={(e) => edit(r.id, { value: e.target.value, loaded: true })} />
            {canEdit && <button className="btn btn-danger" aria-label={`${r.key} ni o'chirish`} onClick={() => setRows(rows.filter((x) => x.id !== r.id))}><Trash2 size={18} /></button>}
          </div>
        );
      })}
      {canEdit && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 14 }}>
          <button className="btn" onClick={() => setRows([...rows, { id: ++seq, key: '', value: '', loaded: true, changed: true, length: 0, orig: null }])}><Plus size={18} />Qo'shish</button>
          {dirty && <button className="btn" onClick={() => { setRows(fromKeys(keys)); setShown(false); }}><Undo2 size={18} />Bekor qilish</button>}
          <span className="grow" />
          <button className="btn btn-primary" disabled={busy || !dirty || invalid} onClick={save}><Save size={18} />Saqlash</button>
        </div>
      )}
      {invalid && rows.length > 0 && <div className="hint" style={{ marginTop: 8 }}>Kalit: lotin harfi yoki _ bilan boshlansin, faqat A–Z 0–9 _; takrorlanmasin; PORT band.</div>}
      {msg && (
        <div className={`notice ${msg.ok ? 'notice-ok' : 'notice-bad'}`} style={{ marginTop: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="grow">{msg.text}</span>
          {msg.redeploy && <button className="btn btn-sm btn-primary" onClick={() => { setMsg(null); onRedeploy(); }}><Rocket size={15} />Hozir qayta deploy</button>}
        </div>
      )}
      {paste !== null && (
        <Modal title=".env faylni joylash" onClose={() => setPaste(null)} footer={<>
          <button className="btn" onClick={() => setPaste(null)}>Bekor qilish</button>
          <button className="btn btn-primary" disabled={!paste.trim()} onClick={() => applyPaste(paste)}><ClipboardPaste size={17} />Qo'shish</button>
        </>}>
          <textarea className="input mono" style={{ height: 220, padding: 12, resize: 'vertical' }} autoFocus placeholder={'DATABASE_URL=postgres://...\nSECRET_KEY=...'}
            value={paste} onChange={(e) => setPaste(e.target.value)} />
          <span className="hint">KALIT=qiymat qatorlari; # izohlar va bo'sh qatorlar o'tkazib yuboriladi. Mavjud kalitlar yangilanadi.</span>
        </Modal>
      )}
    </Card>
  );
}
