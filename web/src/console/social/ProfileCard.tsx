/**
 * The Discord-like profile card: live banner, decorated avatar with presence, name effect, badges, custom status,
 * level and a short "about me". Opens as a popout next to whatever was clicked (chat author, member list …)
 * and animates in like a card being dealt: banner first, then avatar, then the rest.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { post } from '../../api';
import { useData } from '../../data';
import { useSession } from '../../session';
import { navigate } from '../../ui';
import { Ic } from '../kit';
import { useT } from '../i18n';
import { toast } from '../store';
import { tiny } from '../tiny';
import { Banner, BadgeRow, DecoAv, Effect, LevelBar, NameFx, StackRow, TIER, themeStyle } from './cosmetics';
import { Markdown } from './Markdown';
import { cards, putCards, useCardsVersion, useOnline } from './live';
import type { Card, Presence, UserPage } from './types';

export const ROLE_LABEL: Record<string, string> = { owner: 'Owner', super: 'Super admin', admin: 'Admin', developer: 'Developer' };

export function ProfileCard({ c, presence, bio, extra, foot, still = false, anim = true }: {
  c: Card; presence?: Presence; bio?: string; extra?: ReactNode; foot?: ReactNode; still?: boolean; anim?: boolean;
}) {
  const t = useT();
  return (
    <div className={`pcard ${c.accent ? 'themed' : ''} ${anim ? 'deal' : ''}`} style={themeStyle(c)}>
      <Banner k={c.banner} img={still ? undefined : c.banner_img} still={still} className="pcb" />
      <Effect k={still ? 'none' : c.effect} />
      <div className="pcin">
        <div className="pcav"><DecoAv c={c} sz={84} deco={c.decoration} presence={presence} ring="var(--pcbg)" /></div>
        <div className="pcbadges"><BadgeRow list={c.badges} t={t} size={24} /></div>
        <div className="pcbody">
          <h3 className="pcname"><NameFx c={c}>{c.name}</NameFx>{c.premium && <span className="prem" data-tip={t('Premium')}><Ic n="gem" s={14} /></span>}</h3>
          <div className="pclogin"><span>@{c.login}</span>{(c.status_text || c.status_emoji) && <><i>•</i><span className="pcst">{c.status_emoji && <em>{c.status_emoji}</em>}{c.status_text}</span></>}</div>
          <div className="pcsec">
            <LevelBar l={c.level} />
            {c.streak > 0 && <div className="pcstreak"><span className="flame"><Ic n="flame" s={15} /></span><b>{c.streak}</b> {t(c.streak === 1 ? 'day streak' : 'days streak')}</div>}
          </div>
          {bio && <div className="pcsec"><small className="pch">{t('About me')}</small><div className="pcbio"><Markdown text={bio.slice(0, 600)} compact /></div></div>}
          {(c.stack || []).length > 0 && <StackRow list={c.stack} label="Builds with" t={t} />}
          <div className="pcroles">
            <span className={`rolep r-${c.role}`}><i />{t(ROLE_LABEL[c.role] || 'Developer')}</span>
            <span className="rolep" style={{ '--rc': (TIER[c.level.key] || TIER.newbie).c } as CSSProperties}><i />{c.level.name}</span>
            {c.premium && <span className="rolep" style={{ '--rc': '#ff73fa' } as CSSProperties}><i />Premium</span>}
            {c.badges.includes('champion') && <span className="rolep" style={{ '--rc': '#f0b232' } as CSSProperties}><i />{t('Weekly champion')}</span>}
          </div>
          {extra}
        </div>
        {foot && <div className="pcfoot">{foot}</div>}
      </div>
    </div>
  );
}

// ---------- popout

interface Open { id: number; login: string; x: number; y: number; side: 'right' | 'left' }
const openState = tiny<Open | null>(null);
export function openCard(c: Pick<Card, 'gh_id' | 'login'> | number, at: Element) {
  const r = at.getBoundingClientRect();
  const id = typeof c === 'number' ? c : c.gh_id;
  const login = typeof c === 'number' ? cards.get(c)?.login || '' : c.login;
  const side = r.right + 340 < window.innerWidth ? 'right' : 'left';
  openState.set({ id, login, x: side === 'right' ? r.right + 10 : r.left - 10, y: r.top, side });
}
export const closeCard = () => openState.set(null);

export function presenceOf(c: Card | undefined, online: Set<number>): Presence {
  if (!c) return 'offline';
  if (!online.has(c.gh_id)) return 'offline';
  return (c.presence && c.presence !== 'offline' ? c.presence : 'online') as Presence;
}

function Popout({ o }: { o: Open }) {
  const t = useT();
  const me = useSession().user;
  useCardsVersion();
  const online = useOnline();
  const d = useData<UserPage>(o.login ? `/api/social/u/${o.login}` : null);
  const c = d.data?.card || cards.get(o.id);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => { if (d.data) putCards([d.data.card]); }, [d.data]);
  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight || 420;
    const top = Math.max(12, Math.min(o.y, window.innerHeight - h - 12));
    const w = ref.current?.offsetWidth || 340;
    setPos({ left: o.side === 'right' ? Math.min(o.x, window.innerWidth - w - 12) : Math.max(12, o.x - w), top });
  }, [o, c, d.data]);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('.pcpop')) closeCard(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') closeCard(); };
    const tm = setTimeout(() => document.addEventListener('mousedown', down));
    document.addEventListener('keydown', key);
    return () => { clearTimeout(tm); document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, []);
  if (!c) return null;
  const pres = d.data ? d.data.presence : presenceOf(c, online);
  const isMe = c.gh_id === me.id;
  const canGive = me.role === 'admin' && (me.level === 'owner' || me.level === 'super') && !isMe && c.role !== 'owner';
  const give = async () => {
    const on = !d.data?.stats.premium_given;
    try { await post(`/api/social/premium/${c.gh_id}`, { on }); d.reload(); toast(on ? `Gave Premium to **@${c.login}**` : `Took Premium back from **@${c.login}**`, 'ok'); }
    catch (e) { toast(e instanceof Error ? e.message : 'Could not change Premium', 'err'); }
  };
  return (
    <div className="pcpop" ref={ref} role="dialog" aria-label={c.name} style={{ left: pos?.left ?? -9999, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' } as CSSProperties}>
      <ProfileCard c={c} presence={pres} bio={d.data?.bio} extra={!isMe && <QuickMsg login={c.login} />} foot={<>
        <button className="btn pri" onClick={() => { closeCard(); navigate(`/u/${c.login}`); }}><Ic n="user" s={14} /> {t('View profile')}</button>
        {isMe ? <button className="btn" onClick={() => { closeCard(); navigate('/profile'); }}><Ic n="edit" s={14} /> {t('Edit profile')}</button>
          : <button className="btn" onClick={() => { closeCard(); navigate(`/chat?to=${c.login}`); }}><Ic n="at" s={14} /> {t('Mention')}</button>}
        {canGive && <button className="ib" data-tip={d.data?.stats.premium_given ? t('Take Premium back') : t('Give Premium')} aria-label={t('Give Premium')} onClick={give}><Ic n="gem" s={16} /></button>}
      </>} />
    </div>
  );
}

/** "Message @x": posts a mention in the general channel, the way Discord's popout box starts a conversation. */
function QuickMsg({ login }: { login: string }) {
  const t = useT();
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const body = v.trim();
    if (!body || busy) return;
    setBusy(true);
    try { await post('/api/social/chat', { ch: 'umumiy', body: `@${login} ${body}` }); setV(''); toast(t('Sent to #general'), 'ok'); }
    catch { toast(t('Could not send the message'), 'warn'); }
    finally { setBusy(false); }
  };
  return (
    <form className="pcmsg" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <input value={v} maxLength={1900} onChange={(e) => setV(e.target.value)} placeholder={`${t('Message')} @${login}`} aria-label={`${t('Message')} @${login}`} />
      <button type="submit" className="ib sm" disabled={!v.trim() || busy} aria-label={t('Send')}><Ic n="send" s={15} /></button>
    </form>
  );
}

export function CardLayer() {
  const o = openState.use();
  return o ? <Popout key={`${o.id}-${o.x}-${o.y}`} o={o} /> : null;
}
