/** /explore: public projects with the project of the week, the people leaderboard, weekly challenges and the live feed. */
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useData } from '../../data';
import { navigate } from '../../ui';
import { Empty, Ic } from '../kit';
import { useT } from '../i18n';
import { useRoute } from '../nav';
import { Banner, DecoAv, LevelPill, NameFx } from '../social/cosmetics';
import { Feed } from '../social/Feed';
import { putCards, useLive, useOnline } from '../social/live';
import { openCard, presenceOf } from '../social/ProfileCard';
import { ProjectCard } from '../social/ProjectCard';
import type { Card, Challenges, PubProject } from '../social/types';

export default function Explore() {
  const t = useT();
  const tab = useRoute()?.tab === 'people' ? 'people' : 'projects';
  const [q, setQ] = useState('');
  useLive();
  return (
    <div className="upage">
      <section className="xhero">
        <Banner k="aurora" />
        <h1>{t('Explore')}</h1>
        <p>{t('What everyone on this server is building, who ships the most, and this week’s challenges.')}</p>
        <div className="row w" style={{ gap: 8, marginTop: 16 }}>
          <button className="btn pri" onClick={() => navigate('/chat')}><Ic n="chat" s={15} /> {t('Open the chat')}</button>
          <button className="btn" onClick={() => navigate('/profile')}><Ic n="palette" s={15} /> {t('Customize profile')}</button>
        </div>
      </section>
      <div className="xtabs" role="tablist">
        <button role="tab" aria-selected={tab === 'projects'} className={tab === 'projects' ? 'on' : ''} onClick={() => navigate('/explore')}><Ic n="compass" s={15} />{t('Public projects')}</button>
        <button role="tab" aria-selected={tab === 'people'} className={tab === 'people' ? 'on' : ''} onClick={() => navigate('/explore/people')}><Ic n="trophy" s={15} />{t('Leaderboard')}</button>
        <span className="sp" />
        {tab === 'projects' && <input className="inp" style={{ width: 240 }} placeholder={t('Search projects...')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('Search')} />}
      </div>
      <div className="xgrid">
        <div>{tab === 'projects' ? <Projects q={q} /> : <People />}</div>
        <aside className="ucol"><ChallengesCard /><section className="card ucard"><div className="uch"><Ic n="rocket" s={16} /><b>{t('Live feed')}</b></div><Feed /></section></aside>
      </div>
    </div>
  );
}

function Projects({ q }: { q: string }) {
  const t = useT();
  const d = useData<{ projects: PubProject[]; week: number | null }>('/api/social/explore', undefined, 60000);
  const list = useMemo(() => {
    const all = d.data?.projects || [];
    const s = q.trim().toLowerCase();
    const f = s ? all.filter((p) => p.name.toLowerCase().includes(s) || p.description.toLowerCase().includes(s) || p.owner.login.toLowerCase().includes(s)) : all;
    const wk = d.data?.week;
    return [...f].sort((a, b) => (b.id === wk ? 1 : 0) - (a.id === wk ? 1 : 0) || b.stars - a.stars || b.created_at - a.created_at);
  }, [d.data, q]);
  if (!d.data) return <div className="pubgrid">{[0, 1, 2, 3].map((i) => <div key={i} className="skl" style={{ height: 180, borderRadius: 12 }} />)}</div>;
  if (!list.length) return <div className="card"><Empty i="globe" t={q ? t('Nothing found') : t('No public projects yet')} p={t('Projects are secret until their owner makes them public from the project menu.')} /></div>;
  return <div className="pubgrid">{list.map((p) => <ProjectCard key={p.id} p={p} onChange={d.reload} week={p.id === d.data!.week} />)}</div>;
}

function People() {
  const t = useT();
  const [range, setRange] = useState<'week' | 'all'>('week');
  const all = useData<{ users: Card[] }>('/api/social/users', undefined, 60000);
  const week = useData<{ rows: { card: Card; week_xp: number }[] }>('/api/social/leaderboard', undefined, 60000);
  const online = useOnline();
  useEffect(() => { if (all.data) putCards(all.data.users); }, [all.data]);
  const rows = range === 'week' ? (week.data?.rows || []).map((r) => ({ c: r.card, xp: r.week_xp })) : (all.data?.users || []).map((c) => ({ c, xp: c.xp || c.level.xp }));
  const loading = range === 'week' ? !week.data : !all.data;
  const top = rows.slice(0, 3);
  const order = top.length === 3 ? [top[1], top[0], top[2]] : top;
  return <>
    <div className="row" style={{ marginBottom: 14 }}><div className="seg">
      <button className={range === 'week' ? 'on' : ''} onClick={() => setRange('week')}>{t('This week')}</button>
      <button className={range === 'all' ? 'on' : ''} onClick={() => setRange('all')}>{t('All time')}</button></div></div>
    {loading ? <div className="lb">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="skl" style={{ height: 58, borderRadius: 12 }} />)}</div>
      : !rows.length ? <div className="card"><Empty i="trophy" t={t('No one on the board yet')} p={t('Deploy, commit or finish a challenge this week to be first.')} /></div>
      : <>
        {top.length === 3 && <div className="podium">{order.map((r) => {
          const n = rows.indexOf(r) + 1;
          return <button key={r.c.gh_id} className={`pod n${n}`} onClick={(e) => openCard(r.c, e.currentTarget)}>
            <span className="podm">{['🥇', '🥈', '🥉'][n - 1]}</span>
            <DecoAv c={r.c} sz={n === 1 ? 72 : 58} deco={r.c.decoration} presence={presenceOf(r.c, online)} />
            <b><NameFx c={r.c}>{r.c.name || r.c.login}</NameFx></b><small>{r.xp} XP</small></button>;
        })}</div>}
        <div className="lb">{rows.map((r, i) => (
          <button key={r.c.gh_id} className={`lbr p${i + 1}`} style={{ '--i': i } as CSSProperties} onClick={() => navigate(`/u/${r.c.login}`)}>
            <span className="lbn">{i + 1}</span>
            <DecoAv c={r.c} sz={38} deco={r.c.decoration} presence={presenceOf(r.c, online)} />
            <span className="lbt"><b><NameFx c={r.c}>{r.c.name || r.c.login}</NameFx></b><small>@{r.c.login}{r.c.streak > 0 ? ` · 🔥 ${r.c.streak}` : ''}</small></span>
            <LevelPill l={r.c.level} sm />
            <span className="lbx"><b>{r.xp}</b><small>{range === 'week' ? t('XP this week') : 'XP'}</small></span>
          </button>))}</div>
      </>}
  </>;
}

export function ChallengesCard() {
  const t = useT();
  const d = useData<Challenges>('/api/social/challenges', undefined, 120000);
  if (!d.data) return <div className="skl" style={{ height: 240, borderRadius: 14 }} />;
  const c = d.data;
  const left = Math.max(0, c.ends - Date.now() / 1000);
  const days = Math.floor(left / 86400), hours = Math.floor((left % 86400) / 3600);
  const done = c.items.filter((i) => i.done).length;
  return (
    <section className="card chal">
      <div className="chalh"><Ic n="target" s={17} /><b>{t('Weekly challenges')}</b><span className="sp" /><small className="dim">{days > 0 ? `${days}${t('d')} ${hours}${t('h')}` : `${hours}${t('h')}`} {t('left')}</small></div>
      {c.items.map((i) => (
        <div key={i.key} className={`chali ${i.done ? 'done' : ''}`}>
          <div className="row" style={{ gap: 8 }}><b>{t(i.title)}</b>{i.done ? <span className="chalok"><Ic n="check" s={12} /></span> : <small className="mono dim">{Math.min(i.n, i.goal)}/{i.goal}</small>}</div>
          <div className="chalbar"><i style={{ width: `${Math.min(100, Math.round((i.n / i.goal) * 100))}%` }} /></div>
        </div>))}
      <small className="dim">{done === c.items.length ? t('All done! You are this week’s champion.') : `${t('Each one gives')} +${c.xp} XP. ${t('Finish all three to become the weekly champion.')}`}</small>
      {c.champions.length > 0 && <><small className="pch">{t('Champions this week')}</small>
        <div className="champs">{c.champions.slice(0, 12).map((p) => <button key={p.gh_id} className="champ" onClick={(e) => openCard(p, e.currentTarget)}><DecoAv c={p} sz={22} deco={p.decoration} />{p.name || p.login}</button>)}</div></>}
    </section>
  );
}
