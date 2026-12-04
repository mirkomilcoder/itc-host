import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseUpgradable } from './pages/UpdatesPage';
import { parseFail2ban, parseSshd, parseUfw, securityScore } from './pages/SecurityPage';
import { fmtGB, GB, memFromKv, parseProc, unifiedMemory } from './api/metrics';
import { parseJournalLine } from './api/journal';

/* Fixtures in __fixtures__ are real outputs captured from the Ubuntu 26.04 VM. */
const fx = (name: string) => readFileSync(join(__dirname, '__fixtures__', name), 'utf8');

describe('apt list --upgradable', () => {
  it('parses packages and flags security updates', () => {
    const out = [
      'Listing...',
      'openssl/resolute-updates,resolute-security 3.5.2-1ubuntu1.1 amd64 [upgradable from: 3.5.2-1ubuntu1]',
      'curl/resolute-updates 8.14.1-2ubuntu1.2 amd64 [upgradable from: 8.14.1-2ubuntu1.1]',
    ].join('\n');
    const pkgs = parseUpgradable(out);
    expect(pkgs).toHaveLength(2);
    expect(pkgs[0]).toEqual({ name: 'openssl', from: '3.5.2-1ubuntu1', to: '3.5.2-1ubuntu1.1', security: true });
    expect(pkgs[1].security).toBe(false);
  });
  it('handles the real "nothing to upgrade" output', () => {
    expect(parseUpgradable(fx('apt.txt'))).toEqual([]);
  });
});

describe('security parsers (real VM output)', () => {
  it('ufw: active with SSH, Tailscale and LAN rules', () => {
    const u = parseUfw(fx('ufw.txt'));
    expect(u.active).toBe(true);
    expect(u.rules.some((r) => r.startsWith('22/tcp') && r.includes('LIMIT'))).toBe(true);
    expect(u.rules.some((r) => r.includes('9090'))).toBe(true);
  });
  it('fail2ban: empty ban list parses to zero', () => {
    expect(parseFail2ban(fx('fail2ban.txt'))).toEqual({ banned: [], total: 0 });
  });
  it('fail2ban: lists banned IPs', () => {
    const f = parseFail2ban('   |- Total banned:\t7\n   `- Banned IP list:\t203.0.113.5 198.51.100.9');
    expect(f).toEqual({ banned: ['203.0.113.5', '198.51.100.9'], total: 7 });
  });
  it('sshd -T: hardened config is detected', () => {
    expect(parseSshd(fx('sshd.txt'))).toEqual({ password: false, root: false });
  });
  it('score: hardened server with no pending updates scores 100', () => {
    const s = securityScore({ ufw: parseUfw(fx('ufw.txt')), f2b: parseFail2ban(fx('fail2ban.txt')), ssh: parseSshd(fx('sshd.txt')), securityUpdates: 0 });
    expect(s).toEqual({ score: 100, recs: [] });
  });
  it('score: problems lower the score and produce recommendations', () => {
    const s = securityScore({ ufw: { active: false, rules: [] }, f2b: null, ssh: { password: true, root: true }, securityUpdates: 3 });
    expect(s.score).toBeLessThan(30);
    expect(s.recs).toEqual(['sec.rec.ufw', 'sec.rec.f2b', 'sec.rec.password', 'sec.rec.root', 'sec.rec.updates']);
  });
});

describe('/proc parsing (real VM output)', () => {
  it('does not mistake meminfo lines for network interfaces (NaN regression)', () => {
    const p = parseProc(fx('proc.txt'));
    expect(Number.isFinite(p.counters.rx)).toBe(true);
    expect(Number.isFinite(p.counters.tx)).toBe(true);
    expect(p.counters.rx).toBeGreaterThan(0);
    expect(p.mem.total).toBeGreaterThan(1e9);
    expect(p.cores).toBe(2);
  });
});

const KB = 1024;
const meminfo = (kv: Record<string, number>) =>
  Object.entries(kv).map(([k, v]) => `${k}:${' '.repeat(8)}${v} kB`).join('\n') + '\n';

describe('/proc/meminfo: RAM + SWAP', () => {
  it('parses RAM and SWAP from the real VM (swap disabled there)', () => {
    const m = parseProc(fx('proc.txt')).mem;
    expect(m.total).toBe(2194944 * KB);
    expect(m.available).toBe(1607528 * KB);
    expect(m.used).toBe((2194944 - 1607528) * KB);
    expect(m.swapTotal).toBe(0);
    expect(m.swapUsed).toBe(0);
  });

  it('parses SWAP total and used', () => {
    const m = parseProc(meminfo({ MemTotal: 16e6, MemAvailable: 12e6, SwapTotal: 32e6, SwapFree: 30e6 })).mem;
    expect(m.swapTotal).toBe(32e6 * KB);
    expect(m.swapUsed).toBe(2e6 * KB);
    expect(m.used).toBe(4e6 * KB);
  });

  it('missing fields never give negative or invented values', () => {
    // old kernel: no MemAvailable
    expect(memFromKv({ MemTotal: 1000, MemFree: 100, Buffers: 50, Cached: 250 })).toEqual({ total: 1000, used: 600, available: 400, swapTotal: 0, swapUsed: 0 });
    // no free figure at all -> RAM unknown, not 100% used
    expect(memFromKv({ MemTotal: 1000 }).total).toBe(0);
    // SwapFree missing -> unknown, not "full"
    expect(memFromKv({ MemTotal: 1000, MemAvailable: 500, SwapTotal: 800 }).swapUsed).toBe(0);
    // inconsistent numbers are clamped
    const m = memFromKv({ MemTotal: 1000, MemAvailable: 5000, SwapTotal: 100, SwapFree: 900 });
    expect(m.used).toBe(0);
    expect(m.swapUsed).toBe(0);
    expect(parseProc('').mem).toEqual({ total: 0, used: 0, available: 0, swapTotal: 0, swapUsed: 0 });
  });
});

describe('unifiedMemory', () => {
  const finite = (u: ReturnType<typeof unifiedMemory>) =>
    [u.total, u.used, u.available, u.pct, u.ramShare, u.ram.pct, u.swap.pct].every(Number.isFinite);

  it('adds RAM and SWAP into one capacity, keeping each part', () => {
    const u = unifiedMemory({ memTotal: 16 * GB, memUsed: 6 * GB, swapTotal: 32 * GB, swapUsed: 2 * GB });
    expect(u.total).toBe(48 * GB);
    expect(u.used).toBe(8 * GB);
    expect(u.available).toBe(40 * GB);
    expect(u.pct).toBeCloseTo((8 / 48) * 100);
    expect(u.ramShare).toBeCloseTo((16 / 48) * 100);
    expect(u.ram).toEqual({ total: 16 * GB, used: 6 * GB, available: 10 * GB, pct: 37.5 });
    expect(u.swap).toEqual({ total: 32 * GB, used: 2 * GB, available: 30 * GB, pct: 6.25 });
    expect(u.hasSwap).toBe(true);
  });

  it('SWAP disabled = RAM only', () => {
    const u = unifiedMemory({ memTotal: 8 * GB, memUsed: 2 * GB, swapTotal: 0, swapUsed: 0 });
    expect(u.hasSwap).toBe(false);
    expect(u.total).toBe(8 * GB);
    expect(u.pct).toBe(25);
    expect(u.ramShare).toBe(100);
    expect(u.swap.pct).toBe(0);
  });

  it('zero / unavailable memory: no NaN or Infinity', () => {
    const u = unifiedMemory({ memTotal: 0, memUsed: 0, swapTotal: 0, swapUsed: 0 });
    expect(u.hasRam).toBe(false);
    expect(u.pct).toBe(0);
    expect(finite(u)).toBe(true);
    const bad = unifiedMemory({ memTotal: NaN, memUsed: Infinity, swapTotal: -5, swapUsed: NaN });
    expect(finite(bad)).toBe(true);
    expect(bad.total).toBe(0);
  });

  it('RAM full and SWAP full', () => {
    const u = unifiedMemory({ memTotal: 4 * GB, memUsed: 4 * GB, swapTotal: 2 * GB, swapUsed: 2 * GB });
    expect(u.ram.pct).toBe(100);
    expect(u.swap.pct).toBe(100);
    expect(u.pct).toBe(100);
    expect(u.available).toBe(0);
    // used above total (racy sample) is clamped
    expect(unifiedMemory({ memTotal: GB, memUsed: 2 * GB, swapTotal: 0, swapUsed: 0 }).ram.pct).toBe(100);
  });

  it('large values (TB-class hosts)', () => {
    const u = unifiedMemory({ memTotal: 4096 * GB, memUsed: 1024 * GB, swapTotal: 8192 * GB, swapUsed: 0 });
    expect(u.total).toBe(12288 * GB);
    expect(fmtGB(u.total)).toBe('12288');
    expect(fmtGB(1.25 * GB)).toBe('1.3');
    expect(fmtGB(NaN)).toBe('—');
  });
});

describe('journal JSON', () => {
  it('maps priority and decodes byte-array messages', () => {
    const e = parseJournalLine(JSON.stringify({ __CURSOR: 'c1', __REALTIME_TIMESTAMP: '1700000000000000', PRIORITY: '4', SYSLOG_IDENTIFIER: 'sshd', MESSAGE: [104, 105] }));
    expect(e).toMatchObject({ id: 'c1', level: 'warn', source: 'sshd', message: 'hi' });
  });
  it('ignores garbage lines', () => {
    expect(parseJournalLine('not json')).toBeNull();
  });
});
