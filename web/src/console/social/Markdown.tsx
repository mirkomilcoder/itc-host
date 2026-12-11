/**
 * A small, safe Markdown renderer for profile READMEs and chat. It builds React elements only (never HTML strings),
 * so nothing a person writes can run as code. Links open only for http, https and mailto; pictures from other
 * sites are not loaded (the panel's security policy forbids it), so they show as links.
 */
import { Fragment, type ReactNode } from 'react';

const SAFE = /^(https?:\/\/|mailto:)/i;
const safeHref = (u: string) => (SAFE.test(u.trim()) ? u.trim() : null);

/** Inline: `code`, **bold**, *italic* / _italic_, ~~strike~~, [text](url), ![alt](url), bare URLs, @mentions. */
export function inline(text: string, opt: { me?: string; onMention?: (login: string) => void } = {}, key = 'i'): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(~~[^~\n]+~~)|(!?\[[^\]\n]{0,200}\]\([^)\s]{1,500}\))|(\bhttps?:\/\/[^\s<>()]+[^\s<>().,!?;:'"])|((?:^|(?<=\s))[*_][^*_\n]+[*_](?=\s|$|[.,!?]))|(@[A-Za-z0-9-]{1,39})/g;
  let last = 0, m: RegExpExecArray | null, n = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const s = m[0], k = `${key}${n++}`;
    if (m[1]) out.push(<code key={k} className="mdc">{s.slice(1, -1)}</code>);
    else if (m[2]) out.push(<b key={k}>{inline(s.slice(2, -2), opt, k)}</b>);
    else if (m[3]) out.push(<s key={k}>{s.slice(2, -2)}</s>);
    else if (m[4]) {
      const img = s.startsWith('!');
      const mm = s.match(/^!?\[([^\]]*)\]\(([^)]+)\)$/)!;
      const href = safeHref(mm[2]);
      const label = mm[1] || mm[2];
      out.push(href ? <a key={k} href={href} target="_blank" rel="noopener noreferrer nofollow">{img ? `🖼 ${label}` : label}</a> : <Fragment key={k}>{label}</Fragment>);
    } else if (m[5]) out.push(<a key={k} href={s} target="_blank" rel="noopener noreferrer nofollow">{s.replace(/^https?:\/\//, '')}</a>);
    else if (m[6]) out.push(<i key={k}>{s.slice(1, -1)}</i>);
    else if (m[7]) {
      const login = s.slice(1);
      const mine = opt.me && login.toLowerCase() === opt.me.toLowerCase();
      out.push(<button key={k} className={`mention ${mine ? 'me' : ''}`} onClick={(e) => { e.stopPropagation(); opt.onMention?.(login); }}>{s}</button>);
    }
    last = m.index + s.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Block-level Markdown for READMEs. */
export function Markdown({ text, compact = false }: { text: string; compact?: boolean }) {
  const lines = text.replace(/\r/g, '').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0, k = 0;
  const para: string[] = [];
  const flush = () => { if (para.length) { blocks.push(<p key={k++}>{inline(para.join(' '), {}, `p${k}`)}</p>); para.length = 0; } };
  while (i < lines.length) {
    const l = lines[i];
    if (/^```/.test(l)) {
      flush();
      const lang = l.slice(3).trim();
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++]);
      i++;
      blocks.push(<pre key={k++} className="mdpre" data-lang={lang || undefined}><code>{body.join('\n')}</code></pre>);
      continue;
    }
    const h = l.match(/^(#{1,4})\s+(.*)$/);
    if (h) { flush(); const T = (`h${Math.min(4, h[1].length + (compact ? 1 : 0))}`) as 'h1'; blocks.push(<T key={k++} className="mdh">{inline(h[2], {}, `h${k}`)}</T>); i++; continue; }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) { flush(); blocks.push(<hr key={k++} />); i++; continue; }
    if (/^>\s?/.test(l)) {
      flush();
      const q: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ''));
      blocks.push(<blockquote key={k++}>{inline(q.join(' '), {}, `q${k}`)}</blockquote>);
      continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) {
      flush();
      const ordered = /^\s*\d/.test(l);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*+]|\d+[.)])\s+/, ''));
      const L = ordered ? 'ol' : 'ul';
      blocks.push(<L key={k++}>{items.map((it, j) => {
        const task = it.match(/^\[( |x|X)\]\s+(.*)$/);
        return <li key={j} className={task ? 'task' : undefined}>{task ? <><span className={`tk ${task[1] !== ' ' ? 'on' : ''}`} />{inline(task[2], {}, `l${k}${j}`)}</> : inline(it, {}, `l${k}${j}`)}</li>;
      })}</L>);
      continue;
    }
    if (!l.trim()) { flush(); i++; continue; }
    para.push(l.trim());
    i++;
  }
  flush();
  return <div className={`md ${compact ? 'compact' : ''}`}>{blocks}</div>;
}
