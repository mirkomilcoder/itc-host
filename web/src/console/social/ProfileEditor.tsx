/**
 * Profile editor (Account → Profile). One part at a time, in tabs: the basics first, then how the card looks
 * (banner, avatar decoration, profile effect, frame, name), then what it says (level and badges, README, stack).
 * The live preview stays on the right; pointing at any item tries it on the preview before you pick it, locked
 * ones too, so you can see what the next level brings.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { post, upload } from '../../api';
import { useData } from '../../data';
import { navigate } from '../../ui';
import { Ic } from '../kit';
import { useT } from '../i18n';
import { toast } from '../store';
import { ago } from '../fmt';
import { BADGES, BANNERS, Banner, DECORATIONS, DecoAv, EFFECTS, Effect, FRAMES, Frame, LevelBar, NAME_FX, NameFx, STACK, TIER } from './cosmetics';
import { Markdown } from './Markdown';
import { putCards } from './live';
import { ProfileCard } from './ProfileCard';
import type { Card, Me, Profile } from './types';

const ACCENTS = ['#5865f2', '#8b5cf6', '#ec4899', '#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#0ea5e9', '#64748b'];
const EMOJI = ['😀', '😎', '🚀', '🔥', '💻', '☕', '🎧', '🌙', '🧠', '🎮', '🛠️', '✨'];
const KEYS: (keyof Profile)[] = ['bio', 'status_text', 'status_emoji', 'presence', 'banner', 'decoration', 'name_fx', 'effect', 'frame', 'accent', 'accent2', 'stack'];
/** The badges a person earns; the role badges (owner, admin …) are not in this list. */
const EARNED = Object.keys(BADGES).filter((k) => !['owner', 'super', 'admin', 'developer'].includes(k));

type Tab = 'basics' | 'banner' | 'decoration' | 'effect' | 'frame' | 'name' | 'badges' | 'readme' | 'stack';
const TABS: { k: Tab; i: string; label: string; keys: (keyof Profile)[] }[] = [
  { k: 'basics', i: 'smile', label: 'Status', keys: ['status_text', 'status_emoji', 'presence'] },
  { k: 'banner', i: 'image', label: 'Banner', keys: ['banner'] },
  { k: 'decoration', i: 'sparkles', label: 'Avatar decoration', keys: ['decoration'] },
  { k: 'effect', i: 'wand', label: 'Profile effect', keys: ['effect'] },
  { k: 'frame', i: 'fit', label: 'Profile frame', keys: ['frame'] },
  { k: 'name', i: 'palette', label: 'Name and colours', keys: ['name_fx', 'accent', 'accent2'] },
  { k: 'badges', i: 'medal', label: 'Level and badges', keys: [] },
  { k: 'readme', i: 'book', label: 'About me', keys: ['bio'] },
  { k: 'stack', i: 'layers', label: 'Builds with', keys: ['stack'] },
];
const TAB_KEY = 'itc.profile.tab';

function Lock({ lv, t }: { lv: number; t: (s: string) => string }) {
  return <span className="pklock"><span><Ic n="lock" s={12} /> {t('Level')} {lv}</span></span>;
}

function Section({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return <section className="card pedsec"><h3>{title}{note && <small>{note}</small>}</h3>{children}</section>;
}

export function ProfileEditor() {
  const t = useT();
  const me = useData<Me>('/api/social/me');
  const [d, setD] = useState<Profile | null>(null);
  const [tab, setTabState] = useState<Tab>(() => { const v = sessionStorage.getItem(TAB_KEY) as Tab | null; return v && TABS.some((x) => x.k === v) ? v : 'basics'; });
  const [peek, setPeek] = useState<{ patch: Partial<Profile>; label: string; lv: number } | null>(null);
  const [mdPrev, setMdPrev] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyImg, setBusyImg] = useState(false);
  const [shake, setShake] = useState(0);
  const file = useRef<HTMLInputElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (me.data && !d) setD(me.data.profile); }, [me.data, d]);
  const dirty = useMemo(() => !!(d && me.data && KEYS.some((k) => JSON.stringify(d[k]) !== JSON.stringify(me.data!.profile[k]))), [d, me.data]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  if (me.error) return <div className="scard"><p className="mut">{t('Could not load your profile.')}</p></div>;
  if (!me.data || !d) return <div className="ped"><div className="skl" style={{ height: 520 }} /><div className="skl" style={{ height: 420 }} /></div>;
  const { card, stats, catalog: cat, github } = me.data;
  const perks = card.level.perks;
  const can = (lv: number) => perks >= lv;
  const set = (p: Partial<Profile>) => setD({ ...d, ...p });
  const changed = (k: keyof Profile) => JSON.stringify(d[k]) !== JSON.stringify(me.data!.profile[k]);
  const shown = peek ? { ...d, ...peek.patch } : d;
  const preview: Card = { ...card, ...shown, premium: card.premium, banner_img: card.banner_img };
  const setTab = (k: Tab) => { setTabState(k); setPeek(null); sessionStorage.setItem(TAB_KEY, k); };
  const tabKey = (e: KeyboardEvent) => {
    const i = TABS.findIndex((x) => x.k === tab);
    const j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : null;
    if (j == null) return;
    e.preventDefault();
    const n = TABS[(j + TABS.length) % TABS.length].k;
    setTab(n);
    tabsRef.current?.querySelector<HTMLButtonElement>(`#pt-${n}`)?.focus();
  };
  // how many of a kind are open at this level, shown on its tab
  const opened = (tbl: Record<string, number>) => `${Object.values(tbl).filter((lv) => can(lv)).length}/${Object.keys(tbl).length}`;
  const count: Partial<Record<Tab, string>> = { banner: opened(cat.banners), decoration: opened(cat.decorations), effect: opened(cat.effects),
    frame: opened(cat.frames || {}), name: opened(cat.name_fx), badges: `${EARNED.filter((k) => card.badges.includes(k)).length}/${EARNED.length}` };

  const save = async () => {
    const patch: Partial<Profile> = {};
    for (const k of KEYS) if (changed(k)) (patch as Record<string, unknown>)[k] = d[k];
    setSaving(true);
    try {
      const r = await post<{ profile: Profile }>('/api/social/me/profile', patch);
      setD(r.profile);
      me.reload();
      putCards([{ ...card, ...r.profile }]);
      toast(t('Profile saved'), 'ok');
    } catch (e) {
      const m = e instanceof Error ? e.message : '';
      toast(m.startsWith('locked') ? t('That item is not unlocked yet.') : m === 'rate' ? t('Too fast. Wait a few seconds.') : t('Could not save the profile.'), 'err');
    } finally { setSaving(false); }
  };
  const reset = () => setD(me.data!.profile);
  const guardNav = (to: string) => { if (dirty) { setShake(Date.now()); return; } navigate(to); };

  const pickImg = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > cat.banner_max) { toast(`${t('The picture is too big. Up to')} ${Math.round(cat.banner_max / 1048576)} MB.`, 'warn'); return; }
    setBusyImg(true);
    try { const r = await upload<{ card: Card }>('/api/social/me/banner', f); putCards([r.card]); me.reload(); toast(t('Banner uploaded'), 'ok'); }
    catch (e) { const m = e instanceof Error ? e.message : ''; toast(m === 'not_an_image' ? t('Only GIF, PNG, WebP or JPEG pictures.') : m.startsWith('locked') ? t('Your own banner opens at level') + ` ${cat.custom_banner}.` : t('Could not upload the banner.'), 'err'); }
    finally { setBusyImg(false); if (file.current) file.current.value = ''; }
  };
  const dropImg = async () => {
    setBusyImg(true);
    try { const r = await post<{ card: Card }>('/api/social/me/banner/delete', {}); putCards([r.card]); me.reload(); } catch { toast(t('Could not remove the banner.'), 'err'); }
    finally { setBusyImg(false); }
  };
  const sync = async () => {
    try { const r = await post<{ total: number }>('/api/social/me/sync-github', {}); toast(`${t('GitHub synced')} · ${r.total} ${t('contributions')}`, 'ok'); me.reload(); }
    catch (e) { const m = e instanceof Error ? e.message : ''; toast(m.includes('github_not_connected') ? t('Connect GitHub first (Account → GitHub).') : m.includes('recent') ? t('Synced a moment ago. Try again in a few minutes.') : t('GitHub did not answer. Try again later.'), 'warn'); }
  };

  /** One item to pick. Pointing at it (or focusing it) tries it on the preview, locked or not. */
  const tile = (on: boolean, lv: number, label: string, body: ReactNode, patch: Partial<Profile>, tag?: ReactNode) => {
    const ok = can(lv);
    const tryOn = () => setPeek({ patch, label, lv });
    return (
      <button key={label} className={`pk ${on ? 'on' : ''} ${ok ? '' : 'locked'}`} aria-pressed={on} aria-disabled={!ok || undefined}
        title={ok ? label : `${label} · ${t('Opens at level {n}').replace('{n}', String(lv))}`} onMouseEnter={tryOn} onFocus={tryOn} onMouseLeave={() => setPeek(null)} onBlur={() => setPeek(null)}
        onClick={() => { if (ok) { set(patch); setPeek(null); } else toast(`${label}: ${t('Opens at level {n}').replace('{n}', String(lv))}.`, 'info'); }}>
        {body}{!ok && <Lock lv={lv} t={t} />}<span className="pkl">{label}{tag}</span>
      </button>
    );
  };
  const none = <span className="pknone"><Ic n="x" s={20} /></span>;

  const panel = (() => {
    switch (tab) {
      case 'basics': return (
        <Section title={t('Status')} note={t('Shown under your name everywhere')}>
          <div className="row w" style={{ gap: 8 }}>
            <input className="inp emoji-in" maxLength={16} value={d.status_emoji} placeholder="🙂" aria-label={t('Status emoji')} onChange={(e) => set({ status_emoji: e.target.value })} />
            <input className="inp" style={{ flex: 1, minWidth: 200 }} maxLength={80} value={d.status_text} placeholder={t('What are you up to?')} aria-label={t('Status text')} onChange={(e) => set({ status_text: e.target.value })} />
            {(d.status_text || d.status_emoji) && <button className="ib" aria-label={t('Clear status')} onClick={() => set({ status_text: '', status_emoji: '' })}><Ic n="x" s={15} /></button>}
          </div>
          <div className="row w" style={{ gap: 4 }}>{EMOJI.map((e) => <button key={e} className="ib" aria-label={e} onClick={() => set({ status_emoji: e })} style={{ fontSize: 18 }}>{e}</button>)}</div>
          <div className="fld"><label>{t('Presence')}</label>
            <div className="seg" role="radiogroup" aria-label={t('Presence')}>{(['online', 'idle', 'dnd', 'invisible'] as const).map((k) => (
              <button key={k} role="radio" aria-checked={d.presence === k} className={d.presence === k ? 'on' : ''} onClick={() => set({ presence: k })}>
                <span className={`pdot p-${k}`} style={{ position: 'static', width: 10, height: 10, boxShadow: 'none', display: 'inline-block', marginRight: 6 }} />
                {t({ online: 'Online', idle: 'Idle', dnd: 'Do not disturb', invisible: 'Invisible' }[k])}</button>))}</div></div>
        </Section>);
      case 'banner': return (
        <Section title={t('Banner')} note={t('Live banners move')}>
          <div className="pick">{Object.entries(cat.banners).map(([k, lv]) => tile(d.banner === k, lv, t(BANNERS[k]?.name || k), <Banner k={k} />, { banner: k },
            <em className={BANNERS[k]?.live ? '' : 'st'}>{BANNERS[k]?.live ? 'LIVE' : t('STILL')}</em>))}</div>
          <div className="upl">
            <input ref={file} type="file" accept="image/gif,image/png,image/webp,image/jpeg" onChange={(e) => void pickImg(e.target.files?.[0])} />
            <button className="btn sm" disabled={!can(cat.custom_banner) || busyImg} onClick={() => file.current?.click()}><Ic n={can(cat.custom_banner) ? 'upload' : 'lock'} s={14} /> {card.banner_img ? t('Replace my picture') : t('Upload my own banner')}</button>
            {card.banner_img && <button className="btn ghost sm" disabled={busyImg} onClick={() => void dropImg()}><Ic n="trash" s={14} /> {t('Remove picture')}</button>}
            <small className="dim">{can(cat.custom_banner) ? `${t('GIF, WebP, PNG or JPEG, up to')} ${Math.round(cat.banner_max / 1048576)} MB. ${t('Animated GIF and WebP play.')}` : `${t('Your own picture opens at level')} ${cat.custom_banner}.`}</small>
          </div>
        </Section>);
      case 'decoration': return (
        <Section title={t('Avatar decoration')} note={t('Shows in the chat and member lists too')}>
          <div className="pick round">{Object.entries(cat.decorations).map(([k, lv]) => tile(d.decoration === k, lv, t(DECORATIONS[k] || k),
            <span className="pkav"><DecoAv c={card} sz={52} deco={k} ring="var(--bg)" /></span>, { decoration: k }))}</div>
        </Section>);
      case 'effect': return (
        <Section title={t('Profile effect')} note={t('Plays over your whole card')}>
          <div className="pick">{Object.entries(cat.effects).map(([k, lv]) => tile(d.effect === k, lv, t(EFFECTS[k] || k),
            <span className="pkfx">{k === 'none' ? none : <Effect k={k} />}</span>, { effect: k }))}</div>
        </Section>);
      case 'frame': return (
        <Section title={t('Profile frame')} note={t('A border around your whole card')}>
          <div className="pick">{Object.entries(cat.frames || {}).map(([k, lv]) => tile(d.frame === k, lv, t(FRAMES[k] || k),
            <span className="pkfr"><span className="pkfrc"><Banner k={d.banner} still /><Frame k={k} />{k === 'none' && none}</span></span>, { frame: k }))}</div>
        </Section>);
      case 'name': return (
        <Section title={t('Name and colours')}>
          <div className="pick">{Object.entries(cat.name_fx).map(([k, lv]) => tile(d.name_fx === k, lv, t(NAME_FX[k] || k),
            <span className="pkav pkname"><NameFx c={{ name_fx: k, accent: d.accent, accent2: d.accent2 }}>{card.name.split(' ')[0]}</NameFx></span>, { name_fx: k }))}</div>
          <Colour label={t('Profile colour')} lv={cat.accent} ok={can(cat.accent)} v={d.accent} onChange={(v) => set({ accent: v, ...(v ? {} : { accent2: '' }) })} t={t} />
          <Colour label={t('Second colour (gradient)')} lv={cat.theme} ok={can(cat.theme) && !!d.accent} v={d.accent2} onChange={(v) => set({ accent2: v })} t={t} />
        </Section>);
      case 'badges': return (<>
        <Section title={t('Your level')} note={card.premium ? 'Premium' : `${stats.xp} XP`}>
          <LevelBar l={card.level} />
          <div className="road">{cat.levels.map((l) => {
            const tc = TIER[l.key] || TIER.newbie;
            const got = card.level.n >= l.n;
            return <div key={l.n} className={`rstep ${got ? 'got' : ''} ${card.level.n === l.n ? 'cur' : ''}`} style={{ '--t1': tc.c, '--t2': tc.c2 } as CSSProperties}>
              <span className="rdot">{got ? <Ic n="check" s={16} /> : l.n}</span><b>{l.name}</b><small>{l.xp} XP</small></div>;
          })}</div>
          <p className="mut sm">{t('Levels come only from your own work: commits, deploys, new projects and services, weekly challenges and active days. Each level opens new banners, decorations, effects and frames. Premium opens at level')} {cat.premium}.</p>
          <div className="row w" style={{ gap: 8 }}>
            <button className="btn sm" onClick={() => void sync()}><Ic n="github" s={14} /> {t('Sync GitHub commits')}</button>
            <small className="dim">{github.linked ? (github.synced_at ? `${t('Last sync')} ${ago(github.synced_at)}` : t('Not synced yet')) : t('GitHub is not connected')}</small>
          </div>
        </Section>
        <Section title={t('Badges')} note={t('Earned by what you do; they show on your card')}>
          <div className="bdglist">{EARNED.map((k) => {
            const [ic, l, desc, tone] = BADGES[k];
            const got = card.badges.includes(k);
            return <div key={k} className={`bdgit ${got ? 'got' : ''}`}><span className={`sbdg tn-${tone}`} style={{ width: 34, height: 34 }}><Ic n={got ? ic : 'lock'} s={17} /></span>
              <span><b>{t(l)}</b><small>{t(desc)}</small></span></div>;
          })}</div>
        </Section></>);
      case 'readme': return (
        <Section title={t('About me (README)')} note={`${d.bio.length} / 5000`}>
          <div className="seg"><button className={!mdPrev ? 'on' : ''} onClick={() => setMdPrev(false)}>{t('Write')}</button><button className={mdPrev ? 'on' : ''} onClick={() => setMdPrev(true)}>{t('Preview')}</button></div>
          {mdPrev ? <div className="ubio" style={{ minHeight: 160 }}>{d.bio ? <Markdown text={d.bio} /> : <p className="mut">{t('Nothing here yet.')}</p>}</div>
            : <textarea className="inp mono" rows={12} maxLength={5000} value={d.bio} aria-label={t('About me (README)')} placeholder={'# Hi, I am …\n\n- building **something cool**\n- [x] first deploy'} onChange={(e) => set({ bio: e.target.value })} style={{ resize: 'vertical', fontSize: 13 }} />}
          <small className="dim">{t('Markdown works: headings, lists, task lists, links, code.')}</small>
        </Section>);
      case 'stack': return (
        <Section title={t('Builds with')} note={`${d.stack.length} / ${cat.stack_max}`}>
          <div className="stackpick">{cat.stack.map((k) => {
            const [g, n, c] = STACK[k] || [k.slice(0, 2), k, '#64748b'];
            const on = d.stack.includes(k);
            return <button key={k} className={on ? 'on' : ''} aria-pressed={on} disabled={!on && d.stack.length >= cat.stack_max}
              onClick={() => set({ stack: on ? d.stack.filter((x) => x !== k) : [...d.stack, k] })}><span className="stk" style={{ '--c': c } as CSSProperties}>{g}</span>{n}</button>;
          })}</div>
        </Section>);
    }
  })();

  return (
    <div className="ped">
      <div className="pedmain">
        <div className="pedtabs" role="tablist" aria-label={t('Profile parts')} ref={tabsRef} onKeyDown={tabKey}>
          {TABS.map((x) => {
            const dot = x.keys.some(changed);
            return <button key={x.k} id={`pt-${x.k}`} role="tab" aria-selected={tab === x.k} aria-controls="ped-panel" tabIndex={tab === x.k ? 0 : -1}
              className={`pedtab ${tab === x.k ? 'on' : ''}`} onClick={() => setTab(x.k)}>
              <Ic n={x.i} s={16} /><span>{t(x.label)}</span>{count[x.k] && <small>{count[x.k]}</small>}{dot && <i className="peddot" aria-label={t('Changed')} />}</button>;
          })}
        </div>
        <div className="pedpanel fadein" id="ped-panel" role="tabpanel" aria-labelledby={`pt-${tab}`} key={tab}>{panel}</div>
        {dirty && <div className={`savebar ${shake ? 'shake' : ''}`} key={shake}><span style={{ flex: 1 }}>{t('You have unsaved changes.')}</span>
          <button className="btn ghost sm" style={{ color: '#fff' }} onClick={reset}>{t('Reset')}</button>
          <button className="btn pri sm" disabled={saving} onClick={() => void save()}>{saving ? t('Saving…') : t('Save changes')}</button></div>}
      </div>
      <aside className="pedprev" aria-label={t('Preview')}>
        <div className="pedprevh"><small className="pch">{t('Preview')}</small>
          <button className="btn ghost sm" onClick={() => guardNav(`/u/${card.login}`)}><Ic n="user" s={14} /> {t('View my profile')}</button></div>
        <ProfileCard c={preview} presence={shown.presence} bio={shown.bio} anim={false} />
        <p className={`pedpeek ${peek ? 'on' : ''}`} aria-live="polite">{peek ? (can(peek.lv) ? `${t('Trying on')}: ${peek.label}` : `${t('Trying on')}: ${peek.label} · ${t('opens at level {n}').replace('{n}', String(peek.lv))}`) : t('Point at any item to try it on.')}</p>
      </aside>
    </div>
  );
}

function Colour({ label, lv, ok, v, onChange, t }: { label: string; lv: number; ok: boolean; v: string; onChange: (v: string) => void; t: (s: string) => string }) {
  return (
    <div className="fld"><label>{label}{!ok && <span className="dim"> · <Ic n="lock" s={11} /> {t('Level')} {lv}</span>}</label>
      <div className="swatches" style={ok ? undefined : { opacity: 0.45, pointerEvents: 'none' }}>
        <button className={`swc none ${!v ? 'on' : ''}`} aria-label={t('No colour')} onClick={() => onChange('')} style={{ '--c': 'var(--line2)' } as CSSProperties} />
        {ACCENTS.map((c) => <button key={c} className={`swc ${v === c ? 'on' : ''}`} aria-label={c} style={{ '--c': c } as CSSProperties} onClick={() => onChange(c)} />)}
        <input className="colorin" type="color" aria-label={t('Any colour')} value={v || '#5865f2'} onChange={(e) => onChange(e.target.value)} />
      </div>
    </div>
  );
}
