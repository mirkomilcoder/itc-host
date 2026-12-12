import { AlertTriangle, ExternalLink, FileText, GitCommitHorizontal, KeyRound, Play, RotateCcw, Rocket, Square, SquareTerminal } from 'lucide-react';
import { ago, stamp } from '../../data';
import { Empty } from '../../ui';
import type { ProjectCtx } from '../Project';
import { DeployRow } from './Deployments';
import { commitOf, commitUrl, deployState, shortId, took, trigger } from './deploy';
import { Block, KV, Status } from './parts';
import StopDeploy from './StopDeploy';
import { tx } from '../../console/i18n';

const TYPE_LABEL: Record<string, string> = {
  django: 'Django', fastapi: 'FastAPI', flask: 'Flask', node: 'Node.js', static: 'Statik sayt', dockerfile: 'Dockerfile', bot: 'Bot / worker',
};

/** "45.3MiB / 512MiB" → [45.3 MiB, 512 MiB] */
function memParts(mem?: string): [string, string] | null {
  if (!mem) return null;
  const [u, l] = mem.split('/').map((s) => s.trim().replace(/([KMGT])iB$/, ' $1B'));
  return [u, l || ''];
}

export default function Overview({ c }: { c: ProjectCtx }) {
  const a = c.app;
  const deps = a.deploys;
  const latest = deps[0];
  const current = deps.find((d) => d.id === a.current?.deploy_id);
  const stats = c.live?.stats;
  const running = !!stats;
  const cpu = stats?.cpu ? parseFloat(stats.cpu) : null;
  const memPct = stats?.memPerc ? parseFloat(stats.memPerc) : null;
  const mem = memParts(stats?.mem);
  const recent = deps.slice(0, 20);
  const ok = recent.filter((d) => d.state === 'success').length;
  const bad = recent.filter((d) => deployState(d).key === 'failed').length;
  const stopped = recent.filter((d) => d.state === 'cancelled').length;
  const type = a.current?.type || a.type;

  return (
    <div className="pgrid">
      <div className="pmain">
        <Block title="Production" sub="Hozir trafikni qabul qilayotgan versiya">
          {!current ? (
            <Empty icon={Rocket} title={latest?.state === 'running' ? 'Birinchi deploy ketmoqda' : 'Hali ishlab turgan versiya yo\'q'}>
              <span>{latest?.state === 'failed' ? 'Oxirgi deploy xato bilan tugadi — logini ko\'ring, tuzatib qayta deploy qiling.' : latest?.state === 'cancelled' ? "Oxirgi deploy to'xtatildi — tayyor bo'lsangiz qayta deploy qiling." : 'Muvaffaqiyatli deploydan keyin shu yerda ko\'rinadi.'}</span>
              {latest && <button className="btn btn-sm" onClick={() => c.go(`deployments/${latest.id}`)}>Deployni ochish</button>}
            </Empty>
          ) : (() => {
            const cm = commitOf(current);
            const curl = commitUrl(a.repo, current.commit_sha);
            return (
              <div className="prod">
                <div className="prod-main">
                  <div className="prod-line">
                    <Status tone={running ? 'ok' : 'mute'} label={running ? 'Ishlayapti' : "Konteyner to'xtagan"} pulse={running} />
                    <button className="linkish mono" onClick={() => c.go(`deployments/${current.id}`)}>{shortId(current.id)}</button>
                  </div>
                  {a.url ? <a className="prod-url" href={a.url} target="_blank" rel="noopener noreferrer">{a.url.replace(/^https?:\/\//, '')}<ExternalLink size={14} /></a>
                    : <span className="dim">Ichki servis — tashqi manzil yo'q</span>}
                  {cm && (
                    <span className="prod-commit">
                      <GitCommitHorizontal size={14} />
                      {curl ? <a className="mono" href={curl} target="_blank" rel="noopener noreferrer">{cm.sha}</a> : <span className="mono">{cm.sha}</span>}
                      <span className="truncate">{cm.msg}</span>
                    </span>
                  )}
                </div>
                <KV rows={[
                  ['Deploy qilindi', <span title={stamp(current.finished || current.started)}>{ago(current.finished || current.started)}</span>],
                  ['Kim', `${trigger(current).label} · ${trigger(current).detail}`],
                  ['Build vaqti', took(current)],
                ]} />
              </div>
            );
          })()}
          {latest && current && latest.id !== current.id && latest.state !== 'success' && (
            <div className={`notice ${latest.state === 'running' || latest.state === 'cancelled' ? 'notice-info' : 'notice-warn'}`} style={{ marginTop: 14, alignItems: 'center' }}>
              <AlertTriangle size={17} style={{ flex: 'none' }} />
              <span className="grow">{latest.state === 'running'
                ? <>Yangi deploy <b className="mono">{shortId(latest.id)}</b> yig'ilmoqda — tayyor bo'lgach trafik unga o'tadi.</>
                : latest.state === 'cancelled'
                  ? <>Oxirgi deploy <b className="mono">{shortId(latest.id)}</b> to'xtatildi ({ago(latest.started)}). Production avvalgi versiyada ishlashda davom etyapti.</>
                  : <>Oxirgi deploy <b className="mono">{shortId(latest.id)}</b> xato bilan tugadi ({ago(latest.started)}). Production avvalgi versiyada ishlashda davom etyapti.</>}</span>
              <StopDeploy c={c} d={latest} />
              <button className="btn btn-sm" onClick={() => c.go(`deployments/${latest.id}`)}>Ochish</button>
            </div>
          )}
        </Block>

        <Block title="Deploy faoliyati" sub={recent.length ? `Oxirgi ${recent.length} ta: ${ok} tayyor · ${bad} xato${stopped ? ` · ${stopped} to'xtatilgan` : ''}` : undefined}
          action={deps.length > 0 && <button className="btn btn-ghost btn-sm" onClick={() => c.go('deployments')}>Hammasi</button>} flush>
          {deps.length === 0 ? <Empty icon={Rocket} title="Hali deploy yo'q" /> : <>
            <div className="activity" aria-label="Oxirgi deploylar natijasi">
              {[...recent].reverse().map((d) => (
                <button key={d.id} className={`act act-${deployState(d).tone}`} title={`${shortId(d.id)} · ${deployState(d).label} · ${stamp(d.started)}`}
                  aria-label={`${shortId(d.id)} ${deployState(d).label}`} onClick={() => c.go(`deployments/${d.id}`)} />
              ))}
            </div>
            <div className="dtable">{deps.slice(0, 5).map((d) => <DeployRow key={d.id} c={c} d={d} compact />)}</div>
          </>}
        </Block>
      </div>

      <aside className="pside">
        <Block title="Resurslar" sub={running ? 'Jonli · har 20 soniyada' : undefined}>
          {!running ? <p className="dim" style={{ margin: 0 }}>{a.current?.container ? "Konteyner to'xtagan — resurs ishlatilmayapti." : 'Deploydan keyin ko\'rinadi.'}</p> : (
            <div className="res">
              <div>
                <div className="res-top"><span>CPU</span><b className="num">{cpu != null ? `${cpu.toFixed(1)}%` : '—'}</b></div>
                <div className="meter"><i style={{ width: `${Math.min(100, (cpu ?? 0) / Math.max(a.cpus, 0.01))}%` }} /></div>
                <span className="hint">Limit: {a.cpus} yadro (100% = 1 yadro)</span>
              </div>
              <div>
                <div className="res-top"><span>Xotira</span><b className="num">{mem ? mem[0] : '—'}</b></div>
                <div className="meter"><i style={{ width: `${Math.min(100, memPct ?? 0)}%`, background: (memPct ?? 0) >= 90 ? 'var(--bad)' : (memPct ?? 0) >= 75 ? 'var(--warn)' : undefined }} /></div>
                <span className="hint">Limit: {a.mem_mb} MB{memPct != null ? ` · ${memPct.toFixed(0)}%` : ''}</span>
              </div>
            </div>
          )}
        </Block>

        <Block title="Servis">
          <KV rows={[
            ['Turi', type ? TYPE_LABEL[type] || type : 'Avtomatik'],
            ['Rejim', a.current?.web === undefined ? '—' : a.current.web ? 'Veb-sayt (HTTP)' : 'Ichki (worker / bot)'],
            ['Port', a.current?.port ? <span className="mono">{a.current.port}</span> : a.port ? <span className="mono">{a.port}</span> : tx('auto')],
            ['Papka', a.root_dir ? <span className="mono">{a.root_dir}</span> : 'repo ildizi'],
            ['Konteyner', a.current?.container ? <span className="mono truncate" style={{ display: 'block' }}>{a.current.container}</span> : '—'],
          ]} />
        </Block>

        <Block title="Muhit">
          <KV rows={[
            ['Muhit', 'Production'],
            ['Branch', <span className="mono">{a.branch}</span>],
            ...(a.env_admin?.hidden ? [] : [["O'zgaruvchilar", c.isOwner ? <button className="linkish" onClick={() => c.go('variables')}>{a.env.length} ta</button> : `${a.env.length} ta`] as [string, React.ReactNode]]),
            ['Avto-deploy', a.autodeploy ? 'Yoqilgan' : "O'chiq"],
            ['Webhook', a.hook ? 'Ulangan' : "Yo'q"],
            ['Yaratgan', `@${a.created_by} · ${ago(a.created_at)}`],
          ]} />
        </Block>

        {c.canDeploy && (
          <Block title="Tezkor amallar">
            <div className="quick">
              <button className="btn btn-sm" disabled={!!c.busy || latest?.state === 'running'} onClick={() => c.deploy()}><Rocket size={15} />Qayta deploy</button>
              {a.current?.container && <button className="btn btn-sm" disabled={!!c.busy} onClick={() => c.act('Qayta ishga tushirish', `/api/v1/apps/${c.name}/control`, { op: 'restart' }).catch(() => {})}><RotateCcw size={15} />{tx('Restart')}</button>}
              {a.current?.container && (running
                ? <button className="btn btn-sm" disabled={!!c.busy} onClick={() => { if (confirm("Servis to'xtatilsinmi? Qayta ishga tushirilmaguncha ishlamaydi.")) c.act("Servisni to'xtatish", `/api/v1/apps/${c.name}/control`, { op: 'stop' }).catch(() => {}); }}><Square size={15} />Servisni to'xtatish</button>
                : <button className="btn btn-sm" disabled={!!c.busy} onClick={() => c.act('Ishga tushirish', `/api/v1/apps/${c.name}/control`, { op: 'start' }).catch(() => {})}><Play size={15} />Ishga tushirish</button>)}
              <button className="btn btn-sm" onClick={() => c.go('logs')}><FileText size={15} />Loglar</button>
              {!a.env_admin?.hidden && <button className="btn btn-sm" onClick={() => c.go('terminal')}><SquareTerminal size={15} />Terminal</button>}
              {c.isOwner && !a.env_admin?.hidden && <button className="btn btn-sm" onClick={() => c.go('variables')}><KeyRound size={15} />O'zgaruvchilar</button>}
            </div>
          </Block>
        )}
      </aside>
    </div>
  );
}
