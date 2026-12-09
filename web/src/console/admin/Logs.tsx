import Select from '../../Select';
import { useMemo, useState } from 'react';
import type { LogRow } from '../../api';
import { stamp, useData } from '../../data';
import { Ic, Seg } from '../kit';
import { VList } from '../VList';
import { Blank, Err, Head } from './ui';

const SOURCES: [string, string][] = [
  ['', 'Barcha manbalar'], ['itc-guardian.service', 'Guardian'], ['itc-gateway.service', 'Panel (gateway)'], ['itc-helper.service', 'Helper'],
  ['tailscaled.service', 'Tailscale'], ['itc-ts-guard.service', "Tailscale qo'riqchisi"], ['ssh.service', 'SSH'],
  ['fail2ban.service', 'fail2ban'], ['docker.service', 'Docker'], ['itc-tunnel.service', 'Cloudflare Tunnel'],
];
const lv = (p: number): [string, string] => (p <= 3 ? ['ERROR', 'e'] : p === 4 ? ['WARN', 'w'] : ['INFO', 'i']);

export default function Logs() {
  const [level, setLevel] = useState<'' | 'info' | 'warn' | 'error'>('');
  const [unit, setUnit] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [live, setLive] = useState(true);
  const logs = useData<{ logs: LogRow[] }>('/api/logs', { level, unit, q: query, n: 1000 }, live ? 5000 : 0);
  const rows = useMemo(() => [...(logs.data?.logs || [])].sort((a, b) => a.ts - b.ts), [logs.data]);
  const download = () => {
    const text = rows.map((r) => `${stamp(r.ts)}\t${lv(r.pri)[0]}\t${r.src}\t${r.msg}`).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    a.download = `itc-host-logs-${new Date().toISOString().slice(0, 19)}.txt`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <div className="wrap" style={{ maxWidth: 1500 }}>
      <Head title="Server loglari" sub="Tizim, panel, xavfsizlik va Tailscale jurnallari — bitta oynada, jonli.">
        <button className="btn" onClick={download} disabled={!rows.length}><Ic n="upload" s={15} className="flip" /> Yuklab olish</button>
      </Head>
      <div className="row w" style={{ gap: 10, marginBottom: 12 }}>
        <Seg label="Daraja" opts={[['', 'Barchasi'], ['info', 'Info'], ['warn', 'Ogohlantirish'], ['error', 'Xato']]} val={level} onChange={setLevel} />
        <Select className="inp" style={{ width: 220 }} aria-label="Manba" value={unit} onChange={(e) => setUnit(e.target.value)}>{SOURCES.map(([k, l]) => <option key={k || 'all'} value={k}>{l}</option>)}</Select>
        <form className="inpi" style={{ flex: '1 1 240px' }} onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }}>
          <Ic n="search" s={15} /><input className="inp" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} placeholder="Matn bo'yicha qidirish va Enter…" aria-label="Qidirish" />
        </form>
        <button className={`apill ${live ? 'ok' : ''}`} style={{ height: 36, padding: '0 14px' }} aria-pressed={live} onClick={() => setLive(!live)}>{live ? <i className="live" style={{ width: 7, height: 7 }} /> : <Ic n="pause" s={13} />}{live ? 'Jonli' : "To'xtatilgan"}</button>
      </div>
      <Err e={logs.error} retry={logs.reload} />
      {!logs.data ? <div className="skl" style={{ height: 400 }} /> : !rows.length ? <div className="apanel"><Blank i="list" t="Bu filtr bo'yicha log yo'q" /></div> : (
        <VList className="alog" items={rows} rowH={24} follow={live} label="Server loglari" render={(r) => {
          const [n, c] = lv(r.pri);
          return <div className={`ln ${c === 'e' ? 'e' : ''}`} title={r.msg}><span className="dim">{stamp(r.ts)}</span><span className={`lv ${c}`}>{n}</span><span style={{ color: 'var(--ac2)' }}>{r.src}</span><span>{r.msg}</span></div>;
        }} />
      )}
      <p className="dim sm" style={{ marginTop: 8 }}>{rows.length} qator · eng so'nggi 1000 ta</p>
    </div>
  );
}
