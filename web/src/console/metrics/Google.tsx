/** Google Search for one project: a readiness check, three plain steps to connect Search Console (the panel
 *  serves Google's ownership file, so nothing is added to the code), what Google already shows, and
 *  ready-made robots.txt / sitemap.xml. Nothing here signs in to Google or stores a Google password. */
import { useState } from 'react';
import { post } from '../../api';
import { useData } from '../../data';
import { Ic, copyText } from '../kit';
import { useT } from '../i18n';
import { toast } from '../store';
import { HelpButton } from './HelpButton';
import { fmtNum } from './charts';

interface Seo { google: string[]; host: string; url: string; live: boolean }
interface Item { id: string; level: 'good' | 'warn' | 'bad'; title: string; hint: string }
interface Check { host: string; items: Item[]; score: number }
export interface SeoSignals { googlebot: number; googlebot_paths: { k: string; n: number }[]; from_google: number }

const SEARCH_CONSOLE = 'https://search.google.com/search-console/welcome';
const LV: Record<Item['level'], [string, string]> = { good: ['check', 'good'], warn: ['alert', 'warn'], bad: ['x', 'bad'] };

function Score({ v }: { v: number }) {
  const r = 30, c = 2 * Math.PI * r;
  const tone = v >= 80 ? 'good' : v >= 50 ? 'warn' : 'bad';
  return (
    <svg className={`mx-score ${tone}`} viewBox="0 0 76 76" role="img" aria-label={`${v} / 100`}>
      <circle cx="38" cy="38" r={r} className="t" /><circle cx="38" cy="38" r={r} className="v" strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} />
      <text x="38" y="44" textAnchor="middle">{v}</text>
    </svg>
  );
}

export function GoogleTab({ app, canEdit, signals, rangeLabel }: { app: string; canEdit: boolean; signals: SeoSignals | null | undefined; rangeLabel: string }) {
  const t = useT();
  const seo = useData<Seo>(`/api/v1/apps/${app}/seo`);
  const [check, setCheck] = useState<Check | null>(null);
  const [checking, setChecking] = useState(false);
  const [code, setCode] = useState('');
  const [saving, setSaving] = useState(false);
  const files = seo.data?.google || [];
  const url = seo.data?.url || '';
  const host = seo.data?.host || '';
  const connected = files.length > 0;

  const runCheck = async () => {
    setChecking(true);
    try { setCheck(await post<Check>(`/api/v1/apps/${app}/seo/check`)); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'err'); } finally { setChecking(false); }
  };
  const save = async (body: { code?: string; remove?: string }) => {
    setSaving(true);
    try {
      await post(`/api/v1/apps/${app}/seo`, body);
      toast(body.remove ? t('Removed') : t('Saved. Now press Verify in Search Console.'), 'ok');
      setCode(''); seo.reload();
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'err'); } finally { setSaving(false); }
  };

  const robots = `User-agent: *\nAllow: /\n\nSitemap: ${url}sitemap.xml\n`;
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url>\n    <loc>${url}</loc>\n    <changefreq>weekly</changefreq>\n    <priority>1.0</priority>\n  </url>\n</urlset>\n`;

  return (
    <div className="mx-g">
      <div className="mx-g-top">
        <section className="mx-card mx-g-check">
          <div className="mx-ch"><b>{t('Ready for Google?')}</b><span className="sp" /><button className="btn sm" disabled={checking} onClick={runCheck}><Ic n="restart" s={13} /> {checking ? t('Checking…') : check ? t('Check again') : t('Check now')}</button></div>
          {!check ? (
            <div className="mx-g-empty"><Ic n="search" s={22} /><p className="mut">{t('We open your site the way Google does and list what to fix.')}</p>{host && <code>{host}</code>}</div>
          ) : (
            <div className="mx-g-res">
              <div className="mx-g-score"><Score v={check.score} /><div><b>{check.score >= 80 ? t('Looks good') : check.score >= 50 ? t('A few fixes needed') : t('Needs work')}</b><div className="dim sm">{check.host}</div></div></div>
              <ul className="mx-g-items">{check.items.map((i) => (
                <li key={i.id} className={LV[i.level][1]}><span className="ico"><Ic n={LV[i.level][0]} s={13} /></span><div><span>{i.title}</span>{i.hint && <small className="mut">{i.hint}</small>}</div></li>
              ))}</ul>
            </div>
          )}
        </section>
        <section className="mx-card mx-g-sig">
          <div className="mx-ch"><b>{t('What Google sees')}</b><span className="dim sm">· {rangeLabel}</span></div>
          <div className="mx-g-kp">
            <div><span className="dim sm"><Ic n="search" s={13} /> {t('Googlebot visits')}</span><b>{signals ? fmtNum(signals.googlebot) : '—'}</b></div>
            <div><span className="dim sm"><Ic n="users" s={13} /> {t('Visits from Google')}</span><b>{signals ? fmtNum(signals.from_google) : '—'}</b></div>
          </div>
          {signals && signals.googlebot_paths.length > 0 && (
            <div className="mx-g-bp"><span className="dim sm">{t('Pages Googlebot opened')}</span>{signals.googlebot_paths.map((p) => <div key={p.k} className="row"><code>{p.k}</code><span className="sp" /><span className="mut sm">{fmtNum(p.n)}</span></div>)}</div>
          )}
          <p className="dim sm">{t('Whether a page is already in Google is shown only inside Search Console (Pages and Performance).')}</p>
        </section>
      </div>

      <section className="mx-card mx-steps">
        <div className="mx-ch"><b>{t('Show this project in Google Search')}</b><span className="sp" />
          {connected ? <span className="mx-pill good"><Ic n="check" s={12} /> {t('Ownership file is served')}</span> : <span className="mx-pill">{t('Not connected yet')}</span>}</div>
        <ol>
          <li><span className="n">1</span><div>
            <b>{t('Open Google Search Console and add your site')}</b>
            <p className="mut sm">{t('Sign in with your own Google account. Choose “URL prefix” (not “Domain”) and paste this address:')}</p>
            <div className="row w" style={{ gap: 8 }}><code className="mx-code">{url || '…'}</code>{url && <button className="btn sm" onClick={() => copyText(url, t('Copied'))}><Ic n="copy" s={13} /> {t('Copy')}</button>}
              <a className="btn sm pri" href={SEARCH_CONSOLE} target="_blank" rel="noopener noreferrer"><Ic n="ext" s={13} /> Search Console</a></div>
          </div></li>
          <li><span className="n">2</span><div>
            <b>{t('Choose “HTML file” and paste the file name here')}</b>
            <p className="mut sm">{t('Google shows a file like google1a2b3c4d5e6f7a8b.html. You don’t need to download it: paste its name and we serve it on your site.')}</p>
            {canEdit ? (
              <div className="row w" style={{ gap: 8 }}>
                <input className="inp mono" style={{ flex: 1, minWidth: 220 }} placeholder="google1a2b3c4d5e6f7a8b.html" value={code} onChange={(e) => setCode(e.target.value)} aria-label={t('Verification file name')} onKeyDown={(e) => { if (e.key === 'Enter' && code.trim()) save({ code }); }} />
                <button className="btn pri" disabled={saving || !code.trim()} onClick={() => save({ code })}><Ic n="check" s={14} /> {t('Save')}</button>
              </div>
            ) : <p className="sm dim">{t('Only the project owner can add it.')}</p>}
            {files.map((f) => (
              <div key={f} className="mx-file"><Ic n="check" s={13} /><code>{f}</code>{url && <a className="dim sm" href={url + f} target="_blank" rel="noopener noreferrer">{t('open')}</a>}<span className="sp" />
                {canEdit && <button className="btn ghost sm" disabled={saving} onClick={() => save({ remove: f })} aria-label={t('Remove')}><Ic n="trash" s={13} /></button>}</div>
            ))}
          </div></li>
          <li><span className="n">3</span><div>
            <b>{t('Press “Verify”, then send your sitemap')}</b>
            <p className="mut sm">{t('In Search Console open Sitemaps and add sitemap.xml. Google usually shows a new site within a few days to a few weeks.')}</p>
            {url && <div className="row w" style={{ gap: 8 }}><code className="mx-code">{url}sitemap.xml</code><button className="btn sm" onClick={() => copyText(url + 'sitemap.xml', t('Copied'))}><Ic n="copy" s={13} /> {t('Copy')}</button></div>}
          </div></li>
        </ol>
      </section>

      <div className="mx-g2">
        <section className="mx-card"><div className="mx-ch"><b>robots.txt</b><span className="dim sm">· {t('put it in your project’s public folder')}</span><span className="sp" /><button className="btn sm" onClick={() => copyText(robots, t('Copied'))}><Ic n="copy" s={13} /> {t('Copy')}</button></div><pre className="mx-pre">{robots}</pre></section>
        <section className="mx-card"><div className="mx-ch"><b>sitemap.xml</b><span className="dim sm">· {t('add one <url> per page')}</span><span className="sp" /><button className="btn sm" onClick={() => copyText(sitemap, t('Copied'))}><Ic n="copy" s={13} /> {t('Copy')}</button></div><pre className="mx-pre">{sitemap}</pre></section>
      </div>

      <HelpButton app={app} topic="google" hint={t('An admin will connect Search Console and fix what the check found. You will get a message when it is done.')} />
    </div>
  );
}
