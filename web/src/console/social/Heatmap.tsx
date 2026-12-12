/** GitHub-style contribution graph: 53 weeks × 7 days, Monday first, coloured by how much work each day had. */
import { useMemo, useState, type CSSProperties } from 'react';
import type { Days, Kind } from './types';

export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const KINDS: [Kind, string][] = [['commit', 'commits'], ['deploy', 'deploys'], ['project', 'projects'], ['service', 'services'], ['database', 'databases']];
const total = (d: Days[string] | undefined) => (d ? Object.values(d).reduce((a, n) => a + (n || 0), 0) : 0);

export function Heatmap({ days, t, lang, accent }: { days: Days; t: (s: string) => string; lang: string; accent?: string }) {
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const g = useMemo(() => {
    const today = new Date(); today.setHours(12, 0, 0, 0);
    const end = new Date(today); end.setDate(end.getDate() + (6 - ((end.getDay() + 6) % 7))); // to Sunday of this week
    const start = new Date(end); start.setDate(start.getDate() - 53 * 7 + 1);
    const weeks: { key: string; n: number; future: boolean; date: Date }[][] = [];
    let max = 0, sum = 0;
    const cur = new Date(start);
    for (let w = 0; w < 53; w++) {
      const col = [];
      for (let d = 0; d < 7; d++) {
        const key = dayKey(cur), n = total(days[key]);
        const future = cur > today;
        if (!future) { max = Math.max(max, n); sum += n; }
        col.push({ key, n, future, date: new Date(cur) });
        cur.setDate(cur.getDate() + 1);
      }
      weeks.push(col);
    }
    const months: { w: number; label: string }[] = [];
    weeks.forEach((col, w) => { const d = col[0].date; if (d.getDate() <= 7 && (w > 0 || d.getDate() === 1)) months.push({ w, label: d.toLocaleDateString(lang === 'en' ? 'en-GB' : lang, { month: 'short' }) }); });
    return { weeks, max, sum, months };
  }, [days, lang]);
  const lvl = (n: number) => (n === 0 ? 0 : g.max <= 4 ? Math.min(4, n) : Math.min(4, Math.ceil((n / g.max) * 4)));
  const describe = (key: string, n: number, date: Date) => {
    const when = date.toLocaleDateString(lang === 'en' ? 'en-GB' : lang, { weekday: 'short', day: 'numeric', month: 'long' });
    if (!n) return `${t('No activity')} · ${when}`;
    const parts = KINDS.filter(([k]) => days[key]?.[k]).map(([k, l]) => `${days[key]![k]} ${t(l)}`);
    return `${n} ${t(n === 1 ? 'contribution' : 'contributions')} · ${when}\n${parts.join(' · ')}`;
  };
  return (
    <div className="hmap" style={accent ? { '--hm': accent } as CSSProperties : undefined} onMouseLeave={() => setTip(null)}>
      <div className="hmhd"><b>{g.sum}</b> {t('contributions in the last year')}</div>
      <div className="hmscroll">
        <div className="hmgrid">
          <div className="hmmonths">{g.months.map((m) => <span key={m.w} style={{ gridColumn: m.w + 1 }}>{m.label}</span>)}</div>
          <div className="hmdays"><span /><span>{t('Mon')}</span><span /><span>{t('Wed')}</span><span /><span>{t('Fri')}</span><span /></div>
          <div className="hmcells" role="img" aria-label={`${g.sum} ${t('contributions in the last year')}`}>
            {g.weeks.map((col, w) => col.map((c, d) => (
              <i key={c.key} className={`l${c.future ? 'f' : lvl(c.n)}`} style={{ gridColumn: w + 1, gridRow: d + 1, '--w': w } as CSSProperties}
                onMouseEnter={(e) => { if (c.future) return; const r = (e.target as HTMLElement).getBoundingClientRect(); setTip({ x: r.left + r.width / 2, y: r.top, text: describe(c.key, c.n, c.date) }); }} />
            )))}
          </div>
        </div>
      </div>
      <div className="hmlegend"><span>{t('Less')}</span><i className="l0" /><i className="l1" /><i className="l2" /><i className="l3" /><i className="l4" /><span>{t('More')}</span></div>
      {tip && <div className="hmtip" style={{ left: tip.x, top: tip.y }}>{tip.text.split('\n').map((s, i) => <div key={i} className={i ? 'dim' : ''}>{s}</div>)}</div>}
    </div>
  );
}
