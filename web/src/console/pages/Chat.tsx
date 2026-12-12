/**
 * Chat: one global room for everyone and private two-person conversations on the left, the conversation in the
 * middle, members on the right. A message takes one kind of mark, a star.
 * Live over one WebSocket; everything a person writes is shown as text (see social/Markdown inline()).
 */
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as RKE } from 'react';
import { get, post } from '../../api';
import { useData } from '../../data';
import { useSession } from '../../session';
import { navigate } from '../../ui';
import { Ic } from '../kit';
import { useT } from '../i18n';
import { confirmBox, toast, usePrefs } from '../store';
import { DecoAv, LevelPill, NameFx, TIER } from '../social/cosmetics';
import { inline } from '../social/Markdown';
import { cards, putCards, sendLive, useCardsVersion, useConnected, useLive, useOnline, type LiveEvent } from '../social/live';
import { openCard, presenceOf, ROLE_LABEL } from '../social/ProfileCard';
import type { Card, Dm, Msg } from '../social/types';

const GLOBAL = 'umumiy';
const EMOJI = ['😀', '😂', '🥹', '😍', '😎', '🤔', '😴', '🤯', '🥳', '😭', '😤', '🙏', '👍', '👎', '👏', '🙌', '💪', '🫡', '❤️', '🔥', '✨', '🎉', '🚀', '💯', '👀', '✅', '❌', '⚡', '🐛', '☕', '💻', '🤖'];
const GROUP_GAP = 7 * 60;

const dmOf = (a: number, b: number) => `dm:${Math.min(a, b)}:${Math.max(a, b)}`;
const peerOf = (ch: string, me: number) => { const m = /^dm:(\d+):(\d+)$/.exec(ch); return m ? (+m[1] === me ? +m[2] : +m[1]) : null; };
const urlCh = (me: number) => { const p = Number(new URLSearchParams(location.search).get('dm')); return p > 0 && p !== me ? dmOf(me, p) : GLOBAL; };
const dayLabel = (ts: number, lang: string, t: (s: string) => string) => {
  const d = new Date(ts * 1000), now = new Date();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return t('Today');
  if (d.toDateString() === y.toDateString()) return t('Yesterday');
  return d.toLocaleDateString(lang === 'en' ? 'en-GB' : lang, { day: 'numeric', month: 'long', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
};
const clock = (ts: number) => new Date(ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

interface ChanState { msgs: Msg[]; more: boolean; loaded: boolean }
interface Notice { id: string; ch: string; ts: number; text: string; gh_id: number }

function useClickAway(open: boolean, close: () => void, sel: string) {
  useEffect(() => {
    if (!open) return;
    const f = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest(sel)) close(); };
    const tm = setTimeout(() => document.addEventListener('mousedown', f));
    return () => { clearTimeout(tm); document.removeEventListener('mousedown', f); };
  }, [open, close, sel]);
}

function EmojiPop({ list, onPick, close, cls = '' }: { list: string[]; onPick: (e: string) => void; close: () => void; cls?: string }) {
  useClickAway(true, close, '.emopop');
  return <div className={`emopop ${cls}`} role="listbox">{list.map((e) => <button key={e} onClick={() => { onPick(e); close(); }} aria-label={e}>{e}</button>)}</div>;
}

export default function Chat() {
  const t = useT();
  const { lang } = usePrefs();
  const me = useSession().user;
  const [ch, setCh] = useState(() => urlCh(me.id));
  const [dms, setDms] = useState<Dm[]>([]);
  const [chans, setChans] = useState<Record<string, ChanState>>({});
  const [quoted, setQuoted] = useState<Record<number, Msg>>({});
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [typing, setTyping] = useState<Record<string, Record<number, number>>>({});
  const [notices, setNotices] = useState<Notice[]>([]);
  const [reply, setReply] = useState<Msg | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState(() => { const to = new URLSearchParams(location.search).get('to'); return to ? `@${to} ` : ''; });
  const [emo, setEmo] = useState(false);
  const [showMembers, setShowMembers] = useState(() => window.innerWidth > 1180);
  const [nav, setNav] = useState(false);
  useEffect(() => {
    if (!nav) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setNav(false); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [nav]);
  const [, force] = useState(0);
  useCardsVersion();
  const online = useOnline();
  const connected = useConnected();
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const chRef = useRef(ch); chRef.current = ch;
  const members = useData<{ users: Card[] }>('/api/social/users', undefined, 60000);
  useEffect(() => { if (members.data) putCards(members.data.users); }, [members.data]);
  const loadDms = useCallback(() => get<{ conversations: Dm[]; authors: Record<string, Card> }>('/api/social/dms').then((r) => {
    putCards(r.authors); setDms(r.conversations);
  }, () => undefined), []);
  useEffect(() => { void loadDms(); }, [loadDms]);
  const peer = peerOf(ch, me.id);
  const openDm = (gh_id: number) => { setCh(dmOf(me.id, gh_id)); setNav(false); };

  // first page of a channel
  useEffect(() => {
    history.replaceState(null, '', `/chat${peer ? `?dm=${peer}` : ''}`);
    setUnread((u) => ({ ...u, [ch]: 0 }));
    stick.current = true;
    if (chans[ch]?.loaded) return;
    get<{ messages: Msg[]; quoted: Msg[]; authors: Record<string, Card>; more: boolean }>('/api/social/chat', { ch, limit: 60 }).then((r) => {
      putCards(r.authors);
      setQuoted((q) => ({ ...q, ...Object.fromEntries(r.quoted.map((m) => [m.id, m])) }));
      setChans((c) => ({ ...c, [ch]: { msgs: r.messages, more: r.more, loaded: true } }));
    }, () => toast(t('Could not load the chat'), 'err'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ch]);

  const onLive = useCallback((ev: LiveEvent) => {
    if (ev.t === 'msg') {
      const m = ev.m;
      setChans((c) => c[m.ch]?.loaded && !c[m.ch].msgs.some((x) => x.id === m.id) ? { ...c, [m.ch]: { ...c[m.ch], msgs: [...c[m.ch].msgs, m] } } : c);
      setTyping((ty) => { const x = { ...(ty[m.ch] || {}) }; delete x[m.author]; return { ...ty, [m.ch]: x }; });
      if (m.ch !== chRef.current && m.author !== me.id) setUnread((u) => ({ ...u, [m.ch]: (u[m.ch] || 0) + 1 }));
      if (m.ch.startsWith('dm:')) {  // a private message: that conversation moves to the top of the list
        if (ev.authors) putCards(ev.authors);
        const other = peerOf(m.ch, me.id);
        if (other) setDms((d) => [{ ch: m.ch, peer: other, last: { id: m.id, author: m.author, body: m.body.slice(0, 140), ts: m.ts, deleted: false } }, ...d.filter((x) => x.ch !== m.ch)]);
      }
    } else if (ev.t === 'edit' || ev.t === 'star' || ev.t === 'del') {
      const ch_ = ev.t === 'edit' ? ev.m.ch : ev.ch;
      const id = ev.t === 'edit' ? ev.m.id : ev.id;
      setChans((c) => !c[ch_] ? c : { ...c, [ch_]: { ...c[ch_], msgs: c[ch_].msgs.map((x) => x.id !== id ? x
        : ev.t === 'edit' ? { ...ev.m, stars: x.stars } : ev.t === 'star' ? { ...x, stars: ev.stars } : { ...x, deleted: true, body: '', stars: [] }) } });
    } else if (ev.t === 'typing' && ev.gh_id !== me.id) {
      setTyping((ty) => ({ ...ty, [ev.ch]: { ...(ty[ev.ch] || {}), [ev.gh_id]: Date.now() + 6000 } }));
    } else if (ev.t === 'levelup') {
      const c = cards.get(ev.gh_id);
      setNotices((n) => [...n.slice(-4), { id: `${ev.gh_id}-${ev.level}-${Date.now()}`, ch: chRef.current, ts: Date.now() / 1000, gh_id: ev.gh_id, text: `${c ? '@' + c.login : t('Someone')} ${t('reached level')} ${ev.level}!` }]);
    }
  }, [me.id, t]);
  useLive(onLive);

  // typing indicators fade on their own
  useEffect(() => { const i = setInterval(() => force((x) => x + 1), 2000); return () => clearInterval(i); }, []);

  const state = chans[ch];
  const msgs = useMemo(() => state?.msgs || [], [state]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [msgs.length, ch, notices.length]);
  const onScroll = () => {
    const el = scroller.current!;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (el.scrollTop < 120 && state?.more && !loadingOlder.current) void older();
  };
  const loadingOlder = useRef(false);
  const older = async () => {
    if (!state?.msgs.length) return;
    loadingOlder.current = true;
    const el = scroller.current!, h = el.scrollHeight;
    try {
      const r = await get<{ messages: Msg[]; quoted: Msg[]; authors: Record<string, Card>; more: boolean }>('/api/social/chat', { ch, before: state.msgs[0].id, limit: 50 });
      putCards(r.authors);
      setQuoted((q) => ({ ...q, ...Object.fromEntries(r.quoted.map((m) => [m.id, m])) }));
      setChans((c) => ({ ...c, [ch]: { msgs: [...r.messages, ...c[ch].msgs], more: r.more, loaded: true } }));
      requestAnimationFrame(() => { el.scrollTop = el.scrollHeight - h; });
    } finally { loadingOlder.current = false; }
  };

  const lastTyping = useRef(0);
  const send = async () => {
    const body = draft.trim();
    if (!body) return;
    if (editing) { await saveEdit(editing, body); return; }
    setDraft(''); stick.current = true;
    const rt = reply?.id ?? null; setReply(null);
    try {
      const r = await post<{ message: Msg }>('/api/social/chat', { ch, body, reply_to: rt });
      setChans((c) => c[ch]?.msgs.some((x) => x.id === r.message.id) ? c : { ...c, [ch]: { ...c[ch], msgs: [...(c[ch]?.msgs || []), r.message] } });
      if (peer) setDms((d) => [{ ch, peer, last: { id: r.message.id, author: me.id, body: body.slice(0, 140), ts: r.message.ts, deleted: false } }, ...d.filter((x) => x.ch !== ch)]);
    } catch (e) {
      setDraft(body);
      const m = e instanceof Error ? e.message : '';
      toast(m.includes('slow_down') ? t('Slow down a little: a few messages per 10 seconds.') : m.includes('duplicate') ? t('You just sent that.') : t('Could not send the message'), 'warn');
    }
  };
  const saveEdit = async (id: number, body: string) => {
    try { await post(`/api/social/chat/${id}/edit`, { body }); setEditing(null); setDraft(''); }
    catch (e) { toast((e instanceof Error && e.message.includes('too_old')) ? t('Messages can be edited for 15 minutes.') : t('Could not edit'), 'warn'); }
  };
  const del = async (m: Msg) => {
    if (!(await confirmBox({ title: t('Delete message?'), body: t('Everyone stops seeing it. This cannot be undone.'), ok: t('Delete'), danger: true }))) return;
    try { await post(`/api/social/chat/${m.id}/delete`, {}); } catch { toast(t('Could not delete'), 'err'); }
  };
  const star = async (m: Msg) => { try { await post(`/api/social/chat/${m.id}/star`, {}); } catch { toast(t('Could not star'), 'warn'); } };
  const startEdit = (m: Msg) => { setEditing(m.id); setReply(null); setDraft(m.body); setTimeout(() => box.current?.focus()); };
  const keys = (e: RKE<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); return; }
    if (e.key === 'Escape') { if (editing) { setEditing(null); setDraft(''); } else setReply(null); return; }
    if (e.key === 'ArrowUp' && !draft) { const mine = [...msgs].reverse().find((m) => m.author === me.id && !m.deleted && Date.now() / 1000 - m.ts < 900); if (mine) { e.preventDefault(); startEdit(mine); } }
  };
  const onDraft = (v: string) => {
    setDraft(v);
    if (Date.now() - lastTyping.current > 2500 && v.trim()) { lastTyping.current = Date.now(); sendLive({ t: 'typing', ch }); }
  };
  useEffect(() => { const el = box.current; if (!el) return; el.style.height = 'auto'; el.style.height = `${Math.min(200, el.scrollHeight)}px`; }, [draft]);
  useEffect(() => { box.current?.focus(); }, [ch]);

  const mention = (login: string) => { setDraft((d) => (d.endsWith(' ') || !d ? d : d + ' ') + `@${login} `); box.current?.focus(); };
  const typers = Object.entries(typing[ch] || {}).filter(([, until]) => until > Date.now()).map(([id]) => cards.get(+id)?.name || '…');
  const peerCard = peer ? cards.get(peer) : undefined;
  const chTitle = peer ? (peerCard?.name || '…') : t('Global chat');
  const chTopic = peer ? t('Private conversation. Only the two of you see it.') : t('Talk about anything with everyone on the server.');

  // members: online first, then by role and level
  const rank: Record<string, number> = { owner: 0, super: 1, admin: 2, developer: 3 };
  const all = (members.data?.users || []).map((u) => cards.get(u.gh_id) || u);
  const on = all.filter((u) => presenceOf(u, online) !== 'offline').sort((a, b) => rank[a.role] - rank[b.role] || b.level.xp - a.level.xp);
  const off = all.filter((u) => presenceOf(u, online) === 'offline').sort((a, b) => b.level.xp - a.level.xp);

  const rows: JSX.Element[] = [];
  let prev: Msg | null = null;
  for (const m of msgs) {
    const day = new Date(m.ts * 1000).toDateString();
    if (!prev || new Date(prev.ts * 1000).toDateString() !== day) rows.push(<div key={`d${m.id}`} className="chday"><span>{dayLabel(m.ts, lang, t)}</span></div>);
    const grouped = !!prev && prev.author === m.author && m.ts - prev.ts < GROUP_GAP && !m.reply_to && new Date(prev.ts * 1000).toDateString() === day && !prev.deleted;
    const a = cards.get(m.author);
    const q = m.reply_to ? msgs.find((x) => x.id === m.reply_to) || quoted[m.reply_to] : null;
    const qa = q ? cards.get(q.author) : null;
    const mine = m.author === me.id;
    const mentionsMe = !mine && new RegExp(`(^|\\s)@${me.login}(\\b|$)`, 'i').test(m.body);
    const tier = a ? TIER[a.level.key] : undefined;
    rows.push(
      <div key={m.id} id={`m${m.id}`} className={`chm ${grouped ? 'grp' : ''} ${mentionsMe ? 'ment' : ''} ${editing === m.id ? 'editing' : ''} ${m.deleted ? 'gone' : ''}`}>
        {q && <div className="chq"><span className="chqline" /><button className="chqa" onClick={(e) => qa && openCard(qa, e.currentTarget)}>{qa && <DecoAv c={qa} sz={16} />}<b>{qa?.name || '…'}</b></button><button className="chqt" onClick={() => document.getElementById(`m${q.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })}>{q.deleted ? <i>{t('Message deleted')}</i> : q.body.slice(0, 120)}</button></div>}
        <div className="chmr">
          {grouped ? <span className="chtime">{clock(m.ts)}</span>
            : <button className="chav" onClick={(e) => a && openCard(a, e.currentTarget)} aria-label={a?.name}>{a ? <DecoAv c={a} sz={40} deco={a.decoration} /> : <span className="skl" style={{ width: 40, height: 40, borderRadius: '50%' }} />}</button>}
          <div className="chmb">
            {!grouped && <div className="chmh">
              <button className="chname" style={{ '--tc': tier?.c } as CSSProperties} title={t('Shift+click to mention')} onClick={(e) => { if (!a) return; if (e.shiftKey) mention(a.login); else openCard(a, e.currentTarget); }}>{a ? <NameFx c={a}>{a.name}</NameFx> : '…'}</button>
              {a && <LevelPill l={a.level} sm />}
              {a && a.role !== 'developer' && <span className={`chrole r-${a.role}`}>{t(ROLE_LABEL[a.role])}</span>}
              <time title={new Date(m.ts * 1000).toLocaleString()}>{dayLabel(m.ts, lang, t) === t('Today') ? '' : dayLabel(m.ts, lang, t) + ' '}{clock(m.ts)}</time>
            </div>}
            {m.deleted ? <div className="chtx dim"><i>{t('Message deleted')}</i></div>
              : <div className="chtx">{renderBody(m.body, me.login, (l) => { const c = [...cards.values()].find((x) => x.login.toLowerCase() === l.toLowerCase()); if (c) openCard(c, document.activeElement || document.body); else navigate(`/u/${l}`); })}{m.edited && <small className="ched" title={new Date(m.edited * 1000).toLocaleString()}> ({t('edited')})</small>}</div>}
            {m.stars.length > 0 && <div className="chrx">
              <button className={`rx ${m.stars.includes(me.id) ? 'on' : ''}`} aria-pressed={m.stars.includes(me.id)} onClick={() => star(m)} data-tip={m.stars.map((i) => cards.get(i)?.name || '…').join(', ')}><Ic n="star" s={13} /><b key={m.stars.length}>{m.stars.length}</b></button></div>}
          </div>
          {!m.deleted && <div className="chact">
            <button className={m.stars.includes(me.id) ? 'on' : ''} aria-pressed={m.stars.includes(me.id)} aria-label={t(m.stars.includes(me.id) ? 'Unstar' : 'Star')} data-tip={t(m.stars.includes(me.id) ? 'Unstar' : 'Star')} onClick={() => star(m)}><Ic n="star" s={16} /></button>
            <button aria-label={t('Reply')} data-tip={t('Reply')} onClick={() => { setReply(m); setEditing(null); box.current?.focus(); }}><Ic n="reply" s={16} /></button>
            {mine && Date.now() / 1000 - m.ts < 900 && <button aria-label={t('Edit')} data-tip={t('Edit')} onClick={() => startEdit(m)}><Ic n="edit" s={15} /></button>}
            {(mine || (me.role === 'admin' && !peer)) && <button className="dng" aria-label={t('Delete')} data-tip={t('Delete')} onClick={() => del(m)}><Ic n="trash" s={15} /></button>}
          </div>}
        </div>
      </div>,
    );
    prev = m;
  }
  for (const n of notices.filter((x) => x.ch === ch)) rows.push(<div key={n.id} className="chsys"><span className="lvlup"><Ic n="sparkles" s={15} /></span>{n.text}</div>);

  const memberRow = (u: Card) => {
    const p = presenceOf(u, online);
    return (
      <div key={u.gh_id} className="chmemw">
      <button className={`chmem ${p === 'offline' ? 'off' : ''}`} onClick={(e) => openCard(u, e.currentTarget)}>
        <DecoAv c={u} sz={34} deco={p === 'offline' ? undefined : u.decoration} presence={p} ring="var(--chside)" />
        <span className="chmemt"><span className="row" style={{ gap: 6 }}><b style={{ '--tc': TIER[u.level.key]?.c } as CSSProperties}><NameFx c={u}>{u.name}</NameFx></b>{u.role === 'owner' && <span className="crown"><Ic n="crown" s={12} /></span>}</span>
          <small>{u.status_emoji} {u.status_text || (u.streak > 0 ? `🔥 ${u.streak} ${t(u.streak === 1 ? 'day streak' : 'days streak')}` : `${t('Level')} ${u.level.n} · ${u.level.name}`)}</small></span>
      </button>
      {u.gh_id !== me.id && <button className="ib sm chdmbtn" aria-label={`${t('Private message')}: ${u.name}`} data-tip={t('Private message')} onClick={() => openDm(u.gh_id)}><Ic n="chat" s={15} /></button>}
      </div>
    );
  };

  return (
    <div className={`chat ${nav ? 'navopen' : ''}`}>
      {nav && <div className="chscrim" onClick={() => setNav(false)} />}
      <aside className="chside">
        <div className="chsh"><Ic n="chat" s={18} /><b>{t('Community')}</b>{!connected && <span className="chconn" data-tip={t('Reconnecting…')} />}</div>
        <button className={`chch ${ch === GLOBAL ? 'on' : ''} ${unread[GLOBAL] ? 'unread' : ''}`} onClick={() => { setCh(GLOBAL); setNav(false); }}>
          <Ic n="globe" s={17} /><span>{t('Global chat')}</span>{unread[GLOBAL] ? <em>{unread[GLOBAL] > 99 ? '99+' : unread[GLOBAL]}</em> : null}
        </button>
        <div className="chlab">{t('Private messages')}</div>
        <div className="chdms">
          {dms.map((d) => {
            const u = cards.get(d.peer);
            return (
              <button key={d.ch} className={`chch chdm ${d.ch === ch ? 'on' : ''} ${unread[d.ch] ? 'unread' : ''}`} onClick={() => { setCh(d.ch); setNav(false); }}>
                {u ? <DecoAv c={u} sz={24} presence={presenceOf(u, online)} ring="var(--chside)" /> : <Ic n="user" s={17} />}
                <span className="chdmt"><b>{u?.name || '…'}</b><small>{d.last.deleted ? t('Message deleted') : `${d.last.author === me.id ? t('You') + ': ' : ''}${d.last.body}`}</small></span>
                {unread[d.ch] ? <em>{unread[d.ch] > 99 ? '99+' : unread[d.ch]}</em> : null}
              </button>);
          })}
          {peer && !dms.some((d) => d.ch === ch) && <button className="chch chdm on"><Ic n="user" s={17} /><span className="chdmt"><b>{peerCard?.name || '…'}</b><small>{t('New conversation')}</small></span></button>}
          {!dms.length && !peer && <p className="chdmhint">{t('Open someone in Members and press the message button to write to them privately.')}</p>}
        </div>
        <span className="sp" />
        <MeBar />
      </aside>
      <section className="chmain">
        <header className="chhd"><button className="ib chnav" aria-label={t('Channels')} aria-expanded={nav} onClick={() => setNav(!nav)}><Ic n="menu" s={18} /></button>{peerCard ? <DecoAv c={peerCard} sz={24} /> : <Ic n={peer ? 'user' : 'globe'} s={20} />}<h2>{chTitle}</h2><span className="chtopic">{chTopic}</span><span className="sp" />
          <button className={`ib ${showMembers ? 'on' : ''}`} aria-label={t('Members')} data-tip={t('Members')} onClick={() => setShowMembers(!showMembers)}><Ic n="users" s={18} /></button></header>
        <div className="chscroll" ref={scroller} onScroll={onScroll}>
          {!state ? <div className="chload">{[0, 1, 2, 3].map((i) => <div key={i} className="chm"><div className="chmr"><span className="skl" style={{ width: 40, height: 40, borderRadius: '50%' }} /><div style={{ flex: 1 }}><div className="skl" style={{ width: 140, height: 12 }} /><div className="skl" style={{ width: `${40 + i * 12}%`, height: 12, marginTop: 8 }} /></div></div></div>)}</div> : <>
            {!state.more && <div className="chwelcome"><span className="chwic">{peerCard ? <DecoAv c={peerCard} sz={60} /> : <Ic n="globe" s={34} />}</span><h1>{peer ? chTitle : `${t('Welcome to')} ${chTitle}!`}</h1><p>{chTopic}</p></div>}
            {state.more && <div className="chmore"><span className="spin" /></div>}
            {rows}
          </>}
        </div>
        <div className="chcomp">
          {(reply || editing) && <div className="chreply">{editing ? <><Ic n="edit" s={14} /><span>{t('Editing message')}</span></> : <><Ic n="reply" s={14} /><span>{t('Replying to')} <b>{cards.get(reply!.author)?.name}</b></span></>}<span className="sp" /><small className="dim">Esc</small><button className="ib sm" aria-label={t('Cancel')} onClick={() => { setReply(null); if (editing) { setEditing(null); setDraft(''); } }}><Ic n="x" s={14} /></button></div>}
          <div className={`chbox ${reply || editing ? 'attached' : ''}`}>
            <textarea ref={box} rows={1} maxLength={2000} value={draft} placeholder={peer ? `${t('Message')} @${peerCard?.login || ''}` : `${t('Message')} — ${chTitle}`} aria-label={t('Message')} onChange={(e) => onDraft(e.target.value)} onKeyDown={keys} />
            <button className="ib" aria-label={t('Emoji')} onClick={() => setEmo(!emo)}><Ic n="smile" s={20} /></button>
            <button className={`chsend ${draft.trim() ? 'ready' : ''}`} aria-label={t('Send')} onClick={() => void send()}><Ic n="send" s={17} /></button>
            {emo && <EmojiPop list={EMOJI} cls="composer" onPick={(e) => { setDraft((d) => d + e); box.current?.focus(); }} close={() => setEmo(false)} />}
          </div>
          <div className="chtyping">{typers.length > 0 && <><span className="dots"><i /><i /><i /></span><b>{typers.slice(0, 3).join(', ')}</b> {t(typers.length === 1 ? 'is typing…' : 'are typing…')}</>}
            {draft.length > 1800 && <span className="sp" />}{draft.length > 1800 && <small className={draft.length >= 2000 ? 'err' : 'dim'}>{2000 - draft.length}</small>}</div>
        </div>
      </section>
      {showMembers && <aside className="chmembers">
        <div className="chlab">{t('Online')} — {on.length}</div>
        {on.map(memberRow)}
        {off.length > 0 && <div className="chlab">{t('Offline')} — {off.length}</div>}
        {off.map(memberRow)}
      </aside>}
    </div>
  );
}

function renderBody(body: string, me: string, onMention: (l: string) => void) {
  // ``` code blocks ``` keep their lines; everything else is inline Markdown, line by line
  const parts = body.split(/```/);
  return parts.map((p, i) => i % 2 === 1
    ? <pre key={i} className="mdpre"><code>{p.replace(/^\w*\n/, '')}</code></pre>
    : <Fragment key={i}>{p.split('\n').map((line, j, arr) => <Fragment key={j}>{inline(line, { me, onMention }, `c${i}-${j}`)}{j < arr.length - 1 && <br />}</Fragment>)}</Fragment>);
}

/** Bottom of the channel list: me, my status, quick presence switch (like Discord's user panel). */
function MeBar() {
  const t = useT();
  const me = useSession().user;
  useCardsVersion();
  const online = useOnline();
  const c = cards.get(me.id);
  const [open, setOpen] = useState(false);
  useClickAway(open, () => setOpen(false), '.mebar');
  const set = async (presence: string) => {
    setOpen(false);
    try { await post('/api/social/me/profile', { presence }); if (c) putCards([{ ...c, presence: presence as Card['presence'] }]); } catch { toast(t('Could not change status'), 'err'); }
  };
  const p = c ? presenceOf(c, online) : 'online';
  return (
    <div className="mebar">
      <button className="mebtn" onClick={() => setOpen(!open)}>
        {c ? <DecoAv c={c} sz={34} deco={c.decoration} presence={p} ring="var(--chside2)" /> : null}
        <span className="chmemt"><b>{c?.name || me.name || me.login}</b><small>{c?.status_text || t({ online: 'Online', idle: 'Idle', dnd: 'Do not disturb', invisible: 'Invisible', offline: 'Online' }[p])}</small></span>
      </button>
      <button className="ib" aria-label={t('Profile settings')} data-tip={t('Profile settings')} onClick={() => navigate('/profile')}><Ic n="gear" s={17} /></button>
      {open && <div className="mepop">
        {(['online', 'idle', 'dnd', 'invisible'] as const).map((k) => <button key={k} onClick={() => set(k)}><span className={`pdot p-${k}`} style={{ width: 12, height: 12 }} /><span><b>{t({ online: 'Online', idle: 'Idle', dnd: 'Do not disturb', invisible: 'Invisible' }[k])}</b>{k === 'dnd' && <small>{t('You still see messages, quietly.')}</small>}{k === 'invisible' && <small>{t('You look offline to others.')}</small>}</span></button>)}
        <hr /><button onClick={() => { setOpen(false); navigate(`/u/${me.login}`); }}><Ic n="user" s={15} /><span><b>{t('View my profile')}</b></span></button>
      </div>}
    </div>
  );
}
