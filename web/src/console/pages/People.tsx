/** People: who can see or deploy your projects. Members are managed by the administrator, so this page is read-only. */
import { useData } from '../../data';
import type { MemberRole } from '../../api';
import { navigate } from '../../ui';
import { Av, Empty, Ic } from '../kit';
import { useT } from '../i18n';

interface Row { app: string; my_role: MemberRole; members: { gh_id: number; login: string; avatar: string; role: MemberRole }[] }
const ROLE: Record<MemberRole, [string, string, string]> = { owner: ['Owner', 'Full control of the service.', 'ac'], deploy: ['Deployer', 'Can deploy, restart and edit variables.', 'ok'], view: ['Viewer', 'Can see the service and its logs.', ''] };

export default function People() {
  const t = useT();
  const d = useData<{ projects: Row[] }>('/api/me/members', undefined, 30000);
  const rows = d.data?.projects || [];
  const people = new Map<string, { login: string; avatar: string; apps: [string, MemberRole][] }>();
  for (const r of rows) for (const m of r.members) { const e = people.get(m.login) || { login: m.login, avatar: m.avatar, apps: [] }; e.apps.push([r.app, m.role]); people.set(m.login, e); }
  const list = [...people.values()];
  return (
    <div className="dwrap">
      <div className="thero"><h1>{t('People')}</h1><p className="mut" style={{ marginTop: 6 }}>{t('Everyone with access to your services. Access is granted by your administrator.')}</p></div>
      <div className="tstats"><span className="hp"><span className="hpi"><Ic n="users" s={15} /></span><b>{list.length}</b>{t('people')}</span><span className="hp"><span className="hpi"><Ic n="box" s={15} /></span><b>{rows.length}</b>{t('shared services')}</span></div>
      {!d.data ? <div className="skl" style={{ height: 160, marginTop: 20 }} /> : !list.length ? <div className="card" style={{ marginTop: 20 }}><Empty i="users" t={t('Only you, for now')} p={t('When your administrator shares a service with someone, they appear here.')} /></div> : (
        <div className="pgrid" style={{ marginTop: 20, gridTemplateColumns: 'repeat(auto-fill,minmax(280px,1fr))' }}>
          {list.map((p) => <div key={p.login} className="mcard"><div className="row" style={{ gap: 12 }}><Av u={{ login: p.login, avatar: p.avatar }} sz={40} /><div style={{ flex: 1, minWidth: 0 }}><button className="plink" onClick={() => navigate(`/u/${p.login}`)}><b>@{p.login}</b></button><div className="dim sm">{p.apps.length} {t(p.apps.length === 1 ? 'service' : 'services')}</div></div></div>
            <div className="row w" style={{ gap: 6, marginTop: 12 }}>{p.apps.map(([a, r]) => <span key={a} className={`rpill ${ROLE[r][2]}`} title={t(ROLE[r][1])}>{a} · {t(ROLE[r][0])}</span>)}</div></div>)}
        </div>)}
      <div className="card" style={{ marginTop: 20, padding: 18 }}><b>{t('Roles')}</b><div className="g3" style={{ marginTop: 10, display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))' }}>{(Object.keys(ROLE) as MemberRole[]).map((k) => <div key={k}><span className={`rpill ${ROLE[k][2]}`}>{t(ROLE[k][0])}</span><p className="mut sm" style={{ marginTop: 6 }}>{t(ROLE[k][1])}</p></div>)}</div></div>
    </div>
  );
}
