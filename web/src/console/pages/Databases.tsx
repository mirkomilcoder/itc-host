import Select from '../../Select';
import { useEffect, useState } from 'react';
import { ApiError, get, post, type Database } from '../../api';
import { useData } from '../../data';
import { Badge, copyText, Empty, Ic } from '../kit';
import { tf, tx, useT } from '../i18n';
import { confirmBox, openModal, showMenu, toast } from '../store';
import { navigate } from '../../ui';

const KINDS = [['postgres', 'PostgreSQL'], ['mongodb', 'MongoDB'], ['redis', 'Redis']] as const;
const state = (d: Database) => (d.state === 'running' ? 'active' : d.state === 'starting' || d.state === 'restarting' ? 'deploying' : 'stopped');
const asleep = (d: Database) => !['running', 'starting', 'restarting'].includes(d.state);

function Creds({ name }: { name: string }) {
  const [c, setC] = useState<Record<string, unknown> | null>(null);
  const [show, setShow] = useState(false);
  const [err, setErr] = useState('');
  // once per opening: every read is written to the activity log, so it must not repeat on re-renders
  useEffect(() => {
    let live = true;
    get<Record<string, unknown>>(`/api/me/databases/${name}/credentials`).then((r) => { if (live) setC(r); }, (e) => { if (live) setErr(e instanceof Error ? e.message : tx('Could not load')); });
    return () => { live = false; };
  }, [name]);
  if (err) return <p className="mut">{err}</p>;
  if (!c) return <div className="skl" style={{ height: 80 }} />;
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <p className="mut sm">{tx('Hidden by default. Revealing is recorded in the activity log.')}</p>
      {Object.entries(c).filter(([, v]) => typeof v === 'string' || typeof v === 'number').map(([k, v]) => {
        const secret = /pass|url|secret|dsn/i.test(k);
        return <div key={k} className="rec"><div className="rf"><small>{k}</small></div><div className="rf grow"><code>{secret && !show ? '••••••••••••' : String(v)}</code></div><button className="btn sm" onClick={() => { void copyText(String(v), tf('{0} copied', k)); }}><Ic n="copy" s={13} /> {tx('Copy')}</button></div>;
      })}
      <div><button className="btn ghost sm" onClick={() => setShow(!show)}><Ic n={show ? 'eyeoff' : 'eye'} s={14} /> {tx(show ? 'Hide' : 'Reveal')}</button></div>
    </div>
  );
}

function newDb(reload: () => void) {
  let name = '', kind = 'postgres';
  openModal({
    title: tx("New database"),
    render: () => <div style={{ display: 'grid', gap: 14 }}>
      <div className="fld"><label htmlFor="dn">{tx('Name')}</label><input id="dn" className="inp" autoFocus placeholder="shop-db" onChange={(e) => { name = e.target.value; }} /></div>
      <div className="fld"><label htmlFor="dk">{tx('Engine')}</label><Select id="dk" className="inp" onChange={(e) => { kind = e.target.value; }}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></div></div>,
    foot: (close) => <><span className="sp" /><button className="btn ghost" onClick={close}>{tx('Cancel')}</button><button className="btn pri" onClick={async () => {
      try { await post('/api/me/databases', { name: name.trim(), kind }); close(); reload(); toast(tf('Created **{0}**', name.trim()), 'ok'); } catch (e) { toast(e instanceof ApiError ? e.message : tx('Could not create'), 'err'); }
    }}>{tx('Create database')}</button></>,
  });
}

export default function Databases() {
  const t = useT();
  const d = useData<{ databases: Database[] }>('/api/me/databases', undefined, 20000);
  const dbs = d.data?.databases || [];
  const del = async (x: Database) => {
    if (!(await confirmBox({ title: tx("Delete database?"), body: tf('**{0}** and all its data will be removed. This cannot be undone.', x.name), ok: 'Delete database', danger: true, type: x.name }))) return;
    try { await post(`/api/me/databases/${x.name}/delete`); d.reload(); toast(tf('Deleted **{0}**', x.name), 'ok'); } catch (e) { toast(e instanceof Error ? e.message : tx('Could not delete'), 'err'); }
  };
  const [waking, setWaking] = useState<Record<string, boolean>>({});
  const wake = async (x: Database) => {
    setWaking((w) => ({ ...w, [x.name]: true }));
    try {
      await post(`/api/me/databases/${x.name}/restart`);
      toast(asleep(x) ? `**${x.name}** ${t('is awake and running')}` : `**${x.name}** ${t('restarted')}`, 'ok'); d.reload();
    } catch (e) { toast(e instanceof Error ? e.message : t('Could not start the database'), 'err'); }
    setWaking((w) => ({ ...w, [x.name]: false }));
  };
  const mine = (x: Database) => !x.my_role || x.my_role === 'owner';
  const menu = (el: Element, x: Database) => showMenu(el, [
    ...(mine(x) ? [{ l: asleep(x) ? t('Wake up') : t('Restart'), i: asleep(x) ? 'zap' : 'restart', fn: () => { void wake(x); } }] : []),
    { l: 'Show credentials', i: 'key', fn: () => openModal({ title: tf('{0} credentials', x.name), render: () => <Creds name={x.name} /> }) },
    { l: 'Copy host', i: 'copy', fn: () => { void copyText(`${x.host}:${x.port}`, 'Host copied'); } },
    ...(x.attached.length ? [{ l: tf('Open {0}', x.attached[0]), i: 'box', fn: () => navigate(`/projects/${x.attached[0]}`) }] : []), '-',
    { l: 'Delete database', i: 'trash', danger: true, fn: () => { void del(x); } },
  ], { right: true });
  return (
    <div className="wrap"><div className="phd"><div style={{ flex: 1 }}><h1>{t('Databases')}</h1><p className="sub">{t('Every database across your projects. Credentials stay masked until you reveal them.')}</p></div><button className="btn pri" onClick={() => newDb(d.reload)}><Ic n="plus" /> {t('New database')}</button></div>
      {!d.data ? <div className="skl" style={{ height: 180 }} /> : dbs.length ? (
        <div className="card scroll"><table className="tb"><thead><tr><th>{t('Database')}</th><th>{t('Status')}</th><th>{t('Attached to')}</th><th className="num">{t('Memory')}</th><th /></tr></thead><tbody>
          {dbs.map((x) => <tr key={x.name} className="clk" onClick={(e) => menu(e.currentTarget, x)}><td><div className="row"><Ic n="db" /><div><b>{x.name}</b><div className="dim sm">{x.kind}</div></div></div></td><td><div className="row" style={{ gap: 8 }}><Badge s={waking[x.name] ? 'deploying' : state(x)} />{asleep(x) && mine(x) && <button className="btn sm" disabled={waking[x.name]} onClick={(e) => { e.stopPropagation(); void wake(x); }} title={t('The database stopped (a reboot or out of memory). Start it again; the data stays.')}><Ic n="zap" s={13} /> {waking[x.name] ? t('Waking…') : t('Wake up')}</button>}</div></td>
            <td className="mut">{x.attached.length ? x.attached.join(', ') : '—'}</td><td className="num">{x.mem_mb} MB</td><td><button className="ib sm" aria-label={tx("Database actions")} onClick={(e) => { e.stopPropagation(); menu(e.currentTarget, x); }}><Ic n="more" /></button></td></tr>)}
        </tbody></table></div>
      ) : <div className="card"><Empty i="db" t={t('No databases yet')} p={t('Add PostgreSQL, MongoDB or Redis. It joins the private network and gets a connection string you can reference from services.')}><button className="btn pri" onClick={() => newDb(d.reload)}>{t('New database')}</button></Empty></div>}
    </div>
  );
}
