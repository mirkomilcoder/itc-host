/** Charts for Metrika, drawn as plain SVG in pixel space (no chart library: the bundle stays small).
 *  One y-axis per chart, thin marks, recessive grid, a crosshair + tooltip on hover, and a legend with totals
 *  so a series is never told apart by colour alone. Colours come from CSS variables (light and dark steps). */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

export interface Bucket { t: number; [k: string]: number }
export interface SeriesDef { key: string; label: string; color: string }

// ---- number formats

export function fmtNum(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(a >= 1e10 ? 0 : 1) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
  if (a >= 1e4) return (v / 1e3).toFixed(0) + 'k';
  if (a >= 1e3) return (v / 1e3).toFixed(1) + 'k';
  return String(Math.round(v));
}
export function fmtBytes(v: number): string {
  const u = ['B', 'kB', 'MB', 'GB', 'TB'];
  let i = 0, x = v;
  while (x >= 1000 && i < u.length - 1) { x /= 1000; i++; }
  return `${x >= 100 || i === 0 ? Math.round(x) : x.toFixed(1)} ${u[i]}`;
}
export const fmtPct = (r: number) => `${(r * 100).toFixed(r > 0 && r < 0.001 ? 2 : r < 0.1 ? 1 : 0)}%`;

export function locale(lang: string) { return lang === 'uz' ? 'uz-UZ' : lang === 'ru' ? 'ru-RU' : 'en-GB'; }
export function fmtTime(t: number, step: number, lang: string, long = false): string {
  const d = new Date(t * 1000);
  const loc = locale(lang);
  try {
    if (step >= 86400) return d.toLocaleDateString(loc, { day: 'numeric', month: 'short' });
    if (step >= 3600 && !long) return d.toLocaleString(loc, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    return d.toLocaleString(loc, long ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' });
  } catch {
    return d.toISOString().slice(5, 16).replace('T', ' ');
  }
}

/** "Nice" axis maximum and three to four ticks under it. */
function niceTicks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) || p * 10;
  const out: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) out.push(v);
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}

export function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    setW(Math.round(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

// ---- sparkline (KPI cards): one series, no axes

export function Spark({ data, color = 'var(--v1)' }: { data: number[]; color?: string }) {
  const W = 120, H = 34;
  const d = useMemo(() => {
    if (data.length < 2) return '';
    const mx = Math.max(...data, 1e-9);
    return data.map((v, i) => `${i ? 'L' : 'M'}${((i / (data.length - 1)) * W).toFixed(1)} ${(H - 2 - (v / mx) * (H - 4)).toFixed(1)}`).join('');
  }, [data]);
  return <svg className="mx-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">{d && <path d={d} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />}</svg>;
}

// ---- time chart: a line (one or more series) or stacked bars, with crosshair + tooltip

export function TimeChart({ data, series, kind, fmt, step, lang, h = 220, label }: {
  data: Bucket[]; series: SeriesDef[]; kind: 'line' | 'stack'; fmt: (v: number) => string; step: number; lang: string; h?: number; label: string;
}) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const padL = 46, padR = 8, padT = 10, padB = 24;
  const n = data.length;
  const iw = Math.max(10, W - padL - padR), ih = h - padT - padB;
  const totals = (b: Bucket) => series.reduce((a, s) => a + (b[s.key] || 0), 0);
  const max = useMemo(() => Math.max(0, ...data.map((b) => (kind === 'stack' ? totals(b) : Math.max(...series.map((s) => b[s.key] || 0))))), [data, series, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const y = (v: number) => padT + ih - (v / top) * ih;
  const slot = iw / Math.max(1, n);
  const x = (i: number) => padL + (kind === 'stack' ? slot * i + slot / 2 : n > 1 ? (i / (n - 1)) * iw : iw / 2);
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 90))));

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left - padL;
    const i = kind === 'stack' ? Math.floor(px / slot) : Math.round((px / iw) * (n - 1));
    setHover(i >= 0 && i < n ? i : null);
  };
  const hb = hover != null ? data[hover] : null;
  const barW = Math.max(1, Math.min(22, slot - (slot > 6 ? 2 : 0.5)));

  return (
    <div className="mx-tc" ref={ref}>
      {W > 0 && n > 0 && (
        <svg width={W} height={h} role="img" aria-label={label} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
          {ticks.map((v) => (
            <g key={v}><line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} className={v === 0 ? 'mx-base' : 'mx-grid'} />
              <text x={padL - 8} y={y(v) + 4} textAnchor="end" className="mx-ax">{fmt(v)}</text></g>
          ))}
          {data.map((b, i) => (i % every === 0 ? <text key={b.t} x={x(i)} y={h - 6} textAnchor="middle" className="mx-ax">{fmtTime(b.t, step, lang)}</text> : null))}
          {kind === 'stack' ? data.map((b, i) => {
            let acc = 0;
            const segs = series.map((s) => { const v = b[s.key] || 0; const y0 = y(acc); acc += v; return { s, v, y0, y1: y(acc) }; }).filter((g) => g.v > 0);
            return (
              <g key={b.t} opacity={hover == null || hover === i ? 1 : 0.45}>
                {segs.map((g, k) => {
                  const isTop = k === segs.length - 1;
                  const hgt = Math.max(0, g.y0 - g.y1 - (k > 0 ? 1 : 0)); // 1px surface gap between segments
                  const rx = isTop ? Math.min(3, barW / 2, hgt) : 0;
                  const x0 = x(i) - barW / 2;
                  return isTop && rx > 0
                    ? <path key={g.s.key} fill={g.s.color} d={`M${x0} ${g.y1 + hgt}V${g.y1 + rx}Q${x0} ${g.y1} ${x0 + rx} ${g.y1}H${x0 + barW - rx}Q${x0 + barW} ${g.y1} ${x0 + barW} ${g.y1 + rx}V${g.y1 + hgt}Z`} />
                    : <rect key={g.s.key} x={x0} y={g.y1} width={barW} height={hgt} fill={g.s.color} />;
                })}
              </g>
            );
          }) : series.map((s) => {
            const pts = data.map((b, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(b[s.key] || 0).toFixed(1)}`).join('');
            return (
              <g key={s.key}>
                {series.length === 1 && <path d={`${pts}L${x(n - 1)} ${y(0)}L${x(0)} ${y(0)}Z`} fill={s.color} opacity=".1" />}
                <path d={pts} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" />
              </g>
            );
          })}
          {hb && hover != null && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={padT} y2={padT + ih} className="mx-cross" />
              {kind === 'line' && series.map((s) => <circle key={s.key} cx={x(hover)} cy={y(hb[s.key] || 0)} r="4.5" fill={s.color} className="mx-dot" />)}
            </g>
          )}
        </svg>
      )}
      {hb && hover != null && (
        <div className="mx-tip" style={{ left: Math.min(Math.max(x(hover) + 12, 0), Math.max(0, W - 200)), top: 6 }}>
          <div className="mx-tip-h">{fmtTime(hb.t, step, lang, true)}</div>
          {series.map((s) => <div key={s.key} className="mx-tip-r"><i style={{ background: s.color }} /><span>{s.label}</span><b>{fmt(hb[s.key] || 0)}</b></div>)}
          {kind === 'stack' && series.length > 1 && <div className="mx-tip-r mx-tip-t"><span /><span>Σ</span><b>{fmt(totals(hb))}</b></div>}
        </div>
      )}
    </div>
  );
}

/** Legend with each series' total for the period (identity never by colour alone). */
export function Legend({ items }: { items: { label: ReactNode; color: string; value: string }[] }) {
  return <div className="mx-leg">{items.map((it, i) => <span key={i}><i style={{ background: it.color }} />{it.label}<b>{it.value}</b></span>)}</div>;
}

/** A ranked list with a bar behind each row (top paths, countries…). */
export function TopList({ rows, total, render, empty, fmt = fmtNum }: {
  rows: { k: string; n: number }[]; total: number; render?: (k: string) => ReactNode; empty: string; fmt?: (v: number) => string;
}) {
  if (!rows.length) return <div className="mx-none">{empty}</div>;
  const max = Math.max(...rows.map((r) => r.n), 1);
  return (
    <div className="mx-top" role="list">
      {rows.map((r) => (
        <div key={r.k} className="mx-top-r" role="listitem" title={`${r.k || '—'}: ${r.n}`}>
          <i style={{ width: `${(r.n / max) * 100}%` }} />
          <span className="mx-top-k">{render ? render(r.k) : r.k || '—'}</span>
          <span className="mx-top-v">{fmt(r.n)}{total > 0 && <small>{fmtPct(r.n / total)}</small>}</span>
        </div>
      ))}
    </div>
  );
}

/** "UZ" → 🇺🇿 (regional indicator letters). */
export function flag(cc: string): string {
  if (!/^[A-Z]{2}$/.test(cc)) return '🌐';
  return String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}
