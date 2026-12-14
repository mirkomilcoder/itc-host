import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { Copy, Eye, EyeOff, KeyRound, Lock, Pencil, Plus, Rocket, Search, Trash2, Upload } from 'lucide-react';
import { post, type EnvKey } from '../../api';
import { Modal } from '../../ui';
import Select from '../../Select';
import type { ProjectCtx } from '../Project';
import { Confirm } from './parts';
import { tx } from '../../console/i18n';

/** Puts values into a translated sentence's {0}, {1} slots (text, or elements via `fill`). */
const fmt = (s: string, ...v: (string | number)[]) => s.replace(/\{(\d)\}/g, (_, i) => String(v[+i]));
const fill = (s: string, ...v: ReactNode[]) => s.split(/\{(\d)\}/).map((p, i) => (i % 2 ? <Fragment key={i}>{v[+p]}</Fragment> : p));

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const cleanKey = (s: string) => s.toUpperCase().replace(/[^A-Z0-9_]/g, '_');
const REF_RE = /^\$\{\{[^}]+\}\}$/;

function keyError(key: string, keys: EnvKey[], editing: string | null): string | null {
  const k = key.trim();
  if (!k) return tx('Name is required');
  if (!KEY_RE.test(k)) return tx('Start with a letter or _; only A–Z, 0–9 and _');
  if (k === 'PORT') return tx('PORT is set automatically');
  if (k !== editing && keys.some((x) => x.key === k)) return tx('A variable with this name already exists');
  return null;
}

/** The owner's switch: may the panel's admins see these variables (and open the service shell)? */
/**
 * Variables: values stay hidden until revealed (each reveal is written to the audit log);
 * changes are staged locally and applied in one save, like a pending deploy.
 */
export default function Variables({ c }: { c: ProjectCtx }) {
  if (c.app.env_admin?.hidden) {
    return (
      <div className="empty env-private">
        <Lock size={22} />
        <b>O'zgaruvchilar yopiq</b>
        <span>Ularni faqat loyiha egasi va u qo'shgan GitHub akkauntlar ko'radi. Adminlarga kalitlar ham, qiymatlar ham, konsol, <span className="mono">.env</span> fayllar va baza paroli ham yopiq.</span>
      </div>
    );
  }
  return <VariablesEditor c={c} />;
}

function VariablesEditor({ c }: { c: ProjectCtx }) {
  const keys = c.app.env;
  const env = c.groups.flatMap((g) => g.envs).find((e) => e.apps.includes(c.name))?.name || 'production';
  const [vals, setVals] = useState<Map<string, string | null> | null>(null);
  const [shown, setShown] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'key' | 'length'>('key');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; redeploy?: boolean } | null>(null);
  const [form, setForm] = useState<{ edit: string | null; key: string; value: string; secret: boolean } | null>(null);
  const [paste, setPaste] = useState<string | null>(null);
  const [del, setDel] = useState<string | null>(null);
  const secrets = keys.filter((k) => k.secret).map((k) => k.key);

  const list = useMemo(() => {
    const ql = q.trim().toLowerCase();
    const l = keys.filter((k) => !ql || k.key.toLowerCase().includes(ql));
    return sort === 'key' ? [...l].sort((a, b) => a.key.localeCompare(b.key)) : [...l].sort((a, b) => b.length - a.length);
  }, [keys, q, sort]);

  /** Every value once (the API has no per-key read; each reveal is written to the audit log). Secrets come back empty. */
  async function load(): Promise<Map<string, string | null> | null> {
    if (vals) return vals;
    setBusy(true);
    try {
      const r = await post<{ env: { key: string; value: string | null }[] }>(`/api/v1/apps/${c.name}/env/reveal`);
      const m = new Map(r.env.map((e) => [e.key, e.value]));
      setVals(m); return m;
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); return null; } finally { setBusy(false); }
  }
  /** Save one change right away: `set` new values, `drop` keys to delete, the rest kept as they are. */
  async function write(set: Record<string, string>, drop: string[], secret: string[], note: string) {
    setBusy(true); setMsg(null);
    try {
      const keep = keys.map((k) => k.key).filter((k) => !(k in set) && !drop.includes(k));
      await post(`/api/v1/apps/${c.name}/env`, { env: set, keep, secret });
      setVals(null); setShown(new Set());
      setMsg({ ok: true, text: `${note} ${tx('Changes apply on the next deploy.')}`, redeploy: c.canDeploy });
      c.reload();
      return true;
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); return false; } finally { setBusy(false); }
  }
  async function toggle(k: EnvKey) {
    if (shown.has(k.key)) { setShown((s) => { const n = new Set(s); n.delete(k.key); return n; }); return; }
    if (await load()) setShown((s) => new Set(s).add(k.key));
  }
  async function copy(k: EnvKey) {
    const m = await load(); const v = m?.get(k.key);
    if (v == null) return;
    try { await navigator.clipboard.writeText(v); setMsg({ ok: true, text: fmt(tx('{0} copied.'), k.key) }); } catch { /* no clipboard */ }
  }
  async function exportEnv() {
    const m = await load(); if (!m) return;
    const lines = keys.filter((k) => !k.secret).map((k) => `${k.key}=${m.get(k.key) ?? ''}`);
    try { await navigator.clipboard.writeText(lines.join('\n') + '\n'); setMsg({ ok: true, text: secrets.length ? fmt(tx('{0} variables copied as .env ({1} secret left out).'), lines.length, secrets.length) : fmt(tx('{0} variables copied as .env.'), lines.length) }); } catch { /* no clipboard */ }
  }
  async function openEdit(k: EnvKey) {
    if (k.secret) { setForm({ edit: k.key, key: k.key, value: '', secret: true }); return; }
    const m = await load(); if (!m) return;
    setForm({ edit: k.key, key: k.key, value: m.get(k.key) ?? '', secret: false });
  }
  const fErr = form ? keyError(form.key, keys, form.edit) || (/[\r\n]/.test(form.value) ? tx('Value must be one line') : form.value.length > 8192 ? tx('Value is too long (8192 max)') : null) : null;
  async function submit() {
    if (!form || fErr) return;
    const key = form.key.trim();
    const sec = new Set(secrets); if (form.secret) sec.add(key); else sec.delete(key);
    // an untouched secret keeps its value: only the flag may change
    const set = form.edit && form.secret && !form.value ? {} : { [key]: form.value };
    if (form.edit && !(key in set) && sec.has(key) === secrets.includes(key)) { setForm(null); return; }
    if (await write(set, [], [...sec], fmt(form.edit ? tx('{0} saved.') : tx('{0} added.'), key))) setForm(null);
  }
  function applyPaste(text: string) {
    const set: Record<string, string> = {};
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const m = line.replace(/^export\s+/, '').match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m || m[1] === 'PORT') continue;
      let v = m[2];
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      set[m[1]] = v;
    }
    const n = Object.keys(set).length;
    if (!n) { setMsg({ ok: false, text: tx('No KEY=value lines found.') }); return; }
    void write(set, [], secrets, fmt(tx('{0} variables imported.'), n)).then((ok) => ok && setPaste(null));
  }

  return (
    <div className="vx">
      <div className="vx-bar">
        <label className="vx-search"><Search size={15} aria-hidden="true" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tx('Search variables')} aria-label={tx('Search variables')} /></label>
        <Select className="input vx-sort" value={sort} onChange={(e) => setSort(e.target.value as 'key' | 'length')} aria-label={tx('Sort')}><option value="key">{tx('Name A–Z')}</option><option value="length">{tx('Longest value')}</option></Select>
        <span className="grow" />
        <button className="btn" onClick={() => setPaste('')}><Upload size={15} />{tx('Import .env')}</button>
        {keys.length > 0 && <button className="btn" disabled={busy} onClick={exportEnv}><Copy size={15} />{tx('Copy as .env')}</button>}
        <button className="btn btn-primary" onClick={() => setForm({ edit: null, key: '', value: '', secret: false })}><Plus size={15} />{tx('New variable')}</button>
      </div>

      {keys.length === 0 ? (
        <div className="vx-card vx-empty">
          <span className="vx-eic"><KeyRound size={22} /></span>
          <b>{fmt(tx('No variables in {0}'), env)}</b>
          <span>{tx('Variables are injected into the service at build and run time. Paste a .env file to add many at once.')}</span>
          <div className="vx-row"><button className="btn btn-primary" onClick={() => setForm({ edit: null, key: '', value: '', secret: false })}>{tx('New variable')}</button><button className="btn" onClick={() => setPaste('')}>{tx('Import .env')}</button></div>
        </div>
      ) : (
        <div className="vx-card">
          <table className="vx-tb">
            <thead><tr><th>{tx('Name')}</th><th>{tx('Value')}</th><th /></tr></thead>
            <tbody>
              {list.map((k) => {
                const v = vals?.get(k.key);
                const ref = shown.has(k.key) && v != null && REF_RE.test(v);
                return (
                  <tr key={k.key}>
                    <td><span className="vx-k">{k.key}</span>{k.secret && <span className="vx-tag"><Lock size={11} />{tx('Secret')}</span>}{ref && <span className="vx-tag ac">{tx('Reference')}</span>}</td>
                    <td><div className="vx-v">
                      <span className={ref ? 'vx-ref' : ''}>{k.secret ? '••••••••••••••••' : shown.has(k.key) ? (v || <span className="dim">{tx('(empty)')}</span>) : '•'.repeat(Math.min(Math.max(k.length, 8), 24))}</span>
                      {!k.secret && <button className="vx-ib" disabled={busy} onClick={() => toggle(k)} aria-label={shown.has(k.key) ? tx('Hide value') : tx('Reveal value')} title={shown.has(k.key) ? tx('Hide') : tx('Reveal')}>{shown.has(k.key) ? <EyeOff size={14} /> : <Eye size={14} />}</button>}
                      {!k.secret && <button className="vx-ib" disabled={busy} onClick={() => copy(k)} aria-label={tx('Copy value')} title={tx('Copy value')}><Copy size={14} /></button>}
                    </div></td>
                    <td><div className="vx-act">
                      <button className="vx-ib" disabled={busy} onClick={() => openEdit(k)} aria-label={fmt(tx('Edit {0}'), k.key)} title={tx('Edit')}><Pencil size={14} /></button>
                      <button className="vx-ib danger" disabled={busy} onClick={() => setDel(k.key)} aria-label={fmt(tx('Delete {0}'), k.key)} title={tx('Delete')}><Trash2 size={14} /></button>
                    </div></td>
                  </tr>
                );
              })}
              {list.length === 0 && <tr><td colSpan={3} className="dim">{fmt(tx('No variables match “{0}”.'), q)}</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      <p className="vx-foot">{fill(tx('Reference variables like {0} stay in sync when the database rotates its password.'), <code>{'${{postgres.DATABASE_URL}}'}</code>)} {tx('Secret values are never shown again, only replaced.')} {tx('Changes apply on the next deploy.')}</p>

      {msg && (
        <div className={`notice ${msg.ok ? 'notice-ok' : 'notice-bad'}`} role="status" style={{ alignItems: 'center', flexWrap: 'wrap', marginTop: 12 }}>
          <span className="grow">{msg.text}</span>
          {msg.redeploy && <button className="btn btn-sm btn-primary" disabled={!!c.busy} onClick={() => { setMsg(null); c.deploy(true); }}><Rocket size={15} />{tx('Redeploy now')}</button>}
          <button className="btn btn-ghost btn-sm" onClick={() => setMsg(null)}>{tx('Close')}</button>
        </div>
      )}

      {form && (
        <Modal title={form.edit ? fmt(tx('Edit {0}'), form.edit) : tx('New variable')} onClose={() => setForm(null)} footer={<>
          <button className="btn btn-ghost" onClick={() => setForm(null)}>{tx('Cancel')}</button>
          <button className="btn btn-primary vx-ok" disabled={busy || !!fErr} onClick={submit}>{busy ? tx('Saving…') : form.edit ? tx('Save variable') : tx('Add variable')}</button>
        </>}>
          <form className="vx-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <label className="vx-fld"><span>{tx('Name')}</span>
              <input className="input mono" autoFocus={!form.edit} disabled={!!form.edit} value={form.key} placeholder="API_KEY" spellCheck={false} autoComplete="off" onChange={(e) => setForm({ ...form, key: cleanKey(e.target.value) })} />
              {fErr && form.key && <em className="vx-er">{fErr}</em>}
            </label>
            <label className="vx-fld"><span>{tx('Value')}</span>
              <textarea className="input mono" rows={3} autoFocus={!!form.edit} value={form.value} spellCheck={false} autoComplete="off"
                placeholder={form.edit && form.secret ? tx('Enter a new value to replace the secret') : fmt(tx('value, or {0}'), '${{postgres.DATABASE_URL}}')}
                onChange={(e) => setForm({ ...form, value: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit(); } }} />
            </label>
            <label className="vx-sec">
              <button type="button" className="switch" role="switch" aria-checked={form.secret} onClick={() => setForm({ ...form, secret: !form.secret })} />
              <span>{tx('Secret. Masked everywhere and left out of exports.')}</span>
            </label>
            <p className="vx-note">{fill(tx('Saved to {0} in {1}.'), <b>{c.name}</b>, <b>{env}</b>)}</p>
          </form>
        </Modal>
      )}

      {del && (
        <Confirm title={fmt(tx('Delete {0}'), del)} action={tx('Delete variable')} danger onClose={() => setDel(null)} onConfirm={async () => { if (await write({}, [del], secrets.filter((k) => k !== del), fmt(tx('{0} deleted.'), del))) setDel(null); }}>
          <span>{tx('The value cannot be recovered. The service runs without it from the next deploy.')}</span>
        </Confirm>
      )}

      {paste !== null && (
        <Modal title={tx('Import .env')} onClose={() => setPaste(null)} footer={<>
          <button className="btn btn-ghost" onClick={() => setPaste(null)}>{tx('Cancel')}</button>
          <button className="btn btn-primary" disabled={busy || !paste.trim()} onClick={() => applyPaste(paste)}><Upload size={16} />{tx('Import')}</button>
        </>}>
          <textarea className="input mono" style={{ height: 220, padding: 12, resize: 'vertical' }} autoFocus placeholder={'DATABASE_URL=postgres://...\nSECRET_KEY=...'}
            value={paste} onChange={(e) => setPaste(e.target.value)} spellCheck={false} />
          <span className="hint">{tx('KEY=value lines; comments, blank lines and PORT are skipped. Existing names are updated, secrets stay secret.')}</span>
        </Modal>
      )}
    </div>
  );
}
