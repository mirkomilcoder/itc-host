import { useEffect, useState } from 'react';
import { CheckCircle2, FileText, Rocket, Square, Undo2, XCircle } from 'lucide-react';
import type { App } from '../../api';
import { ago, useData } from '../../data';
import { Empty, Sparkline } from '../../ui';
import { memText, planOf } from '../../plans';
import type { ProjectCtx } from '../Project';
import { commitOf, deployState, took, trigger } from './deploy';
import StopDeploy from './StopDeploy';

/** Deploys as Railway shows them in the service panel: one card each, the live one on top and marked. */
export function PanelDeploys({ c }: { c: ProjectCtx }) {
  const list = c.app.deploys;
  const live = c.app.current?.deploy_id;
  if (!list.length) {
    return <Empty icon={Rocket} title="Hali deploy yo'q"><span>{c.canDeploy ? "Yuqoridagi «Deploy» tugmasi bilan birinchi deployni boshlang." : 'Servis egasi deploy qilganda shu yerda ko\'rinadi.'}</span></Empty>;
  }
  return (
    <div className="svp-deps">
      {list.slice(0, 20).map((d) => {
        const on = d.id === live, run = d.state === 'running', bad = deployState(d).key === 'failed';
        const stopped = d.state === 'cancelled';
        const [label, tone] = on ? ['FAOL', 'ok'] : run ? ['BUILD', 'run'] : bad ? ['XATO', 'bad'] : stopped ? ["TO'XTATILDI", 'old'] : ['ESKI', 'old'];
        const cm = commitOf(d);
        const back = c.canDeploy && d.state === 'success' && !!d.image && !on;
        return (
          <div key={d.id} className={`svp-dep${on ? ' on' : ''}`} role="button" tabIndex={0} title="Tafsilotlar va loglar"
            onClick={() => c.go(`deployments/${d.id}`)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && c.go(`deployments/${d.id}`)}>
            <div className="svp-dep-row">
              <span className={`svp-badge ${tone}`}>{label}</span>
              <div className="grow" style={{ minWidth: 0 }}>
                <b className="truncate">{cm?.msg || d.message || (run ? 'Deploy ketmoqda…' : 'Deploy')}</b>
                <small>{ago(d.started)} · {trigger(d).label}{cm ? <> · <span className="mono">{cm.sha}</span></> : null} · {took(d)}</small>
              </div>
              {run && <StopDeploy c={c} d={d} />}
              <button className="btn btn-sm svp-dep-logs" onClick={(e) => { e.stopPropagation(); c.go(`deployments/${d.id}`); }}><FileText size={14} />Loglar</button>
              {back && <button className="btn btn-sm" disabled={!!c.busy} title="Shu versiyaga qaytish"
                onClick={(e) => { e.stopPropagation(); if (confirm('Shu versiyaga qaytarilsinmi? Servis shu deploy obrazi bilan qayta ishga tushadi.')) c.act('Qaytarish', `/api/v1/apps/${c.name}/rollback`, { deploy_id: d.id }).catch(() => {}); }}><Undo2 size={14} />Qaytarish</button>}
            </div>
            {on && <div className="svp-dep-foot ok"><CheckCircle2 size={15} />Deploy muvaffaqiyatli · hozir shu versiya ishlayapti</div>}
            {bad && d.error && <div className="svp-dep-foot bad"><XCircle size={15} /><span className="truncate">{d.error}</span></div>}
            {stopped && d.error && <div className="svp-dep-foot"><Square size={15} /><span className="truncate">{d.error}</span></div>}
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
        <Sparkline values={hist.cpu.length > 1 ? hist.cpu : [0, cpu ?? 0]} w={320} h={56} color="#7C5CFF" />
      </div>
      <div className="svp-metric">
        <span>RAM</span><b className="mono">{mem != null ? `${mem < 10 ? mem.toFixed(1) : Math.round(mem)} MB` : '—'}</b>
        <small>chegara: {memText(c.app.mem_mb)}{mem != null ? ` · ${Math.round((mem / c.app.mem_mb) * 100)}%` : ''}</small>
        <Sparkline values={hist.mem.length > 1 ? hist.mem : [0, mem ?? 0]} w={320} h={56} color="#3B82F6" />
      </div>
      <p className="hint" style={{ margin: 0 }}>Reja: <b>{plan ? plan.name : 'maxsus'}</b> ({memText(c.app.mem_mb)} · {c.app.cpus} CPU). Grafik panel ochiq turganda har 5 soniyada yangilanadi.</p>
    </div>
  );
}
