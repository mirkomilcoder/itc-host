import { useCallback, useEffect, useRef, useState } from 'react';
import { get } from './api';

/**
 * Stale-while-revalidate: a page that was seen before renders instantly from
 * the cache while fresh data loads in the background — no blank flashes when
 * moving between sections.
 */
const cache = new Map<string, unknown>();
const fetchedAt = new Map<string, number>();
const pending = new Map<string, Promise<unknown>>();
const CACHE_MAX = 80; // pages × params; the oldest go first so a long session doesn't hoard memory

function remember(k: string, d: unknown) {
  cache.delete(k); cache.set(k, d); fetchedAt.set(k, Date.now());
  for (const old of cache.keys()) { if (cache.size <= CACHE_MAX) break; cache.delete(old); fetchedAt.delete(old); }
}

/** One request per key at a time: several components polling the same list share it. */
function shared<T>(k: string, path: string, params?: Record<string, string | number | undefined>): Promise<T> {
  let p = pending.get(k);
  if (!p) { p = get<T>(path, params).finally(() => pending.delete(k)); pending.set(k, p); }
  return p as Promise<T>;
}
let inflight = 0;
const listeners = new Set<(n: number) => void>();
function bump(d: number) { inflight += d; listeners.forEach((l) => l(inflight)); }

export function useBusy(): boolean {
  const [n, setN] = useState(inflight);
  useEffect(() => { listeners.add(setN); return () => { listeners.delete(setN); }; }, []);
  return n > 0;
}

export interface Loaded<T> { data: T | undefined; error: string | null; loading: boolean; reload: () => void }

export function useData<T>(path: string | null, params?: Record<string, string | number | undefined>, refreshMs = 0): Loaded<T> {
  const key = path ? path + JSON.stringify(params || {}) : '';
  const [data, setData] = useState<T | undefined>(() => (key ? (cache.get(key) as T | undefined) : undefined));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const keyRef = useRef(key);
  keyRef.current = key;

  // force: after a change (reload) always ask the server; a timer tick skips data another
  // component fetched moments ago
  const load = useCallback(async (force = true) => {
    if (!path) return;
    const k = key;
    if (!force && Date.now() - (fetchedAt.get(k) ?? 0) < refreshMs / 2) {
      setData(cache.get(k) as T);
      return;
    }
    setLoading(true); bump(1);
    try {
      const d = force ? await get<T>(path, params) : await shared<T>(k, path, params);
      remember(k, d);
      if (keyRef.current === k) { setData(d); setError(null); }
    } catch (e) {
      if (keyRef.current === k) setError(e instanceof Error ? e.message : String(e));
    } finally {
      bump(-1);
      if (keyRef.current === k) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, refreshMs]);

  useEffect(() => {
    setData(key ? (cache.get(key) as T | undefined) : undefined);
    load(false);
    if (!refreshMs) return;
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(false); }, refreshMs);
    return () => clearInterval(t);
  }, [key, load, refreshMs]);

  const reload = useCallback(() => { load(true); }, [load]);
  return { data, error, loading, reload };
}

// ---- formatting ----
export const pct = (v: number | null | undefined, digits = 0) => (v == null ? '—' : `${v.toFixed(digits)}%`);

export function bytes(n: number | null | undefined): string {
  if (n == null) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0; let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v < 10 && i > 0 ? v.toFixed(1) : Math.round(v)} ${u[i]}`;
}

export const rate = (bps: number | null | undefined) => (bps == null ? '—' : `${bytes(bps)}/s`);

export function duration(sec: number): string {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  if (d) return `${d} kun ${h} soat`;
  if (h) return `${h} soat ${m} daq`;
  return `${m} daqiqa`;
}

export function ago(ts: number | null | undefined): string {
  if (!ts) return '—';
  const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  if (s < 45) return 'hozirgina';
  if (s < 3600) return `${Math.floor(s / 60)} daqiqa oldin`;
  if (s < 86400) return `${Math.floor(s / 3600)} soat oldin`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} kun oldin`;
  return new Date(ts * 1000).toLocaleDateString('uz-UZ');
}

export const clock = (ts: number) => new Date(ts * 1000).toLocaleTimeString('uz-UZ', { hour12: false });
export const stamp = (ts: number) => new Date(ts * 1000).toLocaleString('uz-UZ', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** "8 GB RAM" as sold, plus what Linux can use when firmware/GPU keep a part ("8 GB (7.1 GB ishlatsa bo'ladi)"). */
export function ramText(m: { mem_total: number; mem_installed?: number | null } | undefined): string {
  if (!m) return '—';
  const inst = m.mem_installed;
  if (!inst || inst < m.mem_total) return bytes(m.mem_total);
  const gb = inst / 1024 ** 3;
  return `${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB (${bytes(m.mem_total)} ishlatsa bo'ladi)`;
}

/* ---------- RAM + SWAP as one memory capacity ---------- */

export interface MemPart { total: number; used: number; free: number; pct: number }
export interface Memory {
  ram: MemPart; swap: MemPart;
  total: number; used: number; free: number; pct: number; // RAM + SWAP combined
  ramShare: number; // RAM's share of the capacity (bar segment width), 0..100
  hasSwap: boolean;
  swapKnown: boolean; // false while an older agent does not report swap_total yet
}

const fin = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
function memPart(total: unknown, used: unknown): MemPart {
  const t = fin(total), u = Math.min(fin(used), t);
  return { total: t, used: u, free: t - u, pct: t > 0 ? (u / t) * 100 : 0 };
}

/** null when RAM figures are missing — show "—", never a made-up 0 GB. No NaN / Infinity. */
export function memory(m: { mem_total?: number | null; mem_used?: number | null; swap_total?: number | null; swap_used?: number | null } | null | undefined): Memory | null {
  if (!m || !(fin(m.mem_total) > 0)) return null;
  const ram = memPart(m.mem_total, m.mem_used);
  const swapKnown = typeof m.swap_total === 'number' && Number.isFinite(m.swap_total);
  const swap = memPart(swapKnown ? m.swap_total : 0, m.swap_used);
  const total = ram.total + swap.total, used = ram.used + swap.used;
  return {
    ram, swap, total, used, free: total - used,
    pct: total > 0 ? (used / total) * 100 : 0,
    ramShare: total > 0 ? (ram.total / total) * 100 : 100,
    hasSwap: swap.total > 0, swapKnown,
  };
}
