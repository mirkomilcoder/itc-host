import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, Check, Clock, Copy, Download, Pause, Play, Search, WrapText } from 'lucide-react';
import type { Level, LogLine, Section } from './deploy';
import { useCopy } from '../../ui';

type Filter = 'all' | 'error' | 'warn';
const LVL: Partial<Record<Level, string>> = { error: 'ERROR', warn: 'WARN', info: 'INFO', debug: 'DEBUG' };
const FILTERS: [Filter, string][] = [['all', 'Hammasi'], ['error', 'Xatolar'], ['warn', 'Ogohlantirish']];
const keep = (f: Filter, l: Level) => f === 'all' || (f === 'error' ? l === 'error' : l === 'error' || l === 'warn');

function fmtTs(ms: number) {
  const d = new Date(ms);
  return d.toLocaleTimeString('uz-UZ', { hour12: false }) + '.' + String(d.getMilliseconds()).padStart(3, '0');
}

function highlight(text: string, q: string): ReactNode {
  if (!q) return text || ' ';
  const out: ReactNode[] = [];
  const lo = text.toLowerCase();
  let i = 0;
  for (let at = lo.indexOf(q); at >= 0; at = lo.indexOf(q, i)) {
    out.push(text.slice(i, at), <mark key={at}>{text.slice(at, at + q.length)}</mark>);
    i = at + q.length;
  }
  out.push(text.slice(i));
  return out;
}

/**
 * Terminal-style log viewer: search, level filter, timestamps, wrap, follow-tail
 * (scrolling up stops following), copy and download of what is shown.
 * `live` lets the parent pause / resume its polling.
 */
export default function LogViewer({ lines, sections, live, loading, empty = "Log bo'sh", filename = 'log.txt', extra, height = '62vh' }: {
  lines: LogLine[]; sections?: Section[]; live?: { paused: boolean; toggle: () => void }; loading?: boolean;
  empty?: string; filename?: string; extra?: ReactNode; height?: string;
}) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [wrap, setWrap] = useState(true);
  const hasTs = lines.some((l) => l.ts);
  const [showTs, setShowTs] = useState(true);
  const [follow, setFollow] = useState(true);
  const [copied, copyText] = useCopy(1500);
  const box = useRef<HTMLDivElement>(null);
  const ql = q.trim().toLowerCase();

  const shown = useMemo(() => lines.filter((l) => keep(filter, l.level) && (!ql || l.text.toLowerCase().includes(ql) || (l.src || '').toLowerCase().includes(ql))), [lines, filter, ql]);
  const counts = useMemo(() => ({ error: lines.filter((l) => l.level === 'error').length, warn: lines.filter((l) => l.level === 'warn').length }), [lines]);

  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [shown, follow]);

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    if (atEnd !== follow) setFollow(atEnd);
  };
  const toEnd = () => { setFollow(true); if (box.current) box.current.scrollTop = box.current.scrollHeight; };
  const asText = () => shown.map((l) => (l.ts && showTs ? `${new Date(l.ts).toISOString()} ` : '') + (l.raw ?? l.text)).join('\n');

  function download() {
    const url = URL.createObjectURL(new Blob([asText() + '\n'], { type: 'text/plain' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: filename });
    a.click(); URL.revokeObjectURL(url);
  }

  let lastSection = -1;
  return (
    <div className="logv">
      <div className="logv-bar">
        <label className="logv-search">
          <Search size={15} aria-hidden="true" />
          <span className="sr-only">Logdan qidirish</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Qidirish…" spellCheck={false} />
          {ql && <span className="dim num" style={{ fontSize: 12 }}>{shown.length}</span>}
        </label>
        <div className="seg seg-sm" role="group" aria-label="Daraja bo'yicha filtr">
          {FILTERS.map(([k, l]) => (
            <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>
              {l}{k !== 'all' && counts[k] > 0 && <span className={`logv-count ${k}`}>{counts[k]}</span>}
            </button>
          ))}
        </div>
        <span className="grow" />
        {extra}
        {hasTs && <button className="icon-btn sm" aria-pressed={showTs} title="Vaqtni ko'rsatish" aria-label="Vaqtni ko'rsatish" onClick={() => setShowTs((v) => !v)}><Clock size={15} /></button>}
        <button className="icon-btn sm" aria-pressed={wrap} title="Qatorlarni o'rash" aria-label="Qatorlarni o'rash" onClick={() => setWrap((v) => !v)}><WrapText size={15} /></button>
        <button className="icon-btn sm" title="Nusxalash" aria-label="Ko'rinayotgan qatorlarni nusxalash" onClick={() => copyText(asText())} disabled={!shown.length}>{copied ? <Check size={15} /> : <Copy size={15} />}</button>
        <button className="icon-btn sm" title="Yuklab olish" aria-label="Logni yuklab olish" onClick={download} disabled={!shown.length}><Download size={15} /></button>
        {live && (
          <button className="btn btn-sm" onClick={live.toggle} aria-pressed={!live.paused}>
            {live.paused ? <><Play size={14} />Davom etish</> : <><span className="pulse sm" aria-hidden="true" /><Pause size={14} />Pauza</>}
          </button>
        )}
      </div>
      <div ref={box} className={`logv-body ${wrap ? 'wrap' : ''}`} style={{ height }} onScroll={onScroll} role="log" aria-live="off" tabIndex={0}>
        {shown.length === 0 ? (
          <div className="logv-empty">{loading ? 'Yuklanmoqda…' : lines.length ? 'Mos qator topilmadi' : empty}</div>
        ) : shown.map((l) => {
          const head = sections && l.section !== undefined && l.section !== lastSection && filter === 'all' && !ql ? sections[l.section] : null;
          if (l.section !== undefined) lastSection = l.section;
          return (
            <Fragment key={l.n}>
              {head && <div className="logv-sec">{head.title}</div>}
              <div className={`logv-line lv-${l.level}`}>
                <span className="logv-n">{l.n}</span>
                {hasTs && showTs && <span className="logv-ts">{l.ts ? fmtTs(l.ts) : ''}</span>}
                <span className="logv-msg">
                  {l.raw !== undefined && <span className={`logv-lvl ${l.level}`}>{LVL[l.level] || l.level}</span>}
                  {l.src && <span className="logv-src">{l.src}</span>}
                  {highlight(l.text, ql)}
                </span>
              </div>
            </Fragment>
          );
        })}
      </div>
      {!follow && shown.length > 0 && (
        <button className="logv-jump" onClick={toEnd}><ArrowDown size={14} />Oxiriga o'tish</button>
      )}
    </div>
  );
}
