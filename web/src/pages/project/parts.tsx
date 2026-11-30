/** Small building blocks used by every project screen, so they all look the same. */
import { useState, type ReactNode } from 'react';
import { Modal } from '../../ui';
import type { Tone } from './deploy';

export function Status({ tone, label, pulse }: { tone: Tone; label: string; pulse?: boolean }) {
  return <span className={`status st-${tone}`}><i className={pulse ? 'live' : ''} aria-hidden="true" />{label}</span>;
}

/** A titled block without card chrome; optional right-side actions. */
export function Block({ title, sub, action, children, flush }: { title: string; sub?: ReactNode; action?: ReactNode; children: ReactNode; flush?: boolean }) {
  return (
    <section className="pblock" aria-label={title}>
      <header className="pblock-head">
        <div className="grow"><h2>{title}</h2>{sub && <p>{sub}</p>}</div>
        {action}
      </header>
      <div className={flush ? 'pblock-body flush' : 'pblock-body'}>{children}</div>
    </section>
  );
}

/** Key → value list (metadata). */
export function KV({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="kv">
      {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v ?? '—'}</dd></div>)}
    </dl>
  );
}

/** Settings-style row: label + help on the left, control on the right. */
export function Row({ label, help, children }: { label: string; help?: ReactNode; children: ReactNode }) {
  return (
    <div className="prow">
      <div className="prow-label"><b>{label}</b>{help && <span>{help}</span>}</div>
      <div className="prow-ctl">{children}</div>
    </div>
  );
}

export function Unsupported({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="unsupported" role="note">
      <b>{title}</b>
      <span>{children}</span>
    </div>
  );
}

/** Confirmation for destructive or production-affecting actions; `typed` asks to type a word first. */
export function Confirm({ title, children, action, danger, typed, onConfirm, onClose }: {
  title: string; children: ReactNode; action: string; danger?: boolean; typed?: string;
  onConfirm: () => Promise<unknown>; onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function go() {
    setBusy(true); setErr('');
    try { await onConfirm(); onClose(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); setBusy(false); }
  }
  return (
    <Modal title={title} onClose={busy ? () => {} : onClose} footer={<>
      <button className="btn" onClick={onClose} disabled={busy}>Bekor qilish</button>
      <button className={`btn ${danger ? 'btn-solid-danger' : 'btn-primary'}`} disabled={busy || (!!typed && text !== typed)} onClick={go}>{busy ? 'Bajarilmoqda…' : action}</button>
    </>}>
      <div className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{children}</div>
      {typed && (
        <label className="field">
          <span style={{ fontSize: 14 }}>Tasdiqlash uchun <b className="mono">{typed}</b> deb yozing</span>
          <input className="input mono" autoFocus value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" spellCheck={false} />
        </label>
      )}
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
    </Modal>
  );
}

export function Flash({ msg, onClose }: { msg: { ok: boolean; text: string } | null; onClose?: () => void }) {
  if (!msg) return null;
  return (
    <div className={`notice ${msg.ok ? 'notice-ok' : 'notice-bad'}`} role="status" style={{ alignItems: 'center' }}>
      <span className="grow">{msg.text}</span>
      {onClose && <button className="btn btn-ghost btn-sm" onClick={onClose}>Yopish</button>}
    </div>
  );
}
