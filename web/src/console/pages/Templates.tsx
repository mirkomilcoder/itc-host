import { useState } from 'react';
import { useSession } from '../../session';
import { Ic } from '../kit';
import { useT, tx } from '../i18n';
import { goProject } from '../nav';
import { openModal, toast } from '../store';
import { deployTemplate, TEMPLATES, type Template } from '../templates';

const TICON: Record<string, string> = { web: 'globe', worker: 'cpu', static: 'layers', postgres: 'db', redis: 'db' };

/** The one question a template may have (a bot token), then it deploys: no repository, no form. */
function DeployBox({ t, env, close }: { t: Template; env?: number; close: () => void }) {
  const tr = useT();
  const small = !!useSession().user.limits;
  const [vals, setVals] = useState<Record<string, string>>({});
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const missing = (t.ask || []).some((a) => !(vals[a.k] || '').trim());
  const go = async () => {
    if (busy || missing) return;
    setBusy(true);
    try {
      const pid = await deployTemplate(t, { env, small, values: Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, v.trim()])) });
      close(); toast(`Deploying **${t.n}** — the first build takes a minute or two`, 'ok');
      if (pid) goProject(pid);
    } catch (e) { toast(e instanceof Error ? e.message : 'Could not deploy the template', 'err'); setBusy(false); }
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); void go(); }} style={{ display: 'grid', gap: 16 }}>
      <p className="mut" style={{ fontSize: 15 }}>{t.d}</p>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>{t.parts.map(([n, ty]) => <span key={n} className="tag"><Ic n={TICON[ty] || 'box'} s={12} /> {n}</span>)}</div>
      {(t.ask || []).map((a) => (
        <label key={a.k} style={{ display: 'grid', gap: 6 }}>
          <b style={{ fontSize: 14 }}>{a.l} <span className="mono dim" style={{ fontWeight: 400 }}>{a.k}</span></b>
          <span className="row" style={{ gap: 8 }}>
            <input className="inp mono" type={show ? 'text' : 'password'} autoComplete="off" spellCheck={false} autoFocus value={vals[a.k] || ''} onChange={(e) => setVals({ ...vals, [a.k]: e.target.value })} placeholder="••••••••" />
            <button type="button" className="ib" aria-label={tx(show ? 'Hide' : 'Show')} onClick={() => setShow(!show)}><Ic n={show ? 'eyeoff' : 'eye'} /></button>
          </span>
          <small className="dim">{a.hint}</small>
        </label>
      ))}
      <div className="notice"><Ic n="info" s={15} /><span>Code comes from a ready starter. To change it, copy <span className="mono">starters/{t.id}</span> into your own GitHub repository and connect that.</span></div>
      <div className="row" style={{ justifyContent: 'flex-end', gap: 10 }}>
        <button type="button" className="btn ghost" onClick={close} disabled={busy}>{tr('Cancel')}</button>
        <button type="submit" className="btn pri" disabled={busy || missing}>{busy ? <span className="spin" /> : <Ic n="rocket" />} {tx(busy ? 'Deploying…' : 'Deploy')}</button>
      </div>
    </form>
  );
}
export const openTemplate = (t: Template, env?: number) => openModal({ title: t.n, render: (close) => <DeployBox t={t} env={env} close={close} /> });

export default function Templates() {
  const t = useT();
  return (
    <div className="dwrap"><h1>{t('Templates')}</h1>
      <p className="mut" style={{ margin: '8px 0 30px', fontSize: 15.5 }}>{t('Working starters that deploy in one click. No repository needed.')}</p>
      <div className="pgrid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(300px,1fr))' }}>
        {TEMPLATES.map((x) => (
          <button key={x.id} className="pc2 tplc" onClick={() => openTemplate(x)}>
            <span className="tic"><Ic n={x.i} s={22} /></span>
            <h3>{x.n}</h3><p className="mut">{x.d}</p>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>{x.parts.map(([n, ty]) => <span key={n} className="tag"><Ic n={TICON[ty] || 'box'} s={12} /> {n}</span>)}</div>
            <span className="btn pri" style={{ justifySelf: 'start' }}><Ic n="rocket" /> {t('Deploy template')}</span>
          </button>))}
      </div>
    </div>
  );
}
