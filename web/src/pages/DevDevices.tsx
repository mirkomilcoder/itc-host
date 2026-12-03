import { useState } from 'react';
import { Apple, Clock, Laptop, Monitor, Plus, RotateCw, SquareTerminal, Terminal, Trash2 } from 'lucide-react';
import { post, type DeviceKind, type DeviceRequest } from '../api';
import { ago, useData } from '../data';
import { Card, DockerChip, Empty, ErrorBox, Modal, PageHead, SkelRows } from '../ui';

const STATUS_CHIP: Record<DeviceRequest['status'], [string, string]> = {
  pending: ['chip-mute', 'Kutilmoqda'],
  approved: ['chip-ok', 'Tasdiqlangan'],
  rejected: ['chip-bad', 'Rad etilgan'],
};
const KIND_LABEL: Record<DeviceKind, string> = { computer: 'Kompyuter', laptop: 'Noutbuk' };
const KIND_ICON: Record<DeviceKind, typeof Laptop> = { computer: Monitor, laptop: Laptop };
const KIND_HINT: Record<DeviceKind, string> = { laptop: "Har doim yoningizda olib yuradigan qurilma", computer: "Doim bir joyda turadigan ish/uy kompyuteri" };
const ERR: Record<string, string> = { label: "Nom kiriting (1–60 belgi)", kind: "Turini tanlang" };
const errText = (e: unknown) => { const m = e instanceof Error ? e.message : String(e); return ERR[m] || m; };

function AddDevice({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [label, setLabel] = useState('');
  const [kind, setKind] = useState<DeviceKind>('laptop');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function save() {
    setBusy(true); setErr('');
    try { await post('/api/me/devices', { label: label.trim(), kind }); onDone(); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Kompyuter/noutbuk qo'shish" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Bekor qilish</button>
      <button className="btn btn-primary" disabled={busy || !label.trim()} onClick={save}><Plus size={17} />{busy ? 'Yuborilmoqda…' : "So'rov yuborish"}</button>
    </>}>
      <div className="field">
        <label htmlFor="dev-label">Nomi</label>
        <input id="dev-label" className="input" placeholder="masalan: Ish noutbukim" autoFocus value={label}
               onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && label.trim()) save(); }} />
      </div>
      <div className="field">
        <span className="label">Turi</span>
        {(['laptop', 'computer'] as DeviceKind[]).map((k) => {
          const Icon = KIND_ICON[k];
          return (
            <label key={k} className="radio-card">
              <input type="radio" name="dev-kind" checked={kind === k} onChange={() => setKind(k)} />
              <span className="lp-ico"><Icon size={18} strokeWidth={1.8} /></span>
              <span><b>{KIND_LABEL[k]}</b><span className="hint" style={{ display: 'block' }}>{KIND_HINT[k]}</span></span>
            </label>
          );
        })}
      </div>
      <span className="dim" style={{ fontSize: 12.5 }}>Admin tasdiqlagandan keyin ulash yo'riqnomasini olasiz.</span>
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
    </Modal>
  );
}

const SCRIPT_URL = 'https://raw.githubusercontent.com/mirkomilcoder/itc-host/main/agent/mirkomil/device_agent.py';

type Os = 'linux' | 'macos' | 'windows';
const OS_LABEL: Record<Os, string> = { linux: 'Linux', macos: 'macOS', windows: 'Windows' };
const OS_ICON: Record<Os, typeof Apple> = { linux: SquareTerminal, macos: Apple, windows: Monitor };
const OS_HINT: Record<Os, string> = {
  linux: 'Terminal buyrug\'i (Python 3 kerak)', macos: 'Terminal buyrug\'i (Python 3 kerak)', windows: "PowerShell buyrug'i (Python kerak)",
};

function installCmd(os: Os, token: string, server: string): string {
  if (os === 'windows') {
    return `Invoke-WebRequest -Uri "${SCRIPT_URL}" -OutFile itc-device-agent.py; $env:ITC_TOKEN="${token}"; $env:ITC_SERVER="${server}"; python itc-device-agent.py`;
  }
  return `curl -fsSL ${SCRIPT_URL} -o itc-device-agent.py && ITC_TOKEN=${token} ITC_SERVER=${server} python3 itc-device-agent.py`;
}

function InstallModal({ token, onClose }: { token: string; onClose: () => void }) {
  const server = window.location.origin;
  const [os, setOs] = useState<Os>('linux');
  const cmd = installCmd(os, token, server);
  const [copied, setCopied] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(cmd); setCopied(true); } catch { /* clipboard not available */ }
  }
  return (
    <Modal title="O'rnatish buyrug'i" onClose={onClose} footer={<button className="btn btn-primary" onClick={onClose}>Yopish</button>}>
      <div className="field">
        <span className="label">Operatsion tizim</span>
        {(['linux', 'macos', 'windows'] as Os[]).map((k) => {
          const Icon = OS_ICON[k];
          return (
            <label key={k} className="radio-card">
              <input type="radio" name="install-os" checked={os === k} onChange={() => { setOs(k); setCopied(false); }} />
              <span className="lp-ico"><Icon size={18} strokeWidth={1.8} /></span>
              <span><b>{OS_LABEL[k]}</b><span className="hint" style={{ display: 'block' }}>{OS_HINT[k]}</span></span>
            </label>
          );
        })}
      </div>
      <span className="dim" style={{ fontSize: 12.5 }}>
        Bu buyruq <b>faqat hozir</b> ko'rsatiladi. O'z kompyuteringiz yoki noutbukingizda terminal oching
        ({os === 'windows' ? 'PowerShell' : 'Terminal'}) va shu buyruqni bosing.
      </span>
      <pre className="mono" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all', background: 'var(--card-2)',
                                       border: '1px solid var(--line)', borderRadius: 10, padding: 12, fontSize: 12.5 }}>{cmd}</pre>
      <button className="btn btn-sm" onClick={copy}>{copied ? 'Nusxalandi' : 'Nusxalash'}</button>
      <span className="dim" style={{ fontSize: 12.5, display: 'block' }}>Skript oynani ochiq qoldiradi va har 30 soniyada "men onlaynman" deb xabar beradi.</span>
    </Modal>
  );
}

export default function DevDevices() {
  const list = useData<{ devices: DeviceRequest[] }>('/api/me/devices', undefined, 30000);
  const [adding, setAdding] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [retrying, setRetrying] = useState<number | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const rows = list.data?.devices || [];
  async function getInstallCmd(id: number) {
    setErr('');
    try { setToken((await post<{ token: string }>(`/api/me/devices/${id}/token`)).token); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  }
  async function retryDocker(id: number) {
    setErr(''); setRetrying(id);
    try { await post(`/api/me/devices/${id}/retry-docker`); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setRetrying(null); }
  }
  async function remove(id: number, label: string) {
    if (!confirm(`"${label}" o'chirilsinmi? Qurilmadagi ulanish darhol uzib qo'yiladi.`)) return;
    setErr(''); setRemoving(id);
    try { await post(`/api/me/devices/${id}/delete`); list.reload(); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setRemoving(null); }
  }
  return (
    <>
      <PageHead icon={Laptop} title="Qurilmalarim" sub="O'zingizning kompyuter yoki noutbukingizni ulash uchun so'rov yuboring">
        <button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={18} />Qurilma qo'shish</button>
      </PageHead>
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
      {list.error && <ErrorBox error={list.error} onRetry={list.reload} />}
      <Card title={`So'rovlarim${list.data ? ` · ${rows.length}` : ''}`}>
        {!list.data ? <SkelRows n={2} h={48} /> : rows.length === 0 ? (
          <Empty icon={Clock} title="Hali so'rov yo'q"><button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={17} />Birinchi qurilmani qo'shish</button></Empty>
        ) : rows.map((r) => {
          const [cls, text] = STATUS_CHIP[r.status];
          return (
            <div key={r.id} className="row-line" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, padding: '14px 20px' }}>
              <span className="grow">
                <b style={{ display: 'block' }}>{r.label} {r.online && <span className="chip chip-ok" style={{ marginLeft: 6 }}><span className="pulse" style={{ width: 7, height: 7 }} />Onlayn</span>}</b>
                <span className="dim" style={{ fontSize: 12.5 }}>
                  {KIND_LABEL[r.kind]} · so'ralgan {ago(r.created_at)}
                  {r.hostname && ` · ${r.hostname}`}
                  {!r.online && r.last_seen && ` · oxirgi aloqa ${ago(r.last_seen)}`}
                </span>
                {r.metrics?.docker?.error && <span className="dim" style={{ fontSize: 12.5, color: 'var(--bad-text)', display: 'block' }}>Docker xatosi: {r.metrics.docker.error}</span>}
              </span>
              <span className={`chip ${cls}`}>{text}</span>
              {r.status === 'approved' && <DockerChip docker={r.metrics?.docker} />}
              {r.status === 'approved' && !r.metrics?.docker?.running && (
                <button className="btn btn-sm" disabled={retrying === r.id} onClick={() => retryDocker(r.id)}>
                  <RotateCw size={14} />{retrying === r.id ? 'Yuborildi…' : 'Qayta urinish'}
                </button>
              )}
              {r.status === 'approved' && (
                <button className="btn btn-sm" onClick={() => getInstallCmd(r.id)}><Terminal size={14} />O'rnatish buyrug'i</button>
              )}
              <button className="btn btn-sm btn-danger" disabled={removing === r.id} onClick={() => remove(r.id, r.label)}>
                <Trash2 size={14} />{removing === r.id ? "O'chirilmoqda…" : "O'chirish"}
              </button>
            </div>
          );
        })}
      </Card>
      {adding && <AddDevice onClose={() => setAdding(false)} onDone={() => { setAdding(false); list.reload(); }} />}
      {token && <InstallModal token={token} onClose={() => setToken(null)} />}
    </>
  );
}
