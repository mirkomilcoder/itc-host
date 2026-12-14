/** "Getting started": four steps a new developer needs, ticked from real data, hidden once done or dismissed. */
import { useState } from 'react';
import { useData } from '../data';
import { navigate } from '../ui';
import { Ic } from './kit';
import { useT, tf } from './i18n';
import { useWorkspace } from './model';
import { openNewProject } from './NewProject';
import { go } from './nav';

const KEY = 'itc-onboarding-hidden';

export function Onboarding({ compact = false }: { compact?: boolean }) {
  const t = useT();
  const ws = useWorkspace();
  const gh = useData<{ linked: unknown }>('/api/me/github');
  const tg = useData<{ linked: boolean }>('/api/me/telegram');
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } });
  if (hidden || !ws.loaded || !gh.data) return null;
  const apps = ws.projects.flatMap((p) => p.apps);
  const steps: [boolean, string, string, string, () => void][] = [
    [!!gh.data.linked, 'Connect GitHub', 'Deploy private repositories and redeploy on every push.', 'github', () => { location.href = '/auth/github?repo=1'; }],
    [apps.length > 0, 'Deploy your first service', 'Pick a repository or a ready template. The URL comes by itself.', 'rocket', () => openNewProject()],
    [apps.some((a) => (a.domains || []).length > 0), 'Add your own domain', 'Open a service, then Domains. HTTPS is set up for you.', 'globe', () => go('domains')],
    [!!tg.data?.linked, 'Link Telegram', 'Get a message when a deploy fails or a service goes down.', 'mail', () => navigate('/profile/classic')],
  ];
  const done = steps.filter((s) => s[0]).length;
  if (done === steps.length || (compact && apps.length > 3)) return null;
  const hide = () => { try { localStorage.setItem(KEY, '1'); } catch { /* private mode */ } setHidden(true); };
  return (
    <section className="onb card" aria-label={t('Getting started')}>
      <div className="onbh">
        <div style={{ flex: 1 }}><b>{t('Getting started')}</b><p className="mut sm">{tf('{0} of {1} done', done, steps.length)}</p></div>
        <div className="onbbar" aria-hidden="true"><i style={{ width: `${(done / steps.length) * 100}%` }} /></div>
        <button className="ib sm" aria-label={t('Hide')} title={t('Hide')} onClick={hide}><Ic n="x" s={14} /></button>
      </div>
      <ol className="onbl">{steps.map(([ok, l, d, i, fn]) => (
        <li key={l} className={ok ? 'ok' : ''}>
          <button disabled={ok} onClick={fn}>
            <span className="onbi">{ok ? <Ic n="check" s={15} /> : <Ic n={i} s={15} />}</span>
            <span style={{ flex: 1, minWidth: 0 }}><b>{t(l)}</b><small>{t(d)}</small></span>
            {!ok && <Ic n="chev" s={15} />}
          </button>
        </li>))}
      </ol>
    </section>
  );
}
