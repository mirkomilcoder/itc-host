/** Usage: real numbers only. A developer sees their share against the limits the administrator set;
 *  staff (no share of their own) see the whole server. No billing anywhere. */
import type { Usage as UsageT } from '../../api';
import { useData } from '../../data';
import { useSession } from '../../session';
import { Chart } from '../Chart';
import { Ic } from '../kit';
import { fmtMb } from '../fmt';
import { useT } from '../i18n';
import { useWorkspace } from '../model';

const GB = 1024 ** 3;
const COL = ['#22d3ee', '#5f6cf5', '#a78bfa', '#f472b6', '#34d399', '#fbbf24'];
const mbOf = (s?: string) => { const m = /^([\d.]+)\s*(KiB|MiB|GiB|B)/i.exec(s || ''); if (!m) return 0; const v = +m[1], u = m[2].toLowerCase(); return u === 'gib' ? v * 1024 : u === 'mib' ? v : u === 'kib' ? v / 1024 : v / 1048576; };
interface Server { metrics: { cpu?: number; cores?: number; mem_total?: number; mem_used?: number; disk?: number; disk_total?: number; disk_used?: number } }
interface History { series: Record<string, [number, number][]> }

function Ring({ v, m, i, wait }: { v: number; m: number; i: number; wait?: boolean }) {
  const r = 34, c = 2 * Math.PI * r, q = m > 0 ? Math.min(1, v / m) : 0;
  return (
    <svg className="ug" viewBox="0 0 84 84" aria-hidden="true"><defs><linearGradient id={`ug${i}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#22d3ee" /><stop offset=".55" stopColor="#5f6cf5" /><stop offset="1" stopColor="#a78bfa" /></linearGradient></defs>
      <circle cx="42" cy="42" r={r} className="ug-t" /><circle cx="42" cy="42" r={r} className="ug-v" stroke={`url(#ug${i})`} strokeDasharray={c} strokeDashoffset={c} style={{ ['--to' as string]: c * (1 - q) }} />
      <text x="42" y="47" textAnchor="middle">{wait ? '' : m > 0 ? Math.round(q * 100) + '%' : '∞'}</text></svg>
  );
}

export default function Usage() {
  const t = useT();
  const u = useSession().user;
  const staff = u.role === 'admin';
  const ws = useWorkspace();
  const us = useData<UsageT>(staff ? null : '/api/me/usage', undefined, 60000);
  const srv = useData<Server>('/api/me/server', undefined, 15000);
  const mon = staff && (u.level === 'owner' || u.level === 'super' || !!u.perms?.includes('monitoring'));
  const hist = useData<History>(mon ? '/api/v1/history' : null, { range: '7d', metrics: 'cpu,mem' }, 120000);
  const m = srv.data?.metrics || {};
  const lim = u.limits;
  const live = ws.projects.flatMap((p) => p.apps);
  const svcN = ws.projects.reduce((a, p) => a + p.services.length, 0);
  // a developer: what their services use, against their share; staff: the server itself
  const cpu = staff ? ((m.cpu || 0) / 100) * (m.cores || 0) : live.reduce((a, x) => a + parseFloat(x.stats?.cpu || '0'), 0) / 100;
  const memGb = staff ? (m.mem_used || 0) / GB : (live.reduce((a, x) => a + mbOf(x.stats?.mem), 0) + ws.dbs.reduce((a, d) => a + (d.state === 'running' ? mbOf((d as { stats?: { mem?: string } }).stats?.mem) : 0), 0)) / 1024;
  const diskGb = staff ? (m.disk_used || 0) / GB : us.data?.used != null ? us.data.used / GB : 0;
  const cards: [string, string, number, number, (v: number) => string, string][] = [
    ['vCPU', 'cpu', cpu, staff ? m.cores || 0 : (lim?.cpu_pct || 0) / 100, (v) => v.toFixed(2), 'vCPU'],
    ['Memory', 'gauge', memGb, staff ? (m.mem_total || 0) / GB : (lim?.mem_mb || 0) / 1024, (v) => v.toFixed(1), 'GB'],
    ['Disk', 'disk', diskGb, staff ? (m.disk_total || 0) / GB : lim?.disk_gb || (us.data?.limit || 0) / GB, (v) => v.toFixed(1), 'GB'],
    ['Projects', 'box', staff ? ws.projects.length : us.data?.projects_owned ?? ws.projects.length, staff ? 0 : us.data?.projects_max || 0, (v) => String(Math.round(v)), ''],
  ];
  // until the numbers arrive the cards say "—", never a made-up 0
  const ready = staff ? !!(srv.data && m.mem_total) : !!us.data || !!srv.data;
  const why = srv.error || us.error ? 'Could not load' : srv.data ? 'No data from the server yet' : 'Loading…';
  const series = (k: string) => (hist.data?.series[k] || []).map(([, v]) => v);
  const share = ws.projects.map((p, k) => ({ p, c: COL[k % 6], m: p.apps.reduce((a, x) => a + mbOf(x.stats?.mem), 0) })).sort((a, b) => b.m - a.m);
  const tot = share.reduce((a, s) => a + s.m, 0) || 1;
  const top = live.map((a) => ({ n: a.name, cpu: parseFloat(a.stats?.cpu || '0'), mem: mbOf(a.stats?.mem) })).filter((x) => x.cpu || x.mem).sort((a, b) => b.mem - a.mem).slice(0, 8);
  return (
    <div className="dwrap">
      <div className="row w" style={{ gap: 12, alignItems: 'flex-end' }}>
        <div style={{ flex: 1 }}><h1>{t('Usage')}</h1><p className="mut" style={{ marginTop: 6 }}>{staff ? t('The whole server, live. Staff have no share limit.') : t('Current use across your projects. No billing; limits come from your administrator.')}</p></div>
        <span className="tag" style={{ height: 28, padding: '0 12px', background: 'var(--acs)', color: 'var(--ac2)' }}><Ic n={staff ? 'server' : 'shield'} s={14} /> {staff ? t('Server') : t('Limits set by admin')}</span>
      </div>
      <div className="ucards">{cards.map(([l, i, v, mx, f, unit], k) => (
        <div key={l} className="uc"><div className="row" style={{ gap: 8, color: 'var(--tx2)' }}><Ic n={i} s={17} /><span>{t(l)}</span></div>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <div><div className="uv">{ready || l === 'Projects' ? <>{f(v)}<small> {unit}</small></> : '—'}</div><div className="dim sm">{!ready && l !== 'Projects' ? t(why) : mx > 0 ? `${t('of')} ${f(mx)} ${unit}` : t('No limit')}</div></div><Ring v={v} m={mx} i={k} wait={!ready && l !== 'Projects'} /></div></div>))}
      </div>
      {mon && (
        <div className="mgrid" style={{ marginTop: 14 }}>
          <div className="mbox"><div className="mt"><b>CPU</b><span className="dim">· % · {t('last 7 days')}</span></div>{series('cpu').length > 1 ? <Chart data={series('cpu')} unit="%" /> : <div className="dim" style={{ padding: 30 }}>{t('Collecting data…')}</div>}</div>
          <div className="mbox"><div className="mt"><b>{t('Memory')}</b><span className="dim">· % · {t('last 7 days')}</span></div>{series('mem').length > 1 ? <Chart data={series('mem')} unit="%" /> : <div className="dim" style={{ padding: 30 }}>{t('Collecting data…')}</div>}</div>
        </div>
      )}
      <div className="mgrid" style={{ marginTop: 14 }}>
        <div className="mbox">
          <div className="mt"><b>{t('Memory by project')}</b><span className="dim">{svcN} {t('services')}</span></div>
          <div className="ubar" style={{ display: 'flex', height: 10, borderRadius: 6, overflow: 'hidden', background: 'var(--s2)', margin: '12px 0' }}>{share.map((s) => <i key={s.p.id} style={{ width: `${(s.m / tot) * 100}%`, background: s.c }} />)}</div>
          <div className="ulist">{share.map((s) => <div key={s.p.id} className="row" style={{ gap: 10, padding: '7px 0' }}><i style={{ width: 10, height: 10, borderRadius: 3, background: s.c }} /><b style={{ flex: 1 }}>{s.p.name}</b><span className="mut">{fmtMb(s.m)}</span></div>)}</div>
        </div>
        <div className="mbox">
          <div className="mt"><b>{t('Busiest services')}</b><span className="dim">· {t('live')}</span></div>
          {top.length === 0 ? <div className="dim" style={{ padding: '18px 0' }}>{t('Nothing running yet.')}</div> : (
            <table className="tb" style={{ marginTop: 6 }}><thead><tr><th>{t('Service')}</th><th style={{ textAlign: 'right' }}>CPU</th><th style={{ textAlign: 'right' }}>{t('Memory')}</th></tr></thead>
              <tbody>{top.map((x) => <tr key={x.n}><td className="mono">{x.n}</td><td style={{ textAlign: 'right' }}>{x.cpu.toFixed(1)}%</td><td style={{ textAlign: 'right' }}>{fmtMb(x.mem)}</td></tr>)}</tbody></table>
          )}
        </div>
      </div>
    </div>
  );
}
