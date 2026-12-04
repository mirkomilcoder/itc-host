import { useEffect, useState, type ReactNode } from 'react';
import { Apple, Check, CircleCheck, Copy, Laptop, LoaderCircle, Plus, Rocket, RotateCw, Terminal, Trash2 } from 'lucide-react';
import { post, type App, type DeviceOs, type DeviceRequest } from '../api';
import { ago, useData } from '../data';
import { Card, DockerChip, Empty, ErrorBox, Modal, PageHead, SkelRows, useCopy } from '../ui';

interface Devices { devices: DeviceRequest[]; max: number }

export const OS_LABEL: Record<DeviceOs, string> = { windows: 'Windows', macos: 'macOS', linux: 'Linux' };

type LogoProps = { size?: number; strokeWidth?: number };

/** Windows's four-color tile mark, so "Windows" on this page means the real logo, not a generic monitor icon. */
function WindowsLogo({ size = 18 }: LogoProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2" y="2" width="9" height="9" fill="#F25022" />
      <rect x="13" y="2" width="9" height="9" fill="#7FBA00" />
      <rect x="2" y="13" width="9" height="9" fill="#00A4EF" />
      <rect x="13" y="13" width="9" height="9" fill="#FFB900" />
    </svg>
  );
}

/** Ubuntu's "circle of friends" mark, in place of a generic terminal icon for Linux. */
function UbuntuLogo({ size = 18 }: LogoProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="11" fill="#E95420" />
      <circle cx="12" cy="4.6" r="2.3" fill="#fff" />
      <circle cx="5.6" cy="15.7" r="2.3" fill="#fff" />
      <circle cx="18.4" cy="15.7" r="2.3" fill="#fff" />
    </svg>
  );
}

export const OS_ICON: Record<DeviceOs, (props: LogoProps) => ReactNode> = { windows: WindowsLogo, macos: Apple, linux: UbuntuLogo };
const OS_WHERE: Record<DeviceOs, string> = {
  windows: "PowerShell'da (Start → «PowerShell»)",
  macos: 'Terminal ilovasida (Python 3 kerak)',
  linux: 'terminalda (Python 3 kerak)',
};
const OSES: DeviceOs[] = ['windows', 'macos', 'linux'];
const ERR: Record<string, string> = {
  label: 'Nom kiriting (1–60 belgi)', os: 'Operatsion tizimni tanlang', too_many: "Ko'pi bilan 5 ta qurilma. Keraksizini o'chiring.",
};
const errText = (e: unknown) => { const m = e instanceof Error ? e.message : String(e); return ERR[m] || m; };

function guessOs(): DeviceOs {
  const ua = navigator.userAgent;
  return /Windows/i.test(ua) ? 'windows' : /Mac/i.test(ua) ? 'macos' : 'linux';
}

/** The one-line install command for that OS: the panel serves the agent script itself. */
function installCmd(os: DeviceOs, token: string): string {
  const server = window.location.origin;
  if (os === 'windows') return `$env:ITC_TOKEN='${token}'; $env:ITC_SERVER='${server}'; irm ${server}/device/agent.ps1 | iex`;
  return `curl -fsSL ${server}/device/agent.py -o ~/.itc-device-agent.py && ITC_TOKEN=${token} ITC_SERVER=${server} python3 ~/.itc-device-agent.py`;
}

function Status({ r }: { r: DeviceRequest }) {
  if (r.status === 'pending') return <span className="chip chip-mute"><LoaderCircle size={13} className="spin" />Kutilmoqda</span>;
  if (r.online) return <span className="chip chip-ok"><span className="pulse" style={{ width: 7, height: 7 }} />Ulangan</span>;
  return <span className="chip chip-mute" title={r.last_seen ? `oxirgi aloqa ${ago(r.last_seen)}` : ''}>Oflayn</span>;
}

/** The command plus a live "waiting → connected" line, so the person sees the moment it works. */
function CommandBox({ os, token, device }: { os: DeviceOs; token: string; device?: DeviceRequest }) {
  const [copied, copy] = useCopy();
  const cmd = installCmd(os, token);
  const done = device?.status === 'connected' && device.online;
  return (
    <>
      <span className="dim" style={{ fontSize: 12.5 }}>
        <b>{OS_LABEL[os]}</b> kompyuteringizda {OS_WHERE[os]} shu buyruqni ishga tushiring. Buyruq <b>faqat hozir</b> ko'rinadi
        va faqat <b>bitta</b> qurilmani ulaydi.
      </span>
      <div className="mcp-copy">
        <code className="mono" style={{ wordBreak: 'break-all' }}>{cmd}</code>
        <button type="button" className="btn btn-sm tb-ico" aria-label="Buyruqdan nusxa olish" title="Nusxa olish" onClick={() => copy(cmd)}>
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </button>
      </div>
      {device && (done
        ? <div className="notice notice-ok" role="status"><CircleCheck size={16} /> Ulandi: {device.hostname || device.label}</div>
        : <div className="notice" role="status"><LoaderCircle size={16} className="spin" /> Ulanish kutilmoqda… Oynani ochiq qoldiring.</div>)}
    </>
  );
}

function AddDevice({ rows, onClose }: { rows: DeviceRequest[]; onClose: () => void }) {
  const [label, setLabel] = useState('');
  const [os, setOs] = useState<DeviceOs>(guessOs);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [made, setMade] = useState<{ id: number; token: string } | null>(null);
  async function save() {
    setBusy(true); setErr('');
    try { setMade(await post<{ id: number; token: string }>('/api/me/devices', { label: label.trim(), os })); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  }
  if (made) {
    return (
      <Modal title="Qurilmani ulash" onClose={onClose} footer={<button className="btn btn-primary" onClick={onClose}>Tayyor</button>}>
        <CommandBox os={os} token={made.token} device={rows.find((d) => d.id === made.id)} />
      </Modal>
    );
  }
  return (
    <Modal title="Qurilma qo'shish" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Bekor qilish</button>
      <button className="btn btn-primary" disabled={busy || !label.trim()} onClick={save}><Terminal size={17} />{busy ? 'Tayyorlanmoqda…' : 'Ulash'}</button>
    </>}>
      <div className="field">
        <label htmlFor="dev-label">Nomi</label>
        <input id="dev-label" className="input" placeholder="masalan: Ish noutbukim" autoFocus value={label} maxLength={60}
               onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && label.trim()) save(); }} />
      </div>
      <div className="field">
        <span className="label">Operatsion tizim</span>
        {OSES.map((k) => {
          const Icon = OS_ICON[k];
          return (
            <label key={k} className="radio-card">
              <input type="radio" name="dev-os" checked={os === k} onChange={() => setOs(k)} />
              <span className="lp-ico"><Icon size={18} strokeWidth={1.8} /></span>
              <span><b>{OS_LABEL[k]}</b><span className="hint" style={{ display: 'block' }}>{k === 'windows' ? "PowerShell buyrug'i" : "Terminal buyrug'i (Python 3)"}</span></span>
            </label>
          );
        })}
      </div>
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
    </Modal>
  );
}

/** Faza 3.3: queue a deploy of one of the owner's own repos onto this connected device. The
    device's own agent clones/builds/runs it — this only picks the repo/branch and sends the ask. */
function DeployModal({ device, apps, onClose }: { device: DeviceRequest; apps: App[]; onClose: () => void }) {
  const [app, setApp] = useState(apps[0]?.name || '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  async function send() {
    const a = apps.find((x) => x.name === app);
    if (!a) return;
    setBusy(true); setMsg('');
    try {
      await post(`/api/me/devices/${device.id}/deploy`, { repo: a.repo, branch: a.branch });
      setMsg(`So'raldi — "${device.label}" keyingi aloqa payti (30 soniyagacha) bajaradi. Natija hozircha faqat shu qurilmaning o'z konsolida ko'rinadi.`);
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Loyihani qurilmada ishga tushirish" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Yopish</button>
      {!msg && <button className="btn btn-primary" disabled={busy || !app} onClick={send}><Rocket size={16} />{busy ? 'Yuborilmoqda…' : 'Ishga tushirish'}</button>}
    </>}>
      {apps.length === 0 ? <span className="dim">Sizda hali loyiha yo'q.</span> : (
        <div className="field">
          <label htmlFor="dep-app">Loyiha</label>
          <select id="dep-app" className="input" value={app} onChange={(e) => setApp(e.target.value)}>
            {apps.map((a) => <option key={a.name} value={a.name}>{a.name} ({a.branch})</option>)}
          </select>
          <span className="hint">Faqat Dockerfile'li loyihalar "{device.label}"da ishga tushadi — boshqalari uchun xabar beriladi.</span>
        </div>
      )}
      {msg && <div className="notice" role="status">{msg}</div>}
    </Modal>
  );
}

export default function DevDevices() {
  const list = useData<Devices>('/api/me/devices', undefined, 30000);
  const apps = (useData<{ apps: App[] }>('/api/v1/apps').data?.apps || []).filter((a) => a.my_role === 'owner');
  const [adding, setAdding] = useState(false);
  const [again, setAgain] = useState<{ id: number; os: DeviceOs; token: string } | null>(null);
  const [deploying, setDeploying] = useState<DeviceRequest | null>(null);
  const [err, setErr] = useState('');
  const [retrying, setRetrying] = useState<number | null>(null);
  const rows = list.data?.devices || [];
  const max = list.data?.max ?? 5;
  const full = rows.length >= max;
  const waiting = adding || again !== null;
  const reload = list.reload;
  useEffect(() => {  // while a command is on screen, look for the agent's first heartbeat every 3 s
    if (!waiting) return;
    const t = setInterval(reload, 3000);
    return () => clearInterval(t);
  }, [waiting, reload]);
  async function newCommand(r: DeviceRequest) {
    setErr('');
    try { setAgain({ id: r.id, os: r.kind, token: (await post<{ token: string }>(`/api/me/devices/${r.id}/token`)).token }); }
    catch (e) { setErr(errText(e)); }
  }
  async function retryDocker(id: number) {
    setErr(''); setRetrying(id);
    try { await post(`/api/me/devices/${id}/retry-docker`); }
    catch (e) { setErr(errText(e)); }
    finally { setRetrying(null); }
  }
  async function remove(r: DeviceRequest) {
    if (!confirm(`«${r.label}» o'chirilsinmi? Undagi agent darhol uziladi.`)) return;
    setErr('');
    try { await post(`/api/me/devices/${r.id}/delete`); } catch (e) { setErr(errText(e)); } finally { list.reload(); }
  }
  return (
    <>
      <PageHead icon={Laptop} title="Qurilmalarim" sub={`O'z kompyuter yoki noutbukingizni ulang · ko'pi bilan ${max} ta`}>
        <button className="btn btn-primary" disabled={!list.data || full} title={full ? `Ko'pi bilan ${max} ta qurilma` : ''} onClick={() => setAdding(true)}>
          <Plus size={18} />Qurilma qo'shish
        </button>
      </PageHead>
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
      {list.error && <ErrorBox error={list.error} onRetry={list.reload} />}
      <Card title={`Qurilmalar${list.data ? ` · ${rows.length} / ${max}` : ''}`}>
        {!list.data ? <SkelRows n={2} h={48} /> : rows.length === 0 ? (
          <Empty icon={Laptop} title="Hali qurilma yo'q"><button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={17} />Birinchi qurilmani ulash</button></Empty>
        ) : rows.map((r) => {
          const Icon = OS_ICON[r.kind] || Laptop;
          return (
            <div key={r.id} className="row-line" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, padding: '14px 20px' }}>
              <span className="lp-ico"><Icon size={18} strokeWidth={1.8} /></span>
              <span className="grow" style={{ minWidth: 160 }}>
                <b style={{ display: 'block' }}>{r.label}</b>
                <span className="dim" style={{ fontSize: 12.5 }}>
                  {OS_LABEL[r.kind] || r.kind} · qo'shilgan {ago(r.created_at)}
                  {r.hostname && ` · ${r.hostname}`}
                </span>
                {r.metrics?.docker?.error && <span className="dim" style={{ fontSize: 12.5, color: 'var(--bad-text)', display: 'block' }}>Docker xatosi: {r.metrics.docker.error}</span>}
              </span>
              <Status r={r} />
              {r.status === 'connected' && <DockerChip docker={r.metrics?.docker} />}
              {r.status === 'connected' && !r.metrics?.docker?.running && (
                <button className="btn btn-sm" disabled={retrying === r.id} onClick={() => retryDocker(r.id)}>
                  <RotateCw size={14} />{retrying === r.id ? 'Yuborildi…' : 'Qayta urinish'}
                </button>
              )}
              {r.status === 'connected' && (
                <button className="btn btn-sm" onClick={() => setDeploying(r)}><Rocket size={14} />Loyiha</button>
              )}
              <button className="btn btn-sm" onClick={() => newCommand(r)}><Terminal size={14} />{r.status === 'pending' ? 'Buyruq' : 'Qayta ulash'}</button>
              <button className="btn btn-danger-ghost btn-sm" onClick={() => remove(r)} aria-label={`${r.label} qurilmasini o'chirish`}><Trash2 size={15} /></button>
            </div>
          );
        })}
      </Card>
      {adding && <AddDevice rows={rows} onClose={() => { setAdding(false); list.reload(); }} />}
      {deploying && <DeployModal device={deploying} apps={apps} onClose={() => setDeploying(null)} />}
      {again && (
        <Modal title="Ulash buyrug'i" onClose={() => setAgain(null)} footer={<button className="btn btn-primary" onClick={() => setAgain(null)}>Tayyor</button>}>
          <CommandBox os={again.os} token={again.token} device={rows.find((d) => d.id === again.id)} />
          <span className="dim" style={{ fontSize: 12.5 }}>Eski buyruq endi ishlamaydi. Qurilma ulangan bo'lsa, faqat o'sha kompyuterning o'zida qayta ulanadi.</span>
        </Modal>
      )}
    </>
  );
}
