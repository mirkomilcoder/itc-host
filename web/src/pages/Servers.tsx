import { Server, ShieldCheck } from 'lucide-react';
import type { Status } from '../api';
import { bytes, duration, pct, rate, useData } from '../data';
import { Card, ErrorBox, PageHead, Ring, Skel, SkelRows } from '../ui';

const CHECK_TEXT: Record<string, string> = { ok: 'Yaxshi', warn: 'Diqqat', crit: 'Xavfli', info: 'Ma\'lumot' };

export default function Servers() {
  const st = useData<Status>('/api/v1/status', undefined, 10000);
  const s = st.data;
  const m = s?.metrics;
  const tsOk = s?.checks.find((c) => c.id === 'tailscale')?.severity === 'ok';

  return (
    <>
      <PageHead icon={Server} title="Serverlar" sub="Uskunangiz, tizim tekshiruvlari va kirish yo'llari" />
      {st.error && <ErrorBox error={st.error} onRetry={st.reload} />}

      <div className={`notice ${s && !tsOk ? 'notice-warn' : 'notice-ok'}`} style={{ alignItems: 'center' }}>
        <ShieldCheck size={26} color={s && !tsOk ? '#FBBF24' : '#4ADE80'} style={{ flex: 'none' }} />
        <span className="grow">
          <b style={{ display: 'block' }}>Tailscale — serverga yagona kirish yo'lingiz {s ? (tsOk ? 'himoyada' : 'TEKSHIRILSIN') : ''}</b>
          <span className="muted">{s?.tailscale_ip || '…'} · qo'riqchi har 2 daqiqada tekshiradi, uzilsa o'zi tiklaydi · panel Tailscale sozlamalarini o'zgartirmaydi</span>
        </span>
      </div>

      <div className="split">
        <Card className="wide" pad>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, paddingTop: 18 }}>
            <span className="stat-icon"><Server size={26} /></span>
            <div className="grow">
              <h2 style={{ fontSize: 20 }}>{s?.hostname || <Skel w={120} h={22} />}</h2>
              <span className="muted">{s ? `${s.os} · ${m?.cores} yadro · ${bytes(m?.mem_total)} RAM` : <Skel w={260} h={14} />}</span>
            </div>
            {s && <span className="chip chip-ok"><span className="dot" style={{ background: 'var(--ok)' }} />Online · {duration(s.uptime)}</span>}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 14, marginTop: 18 }}>
            {[
              ['CPU', m?.cpu ?? null, `yuklama ${m?.load1?.toFixed(2) ?? '—'}`, '#8B5CF6'],
              ['Xotira', m?.mem ?? null, `${bytes(m?.mem_used)} / ${bytes(m?.mem_total)}`, '#3B82F6'],
              ['Disk', m?.disk ?? null, '/ (asosiy)', '#22C55E'],
              ['Yuklama', m?.load1 != null && m.cores ? (m.load1 / m.cores) * 100 : null, m?.temp != null ? `harorat ${m.temp.toFixed(0)}°C` : 'load / yadro', '#F59E0B'],
            ].map(([label, v, sub, c]) => (
              <div key={label as string} style={{ border: '1px solid #251F42', borderRadius: 14, background: 'var(--card-2)', padding: 16, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                {s ? <Ring value={v as number | null} color={c as string} label={label as string} /> : <Skel w={104} h={104} r={52} />}
                <b>{label as string}</b><span className="dim num" style={{ fontSize: 12.5 }}>{sub as string}</span>
              </div>
            ))}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10, marginTop: 16, paddingBottom: 4 }}>
            {[['Tailscale IP', s?.tailscale_ip || '—'], ['Lokal IP', s?.ip || '—'], ['Tarmoq (kirish / chiqish)', `${rate(m?.rx_bps)} / ${rate(m?.tx_bps)}`], ['Swap', bytes(m?.swap_used)]].map(([k, v]) => (
              <div key={k} style={{ border: '1px solid #251F42', borderRadius: 12, padding: '10px 14px' }}>
                <div className="dim" style={{ fontSize: 12 }}>{k}</div><div className="mono truncate">{s ? v : '…'}</div>
              </div>
            ))}
          </div>
        </Card>

        <Card className="narrow" title="Tizim tekshiruvlari" action={s ? <span className="chip chip-ok num">{s.score}/100</span> : undefined}>
          {!s ? <SkelRows n={7} h={28} /> : s.checks.map((c) => (
            <div key={c.id} className="row-line" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 20px' }}>
              <span className="dot" style={{ background: c.severity === 'ok' ? 'var(--ok)' : c.severity === 'warn' ? 'var(--warn)' : c.severity === 'crit' ? 'var(--bad)' : 'var(--info)' }} />
              <span className="grow"><span className="truncate" style={{ display: 'block' }}>{c.title}</span>{c.detail && <span className="dim" style={{ fontSize: 12 }}>{c.detail}</span>}</span>
              <span className="dim" style={{ fontSize: 12 }}>{CHECK_TEXT[c.severity] || c.severity}</span>
            </div>
          ))}
        </Card>
      </div>
      <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>CPU {pct(m?.cpu, 1)} · bir nechta server qo'shish keyingi versiyada.</p>
    </>
  );
}
