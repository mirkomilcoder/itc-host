import { useT } from '@/i18n';
import { fmtGB, GB, unifiedMemory, type MemPart, type ProcSample } from '@/api/metrics';
import { Card } from './Card';
import { KpiCard } from './KpiCard';

/*
 * Memory KPI: RAM + SWAP as one capacity, without passing SWAP off as RAM.
 * The bar has one segment per storage (width = its share of the capacity),
 * each split into used (solid) and available (tint); the table below keeps
 * the per-storage figures. With SWAP disabled it is a plain RAM card.
 */
export function MemoryCard({ latest }: { latest: ProcSample | null }) {
  const { t } = useT();
  const m = latest ? unifiedMemory(latest) : null;

  if (m && !m.hasRam) {
    // /proc/meminfo lacked MemTotal or any "free" figure: say so instead of showing 0 GB
    return (
      <Card label={t('kpi.ram')}>
        <div className="card__label">{t('kpi.ram')}</div>
        <div className="kpi__value"><span className="kpi__num" style={{ color: 'var(--text-subtle)' }}>—</span></div>
        <div className="card__meta">{t('kpi.noData')}</div>
      </Card>
    );
  }

  const label = m?.hasSwap ? t('kpi.memory') : t('kpi.ram');
  return (
    <KpiCard
      label={label}
      value={m ? m.used / GB : null}
      decimals={m && m.used / GB >= 100 ? 0 : 1}
      unit={m ? `/ ${fmtGB(m.total)} GB` : undefined}
      viz={m && <MemoryBar ram={m.ram} swap={m.hasSwap ? m.swap : null} ramShare={m.ramShare} />}
      sub={
        m && (
          <>
            {`${t('kpi.used', { p: m.pct.toFixed(0) })} · ${t('kpi.free', { n: fmtGB(m.available) })}`}
            <div className="memtable">
              <span className="memtable__h">GB</span>
              <span className="memtable__h">{t('kpi.memUsed')}</span>
              <span className="memtable__h">{t('kpi.memFree')}</span>
              <span className="memtable__h">{t('kpi.memTotal')}</span>
              <Row name="RAM" color="var(--c-ram)" p={m.ram} />
              {m.hasSwap ? (
                <Row name="SWAP" color="var(--c-swap)" p={m.swap} />
              ) : (
                <>
                  <span className="memtable__name" style={{ color: 'var(--text-subtle)' }}>SWAP</span>
                  <span className="memtable__off">{t('kpi.swapOff')}</span>
                </>
              )}
            </div>
          </>
        )
      }
    />
  );
}

function Row({ name, color, p }: { name: string; color: string; p: MemPart }) {
  return (
    <>
      <span className="memtable__name">
        <span className="legend__sw" style={{ background: color, margin: 0 }} />
        {name}
      </span>
      <span className="memtable__num">{fmtGB(p.used)}</span>
      <span className="memtable__num">{fmtGB(p.available)}</span>
      <span className="memtable__num">{fmtGB(p.total)}</span>
    </>
  );
}

function MemoryBar({ ram, swap, ramShare }: { ram: MemPart; swap: MemPart | null; ramShare: number }) {
  const seg = (kind: 'ram' | 'swap', p: MemPart, grow: number) => (
    <div className={`membar__seg membar__seg--${kind}`} style={{ flexGrow: grow, flexBasis: 0 }} title={`${kind.toUpperCase()} ${p.pct.toFixed(0)}% · ${fmtGB(p.used)} / ${fmtGB(p.total)} GB`}>
      <div className="membar__fill" style={{ width: `${Math.min(100, Math.max(0, p.pct))}%` }} />
    </div>
  );
  const aria = `RAM ${ram.pct.toFixed(0)}%` + (swap ? `, SWAP ${swap.pct.toFixed(0)}%` : '');
  return (
    <div className="membar kpi__viz" role="img" aria-label={aria}>
      {seg('ram', ram, swap ? ramShare : 100)}
      {swap && seg('swap', swap, 100 - ramShare)}
    </div>
  );
}
