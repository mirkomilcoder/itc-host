import { useEffect, useState } from 'react';
import { Check, ClipboardPaste, Eye, EyeOff, KeyRound, Lock, Pencil, Plus, Rocket, Search, ShieldCheck, Trash2, Undo2, X } from 'lucide-react';
import { post, type EnvKey } from '../../api';
import { Empty, Modal } from '../../ui';
import type { ProjectCtx } from '../Project';
import { Block, Confirm } from './parts';

type RowState = 'clean' | 'new' | 'changed' | 'deleted';
interface Row { id: number; key: string; value: string; loaded: boolean; orig: string | null; length: number; state: RowState }
const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
let seq = 0;
const fromKeys = (ks: EnvKey[]): Row[] => ks.map((k) => ({ id: ++seq, key: k.key, value: '', loaded: false, orig: k.key, length: k.length, state: 'clean' }));
const cleanKey = (s: string) => s.toUpperCase().replace(/[^A-Z0-9_]/g, '_');

function keyError(key: string, rows: Row[], id: number): string | null {
  const k = key.trim();
  if (!k) return 'Kalit kerak';
  if (!KEY_RE.test(k)) return 'Harf yoki _ bilan boshlansin; faqat A–Z, 0–9, _';
  if (k === 'PORT') return 'PORT avtomatik beriladi';
  if (rows.some((r) => r.id !== id && r.state !== 'deleted' && r.key === k)) return 'Bu kalit allaqachon bor';
  return null;
}

/** The owner's switch: may the panel's admins see these variables (and open the service shell)? */
type Access = { allow: boolean; members: boolean };

/** The owner decides who besides them sees the variables (and the shell, scheduled output, .env files,
 *  database passwords that could show them). Both off by default. */
function AdminAccess({ c }: { c: ProjectCtx }) {
  const ea = c.app.env_admin;
  const [acc, setAcc] = useState<Access>({ allow: !!ea?.allow, members: !!ea?.members });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!ea?.can_set) return null;
  async function flip(key: keyof Access) {
    setBusy(true); setErr(null);
    try { const r = await post<Access>(`/api/apps/${c.name}/env-access`, { [key]: !acc[key] }); setAcc({ allow: !!r.allow, members: !!r.members }); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  const row = (key: keyof Access, title: string, on: string, off: string) => (
    <div className="env-acc-row">
      <span className={`env-acc-ico${acc[key] ? ' on' : ''}`}>{acc[key] ? <ShieldCheck size={18} /> : <Lock size={18} />}</span>
      <span className="grow">
        <b>{title}</b>
        <small>{acc[key] ? on : off}</small>
      </span>
      <button className="switch" role="switch" aria-checked={acc[key]} aria-label={title} disabled={busy} onClick={() => flip(key)} />
    </div>
  );
  return (
    <section className="pblock env-acc" aria-label="Kim ko'ra oladi">
      {row('allow', 'Adminga ruxsat',
        "Yoqilgan: panel adminlari o'zgaruvchilaringizni ko'ra oladi (har bir ko'rish jurnalga yoziladi).",
        "O'chiq: adminlar o'zgaruvchilaringizni umuman ko'rmaydi — na kalitlar, na qiymatlar, na loglardagi qiymatlar.")}
      {row('members', 'Hamkorlarga ruxsat',
        "Yoqilgan: loyihaga qo'shilgan dasturchilar ham o'zgaruvchilarni ko'radi.",
        "O'chiq: hamkorlar ham ko'rmaydi. Faqat siz — loyiha egasi.")}
      <p className="env-acc-note">O'chiq bo'lsa ularga konsol, rejali ish natijalari, <span className="mono">.env</span> fayllar, kod tahriri, SQLite so'rovi va baza paroli ham yopiq; loglarda qiymatlar •••••• bo'lib ko'rinadi.</p>
      {err && <div className="notice notice-bad" role="alert" style={{ margin: '0 16px 14px' }}>{err}</div>}
    </section>
  );
}

/**
 * Variables: values stay hidden until revealed (each reveal is written to the audit log);
 * changes are staged locally and applied in one save, like a pending deploy.
 */
export default function Variables({ c }: { c: ProjectCtx }) {
  if (c.app.env_admin?.hidden) {
    return (
      <div className="empty env-private">
        <Lock size={22} />
        <b>Loyiha egasi o'zgaruvchilarni yashirgan</b>
        <span>Faqat loyiha egasi ko'radi. Egasi ruxsat bermaguncha kalitlar ham, qiymatlar ham, konsol, <span className="mono">.env</span> fayllar va baza paroli ham sizga yopiq.</span>
      </div>
    );
  }
  return <VariablesEditor c={c} />;
}

function VariablesEditor({ c }: { c: ProjectCtx }) {
  const keys = c.app.env;
  const [rows, setRows] = useState<Row[]>(() => fromKeys(keys));
  const [shown, setShown] = useState<Set<number>>(new Set());
  const [edit, setEdit] = useState<{ id: number | null; key: string; value: string } | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; redeploy?: boolean } | null>(null);
  const [paste, setPaste] = useState<string | null>(null);
  const [confirmSave, setConfirmSave] = useState(false);
  const pending = rows.filter((r) => r.state !== 'clean');
  const keySig = keys.map((k) => `${k.key}:${k.length}`).join(',');
  useEffect(() => { if (!pending.length && !edit) { setRows(fromKeys(keys)); setShown(new Set()); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [keySig]);

  const ql = q.trim().toLowerCase();
  const list = rows.filter((r) => !ql || r.key.toLowerCase().includes(ql));
  const allShown = rows.length > 0 && rows.every((r) => shown.has(r.id));

  /** Fetch every value once (the API has no per-key read) and merge into rows that weren't edited. */
  async function load(): Promise<Map<string, string> | null> {
    if (rows.every((r) => r.loaded || !r.orig)) return new Map();
    setBusy(true);
    try {
      const r = await post<{ env: { key: string; value: string }[] }>(`/api/v1/apps/${c.name}/env/reveal`);
      const vals = new Map(r.env.map((e) => [e.key, e.value]));
      setRows((rs) => rs.map((x) => (x.orig && !x.loaded && vals.has(x.orig) ? { ...x, value: vals.get(x.orig)!, loaded: true } : x)));
      return vals;
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); return null; } finally { setBusy(false); }
  }
  async function toggleRow(r: Row) {
    if (shown.has(r.id)) { setShown((s) => { const n = new Set(s); n.delete(r.id); return n; }); return; }
    if (!r.loaded && r.orig && !(await load())) return;
    setShown((s) => new Set(s).add(r.id));
  }
  async function toggleAll() {
    if (allShown) { setShown(new Set()); return; }
    if (!(await load())) return;
    setShown(new Set(rows.map((r) => r.id)));
  }
  async function startEdit(r: Row) {
    let value = r.value;
    if (!r.loaded && r.orig) {
      const vals = await load();
      if (!vals) return;
      value = vals.get(r.orig) ?? '';
    }
    setEdit({ id: r.id, key: r.key, value });
  }
  function commitEdit() {
    if (!edit) return;
    const key = edit.key.trim();
    if (edit.id === null) {
      setRows((rs) => [...rs, { id: ++seq, key, value: edit.value, loaded: true, orig: null, length: edit.value.length, state: 'new' }]);
    } else {
      setRows((rs) => rs.map((r) => (r.id !== edit.id ? r : { ...r, key, value: edit.value, loaded: true, length: edit.value.length, state: r.orig ? 'changed' : 'new' })));
    }
    setEdit(null);
  }
  const editErr = edit ? keyError(edit.key, rows, edit.id ?? -1) || (/[\r\n]/.test(edit.value) ? 'Qiymat bir qatorda bo\'lsin' : edit.value.length > 8192 ? 'Qiymat juda uzun (8192 belgigacha)' : null) : null;

  function remove(r: Row) {
    if (!r.orig) setRows((rs) => rs.filter((x) => x.id !== r.id));
    else setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, state: 'deleted' } : x)));
  }
  // back to the saved key; a staged edit before the delete is dropped too
  const restore = (r: Row) => setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, key: x.orig!, value: '', loaded: false, state: 'clean' } : x)));
  const discard = () => { setRows(fromKeys(keys)); setShown(new Set()); setEdit(null); };

  function applyPaste(text: string) {
    const next = [...rows];
    let n = 0;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const m = line.replace(/^export\s+/, '').match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m || m[1] === 'PORT') continue;
      let v = m[2];
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      const at = next.findIndex((r) => r.key === m[1] && r.state !== 'deleted');
      if (at >= 0) next[at] = { ...next[at], value: v, loaded: true, length: v.length, state: next[at].orig ? 'changed' : 'new' };
      else next.push({ id: ++seq, key: m[1], value: v, loaded: true, orig: null, length: v.length, state: 'new' });
      n++;
    }
    setRows(next);
    setPaste(null);
    setMsg({ ok: true, text: `${n} ta o'zgaruvchi qo'shildi yoki yangilandi — saqlashni unutmang.` });
  }

  async function save() {
    const env: Record<string, string> = {};
    const keep: string[] = [];
    for (const r of rows) {
      if (r.state === 'deleted') continue;
      if (r.state === 'clean') keep.push(r.key);
      else env[r.key] = r.value;
    }
    setBusy(true); setMsg(null);
    try {
      await post(`/api/v1/apps/${c.name}/env`, { env, keep });
      setRows((rs) => rs.filter((r) => r.state !== 'deleted').map((r) => ({ ...r, orig: r.key, loaded: false, value: '', state: 'clean' })));
      setShown(new Set());
      setMsg({ ok: true, text: "Saqlandi. O'zgarishlar keyingi deploydan kuchga kiradi.", redeploy: c.canDeploy });
      c.reload();
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); }
  }
  const deleted = pending.filter((r) => r.state === 'deleted');

  const editor = (id: number | null) => edit && edit.id === id && (
    <form className="var-edit" onSubmit={(e) => { e.preventDefault(); if (!editErr) commitEdit(); }}>
      <input className="input mono" aria-label="Kalit" placeholder="KALIT_NOMI" autoFocus={id === null} value={edit.key}
        onChange={(e) => setEdit({ ...edit, key: cleanKey(e.target.value) })} spellCheck={false} />
      <input className="input mono" aria-label="Qiymat" placeholder="qiymat" autoFocus={id !== null} value={edit.value}
        onChange={(e) => setEdit({ ...edit, value: e.target.value })} autoComplete="off" spellCheck={false} />
      <div className="var-edit-actions">
        <button type="submit" className="btn btn-sm btn-primary" disabled={!!editErr}><Check size={15} />{id === null ? "Qo'shish" : 'Tayyor'}</button>
        <button type="button" className="btn btn-sm" onClick={() => setEdit(null)}><X size={15} />Bekor</button>
      </div>
      {editErr && edit.key && <span className="hint var-err">{editErr}</span>}
    </form>
  );

  return (
    <>
      <AdminAccess c={c} />
      <div className="toolbar">
        <label className="logv-search" style={{ maxWidth: 300 }}>
          <Search size={15} aria-hidden="true" /><span className="sr-only">O'zgaruvchilardan qidirish</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Kalit bo'yicha qidirish…" />
        </label>
        <span className="grow" />
        {rows.some((r) => r.orig) && <button className="btn btn-sm" disabled={busy} onClick={toggleAll}>{allShown ? <><EyeOff size={15} />Yashirish</> : <><Eye size={15} />Qiymatlarni ko'rsatish</>}</button>}
        <button className="btn btn-sm" onClick={() => setPaste('')}><ClipboardPaste size={15} />.env import</button>
        <button className="btn btn-sm btn-primary" disabled={!!edit} onClick={() => setEdit({ id: null, key: '', value: '' })}><Plus size={15} />Yangi o'zgaruvchi</button>
      </div>

      <Block title="Muhit o'zgaruvchilari" flush
        sub={<>Konteynerga <span className="mono">--env-file</span> orqali beriladi. Qiymatlar serverda 0600 faylda; har bir ko'rish faoliyat jurnaliga yoziladi. <span className="mono">PORT</span> avtomatik.</>}>
        {editor(null)}
        {rows.length === 0 && !edit ? (
          <Empty icon={KeyRound} title="O'zgaruvchi yo'q">
            <span>Masalan <span className="mono">DATABASE_URL</span>, <span className="mono">SECRET_KEY</span>, <span className="mono">BOT_TOKEN</span>. Mavjud <span className="mono">.env</span> faylni import qilishingiz mumkin.</span>
          </Empty>
        ) : list.length === 0 && rows.length > 0 ? <Empty title="Mos kalit topilmadi" /> : (
          <div className="vars">
            {list.map((r) => edit?.id === r.id ? <div key={r.id}>{editor(r.id)}</div> : (
              <div key={r.id} className={`var var-${r.state}`}>
                <span className="var-key mono">{r.key}{r.state !== 'clean' && <span className={`tag ${r.state === 'deleted' ? 'tag-bad' : 'tag-warn'}`}>{{ new: 'yangi', changed: "o'zgargan", deleted: "o'chiriladi" }[r.state]}</span>}</span>
                <span className="var-val mono">
                  {shown.has(r.id) || (r.state !== 'clean' && r.state !== 'deleted')
                    ? <span className="var-plain">{r.value || <span className="dim">(bo'sh)</span>}</span>
                    : <span className="var-mask" aria-label="yashirin qiymat">{'•'.repeat(Math.min(Math.max(r.length, 6), 24))}</span>}
                </span>
                <span className="var-actions">
                  {r.state === 'deleted' ? (
                    <button className="btn btn-ghost btn-xs" onClick={() => restore(r)}><Undo2 size={14} />Qaytarish</button>
                  ) : <>
                    {r.state === 'clean' && <button className="icon-btn sm" disabled={busy} onClick={() => toggleRow(r)} aria-label={shown.has(r.id) ? `${r.key} ni yashirish` : `${r.key} ni ko'rsatish`} title={shown.has(r.id) ? 'Yashirish' : "Ko'rsatish"}>{shown.has(r.id) ? <EyeOff size={15} /> : <Eye size={15} />}</button>}
                    <button className="icon-btn sm" disabled={busy || !!edit} onClick={() => startEdit(r)} aria-label={`${r.key} ni tahrirlash`} title="Tahrirlash"><Pencil size={15} /></button>
                    <button className="icon-btn sm danger" disabled={!!edit} onClick={() => remove(r)} aria-label={`${r.key} ni o'chirish`} title="O'chirish"><Trash2 size={15} /></button>
                  </>}
                </span>
              </div>
            ))}
          </div>
        )}
      </Block>

      {pending.length > 0 && (
        <div className="savebar" role="region" aria-label="Saqlanmagan o'zgarishlar">
          <span className="grow"><b>{pending.length} ta saqlanmagan o'zgarish</b><span className="dim"> · kuchga kirishi uchun saqlang va qayta deploy qiling</span></span>
          <button className="btn btn-sm" disabled={busy} onClick={discard}>Bekor qilish</button>
          <button className="btn btn-sm btn-primary" disabled={busy || !!edit} onClick={() => (deleted.length ? setConfirmSave(true) : save())}>{busy ? 'Saqlanmoqda…' : 'Saqlash'}</button>
        </div>
      )}

      {msg && (
        <div className={`notice ${msg.ok ? 'notice-ok' : 'notice-bad'}`} role="status" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="grow">{msg.text}</span>
          {msg.redeploy && <button className="btn btn-sm btn-primary" disabled={!!c.busy} onClick={() => { setMsg(null); c.deploy(true); }}><Rocket size={15} />Hozir qayta deploy</button>}
          <button className="btn btn-ghost btn-sm" onClick={() => setMsg(null)}>Yopish</button>
        </div>
      )}

      {confirmSave && (
        <Confirm title="O'zgaruvchilarni o'chirish" action={`Saqlash va ${deleted.length} tasini o'chirish`} danger onClose={() => setConfirmSave(false)} onConfirm={save}>
          <span>Quyidagi kalitlar butunlay o'chiriladi (qiymatini qaytarib bo'lmaydi):</span>
          <span className="mono" style={{ color: 'var(--text)' }}>{deleted.map((r) => r.orig).join(', ')}</span>
          <span>Ilova ularsiz keyingi deploydan ishlaydi.</span>
        </Confirm>
      )}

      {paste !== null && (
        <Modal title=".env import" onClose={() => setPaste(null)} footer={<>
          <button className="btn" onClick={() => setPaste(null)}>Bekor qilish</button>
          <button className="btn btn-primary" disabled={!paste.trim()} onClick={() => applyPaste(paste)}><ClipboardPaste size={17} />Import</button>
        </>}>
          <textarea className="input mono" style={{ height: 220, padding: 12, resize: 'vertical' }} autoFocus placeholder={'DATABASE_URL=postgres://...\nSECRET_KEY=...'}
            value={paste} onChange={(e) => setPaste(e.target.value)} spellCheck={false} />
          <span className="hint">KALIT=qiymat qatorlari; <span className="mono">#</span> izohlar, bo'sh qatorlar va PORT o'tkazib yuboriladi. Mavjud kalitlar yangilanadi. Saqlashdan oldin ko'rib chiqishingiz mumkin.</span>
        </Modal>
      )}
    </>
  );
}
