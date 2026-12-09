import type { Status } from '../../api';
import { bytes, duration, memory, ramText, rate, useData } from '../../data';
import { Ic } from '../kit';
import { Card, Err, Head, Kpi, Meter, Pill, Skel } from './ui';

const SEV: Record<string, [string, string]> = { ok: ['ok', 'Yaxshi'], warn: ['warn', 'Diqqat'], crit: ['err', 'Xavfli'], info: ['ac', "Ma'lumot"] };
export default function Server() {
  const st = useData<Status>('/api/v1/status', undefined, 10000);
  const s = st.data, m = s?.metrics, mem = memory(m);
  const tsOk = s?.checks.find((c) => c.id === 'tailscale')?.severity === 'ok';
  return (
    <div className="wrap">
      <Head title="Server" sub="Uskuna, tizim tekshiruvlari va kirish yo'llari." />
      <Err e={st.error} retry={st.reload} />
      <div className={`notice ${s && !tsOk ? 'warn' : 'ok'}`}><Ic n="shield" s={18} /><span><b>Tailscale — serverga yagona kirish yo'li {s ? (tsOk ? 'himoyada' : 'tekshirilsin') : ''}.</b> {s?.tailscale_ip || '…'} · qo'riqchi har 2 daqiqada tekshiradi va uzilsa o'zi tiklaydi. Panel Tailscale sozlamalarini o'zgartirmaydi.</span></div>
      <div className="ahero" style={{ marginBottom: 14 }}>
        <span className="sic" style={{ width: 48, height: 48, display: 'grid', placeItems: 'center', borderRadius: 12, background: 'var(--s2)' }}><Ic n="server" s={22} /></span>
        <div className="t"><h1 style={{ fontSize: 22 }}>{s?.hostname || '…'}</h1><p>{s ? `${s.os} · ${m?.cores} yadro · RAM ${ramText(m)}` : ''}</p></div>
        {s && <Pill tone="ok"><i className="live" style={{ width: 7, height: 7 }} />Online · {duration(s.uptime)}</Pill>}
      </div>
      <div className="akpis" style={{ marginTop: 0 }}>
        <Kpi i="cpu" label="CPU" value={m?.cpu != null ? `${m.cpu.toFixed(0)}%` : '—'} pct={m?.cpu} sub={`yuklama ${m?.load1?.toFixed(2) ?? '—'}`} />
        <Kpi i="gauge" label={mem?.hasSwap ? 'Xotira (RAM + SWAP)' : 'Xotira'} value={mem ? `${mem.pct.toFixed(0)}%` : '—'} pct={mem?.pct} sub={mem ? `${bytes(mem.used)} / ${bytes(mem.total)}` : ''} />
        <Kpi i="disk" label="Disk" value={m?.disk != null ? `${m.disk.toFixed(0)}%` : '—'} pct={m?.disk} sub="/ (asosiy)" />
        <Kpi i="activity" label="Yuklama / yadro" value={m?.load1 != null && m.cores ? `${((m.load1 / m.cores) * 100).toFixed(0)}%` : '—'} pct={m?.load1 != null && m.cores ? (m.load1 / m.cores) * 100 : null} sub={m?.temp != null ? `harorat ${m.temp.toFixed(0)}°C` : ''} />
      </div>
      <div className="agrid">
        <Card title="Tarmoq va xotira" i="net" pad>
          {!s ? <Skel n={4} h={22} /> : <div style={{ display: 'grid', gap: 10 }}>
            {([['Tailscale IP', s.tailscale_ip || '—'], ['Lokal IP', s.ip || '—'], ['Tarmoq (kirish / chiqish)', `${rate(m?.rx_bps)} / ${rate(m?.tx_bps)}`], ['RAM', mem ? `${bytes(mem.ram.used)} / ${bytes(mem.ram.total)}` : '—'], ['SWAP', mem?.hasSwap ? `${bytes(mem.swap.used)} / ${bytes(mem.swap.total)}` : mem?.swapKnown ? "o'chirilgan" : '—']] as [string, string][])
              .map(([k, v]) => <div key={k} className="row" style={{ justifyContent: 'space-between', gap: 12 }}><span className="dim">{k}</span><span className="mono">{v}</span></div>)}
            {mem && <><Meter pct={(mem.ram.used / Math.max(1, mem.ram.total)) * 100} /><span className="dim sm">RAM bandligi</span></>}
          </div>}
        </Card>
        <Card title="Tizim tekshiruvlari" i="shield" action={s && <Pill tone={s.score >= 85 ? 'ok' : s.score >= 60 ? 'warn' : 'err'}>{s.score}/100</Pill>}>
          {!s ? <Skel n={6} h={26} /> : s.checks.map((c) => <div key={c.id} className="arow"><span className={`adot ${SEV[c.severity]?.[0] || ''}`} /><span className="m"><b style={{ fontWeight: 500 }}>{c.title}</b>{c.detail && <small>{c.detail}</small>}</span><span className="dim sm">{SEV[c.severity]?.[1]}</span></div>)}
        </Card>
      </div>
    </div>
  );
}
