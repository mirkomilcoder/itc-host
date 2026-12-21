import { useEffect, useState } from 'react';
import type { App } from '../../api';
import { ago, useData } from '../../data';
import { Empty, Sparkline } from '../../ui';
import { memText, planOf } from '../../plans';
import type { ProjectCtx } from '../Project';
import { commitOf, deployState, took, trigger } from './deploy';
import StopDeploy from './StopDeploy';
import { Av, Ic } from '../../console/kit';
import { MenuButton, type MenuEntry } from './Chrome';

const BADGE: Record<string, [string, string]> = { live: ['Faol', 'ok'], run: ['Build', 'ac'], failed: ['Xato', 'err'], cancelled: ["To'xtatildi", ''], old: ['Almashtirilgan', ''], rollback: ['Qaytarilgan', 'warn'] };
const Bdg = ({ k }: { k: string }) => { const [l, c] = BADGE[k] || [k, '']; return <span className={`bdg ${c}`}><i />{l}</span>; };

/** Deploys as the design draws them: the running and the live one as cards, the rest as a history list. */
export function PanelDeploys({ c }: { c: ProjectCtx }) {
  const [only, setOnly] = useState<'all' | 'failed'>('all');
  const list = c.app.deploys;
  // the live deploy: the one the container runs; older agents don't report it, then the newest success of a running service
  const live = c.app.current?.deploy_id || (c.app.stats ? list.find((d) => d.state === 'success')?.id : undefined);
  const kindOf = (d: (typeof list)[number]) => d.id === live ? 'live' : d.state === 'running' ? 'run' : deployState(d).key === 'failed' ? 'failed' : d.state === 'cancelled' ? 'cancelled' : d.rollback ? 'rollback' : 'old';
  if (!list.length) {
    return (
      <div style={{ border: '1px dashed var(--line2)', borderRadius: 12, padding: 30, textAlign: 'center', display: 'grid', gap: 12 }}>
        <p className="mut" style={{ fontSize: 15.5, margin: 0 }}>Bu servisda hali faol deploy yo'q.</p>
        {c.canDeploy && <p style={{ margin: 0 }}><button className="btn ghost" style={{ color: 'var(--ac2)', fontSize: 15.5 }} onClick={() => c.deploy()}>Repozitoriyni deploy qilish&nbsp;<b>{c.app.repo.replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '')}</b></button></p>}
      </div>
    );
  }
  const prog = list.find((d) => d.state === 'running');
  const cur = list.find((d) => d.id === live);
  const fail = deployState(list[0]).key === 'failed' ? list[0] : null;
  const back = (d: (typeof list)[number]) => c.canDeploy && d.state === 'success' && !!d.image && d.id !== live;
  const more = (d: (typeof list)[number]): MenuEntry[] => [
    { l: "Loglarni ko'rish", i: 'term', fn: () => c.go(`deployments/${d.id}`) },
    ...(back(d) ? [{ l: 'Shu versiyaga qaytish', i: 'undo', fn: () => { if (confirm('Shu versiyaga qaytarilsinmi? Servis shu deploy obrazi bilan qayta ishga tushadi.')) c.act('Qaytarish', `/api/v1/apps/${c.name}/rollback`, { deploy_id: d.id }).catch(() => {}); } }] : []),
    ...(d.id === live && c.canDeploy ? [{ l: 'Qayta deploy', i: 'restart', fn: () => c.deploy() }] : []),
  ];
  const card = (d: (typeof list)[number]) => {
    const cm = commitOf(d), k = kindOf(d);
    return (
      <div key={d.id} className={`dcard${k === 'live' ? ' act' : ''}`} style={{ marginBottom: 12 }}>
        <Av u={d.by || '?'} sz={34} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="row" style={{ gap: 10, display: 'flex', alignItems: 'center' }}><Bdg k={k} /><b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cm?.msg || d.message || (k === 'run' ? 'Deploy ketmoqda…' : 'Deploy')}</b></div>
          <div className="mut sm" style={{ marginTop: 5, fontSize: 13, color: 'var(--tx2)' }}>{ago(d.started)} · {trigger(d).label}{cm ? <> · <span className="sha">{cm.sha}</span></> : null}{d.branch ? ` · ${d.branch}` : ` · ${c.app.branch}`} · {took(d)}</div>
        </div>
        {k === 'run' && <StopDeploy c={c} d={d} />}
        <button className="btn btn-sm" onClick={() => c.go(`deployments/${d.id}`)}>{k === 'live' ? "Loglar" : 'Build loglari'}</button>
        <MenuButton className="ib sm" label="Deploy amallari" items={() => more(d)}><Ic n="more" s={16} /></MenuButton>
      </div>
    );
  };
  const rest = list.filter((d) => d !== cur && d !== prog && (only === 'all' || deployState(d).key === 'failed')).slice(0, 20);
  return (
    <div>
      {fail && fail !== prog && (
        <div className="notice notice-bad" style={{ marginBottom: 14, display: 'flex', gap: 11, alignItems: 'center' }}>
          <Ic n="alert" s={18} /><div style={{ flex: 1, minWidth: 0 }}><b>Oxirgi deploy xato bilan tugadi</b> <span className="mut">· {commitOf(fail)?.msg || fail.message || fail.error}</span>
            <p className="mut" style={{ margin: '3px 0 0', fontSize: 13 }}>{cur ? 'Oldingi versiya ishlashda davom etyapti.' : "Servis hozir ishlamayapti."}</p></div>
          <button className="btn btn-sm" onClick={() => c.go(`deployments/${fail.id}`)}>Loglar</button>
        </div>
      )}
      {[prog, cur].filter((d): d is (typeof list)[number] => !!d).map(card)}
      <div style={{ display: 'flex', alignItems: 'center', margin: '22px 0 8px' }}>
        <h3 style={{ flex: 1, fontSize: 15, margin: 0 }}>Tarix</h3>
        <div className="seg" role="tablist" aria-label="Filtr">{([['all', 'Hammasi'], ['failed', 'Xato']] as const).map(([k, l]) => <button key={k} className={only === k ? 'on' : ''} onClick={() => setOnly(k)}>{l}</button>)}</div>
      </div>
      {rest.length === 0 ? <p className="dim" style={{ padding: '10px 12px', margin: 0 }}>{only === 'failed' ? "Xato bilan tugagan deploy yo'q." : "Boshqa deploy yo'q."}</p> : rest.map((d) => {
        const cm = commitOf(d);
        return (
          <div key={d.id} className="drow" role="button" tabIndex={0} onClick={() => c.go(`deployments/${d.id}`)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && c.go(`deployments/${d.id}`)}>
            <span style={{ width: 118, flex: 'none' }}><Bdg k={kindOf(d)} /></span>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cm?.msg || d.message || d.error || 'Deploy'}</span>
            {cm && <span className="sha">{cm.sha}</span>}
            <span className="dim" style={{ width: 80, textAlign: 'right', whiteSpace: 'nowrap', fontSize: 12.5 }}>{ago(d.started)}</span>
            <span onClick={(e) => e.stopPropagation()}><MenuButton className="ib sm" label="Deploy amallari" items={() => more(d)}><Ic n="more" s={16} /></MenuButton></span>
          </div>
        );
      })}
    </div>
  );
}

const memMB = (s?: string) => {
  const m = s?.split('/')[0].trim().match(/^([\d.]+)\s*([KMG])i?B$/i);
  if (!m) return null;
  return parseFloat(m[1]) * ({ K: 1 / 1024, M: 1, G: 1024 } as Record<string, number>)[m[2].toUpperCase()];
};

/** Live CPU and RAM of one service, sampled every 5 s while the panel is open. */
export function PanelMetrics({ c }: { c: ProjectCtx }) {
  const apps = useData<{ apps: App[] }>('/api/v1/apps', undefined, 5000);
  const a = apps.data?.apps.find((x) => x.name === c.name) ?? c.live;
  const [hist, setHist] = useState<{ cpu: number[]; mem: number[] }>({ cpu: [], mem: [] });
  const cpu = a?.stats?.cpu ? parseFloat(a.stats.cpu) : null;
  const mem = memMB(a?.stats?.mem);
  useEffect(() => {
    if (cpu == null && mem == null) return;
    setHist((h) => ({ cpu: [...h.cpu, cpu ?? 0].slice(-60), mem: [...h.mem, mem ?? 0].slice(-60) }));
  }, [apps.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const plan = planOf(c.app.mem_mb, c.app.cpus);
  if (!a?.stats) {
    return <Empty title="Servis ishlamayapti"><span>Metrikalar konteyner ishlab turganda ko'rinadi.</span></Empty>;
  }
  return (
    <div className="svp-metrics">
      <div className="svp-metric">
        <span>CPU</span><b className="mono">{cpu?.toFixed(1) ?? '—'}%</b>
        <small>reja: {c.app.cpus} yadro</small>
        <Sparkline values={hist.cpu.length > 1 ? hist.cpu : [cpu ?? 0, cpu ?? 0]} w={320} h={56} color="#7C5CFF" />
      </div>
      <div className="svp-metric">
        <span>RAM</span><b className="mono">{mem != null ? `${mem < 10 ? mem.toFixed(1) : Math.round(mem)} MB` : '—'}</b>
        <small>chegara: {memText(c.app.mem_mb)}{mem != null ? ` · ${Math.round((mem / c.app.mem_mb) * 100)}%` : ''}</small>
        <Sparkline values={hist.mem.length > 1 ? hist.mem : [mem ?? 0, mem ?? 0]} w={320} h={56} color="#3B82F6" />
      </div>
      <p className="hint" style={{ margin: 0 }}>Reja: <b>{plan ? plan.name : 'maxsus'}</b> ({memText(c.app.mem_mb)} · {c.app.cpus} CPU). Grafik panel ochiq turganda har 5 soniyada yangilanadi.</p>
    </div>
  );
}
