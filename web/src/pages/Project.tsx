import { useEffect, useState } from 'react';
import { ArrowLeft, ExternalLink, Play, RotateCcw, Rocket, Square } from 'lucide-react';
import { get, post, type AppDetail, type Deploy } from '../api';
import { ago, useData } from '../data';
import { Card, Empty, ErrorBox, navigate, Skel, SkelRows, StateChip } from '../ui';
import { useSession } from '../App';

const TABS: [string, string][] = [['overview', 'Umumiy'], ['logs', 'Loglar'], ['env', "O'zgaruvchilar"], ['deploys', 'Deploylar']];

function DeployLog({ app, d }: { app: string; d: Deploy }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let alive = true; let offset = 0; let acc = '';
    const tick = async () => {
      try {
        const r = await get<{ status: Deploy; text: string; next: number }>(`/api/v1/apps/${app}/deploys/${d.id}`, { offset });
        acc += r.text; offset = r.next;
        if (alive) setText(acc);
        if (alive && r.status?.state === 'running') setTimeout(tick, 2000);
      } catch { if (alive) setText((t) => t ?? ''); }
    };
    tick();
    return () => { alive = false; };
  }, [app, d.id]);
  return <pre className="code" style={{ borderRadius: 12 }}>{text === null ? 'Yuklanmoqda…' : text || "Log bo'sh"}</pre>;
}

export default function Project({ name }: { name: string }) {
  const me = useSession().user;
  const admin = me.role === 'admin';
  const app = useData<AppDetail>(`/api/v1/apps/${encodeURIComponent(name)}`, undefined, 10000);
  const myRole = admin ? 'owner' : app.data?.my_role;
  const canDeploy = myRole === 'owner' || myRole === 'deploy';
  const tabs = myRole === 'owner' ? TABS : TABS.filter(([k]) => k !== 'env');
  const back = '/projects';
  const [tab, setTab] = useState('overview');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [openDeploy, setOpenDeploy] = useState<string | null>(null);
  const logs = useData<{ text: string }>(tab === 'logs' ? `/api/v1/apps/${encodeURIComponent(name)}/logs` : null, { lines: 300 }, 5000);
  const a = app.data;

  async function act(label: string, path: string, body?: unknown) {
    setBusy(label); setMsg(null);
    try { await post(path, body); setMsg({ ok: true, text: `${label}: bajarildi` }); app.reload(); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(null); }
  }

  if (app.error && !a) return <><button className="btn" onClick={() => navigate(back)}><ArrowLeft size={18} />Loyihalar</button><ErrorBox error={app.error} onRetry={app.reload} /></>;

  const running = a?.deploys?.[0]?.state === 'running';
  return (
    <>
      <div className="page-head">
        <button className="icon-btn" onClick={() => navigate(back)} aria-label="Loyihalarga qaytish"><ArrowLeft size={20} /></button>
        <span className="ph-icon"><Rocket size={24} /></span>
        <div className="grow">
          <h1 className="truncate">{name}</h1>
          <p className="truncate">{a ? `${a.current?.type || a.type || 'auto'} · ${a.repo.replace('https://github.com/', '')} · ${a.branch}` : <Skel w={280} h={14} />}</p>
        </div>
        {a?.url && <a className="btn" href={a.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={17} />Saytni ochish</a>}
        {canDeploy && <button className="btn" disabled={!!busy} onClick={() => act('Qayta ishga tushirish', `/api/v1/apps/${name}/control`, { op: 'restart' })}><RotateCcw size={17} />Qayta ishga tushirish</button>}
        {canDeploy && <button className="btn btn-primary" disabled={!!busy || running} onClick={() => act('Deploy', `/api/v1/apps/${name}/deploy`)}><Play size={17} />{running ? 'Deploy ketmoqda…' : 'Deploy'}</button>}
      </div>
      {msg && <div className={`notice ${msg.ok ? 'notice-ok' : 'notice-bad'}`} role="status">{msg.text}</div>}

      <div className="tabs" role="tablist">
        {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
      </div>

      {tab === 'overview' && (
        <div className="split">
          <Card className="wide" title="So'nggi deploylar">
            {!a ? <SkelRows n={3} /> : a.deploys.length === 0 ? <Empty title="Hali deploy yo'q" /> : a.deploys.slice(0, 6).map((d) => (
              <div key={d.id} className="row-line" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: '12px 20px' }}>
                <StateChip state={d.state === 'running' ? 'building' : d.state} />
                <span className="grow"><span className="mono">{d.id}</span><span className="dim" style={{ fontSize: 12.5, display: 'block' }}>{d.step} · {d.by} · {ago(d.started)}{d.commit ? ` · ${d.commit.slice(0, 7)}` : ''}</span></span>
                <button className="btn btn-sm" onClick={() => { setOpenDeploy(d.id); setTab('deploys'); }}>Log</button>
                {canDeploy && d.state === 'success' && d !== a.deploys[0] && <button className="btn btn-sm" disabled={!!busy} onClick={() => act('Orqaga qaytarish', `/api/v1/apps/${name}/rollback`, { deploy_id: d.id })}>Orqaga qaytarish</button>}
              </div>
            ))}
          </Card>
          <Card className="narrow" title="Ma'lumot" pad>
            {!a ? <SkelRows n={4} h={20} /> : (
              <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', gap: '10px 16px' }}>
                {[['Holat', a.current?.container ? 'Konteyner ishlayapti' : "To'xtagan"], ['Port', String(a.port || 'auto')], ['Xotira', `${a.mem_mb} MB`], ['CPU', String(a.cpus)],
                  ['Avto-deploy', a.autodeploy ? 'Yoqiq' : "O'chiq"], ['Webhook', a.hook ? 'Ulangan' : "Yo'q"], ['Yaratgan', `${a.created_by} · ${ago(a.created_at)}`]].map(([k, v]) => (
                  <div key={k} style={{ display: 'contents' }}><dt className="dim">{k}</dt><dd className="truncate" style={{ margin: 0 }}>{v}</dd></div>
                ))}
              </dl>
            )}
            {a && canDeploy && <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <button className="btn btn-sm" disabled={!!busy} onClick={() => act("To'xtatish", `/api/v1/apps/${name}/control`, { op: 'stop' })}><Square size={14} />To'xtatish</button>
              <button className="btn btn-sm" disabled={!!busy} onClick={() => act('Ishga tushirish', `/api/v1/apps/${name}/control`, { op: 'start' })}><Play size={14} />Ishga tushirish</button>
            </div>}
          </Card>
        </div>
      )}

      {tab === 'logs' && (
        <Card title="Ilova loglari (oxirgi 300 qator, har 5 soniyada yangilanadi)">
          {logs.data ? <pre className="code">{logs.data.text || "Log bo'sh"}</pre> : logs.error ? <div style={{ padding: 20 }}><ErrorBox error={logs.error} /></div> : <SkelRows n={6} h={18} />}
        </Card>
      )}

      {tab === 'env' && (
        <Card title="Muhit o'zgaruvchilari (.env)" action={<span className="dim" style={{ fontSize: 12.5 }}>Qiymatlar faqat serverda, shifrlangan holda</span>}>
          {!a ? <SkelRows n={3} /> : a.env.length === 0 ? <Empty title="O'zgaruvchi yo'q" /> : a.env.map((k) => (
            <div key={k} className="row-line" style={{ display: 'flex', gap: 12, padding: '12px 20px', alignItems: 'center' }}>
              <span className="mono grow">{k}</span><span className="mono dim">••••••••</span>
            </div>
          ))}
        </Card>
      )}

      {tab === 'deploys' && (
        <Card title="Deploylar tarixi">
          {!a ? <SkelRows n={4} /> : a.deploys.map((d) => (
            <div key={d.id} className="row-line">
              <button onClick={() => setOpenDeploy(openDeploy === d.id ? null : d.id)} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 20px', width: '100%', border: 0, background: 'transparent', color: 'var(--text)', textAlign: 'left' }}>
                <StateChip state={d.state === 'running' ? 'building' : d.state} /><span className="mono grow">{d.id}</span><span className="dim">{ago(d.started)}</span>
              </button>
              {openDeploy === d.id && <div style={{ padding: '0 20px 16px' }}><DeployLog app={name} d={d} /></div>}
            </div>
          ))}
        </Card>
      )}
    </>
  );
}
