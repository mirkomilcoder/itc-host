import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, Circle, ExternalLink, GitBranch, GitCommitHorizontal, Loader2, Square, Undo2, X } from 'lucide-react';
import { get, type Deploy } from '../../api';
import { ago, stamp } from '../../data';
import { ErrorBox, SkelRows } from '../../ui';
import type { ProjectCtx } from '../Project';
import { commitOf, commitUrl, deployState, parseBuildLog, shortId, stages, took, trigger } from './deploy';
import LogViewer from './LogViewer';
import { Block, Confirm, KV, Status } from './parts';
import RuntimeLogs from './RuntimeLogs';
import StopDeploy from './StopDeploy';
import { tx } from '../../console/i18n';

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
        if (!alive) return;
        setState((s) => ({ ...s, error: e instanceof Error ? e.message : String(e) }));
        timer = setTimeout(tick, 5000); // a network blip must not freeze a live log
      }
    };
    tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [app, id]);
  return state;
}

/** Railway's deploy view inside the service panel: slides over the deploy list, three plain tabs. */
export interface Drawer { onClose: () => void; leaving: boolean }

export default function DeploymentDetail({ c, id, drawer }: { c: ProjectCtx; id: string; drawer?: Drawer }) {
  const log = useDeployLog(c.name, id);
  const [tab, setTab] = useState<'details' | 'build' | 'runtime'>(drawer ? 'details' : 'build');
  const [rollback, setRollback] = useState(false);
  const d = log.status || c.app.deploys.find((x) => x.id === id) || null;
  const parsed = useMemo(() => parseBuildLog(log.text), [log.text]);
  const [, tick] = useState(0);
  useEffect(() => { // live duration while building
    if (d?.state !== 'running') return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [d?.state]);

  if (drawer) return <DrawerView c={c} id={id} drawer={drawer} d={d} error={log.error} parsed={parsed} loading={!log.status && !log.error} tab={tab} setTab={setTab} />;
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
          {d.rollback && <span className="tag">{tx('Rollback')}</span>}
          <span className="grow" />
          {d.url && d.state === 'success' && <a className="btn btn-sm" href={d.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} />Ochish</a>}
          {canRollback && <button className="btn btn-sm" disabled={!!c.busy} onClick={() => setRollback(true)}><Undo2 size={15} />Shu versiyaga qaytish</button>}
          <StopDeploy c={c} d={d} label="Deployni to'xtatish" />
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
        {d.error && d.state === 'cancelled' && <div className="notice" role="status" style={{ marginTop: 14 }}><Square size={16} style={{ flex: 'none', marginTop: 3 }} /><span>{d.error}</span></div>}
        {d.error && d.state !== 'cancelled' && <div className="notice notice-bad" role="alert" style={{ marginTop: 14 }}><X size={17} style={{ flex: 'none', marginTop: 3 }} /><span>{d.error}</span></div>}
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
            const r = await c.act<{ deploy_id?: string }>(tx('Rollback'), `/api/v1/apps/${c.name}/rollback`, { deploy_id: d.id });
            if (r?.deploy_id) c.go(`deployments/${r.deploy_id}`);
          }}>
          <span>Production <b className="mono">{shortId(d.id)}</b> obraziga o'tadi. Kod qayta yig'ilmaydi, hozirgi o'zgaruvchilar ishlatiladi; sog'liq tekshiruvidan o'tmasa hozirgi versiya qoladi.</span>
          <span className="hint">Server har loyiha uchun oxirgi 3 ta obrazni saqlaydi.</span>
        </Confirm>
      )}
    </>
  );
}

type Parsed = ReturnType<typeof parseBuildLog>;

function DrawerView({ c, id, drawer, d, error, parsed, loading, tab, setTab }: {
  c: ProjectCtx; id: string; drawer: Drawer; d: Deploy | null; error: string | null; parsed: Parsed; loading: boolean;
  tab: 'details' | 'build' | 'runtime'; setTab: (t: 'details' | 'build' | 'runtime') => void;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') drawer.onClose(); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [drawer]);
  const s = d ? deployState(d) : null;
  const current = !!d && c.app.current?.deploy_id === d.id;
  const cm = d ? commitOf(d) : null;
  const curl = d ? commitUrl(c.app.repo, d.commit_sha) : null;
  const steps = d ? stages(parsed.sections, d) : [];
  const t = d ? trigger(d) : null;
  return (
    <section className={`svd${drawer.leaving ? ' out' : ''}`} aria-label={`Deploy ${shortId(id)}`}>
      <header className="svp-head">
        <h2 className="truncate">{c.name} <span className="dim">/</span> <span className="mono">{shortId(id)}</span></h2>
        {s && <span className={`svp-badge ${current ? 'ok' : d?.state === 'running' ? 'run' : s.key === 'failed' ? 'bad' : 'old'}`}>{current ? 'FAOL' : s.label.toUpperCase()}</span>}
        <span className="grow" />
        {d && <span className="dim svd-when" title={stamp(d.started)}>{stamp(d.started)}</span>}
        <StopDeploy c={c} d={d} />
        <button className="btn tb-ico svp-x" aria-label="Yopish" title="Yopish" onClick={drawer.onClose}><X size={18} /></button>
      </header>
      <nav className="svp-tabs" role="tablist" aria-label="Deploy bo'limlari">
        {([['details', 'Tafsilotlar'], ['build', 'Build loglari'], ['runtime', 'Deploy loglari']] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>
        ))}
      </nav>
      <div className="svp-body">
        <div className="svp-pane" key={tab}>
          {!d ? (error ? <ErrorBox error={error} /> : <SkelRows n={6} h={40} />) : tab === 'details' ? (
            <>
              {d.error && d.state === 'cancelled' && <div className="notice" role="status"><Square size={16} style={{ flex: 'none', marginTop: 3 }} /><span>{d.error}</span></div>}
              {d.error && d.state !== 'cancelled' && <div className="notice notice-bad" role="alert"><X size={17} style={{ flex: 'none', marginTop: 3 }} /><span>{d.error}</span></div>}
              <div className="svp-card">
                {cm && <div className="svp-kv"><span>Commit</span><b className="truncate">{cm.msg || 'commit'} · {curl ? <a className="mono" href={curl} target="_blank" rel="noopener noreferrer">{cm.sha}</a> : <span className="mono">{cm.sha}</span>}</b></div>}
                {d.branch && <div className="svp-kv"><span>Branch</span><b className="mono"><GitBranch size={13} /> {d.branch}</b></div>}
                <div className="svp-kv"><span>Boshlandi</span><b title={stamp(d.started)}>{ago(d.started)}</b></div>
                <div className="svp-kv"><span>Davomiyligi</span><b className="num">{took(d)}</b></div>
                <div className="svp-kv"><span>Kim boshladi</span><b>{t?.label} <span className="dim">{t?.detail}</span></b></div>
                <div className="svp-kv"><span>Manzil</span><b className="truncate">{d.url ? <a href={d.url} target="_blank" rel="noopener noreferrer">{d.url.replace(/^https?:\/\//, '')}</a> : d.web === false ? 'Ichki servis' : '—'}</b></div>
                <div className="svp-kv"><span>Obraz</span><b className="mono truncate" title={d.image || ''}>{d.image || '—'}</b></div>
              </div>
              <div className="svp-card">
                <div className="svp-card-h">Bosqichlar</div>
                {steps.length === 0 ? <div className="svp-card-empty">{d.state === 'running' ? 'Boshlanmoqda…' : "Bosqich ma'lumoti yo'q"}</div> : (
                  <ol className="stages svd-stages">
                    {steps.map((st, i) => (
                      <li key={i} className={`stage stage-${st.state}`}>
                        <span className="stage-ico" aria-hidden="true">{st.state === 'done' ? <Check size={13} /> : st.state === 'failed' ? <X size={13} /> : <Loader2 size={13} className="spin" />}</span>
                        <span>{st.title}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </>
          ) : tab === 'build' ? (
            <LogViewer lines={parsed.lines} sections={parsed.sections} loading={loading} filename={`${c.name}-${d.id}-build.log`}
              empty={d.state === 'running' ? 'Log kutilmoqda…' : "Build logi bo'sh"}
              extra={d.state === 'running' && <span className="status st-warn"><i className="live" />jonli</span>} />
          ) : current ? <RuntimeLogs c={c} embedded /> : (
            <div className="unsupported" role="note">
              <b>Deploy loglari faqat hozirgi versiya uchun</b>
              <span>Bu deployning konteyneri {d.state === 'success' ? "keyingi deploy bilan almashtirilgan" : 'ishga tushmagan'} — uning chiqishi build logining «Sog'liq tekshiruvi» bo'limida.</span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
