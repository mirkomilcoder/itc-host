import Select from '../Select';
import { useState } from 'react';
import { Bot, Database, FileCode2, Globe, KeyRound, LockKeyhole, type LucideIcon } from 'lucide-react';
import { post, type App, type Group } from '../api';
import { ago } from '../data';
import { Link, Modal, StateChip } from '../ui';

/* Shared pieces of the Render-style "Loyihalar" area: a project groups services into environments. */

export function appState(a: App): string {
  if (a.last_deploy?.state === 'running') return 'building';
  if (a.stats) return 'running';
  if (a.last_deploy?.state === 'failed' || a.last_deploy?.state === 'error') return 'failed';
  return 'stopped';
}

export type Kind = 'static' | 'web' | 'private' | 'worker';
export const KINDS: Record<Kind, { icon: LucideIcon; label: string; caps: string; about: string }> = {
  static: { icon: FileCode2, label: 'Statik sayt', caps: 'STATIK SAYT', about: "HTML, React yoki Vue build — tez, kam resurs. Landing, blog va frontendlar uchun." },
  web: { icon: Globe, label: 'Veb servis', caps: 'VEB SERVIS', about: "Dinamik ilova: Django, FastAPI, Flask yoki Node. Sayt, API va mobil backendlar uchun." },
  private: { icon: LockKeyhole, label: 'Ichki servis', caps: 'ICHKI SERVIS', about: "Internetga chiqmaydigan ilova — faqat serverdagi boshqa servislaringiz ulanadi." },
  worker: { icon: Bot, label: 'Fon ishchisi', caps: 'FON ISHCHISI', about: "Doim ishlab turadigan jarayon: Telegram bot, navbat ishlovchisi, rejalashtirilgan ishlar." },
};
export const DB_KINDS: [string, LucideIcon, string, string][] = [
  ['postgres', Database, 'Postgres', "Relyatsion baza. Django va FastAPI loyihalari uchun asosiy tanlov."],
  ['redis', KeyRound, 'Key Value (Redis)', "Kesh, navbat yoki bot holatini saqlash uchun tezkor xotira."],
];

/** What kind of service an app is, from its type and whether it is reachable from the internet. */
export function kindOf(a: App): Kind {
  const t = a.current?.type || a.type;
  if (t === 'static') return 'static';
  if (t === 'bot') return a.current?.web ? 'web' : 'worker';
  if (a.public === 0) return 'private';
  return 'web';
}

export const RUNTIME: Record<string, string> = {
  django: 'Django', fastapi: 'FastAPI', flask: 'Flask', node: 'Node', static: 'Statik', dockerfile: 'Docker', bot: 'Python bot',
};
export const runtimeOf = (a: App) => RUNTIME[a.current?.type || a.type || ''] || 'Avto';

/** Which project / environment a service sits in. */
export function placeOf(groups: Group[] | undefined, app: string): { group: Group; env: Group['envs'][number] } | null {
  for (const group of groups || []) for (const env of group.envs) if (env.apps.includes(app)) return { group, env };
  return null;
}

export const GROUP_ERR: Record<string, string> = {
  name: 'Loyiha nomini yozing (1–40 belgi)', env: 'Muhit nomini yozing (1–40 belgi)', too_many_groups: "Loyihalar soni chegarasiga yetdingiz",
  too_many_envs: "Bitta loyihada ko'pi bilan 10 ta muhit", last_env: "Loyihada kamida bitta muhit qolishi kerak", project: "Bu loyihani o'zgartirishga ruxsatingiz yo'q",
};
export const errText = (e: unknown) => { const m = e instanceof Error ? e.message : String(e); return GROUP_ERR[m] || m; };

/** Render's "Create a project": a name and the first environment. */
export function CreateProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (g: Group) => void }) {
  const [name, setName] = useState('');
  const [env, setEnv] = useState('Production');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { onCreated((await post<{ project: Group }>('/api/projects', { name, env })).project); }
    catch (x) { setErr(errText(x)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Loyiha yaratish" onClose={onClose}>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <p className="muted" style={{ margin: '-8px 0 0' }}>Loyihalar servislaringizni bir joyga to'playdi — sayt, API, bot va bazalarni muhitlar bo'yicha boshqarish osonlashadi.</p>
        <div className="field">
          <label htmlFor="cp-name">Loyiha nomi</label>
          <input id="cp-name" className="input" autoFocus maxLength={40} placeholder="masalan: Milano kafe" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="cp-env">Muhit nomi</label>
          <span className="hint" style={{ marginTop: -4 }}>Boshlang'ich muhit. Keyin istalgan vaqt yangi muhit qo'shishingiz mumkin.</span>
          <input id="cp-env" className="input" maxLength={40} value={env} onChange={(e) => setEnv(e.target.value)} />
        </div>
        {err && <div className="notice notice-bad" role="alert">{err}</div>}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between' }}>
          <button type="button" className="btn" onClick={onClose}>Bekor qilish</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !name.trim() || !env.trim()}>{busy ? 'Yaratilmoqda…' : 'Loyiha yaratish'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Move a service into an environment of a project the user manages, or out of every project. */
export function MoveDialog({ app, groups, current, onClose, onMoved }: { app: string; groups: Group[]; current: number | null; onClose: () => void; onMoved: () => void }) {
  const targets = groups.filter((g) => g.can_manage).flatMap((g) => g.envs.map((e) => ({ id: e.id, label: `${g.name} / ${e.name}` })));
  const [env, setEnv] = useState<string>(current == null ? '' : String(current));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    setBusy(true); setErr(null);
    try { await post('/api/projects/place', { app, env: env === '' ? null : Number(env) }); onMoved(); }
    catch (x) { setErr(errText(x)); } finally { setBusy(false); }
  }
  return (
    <Modal title={`${app}: loyihaga ko'chirish`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Bekor qilish</button>
      <button className="btn btn-primary" disabled={busy || env === (current == null ? '' : String(current))} onClick={save}>{busy ? 'Saqlanmoqda…' : "Ko'chirish"}</button>
    </>}>
      <div className="field">
        <label htmlFor="mv-env">Loyiha va muhit</label>
        <Select id="mv-env" className="input" value={env} onChange={(e) => setEnv(e.target.value)}>
          <option value="">— Loyihasiz (guruhlanmagan) —</option>
          {targets.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </Select>
        <span className="hint">Servis o'zi o'zgarmaydi: manzili, konteyneri va sozlamalari joyida qoladi.</span>
      </div>
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
    </Modal>
  );
}

/** Render's service table: name, status, runtime, branch, last update. */
export const ownerName = (a: App) => (a.owner?.login ? `@${a.owner.login}` : 'Server egasi');

export function ServiceTable({ apps, onMove, owners, onOpen }: { apps: App[]; onMove?: (a: App) => void; owners?: boolean; onOpen?: (name: string) => void }) {
  return (
    <div className="scroll-x">
      <table className="tbl svc-tbl" style={{ minWidth: 720 }}>
        <thead><tr><th>SERVIS NOMI</th>{owners && <th>EGASI</th>}<th>HOLAT</th><th>RUNTIME</th><th>TARMOQ</th><th>YANGILANGAN</th>{onMove && <th aria-label="Amallar" />}</tr></thead>
        <tbody>
          {apps.map((a) => {
            const K = KINDS[kindOf(a)];
            return (
              <tr key={a.name}>
                <td>{onOpen
                  ? <button className="svc-name linkish" onClick={() => onOpen(a.name)}><K.icon size={17} strokeWidth={1.9} /><span className="truncate">{a.name}</span></button>
                  : <Link to={`/projects/${a.name}`} className="svc-name"><K.icon size={17} strokeWidth={1.9} /><span className="truncate">{a.name}</span></Link>}</td>
                {owners && <td className="muted">{ownerName(a)}</td>}
                <td><StateChip state={appState(a)} /></td>
                <td><span className="chip chip-mute">{runtimeOf(a)}</span></td>
                <td className="mono dim">{a.branch}</td>
                <td className="dim">{ago(a.last_deploy?.finished || a.last_deploy?.started || a.created_at)}</td>
                {onMove && <td style={{ textAlign: 'right' }}>{(a.my_role ?? 'owner') === 'owner' && <button className="btn btn-sm btn-ghost" onClick={() => onMove(a)}>Ko'chirish</button>}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
