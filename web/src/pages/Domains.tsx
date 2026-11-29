import { useEffect, useState } from 'react';
import { Cloud, Copy, Globe, KeyRound, Plus, Save, Trash2 } from 'lucide-react';
import { post, type App } from '../api';
import { useData } from '../data';
import { Card, Empty, ErrorBox, PageHead, SkelRows, StateChip } from '../ui';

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
        <li>dash.cloudflare.com → <b>Manage Account → Account API Tokens → Create</b>. Ruxsatlar: <span className="mono">Account · Cloudflare Tunnel · Edit</span>, <span className="mono">Zone · DNS · Edit</span>, <span className="mono">Zone · Zone · Read</span> (barcha domenlar uchun).</li>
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
        <button className="btn" onClick={() => setRows([...rows, { host: '', page: rows.some((x) => x.page === 'panel') ? 'developer' : 'panel' }])}><Plus size={18} />Domen qo'shish</button>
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
