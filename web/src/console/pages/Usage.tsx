/** Usage: ring gauges against limits the administrator set. No billing anywhere. */
import { useMemo } from 'react';
import type { Usage as UsageT } from '../../api';
import { useData } from '../../data';
import { useSession } from '../../session';
import { Chart } from '../Chart';
import { Ic } from '../kit';
import { fmtMb } from '../fmt';
import { useT } from '../i18n';
import { usageHistory } from '../mock';
import { useWorkspace } from '../model';

const GB = 1024 ** 3;
const COL = ['#22d3ee', '#5f6cf5', '#a78bfa', '#f472b6', '#34d399', '#fbbf24'];
const mbOf = (s?: string) => { const m = /^([\d.]+)\s*(KiB|MiB|GiB|B)/i.exec(s || ''); if (!m) return 0; const v = +m[1], u = m[2].toLowerCase(); return u === 'gib' ? v * 1024 : u === 'mib' ? v : u === 'kib' ? v / 1024 : v / 1048576; };

function Ring({ v, m, i }: { v: number; m: number; i: number }) {
  const r = 34, c = 2 * Math.PI * r, q = m > 0 ? Math.min(1, v / m) : 0;
  return (
    <svg className="ug" viewBox="0 0 84 84" aria-hidden="true"><defs><linearGradient id={`ug${i}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#22d3ee" /><stop offset=".55" stopColor="#5f6cf5" /><stop offset="1" stopColor="#a78bfa" /></linearGradient></defs>
      <circle cx="42" cy="42" r={r} className="ug-t" /><circle cx="42" cy="42" r={r} className="ug-v" stroke={`url(#ug${i})`} strokeDasharray={c} strokeDashoffset={c} style={{ ['--to' as string]: c * (1 - q) }} />
      <text x="42" y="47" textAnchor="middle">{m > 0 ? Math.round(q * 100) + '%' : '—'}</text></svg>
  );
}

export default function Usage() {
  const t = useT();
  const u = useSession().user;
  const ws = useWorkspace();
  const us = useData<UsageT>('/api/me/usage', undefined, 60000);
  const lim = u.limits;
  const live = ws.projects.flatMap((p) => p.apps);
  const cpu = live.reduce((a, x) => a + parseFloat(x.stats?.cpu || '0'), 0) / 100;
  const memMb = live.reduce((a, x) => a + mbOf(x.stats?.mem), 0) + ws.dbs.reduce((a, d) => a + (d.state === 'running' ? d.mem_mb * 0.4 : 0), 0);
  const diskGb = us.data?.used != null ? us.data.used / GB : 0;
  const svcN = ws.projects.reduce((a, p) => a + p.services.length, 0);
  const cards: [string, string, number, number, (v: number) => string, string][] = [
    ['vCPU', 'cpu', cpu, (lim?.cpu_pct || 0) / 100, (v) => v.toFixed(2), 'vCPU'],
    ['Memory', 'gauge', memMb / 1024, (lim?.mem_mb || 0) / 1024, (v) => v.toFixed(1), 'GB'],
    ['Disk', 'disk', diskGb, lim?.disk_gb || (us.data?.limit || 0) / GB, (v) => v.toFixed(1), 'GB'],
    ['Projects', 'box', us.data?.projects_owned ?? ws.projects.length, us.data?.projects_max || 0, (v) => String(Math.round(v)), ''],
  ];
  const cpuH = useMemo(() => usageHistory(Math.max(cpu, 0.05), 11), [cpu]);
  const memH = useMemo(() => usageHistory(Math.max(memMb, 50), 23), [memMb]);
  const share = ws.projects.map((p, k) => ({ p, c: COL[k % 6], m: p.apps.reduce((a, x) => a + mbOf(x.stats?.mem), 0) })).sort((a, b) => b.m - a.m);
  const tot = share.reduce((a, s) => a + s.m, 0) || 1;
  return (
    <div className="dwrap">
      <div className="row w" style={{ gap: 12, alignItems: 'flex-end' }}>
        <div style={{ flex: 1 }}><h1>{t('Usage')}</h1><p className="mut" style={{ marginTop: 6 }}>{t('Current use across your projects. No billing; limits come from your administrator.')}</p></div>
        <span className="tag" style={{ height: 26, padding: '0 10px', background: 'var(--acs)', color: 'var(--ac2)' }}><Ic n="shield" s={13} /> {t('Limits set by admin')}</span>
      </div>
      <div className="ucards">{cards.map(([l, i, v, m, f, unit], k) => (
        <div key={l} className="uc"><div className="row" style={{ gap: 8, color: 'var(--tx2)' }}><Ic n={i} s={17} /><span>{t(l)}</span></div>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <div><div className="uv">{f(v)}<small> {unit}</small></div><div className="dim sm">{m > 0 ? `${t('of')} ${f(m)} ${unit}` : t('Ask your administrator')}</div></div><Ring v={v} m={m} i={k} /></div></div>))}
      </div>
      <div className="mgrid" style={{ marginTop: 14 }}>
        <div className="mbox"><div className="mt"><b>vCPU</b><span className="dim">· {t('last 7 days')}</span></div><Chart data={cpuH} unit="vCPU" /></div>
        <div className="mbox"><div className="mt"><b>{t('Memory')}</b><span className="dim">· {t('last 7 days')}</span></div><Chart data={memH} unit="MB" /></div>
      </div>
      <div className="ushare" style={{ marginTop: 14 }}>
        <div className="mt"><b>{t('Memory by project')}</b><span className="dim">{svcN} {t('services')}</span></div>
        <div className="ubar" style={{ display: 'flex', height: 10, borderRadius: 6, overflow: 'hidden', background: 'var(--s2)', margin: '12px 0' }}>{share.map((s) => <i key={s.p.id} style={{ width: `${(s.m / tot) * 100}%`, background: s.c }} />)}</div>
        <div className="ulist">{share.map((s) => <div key={s.p.id} className="row" style={{ gap: 10, padding: '6px 0' }}><i style={{ width: 9, height: 9, borderRadius: 3, background: s.c }} /><b style={{ flex: 1 }}>{s.p.name}</b><span className="mut">{fmtMb(s.m)}</span></div>)}</div>
      </div>
    </div>
  );
}
