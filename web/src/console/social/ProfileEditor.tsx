/**
 * Profile editor (Account → Profile). A profile is three things now: its banner (a ready one or your own
 * picture, with one of three rains over the card), the README and the stack it builds with. Everything is open to
 * everyone; there are no levels, statuses or other cosmetics. The live preview stays on the right; pointing at a
 * banner or a rain tries it on the preview before you pick it.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { post, upload } from '../../api';
import { useData } from '../../data';
import { navigate } from '../../ui';
import { Ic } from '../kit';
import { useT } from '../i18n';
import { toast } from '../store';
import { BANNERS, Banner, Effect, RAINS, RAIN_NAMES, STACK } from './cosmetics';
import { Markdown } from './Markdown';
import { putCards } from './live';
import { ProfileCard } from './ProfileCard';
import type { Card, Me, Profile } from './types';

const KEYS: (keyof Profile)[] = ['bio', 'banner', 'effect', 'stack'];

type Tab = 'banner' | 'readme' | 'stack';
const TABS: { k: Tab; i: string; label: string; keys: (keyof Profile)[] }[] = [
  { k: 'banner', i: 'image', label: 'Banner', keys: ['banner', 'effect'] },
  { k: 'readme', i: 'book', label: 'About me', keys: ['bio'] },
  { k: 'stack', i: 'layers', label: 'Builds with', keys: ['stack'] },
];
const TAB_KEY = 'itc.profile.tab';

function Section({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return <section className="card pedsec"><h3>{title}{note && <small>{note}</small>}</h3>{children}</section>;
}

export function ProfileEditor() {
  const t = useT();
  const me = useData<Me>('/api/social/me');
  const [d, setD] = useState<Profile | null>(null);
  const [tab, setTabState] = useState<Tab>(() => { const v = sessionStorage.getItem(TAB_KEY) as Tab | null; return v && TABS.some((x) => x.k === v) ? v : 'banner'; });
  const [peek, setPeek] = useState<{ patch: Partial<Profile>; label: string } | null>(null);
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
  const { card, catalog: cat } = me.data;
  const set = (p: Partial<Profile>) => setD({ ...d, ...p });
  const changed = (k: keyof Profile) => JSON.stringify(d[k]) !== JSON.stringify(me.data!.profile[k]);
  const shown = peek ? { ...d, ...peek.patch } : d;
  const preview: Card = { ...card, ...shown, banner_img: card.banner_img };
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
      toast(m === 'rate' ? t('Too fast. Wait a few seconds.') : t('Could not save the profile.'), 'err');
    } finally { setSaving(false); }
  };
  const reset = () => setD(me.data!.profile);
  const guardNav = (to: string) => { if (dirty) { setShake(Date.now()); return; } navigate(to); };

  const pickImg = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > cat.banner_max) { toast(`${t('The picture is too big. Up to')} ${Math.round(cat.banner_max / 1048576)} MB.`, 'warn'); return; }
    setBusyImg(true);
    try { const r = await upload<{ card: Card }>('/api/social/me/banner', f); putCards([r.card]); me.reload(); toast(t('Banner uploaded'), 'ok'); }
    catch (e) { const m = e instanceof Error ? e.message : ''; toast(m === 'not_an_image' ? t('Only GIF, PNG, WebP or JPEG pictures.') : t('Could not upload the banner.'), 'err'); }
    finally { setBusyImg(false); if (file.current) file.current.value = ''; }
  };
  const dropImg = async () => {
    setBusyImg(true);
    try { const r = await post<{ card: Card }>('/api/social/me/banner/delete', {}); putCards([r.card]); me.reload(); } catch { toast(t('Could not remove the banner.'), 'err'); }
    finally { setBusyImg(false); }
  };
  /** One item to pick. Pointing at it (or focusing it) tries it on the preview. */
  const tile = (on: boolean, label: string, body: ReactNode, patch: Partial<Profile>, tag?: ReactNode) => {
    const tryOn = () => setPeek({ patch, label });
    return (
      <button key={label} className={`pk ${on ? 'on' : ''}`} aria-pressed={on} title={label}
        onMouseEnter={tryOn} onFocus={tryOn} onMouseLeave={() => setPeek(null)} onBlur={() => setPeek(null)}
        onClick={() => { set(patch); setPeek(null); }}>
        {body}<span className="pkl">{label}{tag}</span>
      </button>
    );
  };
  const none = <span className="pknone"><Ic n="x" s={20} /></span>;

  const panel = (() => {
    switch (tab) {
      case 'banner': return (<>
        <Section title={t('Banner')} note={t('Live banners move')}>
          <div className="pick">{Object.keys(cat.banners).map((k) => tile(d.banner === k, t(BANNERS[k]?.name || k), <Banner k={k} />, { banner: k },
            <em className={BANNERS[k]?.live ? '' : 'st'}>{BANNERS[k]?.live ? 'LIVE' : t('STILL')}</em>))}</div>
          <div className="upl">
            <input ref={file} type="file" accept="image/gif,image/png,image/webp,image/jpeg" onChange={(e) => void pickImg(e.target.files?.[0])} />
            <button className="btn sm" disabled={busyImg} onClick={() => file.current?.click()}><Ic n="upload" s={14} /> {card.banner_img ? t('Replace my picture') : t('Upload my own banner')}</button>
            {card.banner_img && <button className="btn ghost sm" disabled={busyImg} onClick={() => void dropImg()}><Ic n="trash" s={14} /> {t('Remove picture')}</button>}
            <small className="dim">{`${t('GIF, WebP, PNG or JPEG, up to')} ${Math.round(cat.banner_max / 1048576)} MB. ${t('Animated GIF and WebP play.')}`}</small>
          </div>
        </Section>
        <Section title={t('Rain')} note={t('Falls over your whole card')}>
          <div className="pick">{RAINS.map((k) => tile((d.effect || 'none') === k, t(RAIN_NAMES[k]),
            <span className="pkfx">{k === 'none' ? none : <Effect k={k} />}</span>, { effect: k }))}</div>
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
              <Ic n={x.i} s={16} /><span>{t(x.label)}</span>{dot && <i className="peddot" aria-label={t('Changed')} />}</button>;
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
        <ProfileCard c={preview} bio={shown.bio} anim={false} />
        <p className={`pedpeek ${peek ? 'on' : ''}`} aria-live="polite">{peek ? `${t('Trying on')}: ${peek.label}` : t('Point at any item to try it on.')}</p>
      </aside>
    </div>
  );
}
