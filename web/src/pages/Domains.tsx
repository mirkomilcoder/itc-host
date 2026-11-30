import { useEffect, useState } from 'react';
import { Check, Cloud, Copy, Globe, KeyRound, Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { post, type App } from '../api';
import { ago, useData } from '../data';
import { Card, Empty, ErrorBox, Modal, PageHead, SkelRows, StateChip } from '../ui';

type Page = 'panel' | 'developer';
interface SiteRow { host: string; page: Page }
interface Tunnel {
  configured: boolean; service?: string; status?: string; connections?: number; domain?: string;
  sites?: SiteRow[] | null; login_host?: string; hosts?: string[]; error?: string;
}
const PAGES: [Page, string, string][] = [
  ['panel', 'ITC-HOST panel', 'Adminlar va dasturchilar uchun to\'liq panel'],
  ['developer', 'Dasturchi portali', 'Faqat dasturchilar kiradi (adminlar panel domenidan)'],
];
const HOST_RE = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

interface Zone {
  id: string; name: string; status: string; plan: string; paused: boolean; created_on: string | null; activated_on: string | null;
  name_servers: string[] | null; original_name_servers: string[] | null; original_registrar: string | null;
}
const ZONE_STATE: Record<string, [string, string]> = {
  active: ['running', 'Faol'], pending: ['building', 'Nameserver kutilmoqda'], initializing: ['building', 'Tayyorlanmoqda'],
  moved: ['failed', "Boshqa joyga ko'chgan"], deleted: ['failed', "O'chirilgan"], read_only: ['stopped', "Faqat o'qish"],
};
const cleanDomain = (v: string) => v.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '').replace(/\.$/, '');
const since = (iso: string | null) => (iso ? ago(Math.floor(Date.parse(iso) / 1000)) : '—');

function CopyLine({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <span className="ns-line">
      <code className="mono">{text}</code>
      <button className="btn btn-sm" onClick={() => navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1200); }, () => undefined)}>
        {done ? <Check size={15} /> : <Copy size={15} />}{done ? 'Nusxalandi' : 'Nusxalash'}
      </button>
    </span>
  );
}

/** What to change at the registrar: the old nameservers out, Cloudflare's two in. */
function Nameservers({ z }: { z: Zone }) {
  return (
    <div className="ns-box">
      <b>Registratorda nameserverlarni almashtiring</b>
      <span className="muted">Domenni sotib olgan joyingizda (masalan ahost.uz, webname.uz yoki GoDaddy) <span className="mono">{z.name}</span> sozlamalarini oching va DNS / Nameserver bo'limiga quyidagilarni yozing.</span>
      {z.original_name_servers?.length ? <>
        <span className="ns-head">Olib tashlang</span>
        {z.original_name_servers.map((n) => <code key={n} className="mono ns-old">{n}</code>)}
      </> : null}
      <span className="ns-head">Cloudflare nameserverlari</span>
      {(z.name_servers || []).map((n) => <CopyLine key={n} text={n} />)}
      <span className="hint">O'zgarish odatda 5–30 daqiqada, ba'zan 24 soatgacha kuchga kiradi. Cloudflare tasdiqlagach holat «Faol» bo'ladi.</span>
    </div>
  );
}

/** Cloudflare's "Add a domain", through the API token the panel already has. */
function AddDomain({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [name, setName] = useState('');
  const [scan, setScan] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [zone, setZone] = useState<Zone | null>(null);
  const d = cleanDomain(name);
  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr('');
    try { setZone(await post<Zone>('/api/v1/tunnel/zones', { name: d, scan })); onAdded(); }
    catch (x) { setErr(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
  }
  async function check() {
    if (!zone) return;
    setBusy(true); setErr('');
    try { setZone(await post<Zone>(`/api/v1/tunnel/zones/${zone.id}/check`)); onAdded(); }
    catch (x) { setErr(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
  }
  if (zone) {
    const [st, label] = ZONE_STATE[zone.status] || ['stopped', zone.status];
    return (
      <Modal title={`${zone.name} Cloudflare'ga qo'shildi`} onClose={onClose} footer={<>
        <button className="btn" onClick={onClose}>Yopish</button>
        {zone.status !== 'active' && <button className="btn btn-primary" disabled={busy} onClick={check}><RefreshCw size={16} />{busy ? 'Tekshirilmoqda…' : 'Nameserverlarni tekshirish'}</button>}
      </>}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><StateChip state={st} label={label} /><span className="dim">{zone.plan || 'Free'} reja</span></div>
        {zone.status === 'active'
          ? <div className="notice notice-ok">Domen faol. Endi uni «Qaysi domenda qaysi sahifa» bo'limida yoki loyiha domenlarida ishlatishingiz mumkin.</div>
          : <Nameservers z={zone} />}
        {err && <div className="notice notice-bad" role="alert">{err}</div>}
      </Modal>
    );
  }
  return (
    <Modal title="Domen qo'shish" onClose={onClose}>
      <form onSubmit={add} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <p className="muted" style={{ margin: '-8px 0 0' }}>Domen ulangan Cloudflare akkauntiga qo'shiladi: bepul SSL, DDoS himoyasi va tunnel orqali serverga ulanish.</p>
        <div className="field">
          <label htmlFor="zd-name">Domen nomi</label>
          <input id="zd-name" className="input" autoFocus placeholder="masalan: milano-kafe.uz" value={name} onChange={(e) => setName(e.target.value)} />
          <span className="hint">Faqat asosiy domen: <span className="mono">example.uz</span> (subdomen emas).</span>
        </div>
        <div className="field">
          <span className="label">DNS yozuvlari</span>
          <label className="radio-card"><input type="radio" name="zd-scan" checked={scan} onChange={() => setScan(true)} />
            <span><b>Avtomatik skanerlash (tavsiya)</b><span className="hint" style={{ display: 'block' }}>Domendagi mavjud yozuvlar (sayt, pochta) Cloudflare'ga ko'chiriladi — hech narsa uzilmaydi.</span></span></label>
          <label className="radio-card"><input type="radio" name="zd-scan" checked={!scan} onChange={() => setScan(false)} />
            <span><b>Bo'sh boshlash</b><span className="hint" style={{ display: 'block' }}>Yangi domen bo'lsa: kerakli yozuvlarni panel o'zi yaratadi.</span></span></label>
        </div>
        {err && <div className="notice notice-bad" role="alert">{err}</div>}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between' }}>
          <button type="button" className="btn" onClick={onClose}>Bekor qilish</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !HOST_RE.test(d)}>{busy ? "Qo'shilmoqda…" : 'Davom etish'}</button>
        </div>
      </form>
    </Modal>
  );
}

function ZonesCard() {
  const zones = useData<{ zones: Zone[]; main: string }>('/api/v1/tunnel/zones', undefined, 60000);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState('');
  async function check(id: string) {
    setBusy(id); setErr('');
    try { await post(`/api/v1/tunnel/zones/${id}/check`); zones.reload(); }
    catch (x) { setErr(x instanceof Error ? x.message : String(x)); } finally { setBusy(null); }
  }
  const list = zones.data?.zones || [];
  return (
    <Card title="Cloudflare domenlari" icon={Cloud} action={<button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}><Plus size={16} />Domen qo'shish</button>}>
      {zones.error ? <div style={{ padding: '0 20px 18px' }}><ErrorBox error={zones.error} onRetry={zones.reload} /></div>
        : !zones.data ? <SkelRows n={2} />
        : list.length === 0 ? <Empty icon={Globe} title="Akkauntda domen yo'q"><button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}><Plus size={16} />Birinchi domenni qo'shish</button></Empty>
        : <div className="scroll-x"><table className="tbl" style={{ minWidth: 640 }}>
          <thead><tr><th>DOMEN</th><th>HOLAT</th><th>REJA</th><th>QO'SHILGAN</th><th aria-label="Amallar" /></tr></thead>
          <tbody>{list.flatMap((z) => {
            const [st, label] = ZONE_STATE[z.status] || ['stopped', z.status];
            const rows = [
              <tr key={z.id}>
                <td><b>{z.name}</b>{z.name === zones.data?.main && <span className="chip chip-info" style={{ marginLeft: 8, height: 24, fontSize: 12 }}>asosiy</span>}</td>
                <td><StateChip state={st} label={label} /></td>
                <td className="dim">{z.plan || '—'}</td>
                <td className="dim">{since(z.created_on)}</td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{z.status === 'pending' && <>
                  <button className="btn btn-sm btn-ghost" onClick={() => setOpen(open === z.id ? null : z.id)}>Nameserverlar</button>
                  <button className="btn btn-sm" disabled={busy === z.id} onClick={() => check(z.id)}><RefreshCw size={15} />{busy === z.id ? '…' : 'Tekshirish'}</button>
                </>}</td>
              </tr>,
            ];
            if (open === z.id) rows.push(<tr key={z.id + '-ns'}><td colSpan={5}><Nameservers z={z} /></td></tr>);
            return rows;
          })}</tbody>
        </table></div>}
      {err && <div className="notice notice-bad" role="alert" style={{ margin: '0 20px 18px' }}>{err}</div>}
      {adding && <AddDomain onClose={() => setAdding(false)} onAdded={zones.reload} />}
    </Card>
  );
}

function Connect({ onDone }: { onDone: () => void }) {
  const [domain, setDomain] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function go() {
    setBusy(true); setErr('');
    try { await post('/api/v1/tunnel/setup', { domain: domain.trim().toLowerCase(), token: token.trim(), emails: [], sites: [] }); setToken(''); onDone(); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  return (
    <Card title="Cloudflare'ni ulash" icon={Cloud} pad>
      <ol className="steps-list">
        <li>Domeningiz Cloudflare'da bo'lsin (NS serverlari Cloudflare'ga almashtirilgan).</li>
        <li>dash.cloudflare.com → <b>Manage Account → Account API Tokens → Create</b>. Ruxsatlar: <span className="mono">Account · Cloudflare Tunnel · Edit</span>, <span className="mono">Zone · DNS · Edit</span>, <span className="mono">Zone · Zone · Edit</span> (barcha domenlar uchun; Edit — paneldan yangi domen qo'shish uchun).</li>
        <li>Asosiy domen va tokenni kiriting — tunnel va DNS o'zi yaratiladi, routerda port ochilmaydi.</li>
      </ol>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14, marginTop: 12 }}>
        <div className="field"><label htmlFor="cf-domain">Asosiy domen</label>
          <input id="cf-domain" className="input" placeholder="milano-kafe.uz" value={domain} onChange={(e) => setDomain(e.target.value)} /></div>
        <div className="field"><label htmlFor="cf-token">Cloudflare API token</label>
          <input id="cf-token" className="input mono" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} /></div>
      </div>
      {err && <div className="notice notice-bad" role="alert" style={{ marginTop: 12 }}>{err}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
        <button className="btn btn-primary" disabled={busy || !HOST_RE.test(domain.trim().toLowerCase()) || !token.trim()} onClick={go}><KeyRound size={18} />{busy ? 'Ulanmoqda… (1 daqiqagacha)' : 'Ulash'}</button>
      </div>
      <p className="hint" style={{ marginTop: 10 }}>Token faqat serverda root huquqi bilan saqlanadi, panelga qaytarilmaydi.</p>
    </Card>
  );
}

function SitesEditor({ t, onSaved }: { t: Tunnel; onSaved: () => void }) {
  const [rows, setRows] = useState<SiteRow[]>(t.sites || []);
  const [login, setLogin] = useState(t.login_host || '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { setRows(t.sites || []); setLogin(t.login_host || ''); }, [t.sites, t.login_host]);
  const clean = rows.map((r) => ({ ...r, host: r.host.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '') }));
  const bad = clean.some((r) => !HOST_RE.test(r.host)) || new Set(clean.map((r) => r.host)).size !== clean.length;
  const panelHosts = clean.filter((r) => r.page === 'panel' && HOST_RE.test(r.host)).map((r) => r.host);
  const loginHost = panelHosts.includes(login) ? login : '';

  async function save() {
    setBusy(true); setMsg(null);
    try { await post('/api/v1/tunnel/sites', { sites: clean, login_host: loginHost }); setMsg({ ok: true, text: "Saqlandi — DNS va tunnel yangilandi (1–2 daqiqada ishlaydi)" }); onSaved(); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); }
  }
  const callback = `https://${loginHost || '…'}/auth/github/callback`;

  return (
    <Card title="Qaysi domenda qaysi sahifa" icon={Globe} pad>
      <p className="muted" style={{ marginTop: 0 }}>Har bir domen (yoki subdomen) uchun sahifani tanlang. Domenlar shu Cloudflare akkauntidagi istalgan zonada bo'lishi mumkin: <span className="mono">panel.milano-kafe.uz</span>, <span className="mono">panel.jelair.uz</span>, <span className="mono">developer.jelair.uz</span>…</p>
      {rows.length === 0 && <Empty icon={Globe} title="Hali domen qo'shilmagan">Pastdagi tugma bilan birinchi domenni qo'shing.</Empty>}
      {rows.map((r, i) => (
        <div key={i} className="setting-row">
          <input className="input" style={{ flex: '2 1 240px' }} aria-label="Domen" placeholder="panel.milano-kafe.uz" value={r.host}
            onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, host: e.target.value } : x)))} />
          <select className="input" style={{ flex: '1 1 200px' }} aria-label="Sahifa" value={r.page}
            onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, page: e.target.value as Page } : x)))}>
            {PAGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          {r.page === 'panel' && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }}>
              <input type="radio" name="login-host" checked={loginHost === clean[i].host} onChange={() => setLogin(clean[i].host)} />Kirish domeni
            </label>
          )}
          <button className="btn btn-danger" aria-label="O'chirish" onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 size={18} /></button>
        </div>
      ))}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 14 }}>
        <button className="btn" onClick={() => setRows([...rows, { host: '', page: rows.some((x) => x.page === 'panel') ? 'developer' : 'panel' }])}><Plus size={18} />Manzil qo'shish</button>
        <span className="grow" />
        <button className="btn btn-primary" disabled={busy || bad} onClick={save}><Save size={18} />{busy ? 'Saqlanmoqda…' : 'Saqlash'}</button>
      </div>
      {bad && rows.length > 0 && <div className="hint" style={{ marginTop: 8 }}>Domen noto'g'ri yoki ikki marta yozilgan.</div>}
      {msg && <div className={`notice ${msg.ok ? 'notice-ok' : 'notice-bad'}`} style={{ marginTop: 12 }}>{msg.text}</div>}
      <div className="notice notice-warn" style={{ marginTop: 16, flexDirection: 'column', gap: 8 }}>
        <b>GitHub login uchun muhim</b>
        <span>Barcha domenlar bitta GitHub OAuth App bilan ishlaydi: login <b>kirish domenida</b> bo'ladi va boshqa domenlarga xavfsiz uzatiladi. GitHub → Settings → Developer settings → OAuth Apps → ITC-HOST'da <b>Authorization callback URL</b>ni shunga o'zgartiring:</span>
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <code className="mono" style={{ padding: '6px 10px', background: '#0F0C1F', borderRadius: 8 }}>{callback}</code>
          {loginHost && <button className="btn btn-sm" onClick={() => navigator.clipboard?.writeText(callback)}><Copy size={15} />Nusxalash</button>}
        </span>
        <span className="muted" style={{ color: '#E8D6B0' }}>Kirish domeni tanlanmasa, login Tailscale manzilida qoladi (internetdan kirib bo'lmaydi). Terminal, fayllar va server loglari xavfsizlik uchun faqat Tailscale orqali ochiladi.</span>
      </div>
    </Card>
  );
}

export default function Domains() {
  const tunnel = useData<Tunnel>('/api/v1/tunnel', undefined, 30000);
  const apps = useData<{ apps: App[]; domain: string }>('/api/v1/apps', undefined, 30000);
  const t = tunnel.data;
  const appRows = (apps.data?.apps || []).filter((a) => a.url).map((a) => ({ name: a.url!.replace(/^https?:\/\//, ''), project: a.name }));

  return (
    <>
      <PageHead icon={Globe} title="Domenlar" sub="Cloudflare Tunnel: routerda port ochilmaydi, SSL o'zi chiqadi, IP manzil yashirin" />
      {tunnel.error && <ErrorBox error={tunnel.error} onRetry={tunnel.reload} />}
      {!t ? <SkelRows n={3} h={60} /> : !t.configured ? <Connect onDone={tunnel.reload} /> : <>
        <div className="card card-pad" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14 }}>
          <span className="stat-icon"><Cloud size={26} /></span>
          <span className="grow"><b style={{ fontSize: 17, display: 'block' }}>Cloudflare ulangan · {t.domain}</b>
            <span className="muted">{t.connections ?? 0} ta ulanish · {(t.hosts || []).length} ta manzil</span></span>
          <StateChip state={t.service === 'active' && t.status === 'healthy' ? 'running' : t.service === 'active' ? 'building' : 'stopped'}
            label={t.service === 'active' ? (t.status === 'healthy' ? 'Tunnel ishlayapti' : 'Tunnel ulanmoqda') : "Tunnel o'chiq"} />
        </div>
        {t.error && <div className="notice notice-warn">{t.error}</div>}
        <ZonesCard />
        <SitesEditor t={t} onSaved={tunnel.reload} />
      </>}
      <Card title="Loyihalar domenlari" icon={Globe}>
        {!apps.data ? <SkelRows n={2} /> : appRows.length === 0 ? <Empty title="Hali domenli loyiha yo'q"><span>Har bir sayt o'z manzilini avtomatik oladi: &lt;nom&gt;.{t?.domain || 'domen'}</span></Empty> : (
          <div className="scroll-x"><table className="tbl" style={{ minWidth: 520 }}>
            <thead><tr><th>Domen</th><th>Loyiha</th><th>SSL</th></tr></thead>
            <tbody>{appRows.map((r) => <tr key={r.name}><td><b>{r.name}</b></td><td className="muted">{r.project}</td><td><span className="chip chip-ok">Cloudflare</span></td></tr>)}</tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}
