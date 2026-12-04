import { runAction } from './run';

/*
 * Live host metrics from /proc (no extra daemon). CPU % and network speed
 * need two samples, so `ProcSampler` keeps the previous counters.
 */

export interface ProcSample {
  cpuPct: number | null; // null on the very first sample
  cores: number;
  load1: number;
  memTotal: number; // bytes; 0 = RAM figures unavailable
  memUsed: number;
  swapTotal: number; // 0 = SWAP disabled (or unknown)
  swapUsed: number;
  rxBps: number | null; // bits/s
  txBps: number | null;
}

export interface DiskSample {
  size: number;
  used: number;
  avail: number;
}

interface Counters {
  t: number;
  cpuIdle: number;
  cpuTotal: number;
  rx: number;
  tx: number;
}

// Interfaces that would double-count traffic (virtual / container bridges).
const VIRTUAL_IF = /^(lo|docker\d*|br-|veth|virbr|tailscale|vnet|cni|flannel|kube)/;

export interface ProcMem {
  total: number;
  used: number;
  available: number;
  swapTotal: number;
  swapUsed: number;
}

export function parseProc(text: string): { counters: Omit<Counters, 't'>; cores: number; load1: number; mem: ProcMem } {
  let cpuIdle = 0, cpuTotal = 0, cores = 0, rx = 0, tx = 0, load1 = 0;
  const mem: Record<string, number> = {};

  for (const line of text.split('\n')) {
    if (line.startsWith('cpu ')) {
      const v = line.trim().split(/\s+/).slice(1).map(Number);
      // user nice system idle iowait irq softirq steal (guest is already in user)
      cpuTotal = v.slice(0, 8).reduce((a, b) => a + b, 0);
      cpuIdle = v[3] + (v[4] ?? 0);
    } else if (/^cpu\d+ /.test(line)) {
      cores++;
    } else if (/^[A-Za-z_()]+:\s+\d+ kB$/.test(line)) {
      const [k, v] = line.split(/:\s+/);
      mem[k] = parseInt(v, 10) * 1024;
    } else if (/^\d+\.\d+ \d+\.\d+ \d+\.\d+ /.test(line)) {
      load1 = parseFloat(line);
    } else if (line.includes(':') && /^\s*[\w.@-]+:\s*\d/.test(line)) {
      const [name, rest] = line.split(':');
      const f = rest.trim().split(/\s+/).map(Number);
      // /proc/meminfo has lines like "HugePages_Total: 0" — real /proc/net/dev rows have 16 counters
      if (f.length < 16 || f.some(Number.isNaN)) continue;
      if (VIRTUAL_IF.test(name.trim())) continue;
      rx += f[0];
      tx += f[8];
    }
  }

  return {
    counters: { cpuIdle, cpuTotal, rx, tx },
    cores: cores || 1,
    load1,
    mem: memFromKv(mem),
  };
}

const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);

/*
 * /proc/meminfo fields (bytes) -> RAM/SWAP figures. Mirrors agent meminfo():
 * missing fields never yield negative or invented values. No "free" figure at
 * all means RAM is unknown (total 0); MemAvailable falls back to
 * MemFree + Buffers + Cached (kernels < 3.14); SWAP without SwapFree is 0.
 */
export function memFromKv(kv: Record<string, number>): ProcMem {
  let total = kv.MemTotal ?? 0;
  let available: number;
  if (kv.MemAvailable !== undefined) available = kv.MemAvailable;
  else if (kv.MemFree !== undefined) available = kv.MemFree + (kv.Buffers ?? 0) + (kv.Cached ?? 0);
  else total = available = 0;
  total = clamp(total, 0, Infinity);
  available = clamp(available, 0, total);
  const swapTotal = kv.SwapFree !== undefined ? clamp(kv.SwapTotal ?? 0, 0, Infinity) : 0;
  const swapFree = clamp(kv.SwapFree ?? 0, 0, swapTotal);
  return { total, used: total - available, available, swapTotal, swapUsed: swapTotal - swapFree };
}

export interface MemPart {
  total: number; // bytes
  used: number;
  available: number;
  pct: number; // 0..100 of this part
}

export interface UnifiedMemory {
  ram: MemPart;
  swap: MemPart;
  total: number; // RAM + SWAP capacity
  used: number;
  available: number;
  pct: number; // combined usage 0..100
  ramShare: number; // RAM's share of the combined capacity, 0..100 (segment width)
  hasRam: boolean;
  hasSwap: boolean;
}

function part(total: number, used: number): MemPart {
  const t = clamp(total, 0, Infinity);
  const u = clamp(used, 0, t);
  return { total: t, used: u, available: t - u, pct: t > 0 ? (u / t) * 100 : 0 };
}

/** RAM + SWAP as one capacity, keeping each part. Never NaN / Infinity. */
export function unifiedMemory(s: Pick<ProcSample, 'memTotal' | 'memUsed' | 'swapTotal' | 'swapUsed'>): UnifiedMemory {
  const ram = part(s.memTotal, s.memUsed);
  const swap = part(s.swapTotal, s.swapUsed);
  const total = ram.total + swap.total;
  const used = ram.used + swap.used;
  return {
    ram,
    swap,
    total,
    used,
    available: total - used,
    pct: total > 0 ? (used / total) * 100 : 0,
    ramShare: total > 0 ? (ram.total / total) * 100 : 0,
    hasRam: ram.total > 0,
    hasSwap: swap.total > 0,
  };
}

export class ProcSampler {
  private prev: Counters | null = null;

  async sample(): Promise<ProcSample> {
    const out = await runAction('metrics.proc', {});
    const p = parseProc(out);
    const now = { ...p.counters, t: performance.now() };
    let cpuPct: number | null = null, rxBps: number | null = null, txBps: number | null = null;

    // Two samples closer than 0.5 s give absurd rates (e.g. React StrictMode
    // double effects): keep the previous counters and report no rate yet.
    if (this.prev && now.t - this.prev.t < 500) {
      return { cpuPct: null, cores: p.cores, load1: p.load1, memTotal: p.mem.total, memUsed: p.mem.used, swapTotal: p.mem.swapTotal, swapUsed: p.mem.swapUsed, rxBps: null, txBps: null };
    }
    if (this.prev) {
      const dTotal = now.cpuTotal - this.prev.cpuTotal;
      const dIdle = now.cpuIdle - this.prev.cpuIdle;
      if (dTotal > 0) cpuPct = Math.max(0, Math.min(100, (1 - dIdle / dTotal) * 100));
      const dt = (now.t - this.prev.t) / 1000;
      if (dt > 0) {
        rxBps = Math.max(0, ((now.rx - this.prev.rx) * 8) / dt);
        txBps = Math.max(0, ((now.tx - this.prev.tx) * 8) / dt);
      }
    }
    this.prev = now;
    return { cpuPct, cores: p.cores, load1: p.load1, memTotal: p.mem.total, memUsed: p.mem.used, swapTotal: p.mem.swapTotal, swapUsed: p.mem.swapUsed, rxBps, txBps };
  }
}

export async function sampleDisk(): Promise<DiskSample> {
  const out = await runAction('metrics.disk', {});
  const [size, used, avail] = out.trim().split('\n')[1].trim().split(/\s+/).map(Number);
  return { size, used, avail };
}

export interface UnitState {
  id: string;
  load: string;
  active: string;
  sub: string;
}

export async function keyUnitStates(units: string[]): Promise<UnitState[]> {
  const out = await runAction('services.keyStatus', { units });
  return out
    .trim()
    .split(/\n\s*\n/)
    .map((block) => {
      const kv = Object.fromEntries(block.split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
      return { id: kv.Id ?? '?', load: kv.LoadState ?? '?', active: kv.ActiveState ?? '?', sub: kv.SubState ?? '?' };
    });
}

export const GB = 1024 ** 3;

/** Bytes -> GB text: 1 decimal below 100 GB, whole numbers above. Never "NaN". */
export const fmtGB = (b: number) => {
  if (!Number.isFinite(b)) return '—';
  const g = Math.max(0, b) / GB;
  return g >= 100 ? g.toFixed(0) : g.toFixed(1);
};
