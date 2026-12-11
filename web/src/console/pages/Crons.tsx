/** Cron jobs: commands on a schedule, run inside a service's container. */
import Select from '../../Select';
import { ApiError, post } from '../../api';
import { useData } from '../../data';
import { Badge, Empty, Ic, Switch } from '../kit';
import { ago } from '../fmt';
import { tx, useT } from '../i18n';
import { useWorkspace } from '../model';
import { confirmBox, openModal, showMenu, toast } from '../store';

interface Job { id: number; app: string; name: string; cmd: string; schedule: string; enabled: boolean; running: boolean; last_at: number | null; last_code: number | null; last_ms: number | null; next_at: number | null; locked?: boolean }
const PRESETS: [string, string][] = [['*/15 * * * *', 'Every 15 minutes'], ['0 * * * *', 'Every hour'], ['0 3 * * *', 'Every day at 03:00'], ['0 9 * * 1-5', 'Weekdays at 09:00'], ['0 0 * * 0', 'Every Sunday']];
const ERR: Record<string, string> = { schedule: 'Schedule needs 5 fields, for example 0 3 * * *', cmd: 'Command is empty or too long (one line, up to 500 characters)', name: 'Give the job a name (up to 40 characters)', project: 'You cannot add jobs to this service', too_many: 'Up to 20 jobs per service' };
export const describeCron = (e: string) => PRESETS.find(([k]) => k === e)?.[1] || e;
const errText = (e: unknown) => { const m = e instanceof ApiError || e instanceof Error ? e.message : String(e); return ERR[m] || m; };

function jobForm(apps: string[], reload: () => void, job?: Job) {
  const f = { app: job?.app || apps[0] || '', name: job?.name || '', cmd: job?.cmd || '', schedule: job?.schedule || '0 3 * * *' };
  openModal({
    title: job ? 'Edit cron job' : 'New cron job',
    render: () => <div style={{ display: 'grid', gap: 14 }}>
      {!job && <div className="fld"><label htmlFor="cs">{tx('Service')}</label><Select id="cs" className="inp" defaultValue={f.app} onChange={(e) => { f.app = e.target.value; }}>{apps.map((a) => <option key={a}>{a}</option>)}</Select></div>}
      <div className="fld"><label htmlFor="cn">{tx('Name')}</label><input id="cn" className="inp" maxLength={40} defaultValue={f.name} placeholder="nightly-report" onChange={(e) => { f.name = e.target.value; }} /></div>
      <div className="fld"><label htmlFor="cc">{tx('Command')}</label><input id="cc" className="inp mono" maxLength={500} defaultValue={f.cmd} placeholder="python manage.py report" onChange={(e) => { f.cmd = e.target.value; }} /></div>
      <div className="fld"><label htmlFor="ce">{tx('Schedule')}</label><input id="ce" className="inp mono" defaultValue={f.schedule} onChange={(e) => { f.schedule = e.target.value; }} /><span className="hint">{PRESETS.map(([k, l]) => `${l}: ${k}`).join(' · ')}</span></div></div>,
    foot: (close) => <><span className="sp" /><button className="btn ghost" onClick={close}>{tx('Cancel')}</button><button className="btn pri" onClick={async () => {
      try { if (job) await post(`/api/me/cron/${job.id}`, { name: f.name, cmd: f.cmd, schedule: f.schedule }); else await post('/api/me/cron', f); close(); reload(); toast(job ? `Saved **${f.name}**` : `Added **${f.name}**`, 'ok'); } catch (e) { toast(errText(e), 'err'); }
    }}>{tx(job ? 'Save' : 'Add job')}</button></>,
  });
}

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
          {jobs.map((j) => <tr key={j.id}><td><b>{j.name}</b><div className="dim sm">{j.app} · <span className="mono">{j.cmd}</span></div></td><td><span className="mono">{j.schedule}</span><div className="dim sm">{describeCron(j.schedule)}</div></td>
            <td className="nowrap">{j.enabled ? (j.next_at ? new Date(j.next_at * 1000).toLocaleString() : '—') : <span className="dim">{t('Paused')}</span>}</td>
            <td className="nowrap">{j.running ? <Badge s="deploying" /> : j.last_at ? <><Badge s={j.last_code === 0 ? 'success' : 'failed'} /> <span className="dim sm">{ago(j.last_at)}</span></> : '—'}</td>
            <td><Switch on={j.enabled} label={`Enable ${j.name}`} onChange={(v) => { void act(`/api/me/cron/${j.id}`, { enabled: v }, v ? `Resumed **${j.name}**` : `Paused **${j.name}**`); }} /></td>
            <td><button className="ib sm" aria-label={tx("Job actions")} onClick={(e) => showMenu(e.currentTarget, [
              { l: 'Run now', i: 'play', dis: j.running, fn: () => { void act(`/api/me/cron/${j.id}/run`, {}, `Started **${j.name}**`); } },
              { l: 'Edit', i: 'edit', fn: () => jobForm(apps, d.reload, j) }, '-',
              { l: 'Delete job', i: 'trash', danger: true, fn: async () => { if (await confirmBox({ title: tx("Delete cron job?"), body: `**${j.name}** stops running.`, ok: 'Delete job', danger: true })) void act(`/api/me/cron/${j.id}/delete`, {}, `Deleted **${j.name}**`); } },
            ], { right: true })}><Ic n="more" /></button></td></tr>)}
        </tbody></table></div>
      ) : <div className="card"><Empty i="clock" t={tx("No cron jobs yet")} p={tx("Run a command on a schedule, like a nightly report or a cleanup task.")}>{apps.length > 0 && <button className="btn pri" onClick={() => jobForm(apps, d.reload)}>{t('New cron job')}</button>}</Empty></div>}
    </div>
  );
}
