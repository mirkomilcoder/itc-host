import Select from '../Select';
import { useState } from 'react';
import { Download, FileText, Search } from 'lucide-react';
import type { LogRow } from '../api';
import { stamp, useData } from '../data';
import { Card, Empty, ErrorBox, PageHead, SkelRows } from '../ui';

const LEVELS: [string, string][] = [['', 'Barchasi'], ['info', 'Info'], ['warn', 'Ogohlantirish'], ['error', 'Xato']];
const SOURCES: [string, string][] = [
  ['', 'Barcha manbalar'], ['itc-guardian.service', 'Guardian'], ['itc-gateway.service', 'Panel (gateway)'],
  ['tailscaled.service', 'Tailscale'], ['itc-ts-guard.service', 'Tailscale qo\'riqchisi'], ['ssh.service', 'SSH'],
  ['fail2ban.service', 'fail2ban'], ['docker.service', 'Docker'], ['itc-tunnel.service', 'Cloudflare Tunnel'],
];

function lv(pri: number): [string, string, string] {
  if (pri <= 3) return ['ERROR', 'var(--bad-bg)', 'var(--bad-text)'];
  if (pri === 4) return ['WARN', 'var(--warn-bg)', 'var(--warn-text)'];
  return ['INFO', 'var(--info-bg)', 'var(--info-text)'];
}

export default function Logs() {
  const [level, setLevel] = useState('');
  const [unit, setUnit] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [live, setLive] = useState(true);
  const logs = useData<{ logs: LogRow[] }>('/api/logs', { level, unit, q: query, n: 300 }, live ? 5000 : 0);
  const rows = logs.data?.logs || [];

  function download() {
    const text = rows.map((r) => `${stamp(r.ts)}\t${lv(r.pri)[0]}\t${r.src}\t${r.msg}`).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    a.download = `itc-host-logs-${Date.now()}.txt`; a.click(); URL.revokeObjectURL(a.href);
  }

  return (
    <>
      <PageHead icon={FileText} title="Loglar" sub="Tizim, panel, xavfsizlik va Tailscale jurnallari — bitta oynada, jonli">
        <button className="btn" onClick={download} disabled={!rows.length}><Download size={17} />Yuklab olish</button>
      </PageHead>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <div className="seg" role="group" aria-label="Daraja">
          {LEVELS.map(([k, l]) => <button key={k || 'all'} aria-pressed={level === k} onClick={() => setLevel(k)}>{l}</button>)}
        </div>
        <label className="sr-only" htmlFor="lg-src">Manba</label>
        <Select id="lg-src" className="input" style={{ width: 230, height: 40 }} value={unit} onChange={(e) => setUnit(e.target.value)}>
          {SOURCES.map(([k, l]) => <option key={k || 'all'} value={k}>{l}</option>)}
        </Select>
        <form className="search" style={{ height: 40, flex: '1 1 240px' }} onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }}>
          <Search size={16} /><label htmlFor="lg-q" className="sr-only">Matn bo'yicha qidirish</label>
          <input id="lg-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Matn bo'yicha qidirish va Enter…" />
        </form>
        <button className={`chip ${live ? 'chip-ok' : 'chip-mute'}`} style={{ height: 40, border: 0, padding: '0 14px' }} aria-pressed={live} onClick={() => setLive((x) => !x)}>
          <span className="dot" style={{ background: live ? 'var(--ok)' : 'var(--dim)' }} />{live ? 'Jonli' : 'To\'xtatilgan'}
        </button>
      </div>
      {logs.error && <ErrorBox error={logs.error} onRetry={logs.reload} />}
      <Card>
        {!logs.data ? <SkelRows n={10} h={20} /> : rows.length === 0 ? <Empty icon={FileText} title="Bu filtr bo'yicha log yo'q" /> : (
          <div className="console" style={{ border: 0, maxHeight: 'calc(100vh - 300px)', overflow: 'auto', borderRadius: 16 }}>
            {rows.map((r, i) => {
              const [name, bg, fg] = lv(r.pri);
              return (
                <div key={i} className="log-row" style={r.pri <= 3 ? { background: 'rgba(248,113,113,0.05)' } : undefined}>
                  <span className="dim num">{stamp(r.ts)}</span>
                  <span><span className="lv" style={{ background: bg, color: fg }}>{name}</span></span>
                  <span className="truncate" style={{ color: 'var(--link)' }}>{r.src}</span>
                  <span className="msg">{r.msg}</span>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </>
  );
}
