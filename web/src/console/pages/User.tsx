/** /u/<login>: a person's full profile — live banner, decorated avatar, badges, README, contribution graph, public projects. */
import { useEffect, useState, type CSSProperties } from 'react';
import { post } from '../../api';
import { useData } from '../../data';
import { navigate } from '../../ui';
import { Empty, Ic } from '../kit';
import { useT } from '../i18n';
import { useRoute } from '../nav';
import { toast, usePrefs } from '../store';
import { ago } from '../fmt';
import { BADGES, Banner, DecoAv, Effect, Frame, LevelBar, NameFx, StackRow, themeStyle } from '../social/cosmetics';
import { Heatmap } from '../social/Heatmap';
import { Markdown } from '../social/Markdown';
import { putCards, useLive } from '../social/live';
import { ROLE_LABEL } from '../social/ProfileCard';
import { ProjectCard } from '../social/ProjectCard';
import type { UserPage } from '../social/types';

function Stat({ i, n, l, tone }: { i: string; n: number | string; l: string; tone?: string }) {
  return <div className={`ust ${tone || ''}`}><span className="usti"><Ic n={i} s={17} /></span><span><b>{n}</b><small>{l}</small></span></div>;
}

export default function User() {
  const t = useT();
  const { lang } = usePrefs();
  const login = useRoute()?.login || '';
  const d = useData<UserPage>(`/api/social/u/${login}`);
  const [syncing, setSyncing] = useState(false);
  useLive();
  useEffect(() => { if (d.data) putCards([d.data.card]); }, [d.data]);
  if (d.error) return <div className="dwrap"><div className="card"><Empty i="user" t={t('No one here')} p={t('This person is not a member of this server.')}><button className="btn" onClick={() => navigate('/explore/people')}>{t('See members')}</button></Empty></div></div>;
  if (!d.data) return <div className="upage"><div className="skl" style={{ height: 260, borderRadius: 18 }} /><div className="skl" style={{ height: 180, marginTop: 20 }} /></div>;
  const { card: c, stats: s } = d.data;
  const sync = async () => {
    setSyncing(true);
    try { const r = await post<{ total: number }>('/api/social/me/sync-github', {}); toast(`${t('GitHub synced')} · ${r.total} ${t('contributions')}`, 'ok'); d.reload(); }
    catch (e) { const m = e instanceof Error ? e.message : ''; toast(m.includes('github_not_connected') ? t('Connect GitHub first (Account → GitHub).') : m.includes('recent') ? t('Synced a moment ago. Try again in a few minutes.') : t('GitHub did not answer. Try again later.'), 'warn'); }
    finally { setSyncing(false); }
  };
  const tot = s.totals;
  const contrib = Object.values(tot).reduce((a, n) => a + n, 0);
  return (
    <div className={`upage ${c.accent ? 'themed' : ''}`} style={themeStyle(c)}>
      <section className="uhero deal">
        <Banner k={c.banner} img={c.banner_img} className="uhb" />
        <Effect k={c.effect} />
        <Frame k={c.frame} />
        <div className="uhin">
          <div className="uhav"><DecoAv c={c} sz={128} deco={c.decoration} presence={d.data.presence} ring="var(--bg)" /></div>
          <div className="uhtx">
            <div className="row w" style={{ gap: 10 }}><h1><NameFx c={c}>{c.name}</NameFx></h1>{c.premium && <span className="prem lg" data-tip={t('Premium')}><Ic n="gem" s={16} /> Premium</span>}</div>
            <div className="uhl">@{c.login} · {t(ROLE_LABEL[c.role] || 'Developer')} · {t('joined')} {ago(d.data.joined)}{d.data.presence === 'offline' && d.data.last_seen ? ` · ${t('last seen')} ${ago(d.data.last_seen)}` : ''}</div>
            {(c.status_text || c.status_emoji) && <div className="pcbubble big">{c.status_emoji && <em>{c.status_emoji}</em>}{c.status_text}</div>}
          </div>
          <div className="uhact">
            {d.data.me ? <button className="btn pri" onClick={() => navigate('/profile')}><Ic n="palette" s={15} /> {t('Customize profile')}</button>
              : <button className="btn pri" onClick={() => navigate(`/chat?to=${c.login}`)}><Ic n="at" s={15} /> {t('Mention in chat')}</button>}
          </div>
        </div>
      </section>
      <div className="ugrid">
        <div className="ucol">
          <section className="card ucard"><div className="uch"><Ic n="book" s={16} /><b>README.md</b>{d.data.me && <button className="btn ghost sm" style={{ marginLeft: 'auto' }} onClick={() => navigate('/profile')}><Ic n="edit" s={13} /> {t('Edit')}</button>}</div>
            {d.data.bio ? <div className="ubio"><Markdown text={d.data.bio} /></div> : <p className="mut" style={{ padding: '6px 2px' }}>{d.data.me ? t('Tell people about yourself: what you build, what you like, where to find you. Markdown works.') : t('Nothing here yet.')}</p>}</section>
          <section className="card ucard"><div className="uch"><Ic n="activity" s={16} /><b>{t('Activity')}</b><span className="sp" />
            {d.data.me && <button className="btn ghost sm" disabled={syncing} onClick={sync}><Ic n="github" s={13} /> {syncing ? t('Syncing…') : t('Sync GitHub commits')}</button>}</div>
            <Heatmap days={d.data.days} t={t} lang={lang} accent={c.accent || undefined} />
            <div className="ukinds">{([['commit', 'commit', 'Commits'], ['rocket', 'deploy', 'Deploys'], ['layers', 'project', 'Projects'], ['box', 'service', 'Services'], ['db', 'database', 'Databases']] as const).map(([i, k, l]) => <span key={k}><Ic n={i} s={14} /> <b>{tot[k] || 0}</b> {t(l)}</span>)}</div>
          </section>
          <section className="ucard plain"><div className="uch"><Ic n="globe" s={16} /><b>{t('Public projects')}</b><span className="dim">{d.data.projects.length}</span></div>
            {d.data.projects.length ? <div className="pubgrid">{d.data.projects.map((p) => <ProjectCard key={p.id} p={p} onChange={d.reload} hideOwner />)}</div>
              : <div className="card"><Empty i="lock" t={t('No public projects')} p={d.data.me ? t('Projects are secret until you make them public from the project menu.') : t('Their projects are private.')} /></div>}
          </section>
        </div>
        <aside className="ucol side">
          {(c.stack || []).length > 0 && <StackRow list={c.stack} label="Builds with" t={t} />}
          <section className="card ucard"><LevelBar l={c.level} />
            <div className="ustats">
              <Stat i="flame" n={s.streak} l={t('Current streak')} tone="fire" />
              <Stat i="trophy" n={s.longest} l={t('Longest streak')} />
              <Stat i="activity" n={contrib} l={t('Contributions')} />
              <Stat i="calendar" n={s.active_days} l={t('Active days')} />
              <Stat i="chat" n={s.messages} l={t('Messages')} />
              <Stat i="zap" n={s.today} l={t('Today')} />
            </div></section>
          <section className="card ucard"><div className="uch"><Ic n="medal" s={16} /><b>{t('Badges')}</b><span className="dim">{c.badges.filter((b) => BADGES[b]).length}</span></div>
            <div className="ubadges">{c.badges.filter((b) => BADGES[b]).map((b, i) => { const [ic, l, dsc, tone] = BADGES[b]; return <div key={b} className="ubadge" style={{ '--i': i } as CSSProperties}><span className={`sbdg tn-${tone}`}><Ic n={ic} s={16} /></span><span><b>{t(l)}</b><small>{t(dsc)}</small></span></div>; })}</div>
            </section>
        </aside>
      </div>
    </div>
  );
}
