/** Activity: timeline of everything the account did, filters, search, 14-day spark. Also used by the project Activity tab. */
import { useMemo, useState } from 'react';
import type { AuditRow } from '../../api';
import { useData } from '../../data';
import { Empty, Ic, useDebounced } from '../kit';
import { actionText, detailText, kindOfAction, type ActKind } from '../activity';
import { ago } from '../fmt';
import { useT, tx } from '../i18n';
import { getPrefs } from '../store';

const KINDS: Record<ActKind, [string, string, string]> = { deploy: ['rocket', 'Deploy', 'ac'], config: ['key', 'Variables', 'warn'], infra: ['server', 'Infrastructure', 'vi'], team: ['users', 'Team', 'pk'] };
const DAY = 86400;
const dayLabel = (ts: number) => { const d = new Date(ts * 1000), n = new Date(); const diff = Math.floor((+new Date(n.getFullYear(), n.getMonth(), n.getDate()) - +new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5); return diff === 0 ? tx('Today') : diff === 1 ? tx('Yesterday') : d.toLocaleDateString(({ uz: 'uz-UZ', ru: 'ru-RU', en: 'en-GB' } as Record<string, string>)[getPrefs().lang], { weekday: 'long', day: 'numeric', month: 'long' }); };

export function ActivityFeed({ rows, filters = true, scope }: { rows: AuditRow[]; filters?: boolean; scope?: string }) {
  const t = useT();
  const [f, setF] = useState<'all' | ActKind>('all');
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 120);
  const now = Date.now() / 1000;
  const list = useMemo(() => [...rows].sort((a, b) => b.ts - a.ts).filter((a) => (f === 'all' || kindOfAction(a) === f) && (!dq || `${actionText(a)} ${a.target} ${a.detail}`.toLowerCase().includes(dq.toLowerCase()))), [rows, f, dq]);
  const items: JSX.Element[] = [];
  let day = '';
  for (const a of list.slice(0, 80)) {
    const d = dayLabel(a.ts), k = KINDS[kindOfAction(a)], tone = a.ok ? k[2] : 'err';
    if (d !== day) items.push(<div key={'d' + a.id} className="tday"><span>{d}</span></div>);
    day = d;
    items.push(
      <div key={a.id} className={`tev ${tone}`}><span className="tdot"><Ic n={a.ok ? k[0] : 'alert'} s={15} /></span>
        <div className="tcard"><div className="tmain"><div className="ttxt">{actionText(a)}{a.target && !scope && <> <span className="tproj">{a.target.replace(/^apps\//, '')}</span></>}</div>{a.detail && <div className="tsub" title={a.detail.length > 60 ? a.detail : undefined}>{detailText(a.detail)}</div>}</div>
          <div className="tmeta"><span>{a.login}</span><span className="dim" title={new Date(a.ts * 1000).toLocaleString()}>{ago(a.ts)}</span></div></div></div>,
    );
  }
  if (!filters) return <div className="tl2">{items.length ? items : <p className="dim">{t('Nothing yet.')}</p>}</div>;
  const tone = (a: AuditRow) => (a.ok ? '' : 'err');
  const days = Array.from({ length: 14 }, (_, i) => rows.filter((a) => a.ts <= now - (13 - i) * DAY && a.ts > now - (14 - i) * DAY));
  const mx = Math.max(1, ...days.map((d) => d.length));
  const wk = rows.filter((a) => now - a.ts < 7 * DAY);
  return (
    <>
      <div className="astats">
        <div className="as"><b>{rows.filter((a) => now - a.ts < DAY).length}</b><span>{t('events today')}</span></div>
        <div className="as"><b>{wk.filter((a) => kindOfAction(a) === 'deploy').length}</b><span>{t('deploys this week')}</span></div>
        <div className="as err"><b>{wk.filter((a) => tone(a) === 'err').length}</b><span>{t('failures this week')}</span></div>
        <div className="as wide"><span className="dim sm">{t('Last 14 days')}</span><div className="spark2">{days.map((d, i) => <i key={i} className={d.some((a) => !a.ok) ? 'e' : ''} style={{ height: `${Math.max(6, (d.length / mx) * 100)}%`, animationDelay: `${i * 30}ms` }} title={`${d.length} events`} />)}</div></div>
      </div>
      <div className="toolbar" style={{ margin: '18px 0 6px' }}>
        <div className="inpi"><Ic n="search" s={15} /><input className="inp" placeholder={t('Search activity')} value={q} aria-label={tx("Search activity")} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="chips">{([['all', 'All', 'activity'], ...Object.entries(KINDS).map(([k, v]) => [k, v[1], v[0]])] as [string, string, string][]).map(([k, l, i]) => (
          <button key={k} className={`chip ${f === k ? 'on' : ''}`} onClick={() => setF(k as 'all' | ActKind)}><span style={{ display: 'inline-flex', verticalAlign: -2, marginRight: 5 }}><Ic n={i} s={13} /></span>{tx(l)}<span className="cn">{k === 'all' ? rows.length : rows.filter((a) => kindOfAction(a) === k).length}</span></button>))}</div>
      </div>
      <div className="tl2">{items.length ? items : <Empty i="activity" t={tx("Nothing matches")} p={tx("Try another filter or search word.")} />}</div>
    </>
  );
}

export default function Activity() {
  const t = useT();
  const d = useData<{ audit: AuditRow[] }>('/api/me/activity', undefined, 15000);
  return (
    <div className="dwrap">
      <div className="row w" style={{ gap: 14, alignItems: 'flex-end' }}>
        <div style={{ flex: 1 }}><h1>{t('Activity')}</h1><p className="mut" style={{ marginTop: 6 }}>{t('Everything that happened in your account, newest first.')}</p></div>
        <span className="tag" style={{ height: 26, padding: '0 10px', background: 'var(--oks)', color: 'var(--ok)' }}><i className="live" style={{ width: 7, height: 7 }} />{t('Live')}</span>
      </div>
      <div style={{ marginTop: 18 }}>{d.data ? <ActivityFeed rows={d.data.audit} /> : <div className="skl" style={{ height: 220 }} />}</div>
    </div>
  );
}
