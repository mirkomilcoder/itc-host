/** Volumes: a service's persistent disk. The backend has no volume objects, so each row is derived from a service's mount (AppDetail.volume). */
import { useEffect, useState } from 'react';
import { get, type AppDetail } from '../../api';
import { bytes } from '../../data';
import { navigate } from '../../ui';
import { Empty, Ic } from '../kit';
import { useT, tf } from '../i18n';
import { useWorkspace } from '../model';
import { goProject } from '../nav';

interface Vol { app: string; gid: number | null; mount: string; used: number | null | undefined }

export default function Volumes() {
  const t = useT();
  const ws = useWorkspace();
  const apps = ws.projects.flatMap((p) => p.apps.map((a) => ({ name: a.name, gid: p.gid })));
  const key = apps.map((a) => a.name).join(',');
  const [vols, setVols] = useState<Vol[] | null>(null);
  // one read per service: the list only says whether a service exists, its detail says where its disk is mounted
  useEffect(() => {
    if (!ws.loaded) return;
    let live = true;
    Promise.all(apps.map((a) => get<AppDetail>(`/api/v1/apps/${a.name}`).then((d) => d.volume ? { app: a.name, gid: a.gid, mount: d.volume, used: d.disk?.bytes } : null, () => null)))
      .then((r) => { if (live) setVols(r.filter((x): x is Vol => !!x)); });
    return () => { live = false; };
  }, [ws.loaded, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const openSettings = (v: Vol) => (v.gid ? goProject(v.gid, 'canvas', `${v.app}/settings`) : navigate(`/projects/${v.app}/settings`));
  return (
    <div className="wrap"><div className="phd"><div style={{ flex: 1 }}><h1>{t('Volumes')}</h1><p className="sub">{t('Persistent disks that survive deploys and restarts. Set a mount folder in a service’s settings.')}</p></div></div>
      {vols === null ? <div className="skl" style={{ height: 120 }} /> : vols.length ? (
        <div className="g2">{vols.map((v) => (
          <div key={v.app} className="card" style={{ padding: 18, display: 'grid', gap: 10 }}>
            <div className="row" style={{ gap: 10 }}><span className="sic"><Ic n="disk" s={18} /></span><div style={{ flex: 1, minWidth: 0 }}><b className="mono">{v.mount}</b><div className="dim sm">{tf('mounted to {0}', v.app)}</div></div>
              <button className="btn sm" onClick={() => openSettings(v)}>{t('Open service')}</button></div>
            <div className="sm mut">{v.used != null ? tf('{0} used', bytes(v.used)) : t('Size not measured yet')}</div>
          </div>))}
        </div>
      ) : <div className="card"><Empty i="disk" t="No volumes yet" p="Set a mount folder on a service to keep uploads or caches between deploys.">{apps.length > 0 && <button className="btn" onClick={() => openSettings({ app: apps[0].name, gid: apps[0].gid, mount: '', used: null })}><Ic n="gear" s={14} /> {tf('Open {0} settings', apps[0].name)}</button>}</Empty></div>}
    </div>
  );
}
