import { useState, type ReactNode } from 'react';
import { ChevronRight, GitBranch, GitCommitHorizontal, History, Play, Rocket, Search, Undo2 } from 'lucide-react';
import type { Deploy } from '../../api';
import { ago, stamp } from '../../data';
import { Empty } from '../../ui';
import type { ProjectCtx } from '../Project';
import { commitOf, commitUrl, deployState, shortId, took, trigger } from './deploy';
import { Block, Confirm, Status } from './parts';
import StopDeploy from './StopDeploy';
import { tx } from '../../console/i18n';

/** One deployment as a row; used by the history page and the overview. */
export function DeployRow({ c, d, compact, action }: { c: ProjectCtx; d: Deploy; compact?: boolean; action?: ReactNode }) {
  const s = deployState(d);
  const cm = commitOf(d);
  const t = trigger(d);
  const current = c.app.current?.deploy_id === d.id;
  const link = `deployments/${d.id}`;
  const curl = commitUrl(c.app.repo, d.commit_sha);
  return (
    <div className={`drow ${compact ? 'compact' : ''}`} role="row" onClick={(e) => { if (!(e.target as HTMLElement).closest('a,button')) c.go(link); }}>
      <span className="drow-status" role="cell"><Status tone={s.tone} label={s.label} pulse={d.state === 'running'} /></span>
      <span className="drow-id" role="cell">
        <a className="mono" href={`/projects/${c.name}/${link}`} onClick={(e) => { e.preventDefault(); c.go(link); }}>{shortId(d.id)}</a>
        <span className="drow-tags">
          <span className="tag">Production</span>
          {current && <span className="tag tag-ok">Hozirgi</span>}
        </span>
      </span>
      <span className="drow-commit" role="cell">
        {cm ? <>
          <span className="truncate">{cm.msg || 'commit'}</span>
          <span className="dim drow-sub">
            <GitCommitHorizontal size={13} />{curl ? <a className="mono" href={curl} target="_blank" rel="noopener noreferrer">{cm.sha}</a> : <span className="mono">{cm.sha}</span>}
            {d.branch && <><GitBranch size={13} /><span className="mono truncate">{d.branch}</span></>}
          </span>
        </> : <span className="dim">{d.state === 'running' && d.step === 'clone' ? 'Kod yuklanmoqda…' : 'Commit ma\'lumoti yo\'q'}</span>}
      </span>
      {!compact && <span className="drow-trigger" role="cell"><span>{t.label}</span><span className="dim drow-sub">{t.detail}</span></span>}
      <span className="drow-time" role="cell">
        <span title={stamp(d.started)}>{ago(d.started)}</span>
        <span className="dim drow-sub num">{took(d)}</span>
      </span>
      <span className="drow-go" role="cell">{action}<ChevronRight size={16} aria-hidden="true" /></span>
    </div>
  );
}

const FILTERS: [string, string][] = [['all', 'Hammasi'], ['success', 'Tayyor'], ['failed', 'Xato'], ['building', "Yig'ilmoqda"], ['cancelled', "To'xtatilgan"]];

export default function Deployments({ c }: { c: ProjectCtx }) {
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [rollback, setRollback] = useState<Deploy | null>(null);
  const all = c.app.deploys;
  const ql = q.trim().toLowerCase();
  const rows = all.filter((d) => (filter === 'all' || deployState(d).key === filter)
    && (!ql || [d.id, d.commit, d.by, d.branch].some((v) => v?.toLowerCase().includes(ql))));
  const count = (k: string) => all.filter((d) => k === 'all' || deployState(d).key === k).length;
  const currentId = c.app.current?.deploy_id;
  const canRollback = (d: Deploy) => c.canDeploy && d.state === 'success' && !!d.image && d.id !== currentId;
  const building = all[0]?.state === 'running';

  return (
    <>
      <div className="toolbar">
        <div className="seg seg-sm" role="group" aria-label="Holat bo'yicha filtr">
          {FILTERS.map(([k, l]) => <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l} <span className="num dim">{count(k)}</span></button>)}
        </div>
        <label className="logv-search" style={{ maxWidth: 300 }}>
          <Search size={15} aria-hidden="true" /><span className="sr-only">Deploylardan qidirish</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ID, commit, muallif…" />
        </label>
        <span className="grow" />
        {c.canDeploy && <button className="btn btn-sm btn-primary" disabled={!!c.busy || building} onClick={() => c.deploy()}><Play size={15} />Oxirgi commitni deploy qilish</button>}
      </div>

      <Block title="Deploylar tarixi" sub={`Oxirgi ${all.length} ta deploy saqlanadi. Qatorni bosing — build loglari, bosqichlar va metama'lumot.`} flush>
        {all.length === 0 ? (
          <Empty icon={Rocket} title="Hali deploy yo'q">
            <span>Birinchi deploy loyiha yaratilganda boshlanadi. {c.canDeploy ? 'Qo\'lda ishga tushirish uchun Deploy tugmasini bosing.' : ''}</span>
          </Empty>
        ) : rows.length === 0 ? <Empty title="Mos deploy topilmadi" /> : (
          <div className="dtable" role="table" aria-label="Deploylar">
            <div className="drow drow-head" role="row">
              <span role="columnheader">Holat</span><span role="columnheader">Deploy</span><span role="columnheader">Commit</span>
              <span role="columnheader">Kim boshladi</span><span role="columnheader">Vaqt · davomiyligi</span><span />
            </div>
            {rows.map((d) => (
              <DeployRow key={d.id} c={c} d={d} action={d.state === 'running' ? <StopDeploy c={c} d={d} size="xs" /> : canRollback(d) && (
                <button className="btn btn-ghost btn-xs" disabled={!!c.busy} onClick={() => setRollback(d)} title="Shu versiyaga qaytish">
                  <Undo2 size={14} />{tx('Rollback')}
                </button>
              )} />
            ))}
          </div>
        )}
      </Block>

      {rollback && (
        <Confirm title="Shu versiyaga qaytish" action="Rollback qilish" onClose={() => setRollback(null)}
          onConfirm={async () => {
            const r = await c.act<{ deploy_id?: string }>(tx('Rollback'), `/api/v1/apps/${c.name}/rollback`, { deploy_id: rollback.id });
            if (r?.deploy_id) c.go(`deployments/${r.deploy_id}`);
          }}>
          <span><History size={15} style={{ verticalAlign: -3 }} /> Production <b className="mono">{shortId(rollback.id)}</b>{rollback.commit ? <> (<span className="mono">{rollback.commit}</span>)</> : ''} deployidagi obrazga o'tadi.</span>
          <span>Yangi deploy yaratiladi: kod qayta yig'ilmaydi, hozirgi o'zgaruvchilar (env) ishlatiladi, sog'liq tekshiruvidan o'tmasa hozirgi versiya ishlashda qoladi.</span>
          <span className="hint">Server har loyiha uchun oxirgi 3 ta obrazni saqlaydi — eskiroq versiyaga qaytib bo'lmasa, xato shu yerda ko'rinadi.</span>
        </Confirm>
      )}
    </>
  );
}
