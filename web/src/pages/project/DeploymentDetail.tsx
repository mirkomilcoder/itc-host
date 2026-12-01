import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, Circle, ExternalLink, GitBranch, GitCommitHorizontal, Loader2, Undo2, X } from 'lucide-react';
import { get, type Deploy } from '../../api';
import { ago, stamp } from '../../data';
import { ErrorBox, SkelRows } from '../../ui';
import type { ProjectCtx } from '../Project';
import { commitOf, commitUrl, deployState, parseBuildLog, shortId, stages, took, trigger } from './deploy';
import LogViewer from './LogViewer';
import { Block, Confirm, KV, Status } from './parts';
import RuntimeLogs from './RuntimeLogs';

/** Incremental read of the deploy log (the API returns bytes from `offset`); polls while the job runs. */
function useDeployLog(app: string, id: string) {
  const [state, setState] = useState<{ status: Deploy | null; text: string; error: string | null }>({ status: null, text: '', error: null });
  useEffect(() => {
    let alive = true; let offset = 0; let acc = ''; let timer: ReturnType<typeof setTimeout>;
    setState({ status: null, text: '', error: null });
    const tick = async () => {
      try {
        const r = await get<{ status: Deploy; text: string; next: number }>(`/api/v1/apps/${encodeURIComponent(app)}/deploys/${id}`, { offset });
        acc += r.text; offset = r.next;
        if (!alive) return;
        setState({ status: r.status, text: acc, error: null });
        if (r.status?.state === 'running') timer = setTimeout(tick, 1500);
      } catch (e) {
        if (alive) setState((s) => ({ ...s, error: e instanceof Error ? e.message : String(e) }));
      }
    };
    tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [app, id]);
  return state;
}

export default function DeploymentDetail({ c, id }: { c: ProjectCtx; id: string }) {
  const log = useDeployLog(c.name, id);
  const [tab, setTab] = useState<'build' | 'runtime'>('build');
  const [rollback, setRollback] = useState(false);
  const d = log.status || c.app.deploys.find((x) => x.id === id) || null;
  const parsed = useMemo(() => parseBuildLog(log.text), [log.text]);
  const [, tick] = useState(0);
  useEffect(() => { // live duration while building
    if (d?.state !== 'running') return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [d?.state]);

  const back = <button className="btn btn-ghost btn-sm" onClick={() => c.go('deployments')}><ArrowLeft size={15} />Barcha deploylar</button>;
  if (log.error && !d) return <>{back}<ErrorBox error={log.error} /></>;
  if (!d) return <>{back}<SkelRows n={6} h={40} /></>;

  const s = deployState(d);
  const cm = commitOf(d);
  const curl = commitUrl(c.app.repo, d.commit_sha);
  const t = trigger(d);
  const current = c.app.current?.deploy_id === d.id;
  const steps = stages(parsed.sections, d);
  const canRollback = c.canDeploy && d.state === 'success' && !!d.image && !current;

  return (
    <>
      <div>{back}</div>
      <section className={`dhead dhead-${s.tone}`}>
        <div className="dhead-top">
          <Status tone={s.tone} label={s.label} pulse={d.state === 'running'} />
          <h2 className="mono">{shortId(d.id)}</h2>
          <span className="tag">Production</span>
          {current && <span className="tag tag-ok">Hozirgi versiya</span>}
          {d.rollback && <span className="tag">Rollback</span>}
          <span className="grow" />
          {d.url && d.state === 'success' && <a className="btn btn-sm" href={d.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} />Ochish</a>}
          {canRollback && <button className="btn btn-sm" disabled={!!c.busy} onClick={() => setRollback(true)}><Undo2 size={15} />Shu versiyaga qaytish</button>}
        </div>
        {cm && (
          <div className="dhead-commit">
            <span className="truncate">{cm.msg || 'commit'}</span>
            <span className="dim">
              <GitCommitHorizontal size={14} />{curl ? <a className="mono" href={curl} target="_blank" rel="noopener noreferrer">{cm.sha}</a> : <span className="mono">{cm.sha}</span>}
              {d.branch && <><GitBranch size={14} /><span className="mono">{d.branch}</span></>}
            </span>
          </div>
        )}
        <div className="dhead-facts">
          <div><span>Boshlandi</span><b title={stamp(d.started)}>{ago(d.started)}</b></div>
          <div><span>Davomiyligi</span><b className="num">{took(d)}</b></div>
          <div><span>Kim boshladi</span><b>{t.label} <span className="dim">{t.detail}</span></b></div>
          <div><span>Manzil</span><b className="truncate">{d.url ? <a href={d.url} target="_blank" rel="noopener noreferrer">{d.url.replace(/^https?:\/\//, '')}</a> : d.web === false ? 'Ichki servis' : '—'}</b></div>
        </div>
        {d.error && <div className="notice notice-bad" role="alert" style={{ marginTop: 14 }}><X size={17} style={{ flex: 'none', marginTop: 3 }} /><span>{d.error}</span></div>}
      </section>

      <div className="pgrid">
        <div className="pmain">
          <div className="seg seg-sm" role="tablist" aria-label="Log turi" style={{ alignSelf: 'flex-start' }}>
            <button role="tab" aria-selected={tab === 'build'} onClick={() => setTab('build')}>Build loglari</button>
            <button role="tab" aria-selected={tab === 'runtime'} onClick={() => setTab('runtime')}>Runtime loglari</button>
          </div>
          {tab === 'build' ? (
            <LogViewer lines={parsed.lines} sections={parsed.sections} loading={!log.status && !log.error} filename={`${c.name}-${d.id}-build.log`}
              empty={d.state === 'running' ? 'Log kutilmoqda…' : "Build logi bo'sh"}
              extra={d.state === 'running' && <span className="status st-warn"><i className="live" />jonli</span>} />
          ) : current ? <RuntimeLogs c={c} embedded /> : (
            <div className="unsupported" role="note">
              <b>Runtime loglari faqat hozirgi versiya uchun</b>
              <span>Loglar ishlab turgan konteynerdan olinadi (<span className="mono">docker logs</span>). Bu deployning konteyneri {d.state === 'success' ? 'keyingi deploy bilan almashtirilgan va o\'chirilgan' : 'ishga tushmagan'} — uning chiqishi build logining «Sog'liq tekshiruvi» bo'limida.</span>
            </div>
          )}
        </div>

        <aside className="pside">
          <Block title="Bosqichlar">
            {steps.length === 0 ? <p className="dim" style={{ margin: 0 }}>{d.state === 'running' ? 'Boshlanmoqda…' : "Bosqich ma'lumoti yo'q"}</p> : (
              <ol className="stages">
                {steps.map((st, i) => (
                  <li key={i} className={`stage stage-${st.state}`}>
                    <span className="stage-ico" aria-hidden="true">{st.state === 'done' ? <Check size={13} /> : st.state === 'failed' ? <X size={13} /> : <Loader2 size={13} className="spin" />}</span>
                    <span>{st.title}</span>
                  </li>
                ))}
                {d.state === 'running' && <li className="stage stage-pending"><span className="stage-ico" aria-hidden="true"><Circle size={9} /></span><span className="dim">Keyingi bosqichlar…</span></li>}
              </ol>
            )}
          </Block>
          <Block title="Metama'lumot">
            <KV rows={[
              ['Deploy ID', <span className="mono">{d.id}</span>],
              ['Commit', d.commit_sha ? <span className="mono truncate" style={{ display: 'block' }} title={d.commit_sha}>{d.commit_sha}</span> : '—'],
              ['Turi', d.type || '—'],
              ['Rejim', d.web === undefined ? '—' : d.web ? 'Veb-sayt' : 'Ichki servis'],
              ['Port', d.port ? <span className="mono">{d.port}</span> : '—'],
              ['Papka', d.root_dir ? <span className="mono">{d.root_dir}</span> : 'repo ildizi'],
              ['Obraz', d.image ? <span className="mono truncate" style={{ display: 'block' }} title={d.image}>{d.image}</span> : '—'],
              ['Tugadi', d.finished ? stamp(d.finished) : '—'],
              ...(d.site_reason ? [['Sayt sababi', d.site_reason] as [string, string]] : []),
            ]} />
          </Block>
        </aside>
      </div>

      {rollback && (
        <Confirm title="Shu versiyaga qaytish" action="Rollback qilish" onClose={() => setRollback(false)}
          onConfirm={async () => {
            const r = await c.act<{ deploy_id?: string }>('Rollback', `/api/v1/apps/${c.name}/rollback`, { deploy_id: d.id });
            if (r?.deploy_id) c.go(`deployments/${r.deploy_id}`);
          }}>
          <span>Production <b className="mono">{shortId(d.id)}</b> obraziga o'tadi. Kod qayta yig'ilmaydi, hozirgi o'zgaruvchilar ishlatiladi; sog'liq tekshiruvidan o'tmasa hozirgi versiya qoladi.</span>
          <span className="hint">Server har loyiha uchun oxirgi 3 ta obrazni saqlaydi.</span>
        </Confirm>
      )}
    </>
  );
}
