/** Domains: every address a service answers on, read as a path DNS -> HTTPS -> Live. */
import { useState } from 'react';
import { navigate } from '../../ui';
import { Empty, Ic, copyText } from '../kit';
import { useT, tx } from '../i18n';
import { useWorkspace } from '../model';
import { goProject } from '../nav';

interface Row { host: string; app: string; gid: number | null; primary: boolean; live: boolean }
export default function Domains() {
  const t = useT();
  const ws = useWorkspace();
  const [open, setOpen] = useState<string | null>(null);
  const [f, setF] = useState<'all' | 'live' | 'need'>('all');
  const rows: Row[] = ws.projects.flatMap((p) => p.apps.flatMap((a) => {
    const hosts = [...new Set([a.url ? a.url.replace(/^https?:\/\//, '').replace(/\/.*$/, '') : '', ...(a.domains || [])].filter(Boolean))];
    return hosts.map((h, i) => ({ host: h, app: a.name, gid: p.gid, primary: i === 0, live: !!a.url && a.last_deploy?.state !== 'failed' }));
  }));
  const shown = rows.filter((r) => f === 'all' || (f === 'live' ? r.live : !r.live));
  const openSvc = (r: Row, section = 'domains') => (r.gid ? goProject(r.gid, 'canvas', `${r.app}/${section}`) : navigate(`/projects/${r.app}/${section}`));
  const head = <div className="row w" style={{ gap: 14, alignItems: 'flex-end' }}><div style={{ flex: 1, minWidth: 0 }}><h1>{t('Domains')}</h1><p className="mut" style={{ marginTop: 6 }}>{t('Every address your services answer on. HTTPS is set up and renewed for you.')}</p></div></div>;
  if (!ws.loaded) return <div className="wrap">{head}<div className="skl" style={{ height: 160, marginTop: 20 }} /></div>;
  if (!rows.length) return <div className="wrap">{head}<div className="card" style={{ marginTop: 20 }}><Empty i="globe" t={tx("No addresses yet")} p={tx("Deploy a web service and it gets an HTTPS address. Your own domain is connected in the service’s Domains tab.")} /></div></div>;
  return (
    <div className="wrap">{head}
      <div className="dhow"><div><span className="hn">1</span><b>{t('Add a domain')}</b><small>{t('In the service’s Domains tab.')}</small></div><span className="ha"><Ic n="chev" s={16} /></span><div><span className="hn">2</span><b>{t('Point DNS')}</b><small>{t('One CNAME record, shown there.')}</small></div><span className="ha"><Ic n="chev" s={16} /></span><div><span className="hn">3</span><b>{t('HTTPS, automatically')}</b><small>{t('Live in a few minutes.')}</small></div></div>
      <div className="dfilt">{([['all', 'All', rows.length], ['live', 'Live', rows.filter((r) => r.live).length], ['need', 'Needs action', rows.filter((r) => !r.live).length]] as const).map(([k, l, n]) => <button key={k} className={`chip ${f === k ? 'on' : ''} ${k === 'need' && n ? 'warnc' : ''}`} onClick={() => setF(k)}>{t(l)}<span className="cn">{n}</span></button>)}</div>
      <div className="dlist">{shown.map((r) => {
        const tone = r.live ? 'ok' : 'warn', o = open === r.host;
        const steps: [string, string][] = [['DNS', 'ok'], ['HTTPS', r.live ? 'ok' : 'run'], ['Live', r.live ? 'ok' : 'off']];
        return (
          <article key={r.host} className={`dcard2 ${tone}`}>
            <div className="dhd" role="button" tabIndex={0} aria-expanded={o} onClick={() => setOpen(o ? null : r.host)} onKeyDown={(e) => e.key === 'Enter' && setOpen(o ? null : r.host)}>
              <span className="dfav"><Ic n="globe" s={19} /></span>
              <div className="dname"><b>{r.host}</b><div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>{r.primary && <span className="tag ac">{t('Primary')}</span>}<span className={`dst ${tone}`}>{r.live ? <i className="live" /> : <Ic n="alert" s={13} />}{tx(r.live ? 'Live' : 'Not serving')}</span></div></div>
              <div className="dpath">{steps.map(([l, st], i) => <span key={l} style={{ display: 'contents' }}>{i > 0 && <span className={`dl2 ${st === 'ok' ? 'ok' : ''}`} />}<span className={`dstep ${st}`}>{st === 'ok' ? <Ic n="check" s={12} /> : st === 'run' ? <span className="spin" style={{ width: 10, height: 10, borderWidth: 1.5 }} /> : null}</span><span className="dsl">{l}</span></span>)}</div>
              <span className="dsvc"><Ic n="globe" s={15} />{r.app}</span><span className={`dch ${o ? 'o' : ''}`}><Ic n="chevd" s={16} /></span>
            </div>
            {o && <div className="dbx fadein">
              <p className={`dmsg ${tone}`}><Ic n={r.live ? 'check' : 'info'} s={16} />{tx(r.live ? 'Visitors reach this service over HTTPS.' : 'The service is not serving right now. Open it to see the last deploy.')}</p>
              <div className="row w" style={{ gap: 10 }}><a className="btn sm" href={`https://${r.host}`} target="_blank" rel="noopener noreferrer"><Ic n="ext" s={13} /> Open</a><button className="btn sm" onClick={() => { void copyText(`https://${r.host}`, 'Address copied'); }}><Ic n="copy" s={13} /> Copy</button><button className="btn sm" onClick={() => openSvc(r)}>{t('Open service')}</button></div>
              {r.live && <div className="row w dim sm" style={{ gap: 16, marginTop: 10 }}><span><Ic n="lock" s={13} /> Certificate renews automatically</span><span><Ic n="zap" s={13} /> HTTP redirects to HTTPS</span></div>}
            </div>}
          </article>);
      })}{!shown.length && <p className="dim">{t('Nothing in this filter.')}</p>}</div>
    </div>
  );
}
