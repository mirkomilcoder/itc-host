/** Small inline-SVG area chart. No chart library: keeps the bundle small. */
import { useId, useMemo } from 'react';

export function Chart({ data, unit, h = 150 }: { data: number[]; unit: string; h?: number }) {
  const id = useId().replace(/:/g, '');
  const W = 600, pad = 6;
  const { line, area, max } = useMemo(() => {
    const mx = Math.max(...data, 0.0001) * 1.15;
    const pts = data.map((v, i) => [pad + (i / Math.max(1, data.length - 1)) * (W - pad * 2), h - pad - (v / mx) * (h - pad * 2)] as const);
    const l = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
    return { line: l, area: `${l}L${pts[pts.length - 1][0]} ${h}L${pts[0][0]} ${h}Z`, max: mx };
  }, [data, h]);
  return (
    <svg viewBox={`0 0 ${W} ${h}`} width="100%" height={h} preserveAspectRatio="none" role="img" aria-label={`${unit} over the last 7 days, peak ${max.toFixed(1)}`}>
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--ac)" stopOpacity=".35" /><stop offset="1" stopColor="var(--ac)" stopOpacity="0" /></linearGradient></defs>
      {[0.25, 0.5, 0.75].map((q) => <line key={q} x1="0" x2={W} y1={h * q} y2={h * q} stroke="var(--bd)" strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />)}
      <path d={area} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke="var(--ac)" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
