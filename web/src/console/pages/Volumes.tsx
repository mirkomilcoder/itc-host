/** Volumes: a service's persistent disk. The backend has no volume objects, so each row is derived from a service's mount (AppDetail.volume). */
import { useData } from '../../data';
import { Empty, Ic } from '../kit';
import { useT, tx } from '../i18n';
import { useWorkspace } from '../model';
import { goProject } from '../nav';
import { navigate } from '../../ui';
import { bytes } from '../../data';
import type { AppDetail } from '../../api';

function Row({ name, gid }: { name: string; gid: number | null }) {
  const tr = useT();
  const d = useData<AppDetail>(`/api/v1/apps/${name}`);
  if (!d.data?.volume) return null;
  const v = d.data;
  return <div className="card" style={{ padding: 18, display: 'grid', gap: 10 }}><div className="row" style={{ gap: 10 }}><span className="sic"><Ic n="disk" s={18} /></span><div style={{ flex: 1 }}><b>{v.volume}</b><div className="dim sm">mounted to {name}</div></div>
    <button className="btn sm" onClick={() => (gid ? goProject(gid, 'settings') : navigate(`/projects/${name}`))}>{tr('Open service')}</button></div>
    <div className="sm mut">{v.disk?.bytes != null ? bytes(v.disk.bytes) : 'Size not measured yet'} used</div></div>;
}
export default function Volumes() {
  const t = useT();
  const ws = useWorkspace();
  const apps = ws.projects.flatMap((p) => p.apps.map((a) => ({ a, gid: p.gid })));
  return (
    <div className="wrap"><div className="phd"><div style={{ flex: 1 }}><h1>{t('Volumes')}</h1><p className="sub">{t('Persistent disks that survive deploys and restarts. Set a mount folder in a service’s settings.')}</p></div></div>
      {!ws.loaded ? <div className="skl" style={{ height: 120 }} /> : <div className="g2">{apps.map(({ a, gid }) => <Row key={a.name} name={a.name} gid={gid} />)}</div>}
      {ws.loaded && <p className="dim sm" style={{ marginTop: 14 }}>{t('Volumes are listed from each service’s settings.')}</p>}
      {ws.loaded && !apps.length && <div className="card"><Empty i="disk" t={tx("No volumes yet")} p={tx("Set a mount folder on a service to keep uploads or caches between deploys.")} /></div>}
    </div>
  );
}
