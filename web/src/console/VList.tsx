/** Virtual list with fixed row height: only the rows on screen are in the DOM (100k lines stay smooth). */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export function VList<T>({ items, rowH, render, className, follow = false, label }: { items: T[]; rowH: number; render: (it: T, i: number) => ReactNode; className?: string; follow?: boolean; label?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [h, setH] = useState(600);
  const stick = useRef(true);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(() => setH(el.clientHeight));
    ro.observe(el); setH(el.clientHeight);
    return () => ro.disconnect();
  }, []);
  // follow mode: stay at the bottom while the person has not scrolled up
  useEffect(() => { const el = ref.current; if (follow && el && stick.current) el.scrollTop = el.scrollHeight; }, [items, follow]);
  const first = Math.max(0, Math.floor(top / rowH) - 10);
  const last = Math.min(items.length, Math.ceil((top + h) / rowH) + 10);
  const rows: ReactNode[] = [];
  for (let i = first; i < last; i++) rows.push(<div key={i} style={{ position: 'absolute', top: i * rowH, left: 0, right: 0, height: rowH }}>{render(items[i], i)}</div>);
  return (
    <div ref={ref} className={className} role="log" aria-label={label} tabIndex={0} onScroll={(e) => { const el = e.currentTarget; setTop(el.scrollTop); stick.current = el.scrollTop + el.clientHeight >= el.scrollHeight - rowH * 2; }}>
      <div style={{ position: 'relative', height: items.length * rowH, minWidth: '100%' }}>{rows}</div>
    </div>
  );
}
