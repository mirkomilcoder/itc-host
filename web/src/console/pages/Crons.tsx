/** Cron jobs: commands on a schedule, run inside a service's container. */
import Select from '../../Select';
import { useState } from 'react';
import { ApiError, post } from '../../api';
import { useData } from '../../data';
import { Badge, Empty, Ic, Switch } from '../kit';
import { ago } from '../fmt';
import { tf, tx, useT } from '../i18n';
import { useWorkspace } from '../model';
import { confirmBox, getPrefs, openModal, showMenu, toast } from '../store';
import { openNewProject } from '../NewProject';
const locale = () => ({ uz: 'uz-UZ', ru: 'ru-RU', en: 'en-GB' })[getPrefs().lang];

interface Job { id: number; app: string; name: string; cmd: string; schedule: string; enabled: boolean; running: boolean; last_at: number | null; last_code: number | null; last_ms: number | null; next_at: number | null; locked?: boolean }
const PRESETS: [string, string][] = [['*/15 * * * *', 'Every 15 minutes'], ['0 * * * *', 'Every hour'], ['0 3 * * *', 'Every day at 03:00'], ['0 9 * * 1-5', 'Weekdays at 09:00'], ['0 0 * * 0', 'Every Sunday']];
const ERR: Record<string, string> = { schedule: 'Schedule needs 5 fields, for example 0 3 * * *', cmd: 'Command is empty or too long (one line, up to 500 characters)', name: 'Give the job a name (up to 40 characters)', project: 'You cannot add jobs to this service', too_many: 'Up to 20 jobs per service' };
export const describeCron = (e: string) => PRESETS.find(([k]) => k === e)?.[1] || e;
const errText = (e: unknown) => { const m = e instanceof ApiError || e instanceof Error ? e.message : String(e); return tx(ERR[m] || m); };

/** The form lives in its own component so a preset chip can fill the schedule and the plain-words preview follows typing. */
function JobForm({ apps, job, close, reload }: { apps: string[]; job?: Job; close: () => void; reload: () => void }) {
  const [f, setF] = useState({ app: job?.app || apps[0] || '', name: job?.name || '', cmd: job?.cmd || '', schedule: job?.schedule || '0 3 * * *' });
  const [busy, setBusy] = useState(false);
  const fields = f.schedule.trim().split(/\s+/).length;
  const ok = f.name.trim() && f.cmd.trim() && fields === 5;
  const save = async () => {
    if (!ok || busy) return;
    setBusy(true);
    try {
      if (job) await post(`/api/me/cron/${job.id}`, { name: f.name, cmd: f.cmd, schedule: f.schedule.trim() }); else await post('/api/me/cron', { ...f, schedule: f.schedule.trim() });
      close(); reload(); toast(tf(job ? 'Saved **{0}**' : 'Added **{0}**', f.name), 'ok');
    } catch (e) { toast(errText(e), 'err'); setBusy(false); }
  };
  return (
    <form style={{ display: 'grid', gap: 14 }} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {!job && <div className="fld"><label htmlFor="cs">{tx('Service')}</label><Select id="cs" className="inp" value={f.app} onChange={(e) => setF({ ...f, app: e.target.value })}>{apps.map((a) => <option key={a}>{a}</option>)}</Select></div>}
      <div className="fld"><label htmlFor="cn">{tx('Name')}</label><input id="cn" className="inp" autoFocus maxLength={40} value={f.name} placeholder="nightly-report" onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
      <div className="fld"><label htmlFor="cc">{tx('Command')}</label><input id="cc" className="inp mono" maxLength={500} value={f.cmd} placeholder="python manage.py report" onChange={(e) => setF({ ...f, cmd: e.target.value })} /><span className="hint">{tx('Runs inside the service’s container, in its working folder.')}</span></div>
      <div className="fld"><label htmlFor="ce">{tx('Schedule')}</label>
        <div className="chips" style={{ marginBottom: 8 }}>{PRESETS.map(([k, l]) => <button type="button" key={k} className={`chip ${f.schedule.trim() === k ? 'on' : ''}`} onClick={() => setF({ ...f, schedule: k })}>{tx(l)}</button>)}</div>
        <input id="ce" className="inp mono" value={f.schedule} aria-describedby="ceh" onChange={(e) => setF({ ...f, schedule: e.target.value })} />
        <span id="ceh" className="hint">{fields === 5 ? <>{tx(describeCron(f.schedule.trim()))} · {tx('minute hour day month weekday')}</> : <span style={{ color: 'var(--err)' }}>{tx(ERR.schedule)}</span>}</span></div>
      <div className="row" style={{ justifyContent: 'flex-end', gap: 10 }}><button type="button" className="btn ghost" onClick={close}>{tx('Cancel')}</button><button type="submit" className="btn pri" disabled={!ok || busy}>{tx(job ? 'Save' : 'Add job')}</button></div>
    </form>
  );
}
const jobForm = (apps: string[], reload: () => void, job?: Job) => openModal({ title: job ? 'Edit cron job' : 'New cron job', render: (close) => <JobForm apps={apps} job={job} close={close} reload={reload} /> });

export default function Crons() {
  const t = useT();
  const ws = useWorkspace();
  const d = useData<{ jobs: Job[] }>('/api/me/cron', undefined, 15000);
  const apps = ws.apps.filter((a) => a.my_role !== 'view').map((a) => a.name);
  const jobs = d.data?.jobs || [];
  const act = async (path: string, body: unknown, ok: string) => { try { await post(path, body); d.reload(); toast(ok, 'ok'); } catch (e) { toast(errText(e), 'err'); } };
  return (
    <div className="wrap"><div className="phd"><div style={{ flex: 1 }}><h1>{t('Cron jobs')}</h1><p className="sub">{t('Commands that run on a schedule inside a service, then stop.')}</p></div><button className="btn pri" disabled={!apps.length} onClick={() => jobForm(apps, d.reload)}><Ic n="plus" /> {t('New cron job')}</button></div>
      {!d.data ? <div className="skl" style={{ height: 160 }} /> : jobs.length ? (
        <div className="card scroll"><table className="tb"><thead><tr><th>{t('Job')}</th><th>{t('Schedule')}</th><th>{t('Next run')}</th><th>{t('Last run')}</th><th>{t('On')}</th><th /></tr></thead><tbody>
          {jobs.map((j) => <tr key={j.id}><td><b>{j.name}</b><div className="dim sm">{j.app} · <span className="mono">{j.cmd}</span></div></td><td><span className="mono">{j.schedule}</span><div className="dim sm">{t(describeCron(j.schedule))}</div></td>
            <td className="nowrap">{j.enabled ? (j.next_at ? new Date(j.next_at * 1000).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) : '—') : <span className="dim">{t('Paused')}</span>}</td>
            <td className="nowrap">{j.running ? <Badge s="deploying" /> : j.last_at ? <><Badge s={j.last_code === 0 ? 'success' : 'failed'} /> <span className="dim sm">{ago(j.last_at)}</span></> : '—'}</td>
            <td><Switch on={j.enabled} label={tf('Enable {0}', j.name)} onChange={(v) => { void act(`/api/me/cron/${j.id}`, { enabled: v }, tf(v ? 'Resumed **{0}**' : 'Paused **{0}**', j.name)); }} /></td>
            <td><button className="ib sm" aria-label={tx("Job actions")} onClick={(e) => showMenu(e.currentTarget, [
              { l: 'Run now', i: 'play', dis: j.running, fn: () => { void act(`/api/me/cron/${j.id}/run`, {}, tf('Started **{0}**', j.name)); } },
              { l: 'Edit', i: 'edit', fn: () => jobForm(apps, d.reload, j) }, '-',
              { l: 'Delete job', i: 'trash', danger: true, fn: async () => { if (await confirmBox({ title: tx("Delete cron job?"), body: tf('**{0}** stops running.', j.name), ok: 'Delete job', danger: true })) void act(`/api/me/cron/${j.id}/delete`, {}, tf('Deleted **{0}**', j.name)); } },
            ], { right: true })}><Ic n="more" /></button></td></tr>)}
        </tbody></table></div>
      ) : <div className="card"><Empty i="clock" t="No cron jobs yet" p={apps.length ? 'Run a command on a schedule, like a nightly report or a cleanup task.' : 'A cron job runs inside a service. Deploy a service first, then add a job to it.'}>{apps.length > 0 ? <button className="btn pri" onClick={() => jobForm(apps, d.reload)}>{t('New cron job')}</button> : <button className="btn pri" onClick={() => openNewProject()}><Ic n="plus" /> {t('Create project')}</button>}</Empty></div>}
    </div>
  );
}
