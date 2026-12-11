/** A public project as everyone sees it: name, description, owner, services with their state and address, stars. */
import { useState, type CSSProperties } from 'react';
import { post } from '../../api';
import { Av, Ic } from '../kit';
import { useT } from '../i18n';
import { ago } from '../fmt';
import { toast } from '../store';
import { openCard } from './ProfileCard';
import { Mascot, moodOf } from './cosmetics';
import type { PubProject } from './types';

const HUE = [228, 262, 190, 150, 320, 28, 200];
const STATE: Record<string, [string, string]> = { success: ['Live', 'ok'], running: ['Deploying', 'ac'], building: ['Building', 'ac'], failed: ['Failed', 'err'], error: ['Failed', 'err'] };

export function ProjectCard({ p, onChange, hideOwner = false, week = false }: { p: PubProject; onChange?: () => void; hideOwner?: boolean; week?: boolean }) {
  const t = useT();
  const [star, setStar] = useState({ on: p.starred, n: p.stars });
  const [pop, setPop] = useState(0);
  const toggle = async () => {
    const prev = star;
    setStar({ on: !star.on, n: star.n + (star.on ? -1 : 1) });
    if (!star.on) setPop(Date.now());
    try { await post(`/api/social/projects/${p.id}/star`, {}); onChange?.(); } catch { setStar(prev); toast(t('Could not star the project'), 'err'); }
  };
  const live = p.services.filter((s) => s.state === 'success').length;
  return (
    <article className={`pub ${week ? 'week' : ''}`} style={{ '--h': HUE[p.id % HUE.length] } as CSSProperties}>
      {week && <span className="pubweek"><Ic n="trophy" s={12} /> {t('Project of the week')}</span>}
      <div className="pubh">
        {p.services.some((s) => s.type !== 'database') ? <Mascot mood={moodOf(p.services)} sz={40} seed={p.id} /> : <span className="pubav">{p.name[0]?.toUpperCase()}</span>}
        <div style={{ flex: 1, minWidth: 0 }}><h3>{p.name}</h3><small>{p.services.length} {t(p.services.length === 1 ? 'service' : 'services')} · {live} {t('live')} · {ago(p.created_at)}</small></div>
        <button className={`starb ${star.on ? 'on' : ''}`} aria-pressed={star.on} aria-label={t('Star')} onClick={toggle}>
          <span className="sic" key={pop}><Ic n="star" s={15} /></span><b>{star.n}</b>
        </button>
      </div>
      {p.description && <p className="pubd">{p.description}</p>}
      {p.services.length > 0 && <div className="pubs">{p.services.slice(0, 6).map((s) => {
        const st = STATE[s.state || ''];
        const inner = <><i className={`sdot ${st ? st[1] : ''}`} /><span>{s.name}</span>{s.type && <em>{s.type}</em>}{s.url && <Ic n="ext" s={12} />}</>;
        return s.url && /^https?:\/\//.test(s.url) ? <a key={s.name} className="pubsv" href={s.url} target="_blank" rel="noopener noreferrer" title={st ? t(st[0]) : ''}>{inner}</a> : <span key={s.name} className="pubsv">{inner}</span>;
      })}{p.services.length > 6 && <span className="pubsv more">+{p.services.length - 6}</span>}</div>}
      {!hideOwner && <button className="pubo" onClick={(e) => openCard(p.owner, e.currentTarget)}><Av u={p.owner} sz={22} /><span>{p.owner.name || p.owner.login}</span><small>@{p.owner.login}</small></button>}
    </article>
  );
}
