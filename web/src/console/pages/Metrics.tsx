/** Metrika: one project's traffic from Cloudflare, counted by the project's own addresses only (its subdomain,
 *  extra domains and own domains). Pick a project and a time range; four tabs: traffic, audience,
 *  performance (status codes and cache) and Google Search. Counts are Cloudflare's sampled estimates. */
import { useEffect, useMemo, useState } from 'react';
import { useData } from '../../data';
import { useSession } from '../../session';
import { navigate } from '../../ui';
import { Empty, Ic, Seg } from '../kit';
import { ago } from '../fmt';
import { useT } from '../i18n';
import { useWorkspace } from '../model';
import { useRoute } from '../nav';
import { usePrefs } from '../store';
import { type Bucket, Legend, Spark, TimeChart, TopList, flag, fmtBytes, fmtNum, fmtPct, locale, fmtTime } from '../metrics/charts';
import { GoogleTab, type SeoSignals } from '../metrics/Google';
import { HelpButton } from '../metrics/HelpButton';
import '../css/metrics.css';

type Range = '6h' | '24h' | '7d' | '30d';
type Tab = 'traffic' | 'audience' | 'performance' | 'google';
type Top = { k: string; n: number }[];
interface M {
  app: string; range: Range; hosts: string[]; since: number; until: number; step: number; at: number; sampled: boolean;
  totals: { requests: number; bytes: number; visits: number; cache_hit_rate: number; error_rate: number; errors_5xx: number; cached: number };
  prev: { requests: number; bytes: number; visits: number } | null;
  series: Bucket[];
  top: { paths: Top; countries: Top; referrers: Top; browsers: Top; devices: Top; hosts: Top; codes: Top };
  seo: SeoSignals | null;
}

const RANGES: [Range, string][] = [['6h', 'Last 6 hours'], ['24h', 'Last 24 hours'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days']];
const SHORT: Record<Range, string> = { '6h': '6h', '24h': '24h', '7d': '7d', '30d': '30d' };
// colour order checked for colour-blind separation (adjacent pairs) in both themes; see metrics.css
const STATUS: [string, string][] = [['1xx', 'var(--v-orange)'], ['2xx', 'var(--v-blue)'], ['3xx', 'var(--v-aqua)'], ['4xx', 'var(--v-violet)'], ['5xx', 'var(--v-red)']];
const CACHE: [string, string, string][] = [['c_hit', 'Hit', 'var(--v-green)'], ['c_miss', 'Miss', 'var(--v-magenta)'], ['c_dynamic', 'Dynamic', 'var(--v-blue)'], ['c_none', 'None', 'var(--v-orange)'], ['c_expired', 'Expired', 'var(--v-aqua)'], ['c_other', 'Other', 'var(--v-violet)']];
const LAST_KEY = 'itc.metrics.app';

function change(cur: number, prev: number | undefined): number | null {
  if (prev == null) return null;
  if (prev === 0) return cur === 0 ? 0 : null;
  return (cur - prev) / prev;
}

function Kpi({ label, icon, value, delta, spark, note }: { label: string; icon: string; value: string; delta: number | null; spark: number[]; note?: string }) {
  const t = useT();
  return (
    <div className="mx-kpi">
      <div className="mx-kpi-h"><Ic n={icon} s={14} /><span>{label}</span></div>
      <div className="mx-kpi-v">{value}</div>
      <div className="mx-kpi-f">
        {delta != null ? <span className={`mx-delta ${delta > 0 ? 'up' : delta < 0 ? 'down' : ''}`} title={t('Compared with the previous period')}>{delta > 0 ? '↑' : delta < 0 ? '↓' : '·'} {fmtPct(Math.abs(delta))}</span> : <span className="dim sm">{note || ''}</span>}
        <Spark data={spark} />
      </div>
    </div>
  );
}

function ChartCard({ title, sub, children, right, table }: { title: string; sub?: string; children: React.ReactNode; right?: React.ReactNode; table?: React.ReactNode }) {
  const t = useT();
  const [asTable, setAsTable] = useState(false);
  return (
    <section className="mx-card">
      <div className="mx-ch"><b>{title}</b>{sub && <span className="dim sm">· {sub}</span>}<span className="sp" />{right}
        {table && <button className={`btn ghost sm ${asTable ? 'on' : ''}`} aria-pressed={asTable} onClick={() => setAsTable(!asTable)} title={t('Show as a table')}><Ic n={asTable ? 'chart' : 'list'} s={14} /></button>}</div>
      {asTable && table ? <div className="mx-tbl">{table}</div> : children}
    </section>
  );
}

function SeriesTable({ data, cols, step, lang }: { data: Bucket[]; cols: [string, string, (v: number) => string][]; step: number; lang: string }) {
  const t = useT();
  return (
    <table className="tb"><thead><tr><th>{t('Time')}</th>{cols.map(([k, l]) => <th key={k} className="num">{l}</th>)}</tr></thead>
      <tbody>{[...data].reverse().filter((b) => cols.some(([k]) => b[k])).map((b) => <tr key={b.t}><td>{fmtTime(b.t, step, lang, true)}</td>{cols.map(([k, , f]) => <td key={k} className="num">{f(b[k] || 0)}</td>)}</tr>)}</tbody></table>
  );
}

export default function Metrics() {
  const t = useT();
  const { lang } = usePrefs();
  const r = useRoute();
  const u = useSession().user;
  const ws = useWorkspace();
  // my own sites first (staff also see everyone else's, further down); a bot has no visitors to count
  const isMine = (a: (typeof ws.apps)[number]) => a.mine !== false && (a.my_role ?? 'owner') !== 'view';
  const apps = useMemo(() => [...ws.apps].sort((a, b) => Number(!isMine(a)) - Number(!isMine(b)) || Number(!a.url) - Number(!b.url) || a.name.localeCompare(b.name)), [ws.apps]); // eslint-disable-line react-hooks/exhaustive-deps
  const mineApps = apps.filter(isMine), otherApps = apps.filter((a) => !isMine(a));
  const [range, setRange] = useState<Range>(() => { try { return (localStorage.getItem('itc.metrics.range') as Range) || '24h'; } catch { return '24h'; } });
  const [group, setGroup] = useState<'total' | 'status' | 'cache'>('total');
  const app = r?.app || '';
  const tab = (r?.tab as Tab) || 'traffic';

  // no project in the address: the last one looked at, else the first
  useEffect(() => {
    if (app || !apps.length) return;
    let last = '';
    try { last = localStorage.getItem(LAST_KEY) || ''; } catch { /* */ }
    const pick = mineApps.find((a) => a.name === last) || mineApps.find((a) => a.url) || apps.find((a) => a.name === last) || apps[0];
    navigate(`/metrics/${pick.name}`, true);
  }, [app, apps]);
  useEffect(() => { if (app) try { localStorage.setItem(LAST_KEY, app); } catch { /* */ } }, [app]);
  useEffect(() => { try { localStorage.setItem('itc.metrics.range', range); } catch { /* */ } }, [range]);

  const cur = apps.find((a) => a.name === app);
  const d = useData<M>(app ? `/api/v1/apps/${app}/traffic` : null, { range }, 120000);
  const m = d.data && d.data.app === app && d.data.range === range ? d.data : undefined;
  const canEdit = u.role === 'admin' || cur?.my_role === 'owner' || u.projects?.[app] === 'owner';
  const go = (a: string, tb: Tab = tab) => navigate(`/metrics/${a}${tb === 'traffic' ? '' : '/' + tb}`);
  const region = useMemo(() => { try { return new Intl.DisplayNames([locale(lang)], { type: 'region' }); } catch { return null; } }, [lang]);
  const country = (cc: string) => <><span className="mx-flag" aria-hidden="true">{flag(cc)}</span>{(cc && region?.of(cc)) || cc || t('Unknown')}</>;
  const rangeLabel = t(RANGES.find(([k]) => k === range)![1]);

  if (ws.loaded && !apps.length) {
    return <div className="dwrap"><div className="card" style={{ marginTop: 20 }}><Empty i="chart" t={t('No projects yet')} p={t('Create a project and its visitors show up here.')} /></div></div>;
  }

  const s = m?.series || [];
  const col = (k: string) => s.map((b) => b[k] || 0);
  const rate = (k: string) => s.map((b) => (b.requests ? (b[k] || 0) / b.requests : 0));
  const sum = (k: string) => s.reduce((a, b) => a + (b[k] || 0), 0);
  const tot = m?.totals;

  const reqChart = m && (group === 'total'
    ? <TimeChart data={s} series={[{ key: 'requests', label: t('Requests'), color: 'var(--v-blue)' }]} kind="line" fmt={fmtNum} step={m.step} lang={lang} label={t('Requests over time')} />
    : group === 'status'
      ? <><TimeChart data={s} series={STATUS.map(([k, c]) => ({ key: k, label: k, color: c }))} kind="stack" fmt={fmtNum} step={m.step} lang={lang} label={t('Requests by status code')} />
        <Legend items={STATUS.map(([k, c]) => ({ label: k, color: c, value: fmtNum(sum(k)) }))} /></>
      : <><TimeChart data={s} series={CACHE.map(([k, l, c]) => ({ key: k, label: t(l), color: c }))} kind="stack" fmt={fmtNum} step={m.step} lang={lang} label={t('Requests by cache status')} />
        <Legend items={CACHE.map(([k, l, c]) => ({ label: t(l), color: c, value: fmtNum(sum(k)) }))} /></>);

  return (
    <div className="dwrap mx">
      <div className="mx-head">
        <div style={{ flex: 1, minWidth: 220 }}>
          <h1>{t('Analytics')}</h1>
          <p className="mut" style={{ marginTop: 6 }}>{t('Who visits your project, how much and from where. Data from Cloudflare.')}</p>
        </div>
        <div className="mx-tools">
          <label className="mx-pick"><Ic n="box" s={15} />
            <select className="sel" value={app} onChange={(e) => go(e.target.value)} aria-label={t('Project')}>
              {!app && <option value="">…</option>}
              {otherApps.length && mineApps.length ? <>
                <optgroup label={t('My projects')}>{mineApps.map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}</optgroup>
                <optgroup label={t('Other developers')}>{otherApps.map((a) => <option key={a.name} value={a.name}>{a.name}{a.owner?.login ? ` · @${a.owner.login}` : ''}</option>)}</optgroup>
              </> : apps.map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}
            </select></label>
          <Seg<Range> label={t('Time range')} val={range} onChange={setRange} opts={RANGES.map(([k, l]) => [k, SHORT[k], t(l)])} />
          <button className="btn" onClick={() => d.reload()} disabled={d.loading} aria-label={t('Refresh')}><Ic n="restart" s={14} className={d.loading ? 'mx-rot' : ''} /></button>
        </div>
      </div>

      {m && m.hosts.length > 0 && <div className="mx-hosts"><span className="dim sm">{t('Counted for')}</span>{m.hosts.map((h) => <span key={h} className="tag mono">{h}</span>)}</div>}

      <nav className="mx-tabs" role="tablist">
        {([['traffic', 'Traffic', 'activity'], ['audience', 'Audience', 'users'], ['performance', 'Performance', 'zap'], ['google', 'Google Search', 'search']] as [Tab, string, string][]).map(([k, l, i]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => app && go(app, k)}><Ic n={i} s={15} />{t(l)}</button>
        ))}
      </nav>

      {!app ? <div className="skl" style={{ height: 300, marginTop: 16 }} /> : tab === 'google' ? (
        <GoogleTab app={app} canEdit={canEdit} signals={m?.seo} rangeLabel={rangeLabel} />
      ) : d.error && !m ? (
        <div className="mx-card mx-err">
          <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}><span className="mx-err-i"><Ic n="alert" s={18} /></span>
            <div><b>{t('Analytics could not be loaded')}</b><p className="mut sm" style={{ marginTop: 4 }}>{d.error}</p>
              {u.role === 'admin' && <p className="dim sm" style={{ marginTop: 8 }}>{t('The Cloudflare token needs the permission Zone · Analytics · Read (all zones). Add it in Cloudflare → API Tokens, then refresh.')}</p>}</div></div>
          {u.role !== 'admin' && <HelpButton app={app} topic="metrics" hint={t('An admin will turn on analytics for your project.')} />}
        </div>
      ) : !m || !tot ? (
        <div className="mx-skel"><div className="skl" style={{ height: 112 }} /><div className="skl" style={{ height: 290 }} /></div>
      ) : (
        <>
          {(
            <div className="mx-kpis">
              <Kpi label={t('Total requests')} icon="activity" value={fmtNum(tot.requests)} delta={change(tot.requests, m.prev?.requests)} spark={col('requests')} note={m.prev ? '' : t('no earlier data')} />
              <Kpi label={t('Data transfer')} icon="net" value={fmtBytes(tot.bytes)} delta={change(tot.bytes, m.prev?.bytes)} spark={col('bytes')} note={m.prev ? '' : t('no earlier data')} />
              <Kpi label={t('Visits')} icon="users" value={fmtNum(tot.visits)} delta={change(tot.visits, m.prev?.visits)} spark={col('visits')} note={m.prev ? '' : t('no earlier data')} />
              <Kpi label={t('Cache hit rate')} icon="zap" value={fmtPct(tot.cache_hit_rate)} delta={null} spark={rate('c_hit')} note={`${fmtNum(tot.cached)} ${t('from cache')}`} />
              <Kpi label={t('5xx error rate')} icon="alert" value={fmtPct(tot.error_rate)} delta={null} spark={rate('5xx')} note={`${fmtNum(tot.errors_5xx)} ${t('errors')}`} />
            </div>
          )}

          {tot.requests === 0 && (
            <div className="mx-card mx-quiet"><Ic n="info" s={16} /><span>{t('No visits in this period yet. Share your project’s address, or pick a longer range.')}</span></div>
          )}

          {tab === 'traffic' && (
            <>
              <ChartCard title={t('Requests over time')} sub={rangeLabel}
                right={<Seg<'total' | 'status' | 'cache'> label={t('Group by')} val={group} onChange={setGroup} opts={[['total', t('Total')], ['status', t('Status')], ['cache', t('Cache')]]} />}
                table={<SeriesTable data={s} step={m.step} lang={lang} cols={group === 'total' ? [['requests', t('Requests'), fmtNum]] : group === 'status' ? STATUS.map(([k]) => [k, k, fmtNum]) : CACHE.map(([k, l]) => [k, t(l), fmtNum])} />}>
                {reqChart}
              </ChartCard>
              <div className="mx-g2">
                <ChartCard title={t('Data transfer')} sub={rangeLabel} table={<SeriesTable data={s} step={m.step} lang={lang} cols={[['bytes', t('Data transfer'), fmtBytes]]} />}>
                  <TimeChart data={s} series={[{ key: 'bytes', label: t('Data transfer'), color: 'var(--v-aqua)' }]} kind="line" fmt={fmtBytes} step={m.step} lang={lang} h={190} label={t('Data transfer')} />
                </ChartCard>
                <ChartCard title={t('Visits')} sub={rangeLabel} table={<SeriesTable data={s} step={m.step} lang={lang} cols={[['visits', t('Visits'), fmtNum]]} />}>
                  <TimeChart data={s} series={[{ key: 'visits', label: t('Visits'), color: 'var(--v-violet)' }]} kind="line" fmt={fmtNum} step={m.step} lang={lang} h={190} label={t('Visits')} />
                </ChartCard>
              </div>
              <div className="mx-g2">
                <section className="mx-card"><div className="mx-ch"><b>{t('Top paths')}</b></div><TopList rows={m.top.paths} total={tot.requests} empty={t('No data')} render={(k) => <code>{k}</code>} /></section>
                <section className="mx-card"><div className="mx-ch"><b>{t('Top countries')}</b></div><TopList rows={m.top.countries} total={tot.requests} empty={t('No data')} render={country} /></section>
              </div>
            </>
          )}

          {tab === 'audience' && (
            <>
              <div className="mx-g2">
                <section className="mx-card"><div className="mx-ch"><b>{t('Countries')}</b></div><TopList rows={m.top.countries} total={tot.requests} empty={t('No data')} render={country} /></section>
                <section className="mx-card"><div className="mx-ch"><b>{t('Where visitors come from')}</b><span className="dim sm">· {t('referrers')}</span></div>
                  <TopList rows={m.top.referrers.filter((x) => x.k && !m.hosts.includes(x.k))} total={tot.requests} empty={t('Mostly direct visits: typed or opened from apps')} render={(k) => <><Ic n={/google\./.test(k) ? 'search' : /t\.me|telegram/.test(k) ? 'send' : 'globe'} s={13} />{k}</>} /></section>
              </div>
              <div className="mx-g3">
                <section className="mx-card"><div className="mx-ch"><b>{t('Devices')}</b></div><TopList rows={m.top.devices} total={tot.requests} empty={t('No data')} render={(k) => <><Ic n={k === 'mobile' ? 'kb' : k === 'tablet' ? 'side' : 'server'} s={13} />{t(k ? k[0].toUpperCase() + k.slice(1) : 'Unknown')}</>} /></section>
                <section className="mx-card"><div className="mx-ch"><b>{t('Browsers')}</b></div><TopList rows={m.top.browsers} total={tot.requests} empty={t('No data')} /></section>
                <section className="mx-card"><div className="mx-ch"><b>{t('Addresses')}</b></div><TopList rows={m.top.hosts} total={tot.requests} empty={t('No data')} render={(k) => <code>{k}</code>} /></section>
              </div>
            </>
          )}

          {tab === 'performance' && (
            <>
              <ChartCard title={t('Requests by status code')} sub={rangeLabel} table={<SeriesTable data={s} step={m.step} lang={lang} cols={STATUS.map(([k]) => [k, k, fmtNum])} />}>
                <TimeChart data={s} series={STATUS.map(([k, c]) => ({ key: k, label: k, color: c }))} kind="stack" fmt={fmtNum} step={m.step} lang={lang} label={t('Requests by status code')} />
                <Legend items={STATUS.map(([k, c]) => ({ label: k, color: c, value: fmtNum(sum(k)) }))} />
              </ChartCard>
              <ChartCard title={t('Requests by cache status')} sub={rangeLabel} table={<SeriesTable data={s} step={m.step} lang={lang} cols={CACHE.map(([k, l]) => [k, t(l), fmtNum])} />}>
                <TimeChart data={s} series={CACHE.map(([k, l, c]) => ({ key: k, label: t(l), color: c }))} kind="stack" fmt={fmtNum} step={m.step} lang={lang} label={t('Requests by cache status')} />
                <Legend items={CACHE.map(([k, l, c]) => ({ label: t(l), color: c, value: fmtNum(sum(k)) }))} />
              </ChartCard>
              <div className="mx-g2">
                <section className="mx-card"><div className="mx-ch"><b>{t('Status codes')}</b></div><TopList rows={m.top.codes} total={tot.requests} empty={t('No data')} render={(k) => <><span className={`mx-code-pill c${String(k)[0]}`}>{k}</span>{CODE_NAMES[k] ? t(CODE_NAMES[k]) : ''}</>} /></section>
                <section className="mx-card mx-tips"><div className="mx-ch"><b>{t('What the numbers mean')}</b></div>
                  <p className="sm"><b>{t('Cache hit')}</b> <span className="mut">— {t('Cloudflare answered from its cache, so your server did no work. Pictures, CSS and JS should be here.')}</span></p>
                  <p className="sm"><b>4xx</b> <span className="mut">— {t('pages that don’t exist (404) or are closed (403). A few are normal: bots try random addresses.')}</span></p>
                  <p className="sm"><b>5xx</b> <span className="mut">— {t('your project failed to answer. Look at its logs; 502 usually means it is not running.')}</span></p>
                </section>
              </div>
            </>
          )}

          <p className="mx-foot dim sm"><Ic n="info" s={13} /> {t('Cloudflare counts are sampled estimates and arrive a minute or two late.')} {t('Updated')} {ago(m.at)}.</p>
        </>
      )}
    </div>
  );
}

const CODE_NAMES: Record<string, string> = { '200': 'OK', '204': 'No content', '301': 'Moved permanently', '302': 'Redirect', '304': 'Not modified', '400': 'Bad request', '401': 'Sign-in needed', '403': 'Forbidden', '404': 'Not found', '405': 'Method not allowed', '429': 'Too many requests', '499': 'Visitor left', '500': 'Server error', '502': 'Project not answering', '503': 'Unavailable', '504': 'Timed out' };
