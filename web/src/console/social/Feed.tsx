/** The live deploy feed: who shipped what, as it happens, with quick reactions. Secret projects show no name. */
import { useCallback, useEffect, useState } from 'react';
import { get, post } from '../../api';
import { useSession } from '../../session';
import { navigate } from '../../ui';
import { Ic } from '../kit';
import { useT } from '../i18n';
import { ago } from '../fmt';
import { toast } from '../store';
import { DecoAv, NameFx } from './cosmetics';
import { cards, putCards, useCardsVersion, useLive, type LiveEvent } from './live';
import { openCard } from './ProfileCard';
import type { Card, FeedItem, Reaction } from './types';

const QUICK = ['🚀', '🔥', '🎉', '👀'];
const KIND: Record<FeedItem['kind'], [string, string]> = {
  deploy: ['rocket', 'deployed'], project: ['layers', 'started a new project'], service: ['box', 'added a service'], database: ['db', 'created a database'],
};
const STATE: Record<string, [string, string]> = { success: ['Live', 'ok'], running: ['Deploying', 'ac'], building: ['Building', 'ac'], failed: ['Failed', 'err'], error: ['Failed', 'err'] };

export function Feed({ onNew }: { onNew?: () => void }) {
  const t = useT();
  const me = useSession().user.id;
  useCardsVersion();
  const [items, setItems] = useState<FeedItem[] | null>(null);
  const [more, setMore] = useState(false);
  const [fresh, setFresh] = useState<number | null>(null);
  const load = useCallback(async (before?: number) => {
    try {
      const r = await get<{ items: FeedItem[]; authors: Record<string, Card>; more: boolean }>('/api/social/feed', before ? { before } : undefined);
      putCards(r.authors);
      setItems((cur) => (before && cur ? [...cur, ...r.items] : r.items));
      setMore(r.more);
    } catch { setItems((cur) => cur || []); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLive(useCallback((e: LiveEvent) => {
    if (e.t === 'feed') { setItems((cur) => [e.item, ...(cur || []).filter((x) => x.id !== e.item.id)].slice(0, 120)); setFresh(e.item.id); onNew?.(); }
    if (e.t === 'feed_react') setItems((cur) => cur && cur.map((x) => (x.id === e.id ? { ...x, reactions: e.reactions } : x)));
  }, [onNew]));
  const react = async (it: FeedItem, e: string) => {
    const has = it.reactions.find((r) => r.e === e)?.ids.includes(me);
    const next: Reaction[] = has ? it.reactions.map((r) => (r.e === e ? { ...r, ids: r.ids.filter((x) => x !== me) } : r)).filter((r) => r.ids.length)
      : it.reactions.some((r) => r.e === e) ? it.reactions.map((r) => (r.e === e ? { ...r, ids: [...r.ids, me] } : r)) : [...it.reactions, { e, ids: [me] }];
    setItems((cur) => cur && cur.map((x) => (x.id === it.id ? { ...x, reactions: next } : x)));
    try { await post(`/api/social/feed/${it.id}/react`, { e }); } catch { toast(t('Could not react'), 'err'); void load(); }
  };
  if (!items) return <div className="feed">{[0, 1, 2].map((i) => <div key={i} className="skl" style={{ height: 70, borderRadius: 10 }} />)}</div>;
  if (!items.length) return <div className="empty" style={{ padding: '30px 10px' }}><div className="eic"><Ic n="rocket" s={22} /></div><h2>{t('Quiet for now')}</h2><p>{t('Deploys and new projects from everyone show up here live.')}</p></div>;
  return (
    <div className="feed">
      {items.map((it) => {
        const c = cards.get(it.gh_id);
        const [ic, verb] = KIND[it.kind] || KIND.deploy;
        const st = it.state ? STATE[it.state] : null;
        return (
          <div key={it.id} className={`fitem ${fresh === it.id ? 'fresh' : ''}`}>
            <div className="fhead">
              {c ? <button onClick={(e) => openCard(c, e.currentTarget)} aria-label={c.name}><DecoAv c={c} sz={24} deco={c.decoration} /></button> : <span className={`fic k-${it.kind}`}><Ic n={ic} s={14} /></span>}
              <span style={{ flex: 1, minWidth: 0 }}>
                <b>{c ? <NameFx c={c}>{c.name || c.login}</NameFx> : t('Someone')}</b> {t(verb)}{' '}
                {it.target ? (it.url ? <a className="ftarget" href={it.url} target="_blank" rel="noopener noreferrer">{it.target}</a> : <span className="ftarget">{it.target}</span>)
                  : it.kind !== 'project' ? <span className="fsecret"><Ic n="lock" s={11} /> {t('a secret project')}</span> : null}
                {it.project && it.target !== it.project && <span className="dim"> · {it.project}</span>}
              </span>
            </div>
            <div className="fmeta">
              <span className={`fic k-${it.kind}`} style={{ width: 18, height: 18, borderRadius: 5 }}><Ic n={ic} s={11} /></span>
              <span>{ago(it.ts)}</span>
              {st && <span className="fstate"><i className={`sdot ${st[1]}`} />{t(st[0])}</span>}
              <span className="sp" />
              {it.reactions.map((r) => <button key={r.e} className={`rx ${r.ids.includes(me) ? 'on' : ''}`} onClick={() => void react(it, r.e)} aria-pressed={r.ids.includes(me)}>{r.e}<b key={r.ids.length}>{r.ids.length}</b></button>)}
              {QUICK.filter((q) => !it.reactions.some((r) => r.e === q)).slice(0, 2).map((q) => <button key={q} className="rx add" style={{ opacity: 0.55 }} aria-label={q} onClick={() => void react(it, q)}>{q}</button>)}
            </div>
          </div>
        );
      })}
      {more && <button className="btn ghost sm" onClick={() => void load(items[items.length - 1]?.id)}>{t('Show older')}</button>}
      <button className="btn ghost sm" onClick={() => navigate('/explore')}><Ic n="compass" s={14} /> {t('Public projects')}</button>
    </div>
  );
}
