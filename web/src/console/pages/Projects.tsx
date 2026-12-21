/** Projects: greeting hero with live counts, grid / list, sort, search. Focus interface: master-detail. */
import { useMemo } from 'react';
import { post } from '../../api';
import { navigate } from '../../ui';
import { Badge, Empty, Ic, Seg, useDebounced } from '../kit';
import { tf, tx, useT } from '../i18n';
import { Onboarding } from '../Onboarding';
import { ago, greeting } from '../fmt';
import { envServices, envEdges, autoLayout, isDbType, useWorkspace, type Proj, type Svc } from '../model';
import { goProject } from '../nav';
import { confirmBox, openModal, showMenu, toast, usePrefs, closeModal } from '../store';
import { openNewProject } from '../NewProject';
import { useSession } from '../../session';
import { tiny } from '../tiny';

const PHUE = ['#6d7bff', '#38bdf8', '#a78bfa', '#5b8cff'];
const ICON: Record<string, string> = { web: 'globe', worker: 'cpu', static: 'layers', private: 'lock', postgres: 'db', redis: 'db', mysql: 'db' };
export const svcIcon = (s: Svc) => ICON[s.type] || 'box';
const dotOf = (s: Proj['status']) => ({ healthy: 'ok', attention: 'err', deploying: 'ac', empty: 'off' })[s];
/** The address a project card opens: its first public web service. */
export const siteOf = (p: Proj) => p.apps.find((a) => a.url && a.public !== 0)?.url || null;
/** The newest deploy of the project, when it failed. */
const failedDeploy = (p: Proj) => { const d = p.apps.map((a) => a.last_deploy).filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => b.started - a.started)[0]; return d && d.state === 'failed' ? d : null; };

export function openProj(p: Proj) { if (p.gid) goProject(p.gid); else navigate(p.route); }

/** Tiny live architecture preview: nodes + links of the first environment, scaled to the card. */
export function MiniPreview({ p }: { p: Proj }) {
  const ss = envServices(p, p.envs[0]?.id ?? null);
  if (!ss.length) return <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}><span className="mn2" style={{ position: 'static' }}><Ic n="plus" s={16} /></span></div>;
  const pos0 = autoLayout(ss);
  const xs = ss.map((s) => pos0[s.id].x), ys = ss.map((s) => pos0[s.id].y);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0 || 1, h = Math.max(...ys) - y0 || 1;
  const W = 262, H = 118, k = Math.min(W / w, H / h, 0.5);
  const pos = (s: Svc) => ({ x: (pos0[s.id].x - x0) * k + (W - w * k) / 2 + 18, y: (pos0[s.id].y - y0) * k + (H - h * k) / 2 + 22 });
  const by = (id: string) => ss.find((s) => s.id === id);
  return (
    <>
      <svg aria-hidden="true">{envEdges(ss).map(([a, b]) => { const A = by(a), B = by(b); if (!A || !B) return null; const pa = pos(A), pb = pos(B); return <line key={a + b} x1={pa.x + 18} y1={pa.y + 18} x2={pb.x + 18} y2={pb.y + 18} className="mln" />; })}</svg>
      {ss.map((s) => { const q = pos(s); return <span key={s.id} className={`mn2 ${s.status === 'failed' ? 'bad' : ''}`} style={{ left: q.x, top: q.y }} title={s.name}><Ic n={svcIcon(s)} s={16} /><em className="mnl">{s.name}</em></span>; })}
    </>
  );
}

const online = (p: Proj) => (p.total ? tf('{0}/{1} online', p.online, p.total) : tx('No services yet'));

export const projFilter = tiny({ q: '', sort: 'recent' as 'recent' | 'name' | 'created', view: 'grid' as 'grid' | 'list', fsel: '' });

function projMenu(el: Element, p: Proj, reload: () => void) {
  showMenu(el, [
    { l: 'Open canvas', i: 'grid', fn: () => openProj(p) },
    ...(p.gid ? [
      { l: 'Rename', i: 'edit', fn: () => renameModal(p, reload) } as const,
      ...(p.group?.can_manage ? [p.group.visibility === 'public'
        ? { l: 'Make secret', i: 'lock', fn: () => void setVisibility(p, 'secret', reload) } as const
        : { l: 'Make public…', i: 'globe', fn: () => publicModal(p, reload) } as const] : []),
      { l: 'Settings', i: 'gear', fn: () => goProject(p.gid!, 'settings') } as const, '-' as const,
      { l: 'Delete project', i: 'trash', danger: true, fn: () => deleteProject(p, reload) } as const,
    ] : []),
  ], { right: true });
}
function renameModal(p: Proj, reload: () => void) {
  let name = p.name;
  openModal({
    title: tx("Rename project"),
    render: () => <div className="fld"><label htmlFor="rn">{tx('Project name')}</label><input id="rn" className="inp" autoFocus maxLength={40} defaultValue={p.name} onChange={(e) => { name = e.target.value; }} /></div>,
    foot: (close) => <><span className="sp" /><button className="btn ghost" onClick={close}>{tx('Cancel')}</button><button className="btn pri" onClick={async () => {
      try { await post(`/api/projects/${p.gid}`, { name }); close(); reload(); toast(tf('Renamed to **{0}**', name.trim()), 'ok'); } catch (e) { toast(e instanceof Error ? e.message : tx('Could not rename'), 'err'); }
    }}>{tx('Rename')}</button></>,
  });
}
async function setVisibility(p: Proj, v: 'public' | 'secret', reload: () => void, description?: string) {
  try {
    await post(`/api/projects/${p.gid}/visibility`, description === undefined ? { visibility: v } : { visibility: v, description });
    reload();
    toast(tf(v === 'public' ? '**{0}** is public: everyone can see it on your profile' : '**{0}** is secret again', p.name), 'ok');
  } catch (e) { toast(e instanceof Error ? e.message : tx('Could not change visibility'), 'err'); }
}
function publicModal(p: Proj, reload: () => void) {
  let desc = p.group?.description || '';
  openModal({
    title: tx("Make project public"),
    render: () => <div style={{ display: 'grid', gap: 12 }}>
      <p className="mut sm">{tx('Everyone on this server will see the project name, its description, its services and their public addresses on your profile. Variables, logs, code and database passwords stay private.')}</p>
      <div className="fld"><label htmlFor="pd">{tx('Short description')}</label><input id="pd" className="inp" autoFocus maxLength={280} defaultValue={desc} placeholder={tx("What is it? Who is it for?")} onChange={(e) => { desc = e.target.value; }} /></div>
    </div>,
    foot: (close) => <><span className="sp" /><button className="btn ghost" onClick={close}>{tx('Cancel')}</button><button className="btn pri" onClick={async () => { close(); await setVisibility(p, 'public', reload, desc); }}><Ic n="globe" s={14} /> {tx('Make public')}</button></>,
  });
}
async function deleteProject(p: Proj, reload: () => void) {
  if (!(await confirmBox({ title: tx("Delete project?"), body: tf('**{0}** is only a group: its services keep running and become ungrouped.', p.name), ok: 'Delete project', danger: true, type: p.name }))) return;
  try { await post(`/api/projects/${p.gid}/delete`); reload(); toast(tf('Deleted **{0}**', p.name), 'ok'); } catch (e) { toast(e instanceof Error ? e.message : tx('Could not delete'), 'err'); }
}

function Hero({ all }: { all: Proj[] }) {
  const t = useT();
  const u = useSession().user;
  const live = all.flatMap((p) => p.services).filter((s) => !isDbType(s.type));
  const up = live.filter((s) => s.status === 'active').length, badN = live.filter((s) => s.status === 'failed').length;
  const dbs = all.flatMap((p) => p.services).filter((s) => isDbType(s.type)).length;
  const dep = all.flatMap((p) => p.apps).filter((a) => a.last_deploy && a.last_deploy.started > Date.now() / 1000 - 86400).length;
  const pill = (i: string, v: number | string, l: string, bad = false) => <span className={`hp${bad ? ' bad' : ''}`}><span className="hpi"><Ic n={i} s={15} /></span><b>{v}</b>{l}</span>;
  return (
    <div className="phero"><div className="paur" aria-hidden="true"><i /><i /><i /></div>
      <p className="pgreet">{t(greeting())}, <b>{(u.name || u.login).split(' ')[0]}</b></p>
      <p className="psub">{badN ? tf('{0} need a look. Everything else is running.', badN) : live.length ? t('Everything is running smoothly.') : t('Deploy your first service to see it here.')}</p>
      <div className="hps">{pill('activity', `${up}/${live.length}`, t('services online'))}{pill('rocket', dep, t('deploys in 24h'))}{pill('db', dbs, t('databases'))}{badN > 0 && pill('alert', badN, t('need attention'), true)}</div>
    </div>
  );
}

function Skeleton() {
  return <div className="dwrap"><div className="skl" style={{ width: 170, height: 34 }} /><div className="skl" style={{ height: 46, margin: '30px 0' }} /><div className="pgrid">{[0, 1, 2].map((i) => <div key={i} style={{ height: 350, borderRadius: 12, position: 'relative' }}><div className="skel" /></div>)}</div></div>;
}

export default function Projects() {
  const t = useT();
  usePrefs();
  const ws = useWorkspace();
  const f = projFilter.use();
  const { ui } = usePrefs();
  const q = useDebounced(f.q, 120);
  const all = ws.projects;
  const list = useMemo(() => {
    const s = q.toLowerCase();
    const ps = all.filter((p) => `${p.name} ${p.services.map((x) => x.name).join(' ')}`.toLowerCase().includes(s));
    return ps.sort(f.sort === 'name' ? (a, b) => a.name.localeCompare(b.name) : f.sort === 'created' ? (a, b) => b.created - a.created : (a, b) => b.last - a.last);
  }, [all, q, f.sort]);

  if (!ws.loaded) return <Skeleton />;
  if (ui === 'focus' && all.length) return <Focus all={all} list={list} reload={ws.reload} />;

  const head = (
    <>
      <div className="row w" style={{ gap: 14, position: 'relative', zIndex: 1 }}>
        <h1 style={{ flex: 1 }}>{t('Projects')}</h1>
        <div className="inpi phsearch" style={{ width: 280 }}>
          <span style={{ position: 'absolute', left: 12, top: 12, color: 'var(--tx3)' }}><Ic n="search" s={16} /></span>
          <input className="inp" style={{ height: 42, paddingLeft: 38, fontSize: 15, background: 'transparent' }} placeholder={t('Search projects...')} value={f.q} aria-label={tx("Search projects")} onChange={(e) => projFilter.set({ ...f, q: e.target.value })} />
          <span style={{ position: 'absolute', right: 10, top: 10, display: 'flex', gap: 3 }}><kbd>Ctrl</kbd><kbd>K</kbd></span>
        </div>
        <button className="btn pri" style={{ height: 42, fontSize: 15 }} onClick={() => openNewProject()}><Ic n="plus" s={17} /> {t('New')}</button>
      </div>
      <Hero all={all} />
    </>
  );
  if (!all.length) return <div className="dwrap">{head}<div className="card"><Empty i="rocket" t={tx("Deploy your first project")} p={tx("Connect a GitHub repository and ITC-HOST builds it, gives it a URL and keeps it running.")}><button className="btn pri" onClick={() => openNewProject()}><Ic n="plus" /> {t('New project')}</button></Empty></div><Onboarding /></div>;
  const SORTS = { recent: 'Recent Activity', name: 'Name', created: 'Date Created' } as const;
  const bar = (
    <div className="row" style={{ marginBottom: 22 }}>
      <span className="pcount"><Ic n="grid" s={17} /> {tf('{0} projects', list.length)}</span><span className="vsep" />
      <button className="sortb" onClick={(e) => showMenu(e.currentTarget, [{ h: 'Sort by' }, ...(Object.keys(SORTS) as (keyof typeof SORTS)[]).map((k) => ({ l: SORTS[k], on: f.sort === k, fn: () => projFilter.set({ ...f, sort: k }) }))])}>{t('Sort By')}: {t(SORTS[f.sort])} <Ic n="chevd" s={13} /></button>
      <span className="sp" />
      <Seg label={t('Layout')} opts={[['grid', <Ic n="grid" s={16} />, t('Grid')], ['list', <Ic n="list" s={16} />, t('List')]]} val={f.view} onChange={(v) => projFilter.set({ ...f, view: v })} />
    </div>
  );
  if (!list.length) return <div className="dwrap">{head}{bar}<div className="card"><Empty i="search" t={tx("No projects match")} p={tf('Nothing matches “{0}”.', f.q)}><button className="btn" onClick={() => projFilter.set({ ...f, q: '' })}>{t('Clear search')}</button></Empty></div></div>;
  if (f.view === 'list') return (
    <div className="dwrap">{head}{bar}
      <div className="card scroll"><table className="tb"><thead><tr><th>{t('Project')}</th><th>{t('Status')}</th><th>{t('Services')}</th><th className="num">{t('Last activity')}</th><th /></tr></thead><tbody>
        {list.map((p) => <tr key={p.id} className="clk" onClick={() => openProj(p)}><td><b>{p.name}</b><div className="dim sm">{p.envs.map((e) => e.name).join(' · ') || t('Single service')}</div></td><td><Badge s={p.status === 'empty' ? 'new' : p.status} /></td><td className="mut">{online(p)}</td><td className="num mut">{p.last ? ago(p.last) : '—'}</td><td><button className="ib sm" aria-label={tx("Project actions")} onClick={(e) => { e.stopPropagation(); projMenu(e.currentTarget, p, ws.reload); }}><Ic n="more" /></button></td></tr>)}
      </tbody></table></div></div>
  );
  return (
    <div className="dwrap">{head}<Onboarding compact />{bar}
      <div className="pgrid">
        {list.map((p, i) => (
          <div key={p.id} className="pc2 pc3" role="link" tabIndex={0} onClick={() => openProj(p)} onKeyDown={(e) => e.key === 'Enter' && openProj(p)} style={{ ['--h' as string]: PHUE[i % PHUE.length] }}>
            <div className="ph"><span className="pav3">{p.name[0].toUpperCase()}</span><span style={{ flex: 1, minWidth: 0 }}><h3>{p.name}</h3>{(() => { const fd = failedDeploy(p); return fd ? <small className="pfail"><Ic n="alert" s={12} /> {tf('Last deploy failed {0}', ago(fd.started))}</small> : <small>{p.last ? tf('Deployed {0}', ago(p.last)) : t('No deploys yet')}</small>; })()}</span>
              {siteOf(p) && <a className="ib sm star" href={siteOf(p)!} target="_blank" rel="noopener noreferrer" aria-label={tx('Open site')} title={`${tx('Open site')}: ${siteOf(p)!.replace(/^https?:\/\//, '')}`} onClick={(e) => e.stopPropagation()}><Ic n="ext" s={15} /></a>}
              <button className="ib sm star" aria-label={tx("Project actions")} onClick={(e) => { e.stopPropagation(); projMenu(e.currentTarget, p, ws.reload); }}><Ic n="more" s={16} /></button></div>
            <div className="pv2"><MiniPreview p={p} /><span className="pst"><i className={dotOf(p.status)} /><em>{p.envs[0]?.name || 'Production'}</em>{online(p)}</span></div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Focus interface: list on the left, full project detail on the right. */
function Focus({ all, list, reload }: { all: Proj[]; list: Proj[]; reload: () => void }) {
  const tr = useT();
  const f = projFilter.use();
  const u = useSession().user;
  const p = list.find((x) => x.id === f.fsel) || list[0];
  const live = (x: Proj) => x.services.filter((s) => !isDbType(s.type));
  const sv = all.flatMap(live), upAll = sv.filter((s) => s.status === 'active').length;
  const ss = p ? envServices(p, p.envs[0]?.id ?? null) : [];
  return (
    <div className="fwrap">
      <aside className="flist">
        <div className="fgreet"><b>{tr(greeting())}, {(u.name || u.login).split(' ')[0]}</b><span><i className={`fd ${upAll === sv.length ? 'ok' : 'err'}`} />{tf('{0}/{1} online', upAll, sv.length)}</span></div>
        <div className="fsearch"><Ic n="search" s={15} /><input className="inp" placeholder={tx("Filter projects")} value={f.q} aria-label={tx("Filter projects")} onChange={(e) => projFilter.set({ ...f, q: e.target.value })} /></div>
        <div className="flh"><span>{tr('Projects')} · {list.length}</span><button className="btn pri sm" onClick={() => openNewProject()}><Ic n="plus" s={14} /> {tr('New')}</button></div>
        <div className="frows">{list.map((x, i) => (
          <button key={x.id} className={`fr ${x.id === p?.id ? 'on' : ''}`} style={{ ['--i' as string]: i }} onClick={() => projFilter.set({ ...f, fsel: x.id })}>
            <span className="fav">{x.name[0].toUpperCase()}</span><span className="fm"><b>{x.name}</b><small>{tf('{0}/{1} online', x.online, live(x).length)} · {x.last ? ago(x.last) : tr('No deploys yet')}</small></span><i className={`fd ${dotOf(x.status)}`} />
          </button>))}</div>
      </aside>
      {!p ? <div className="fdet fempty"><Empty i="search" t="No projects match" p={tf('Nothing matches “{0}”.', f.q)} /></div> : (
        <div className="fdet" key={p.id}>
          <div className="fhd"><span className="fbig">{p.name[0].toUpperCase()}</span>
            <div style={{ flex: 1, minWidth: 0 }}><div className="row" style={{ gap: 10 }}><h2>{p.name}</h2><Badge s={p.status === 'empty' ? 'new' : p.status} /></div><p>{p.envs.map((e) => e.name).join(' · ') || tr('Single service')}</p></div>
            <button className="btn" aria-label={tx("Project actions")} onClick={(e) => projMenu(e.currentTarget, p, reload)}><Ic n="more" s={16} /></button><button className="btn pri" onClick={() => openProj(p)}>{tr('Open project')} <Ic n="chev" s={14} /></button></div>
          <div className="fk"><div><small>{tr('Online')}</small><b>{p.online}<em>/{live(p).length}</em></b></div><div><small>{tr('Last deploy')}</small><b>{p.last ? ago(p.last) : '—'}</b></div><div><small>{tr('Environments')}</small><b>{p.envs.length || 1}</b></div><div><small>{tr('Domains')}</small><b>{p.apps.filter((a) => a.url).length}</b></div></div>
          <div className="fcols">
            <div className="fbox"><div className="fbh">{tr('Architecture')}<button className="lk" onClick={() => openProj(p)}>{tr('Open canvas')}</button></div><div className="pv2 fpv"><MiniPreview p={p} /></div></div>
            <div className="fbox"><div className="fbh">{tr('Services')}<span className="dim">{ss.length}</span></div><div className="fsl">{ss.map((s) => (
              <button key={s.id} className="fs1" onClick={() => openProj(p)}><span className="fsi"><Ic n={svcIcon(s)} s={15} /></span><span className="fm"><b>{s.name}</b><small>{s.sub}</small></span><span className={`fst ${s.status === 'active' ? 'ok' : s.status === 'failed' ? 'err' : ''}`}><i />{tr(s.status === 'active' ? 'Online' : s.status === 'failed' ? 'Failed' : s.status === 'deploying' ? 'Deploying…' : 'Stopped')}</span></button>))}</div></div>
          </div>
          <div className="fbox"><div className="fbh">{tr('Recent deploys')}<span className="dim">{tr('latest')}</span></div><div className="fdl">
            {(() => { const ds = p.apps.filter((a) => a.last_deploy).map((a) => ({ a, d: a.last_deploy! })).sort((x, y) => y.d.started - x.d.started).slice(0, 4);
              return ds.length ? ds.map(({ a, d }) => <div key={a.name} className="fd1"><Badge s={d.state === 'success' ? 'success' : d.state === 'running' ? 'building' : 'failed'} /><span className="fm"><b>{d.message || d.commit?.slice(8) || tr('Deploy')}</b><small>{a.name} · <code>{(d.commit || '').slice(0, 7)}</code></small></span><span className="dim sm">{ago(d.started)}</span></div>) : <p className="dim sm" style={{ padding: '6px 2px' }}>{tr('No deploys yet.')}</p>; })()}
          </div></div>
        </div>
      )}
    </div>
  );
}
void closeModal;
