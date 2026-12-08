/** Deploy data helpers shared by the project pages: states, triggers, commits, log parsing. */
import type { Deploy } from '../../api';

export type Tone = 'ok' | 'bad' | 'warn' | 'mute' | 'info';

/** Deploy job state → chip tone + label. */
export function deployState(d: Pick<Deploy, 'state'>): { tone: Tone; label: string; key: string } {
  switch (d.state) {
    case 'running': return { tone: 'warn', label: 'Yig\'ilmoqda', key: 'building' };
    case 'success': return { tone: 'ok', label: 'Tayyor', key: 'success' };
    case 'failed': case 'error': return { tone: 'bad', label: 'Xato', key: 'failed' };
    case 'cancelled': return { tone: 'mute', label: "To'xtatildi", key: 'cancelled' };
    default: return { tone: 'mute', label: d.state, key: d.state };
  }
}

const STEP_LABEL: Record<string, string> = {
  start: 'Boshlanmoqda', rollback: 'Oldingi versiya tayyorlanmoqda', clone: 'Kod yuklanmoqda', detect: 'Loyiha turi aniqlanmoqda',
  build: "Docker obraz yig'ilmoqda", proxy: 'Router tekshirilmoqda', health: "Sog'liq tekshiruvi", switch: "Trafik yangi versiyaga o'tmoqda",
};
/** One line about a deploy for status bars: the error, why it stopped, or the step it is in now. */
export function deployLine(d: Pick<Deploy, 'state' | 'step' | 'error'>): string {
  if (d.state === 'running') return `${STEP_LABEL[d.step] || d.step}…`;
  if (d.state === 'failed' || d.state === 'error' || d.state === 'cancelled') return d.error || '';
  return d.state === 'success' ? 'Deploy muvaffaqiyatli tugadi' : '';
}

/** Who/what started a deploy: guardian's poller ("auto"), the GitHub webhook ("github") or a panel user. */
export function trigger(d: Deploy): { label: string; detail: string } {
  if (d.rollback) return { label: 'Rollback', detail: d.by };
  if (d.local) return { label: 'Panel tahrirlari', detail: `@${d.by}` };
  if (d.by === 'auto') return { label: 'Avto-deploy', detail: 'yangi commit topildi' };
  if (d.by === 'github') return { label: 'GitHub push', detail: 'webhook' };
  return { label: 'Qo\'lda', detail: `@${d.by}` };
}

/** "abc1234 Fix login" → sha + message (the deploy job stores `git log -1 --format=%h %s`). */
export function commitOf(d: Deploy): { sha: string; msg: string } | null {
  if (!d.commit) return null;
  const i = d.commit.indexOf(' ');
  return i < 0 ? { sha: d.commit, msg: '' } : { sha: d.commit.slice(0, i), msg: d.commit.slice(i + 1) };
}

/** https://github.com/o/r or git@github.com:o/r.git → https://github.com/o/r (null for other hosts). */
export function repoWeb(repo: string): string | null {
  const m = repo.match(/^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/);
  return m ? `https://github.com/${m[1]}` : null;
}
export const repoShort = (repo: string) => repo.replace(/^https:\/\/github\.com\//, '').replace(/^git@github\.com:/, '').replace(/\.git$/, '');

export function commitUrl(repo: string, sha?: string): string | null {
  const w = repoWeb(repo);
  return w && sha ? `${w}/commit/${sha}` : null;
}

export function took(d: Pick<Deploy, 'started' | 'finished' | 'state'>, now = Date.now() / 1000): string {
  const end = d.finished ?? (d.state === 'running' ? now : undefined);
  if (!end) return '—';
  const s = Math.max(0, Math.round(end - d.started));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

/** 20261201-085000-ab12 → 085000-ab12 (the date is shown next to it anyway) */
export const shortId = (id: string) => id.replace(/^\d{8}-/, '');

// ---------------------------------------------------------------- logs

export type Level = 'error' | 'warn' | 'info' | 'debug' | 'cmd' | 'ok';
export interface LogLine { n: number; text: string; level: Level; ts?: number; section?: number }
export interface Section { title: string; start: number; end: number }

const ERR_RE = /\b(error|err|fatal|critical|crit|exception|traceback|panic|failed)\b|\w(Error|Exception):|✗/i;
const WARN_RE = /\b(warn|warning|deprecated)\b/i;
const DEBUG_RE = /\b(debug|trace)\b/i;

export function levelOf(text: string): Level {
  if (text.startsWith('$ ')) return 'cmd';
  if (text.startsWith('✓')) return 'ok';
  if (ERR_RE.test(text)) return 'error';
  if (WARN_RE.test(text)) return 'warn';
  if (DEBUG_RE.test(text)) return 'debug';
  return 'info';
}

/** The deploy job writes "==> Title" before each stage; everything after belongs to that stage. */
export function parseBuildLog(text: string): { lines: LogLine[]; sections: Section[] } {
  const lines: LogLine[] = [];
  const sections: Section[] = [];
  for (const raw of text.replace(/\n$/, '').split('\n')) {
    if (raw.startsWith('==> ')) {
      if (sections.length) sections[sections.length - 1].end = lines.length;
      sections.push({ title: raw.slice(4).trim(), start: lines.length, end: lines.length });
      continue;
    }
    if (!raw.trim()) continue; // the job writes a blank line before every stage
    lines.push({ n: lines.length + 1, text: raw, level: levelOf(raw), section: sections.length ? sections.length - 1 : undefined });
  }
  if (sections.length) sections[sections.length - 1].end = lines.length;
  return { lines, sections };
}

/** `docker logs --timestamps`: "2026-12-01T10:00:00.123456789Z msg". stdout and stderr arrive one after the other — sort by time. */
export function parseRuntimeLog(text: string): LogLine[] {
  const out: LogLine[] = [];
  for (const raw of text.split('\n')) {
    if (!raw) continue;
    const m = raw.match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)\s?(.*)$/);
    const ts = m ? Date.parse(m[1].replace(/(\.\d{3})\d+Z$/, '$1Z')) : undefined;
    const msg = m ? m[2] : raw;
    out.push({ n: 0, text: msg, level: levelOf(msg), ts: Number.isNaN(ts) ? undefined : ts });
  }
  out.sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0));
  out.forEach((l, i) => { l.n = i + 1; });
  return out;
}

/** Stage list for the timeline: which stage ran, which failed, which is running now. */
export function stages(sections: Section[], d: Pick<Deploy, 'state'>): { title: string; state: 'done' | 'active' | 'failed' }[] {
  return sections.map((s, i) => {
    const last = i === sections.length - 1;
    if (!last) return { title: s.title, state: 'done' };
    return { title: s.title, state: d.state === 'running' ? 'active' : d.state === 'success' ? 'done' : 'failed' };
  });
}
