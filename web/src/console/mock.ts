/**
 * Typed mocks for things the backend does not have yet. Every function here is listed in docs/console-report.md.
 * Swap the body for a real call when the endpoint exists; callers do not change.
 */
export type Point = number;

/** 7-day usage history (42 points, one per 4 h). Backend has no per-user history yet: derived from the current value. */
export function usageHistory(current: number, seed: number): Point[] {
  let s = seed || 1;
  const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  return Array.from({ length: 42 }, (_, i) => {
    const h = (i * 4) % 24;
    const day = 0.55 + 0.45 * Math.max(0, Math.sin(((h - 8) / 16) * Math.PI));
    return current * (0.6 + 0.6 * day) * (0.9 + r() * 0.2);
  });
}
