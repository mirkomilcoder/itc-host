import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, Check, CheckCircle2, Cloud, Code2, Copy, Crown, ExternalLink, Globe, KeyRound, LayoutDashboard, LogIn,
  Pencil, Plus, RefreshCw, Rocket, Save, Server, Trash2, Webhook, X, type LucideIcon,
} from 'lucide-react';
import { post, type App } from '../api';
import { ago, useData } from '../data';
import { Card, Empty, ErrorBox, Modal, PageHead, SkelRows, StateChip } from '../ui';

type Page = 'panel' | 'admin' | 'developer';
interface SiteRow { host: string; page: Page }
interface Tunnel {
  configured: boolean; service?: string; status?: string; connections?: number; domain?: string;
  sites?: SiteRow[] | null; login_host?: string; hosts?: string[]; error?: string;
  apps_domain?: string; hooks_host?: string; root_app?: string | null; aliases?: Record<string, string[]>;
  zones?: string[]; target?: string; token_at?: number | null;
}
interface Hosting { apps_domain: string; hooks_host: string; root_app: string | null; aliases: Record<string, string[]> }

const PAGES: Record<Page, { label: string; who: string; icon: LucideIcon; prefix: string }> = {
  panel: { label: 'Umumiy panel', who: "Super adminlar va dasturchilar — har kim faqat o'z menyusini ko'radi", icon: LayoutDashboard, prefix: '' },
  admin: { label: 'Admin panel', who: "Faqat server egasi va super adminlar. Dasturchi bu domenga kira olmaydi", icon: Crown, prefix: 'admin' },
  developer: { label: 'Dasturchi portali', who: "Faqat dasturchilar. Super adminlar bu domendan kirmaydi", icon: Code2, prefix: 'dev' },
};
const LOGIN_PAGES: Page[] = ['panel', 'admin'];
/** The suggested address for a page on a domain: the panel on the domain itself, the others on a subdomain. */
const pageHost = (p: Page, zone: string) => (PAGES[p].prefix ? `${PAGES[p].prefix}.${zone}` : zone);
const HOST_RE = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const cleanHost = (v: string) => v.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.$/, '');
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The account zone a host belongs to, and how many labels it adds on top (free Universal SSL covers one). */
function zoneOf(host: string, zones: string[] | undefined): { zone: string; depth: number } | null {
  const z = (zones || []).filter((x) => host === x || host.endsWith('.' + x)).sort((a, b) => b.length - a.length)[0];
  return z ? { zone: z, depth: host === z ? 0 : host.slice(0, -z.length - 1).split('.').length } : null;
}

/** null = fine; otherwise why this host will not work (or needs a paid certificate). */
function hostProblem(host: string, zones: string[] | undefined, extraDepth = 0): string | null {
  if (!HOST_RE.test(host)) return "Domen noto'g'ri yozilgan";
  if (!zones) return null; // zones unknown (Cloudflare not reachable): the server checks on save
  const z = zoneOf(host, zones);
  if (!z) return "Bu domen Cloudflare akkauntingizda yo'q — avval Cloudflare'ga qo'shing";
  if (z.depth + extraDepth > 1) return `Ikki darajali subdomen: bepul SSL faqat *.${z.zone} ni qoplaydi (Cloudflare'da Advanced Certificate kerak)`;
  return null;
}

function Copyable({ text }: { text: string }) {
  const [ok, setOk] = useState(false);
  return (
    <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
      <code className="mono" style={{ padding: '6px 10px', background: 'var(--inset)', borderRadius: 8, wordBreak: 'break-all' }}>{text}</code>
      <button className="btn btn-sm" onClick={() => { navigator.clipboard?.writeText(text); setOk(true); setTimeout(() => setOk(false), 1500); }}>
        {ok ? <CheckCircle2 size={15} /> : <Copy size={15} />}{ok ? 'Nusxalandi' : 'Nusxalash'}
      </button>
    </span>
  );
}

function Msg({ msg }: { msg: { ok: boolean; text: string } | null }) {
  return msg ? <div className={`notice ${msg.ok ? 'notice-ok' : 'notice-bad'}`} role="status" style={{ marginTop: 12 }}>{msg.text}</div> : null;
}

// ---------------------------------------------------------------- Cloudflare zones (add a domain)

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
          ? <div className="notice notice-ok">Domen faol. Endi uni «Panel domenlari», «Loyihalar hostingi» yoki «Loyiha domenlari»da ishlatishingiz mumkin.</div>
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
          <input id="zd-name" className="input" autoFocus placeholder="masalan: misol.uz" value={name} onChange={(e) => setName(e.target.value)} />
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

function ZonesCard({ onChanged }: { onChanged: () => void }) {
  const zones = useData<{ zones: Zone[]; main: string }>('/api/v1/tunnel/zones', undefined, 60000);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState('');
  async function check(id: string) {
    setBusy(id); setErr('');
    try { await post(`/api/v1/tunnel/zones/${id}/check`); zones.reload(); onChanged(); }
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
      {adding && <AddDomain onClose={() => setAdding(false)} onAdded={() => { zones.reload(); onChanged(); }} />}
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
    try { await post('/api/v1/tunnel/setup', { domain: cleanHost(domain), token: token.trim(), emails: [], sites: [] }); setToken(''); onDone(); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  }
  return (
    <Card title="Cloudflare'ni ulash" icon={Cloud} pad>
      <ol className="steps-list">
        <li>Domeningiz Cloudflare'da bo'lsin (NS serverlari Cloudflare'ga almashtirilgan). Bir nechta domen bo'lsa — hammasi bitta akkauntda.</li>
        <li>dash.cloudflare.com → <b>Manage Account → Account API Tokens → Create</b>. Ruxsatlar: <span className="mono">Account · Cloudflare Tunnel · Edit</span>, <span className="mono">Zone · DNS · Edit</span>, <span className="mono">Zone · Zone · Edit</span> (barcha domenlar uchun; Edit — paneldan yangi domen qo'shish uchun).</li>
        <li>Asosiy domen va tokenni kiriting — tunnel va DNS o'zi yaratiladi, routerda port ochilmaydi. Panel, admin va loyiha domenlarini keyin shu sahifada tanlaysiz.</li>
      </ol>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14, marginTop: 12 }}>
        <div className="field"><label htmlFor="cf-domain">Asosiy domen</label>
          <input id="cf-domain" className="input" placeholder="misol.uz" value={domain} onChange={(e) => setDomain(e.target.value)} /></div>
        <div className="field"><label htmlFor="cf-token">Cloudflare API token</label>
          <input id="cf-token" className="input mono" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} /></div>
      </div>
      {err && <div className="notice notice-bad" role="alert" style={{ marginTop: 12 }}>{err}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
        <button className="btn btn-primary" disabled={busy || !HOST_RE.test(cleanHost(domain)) || !token.trim()} onClick={go}><KeyRound size={18} />{busy ? 'Ulanmoqda… (1 daqiqagacha)' : 'Ulash'}</button>
      </div>
      <p className="hint" style={{ marginTop: 10 }}>Token faqat serverda root huquqi bilan saqlanadi, panelga qaytarilmaydi.</p>
    </Card>
  );
}

// ---------------------------------------------------------------- overview: who opens what, where

function MapTile({ icon: Icon, title, who, hosts, empty, tone = 'ok' }: { icon: LucideIcon; title: string; who: string; hosts: string[]; empty: string; tone?: 'ok' | 'warn' }) {
  return (
    <div className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span className="stat-icon" style={{ width: 42, height: 42, borderRadius: 12 }}><Icon size={21} /></span>
        <b style={{ fontSize: 16.5 }}>{title}</b>
      </div>
      <span className="muted" style={{ fontSize: 14 }}>{who}</span>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {hosts.length ? hosts.map((h) => <span key={h} className="chip chip-info mono" style={{ fontSize: 13 }}>{h}</span>)
          : <span className={`chip ${tone === 'warn' ? 'chip-warn' : 'chip-mute'}`}>{empty}</span>}
      </div>
    </div>
  );
}

function Overview({ t, onTab }: { t: Tunnel; onTab: (k: string) => void }) {
  const sites = t.sites || [];
  const on = (pages: Page[]) => sites.filter((s) => pages.includes(s.page)).map((s) => s.host);
  const apps = t.apps_domain || t.domain || '';
  const checks: [boolean, string, string][] = [
    [!!t.login_host, t.login_host ? `GitHub login domeni: ${t.login_host}` : 'GitHub login domeni tanlanmagan — internetdan kirib bo\'lmaydi', 'panel'],
    [on(['panel', 'admin']).length > 0, on(['panel', 'admin']).length ? 'Super adminlar internetdan kira oladi' : "Super adminlar uchun domen yo'q (faqat Tailscale)", 'panel'],
    [on(['panel', 'developer']).length > 0, on(['panel', 'developer']).length ? 'Dasturchilar internetdan kira oladi' : "Dasturchilar uchun domen yo'q", 'panel'],
    [!hostProblem(`x.${apps}`, t.zones), hostProblem(`x.${apps}`, t.zones) ? `Loyihalar: ${hostProblem(`x.${apps}`, t.zones)}` : `Loyihalar bepul SSL bilan ochiladi: <nom>.${apps}`, 'hosting'],
  ];
  return (
    <>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 16 }}>
        <MapTile icon={Crown} title="Super adminlar" who="Server egasi va super adminlar shu domenlardan kiradi (Tailscale doim ishlaydi)" hosts={on(['panel', 'admin'])} empty="Faqat Tailscale" tone="warn" />
        <MapTile icon={Code2} title="Dasturchilar" who="Dasturchilar faqat o'z loyihalarini ko'radi" hosts={on(['panel', 'developer'])} empty="Domen yo'q" tone="warn" />
        <MapTile icon={Rocket} title="Loyihalar (saytlar)" who="Har bir yangi sayt o'z manzilini avtomatik oladi" hosts={[`<nom>.${apps}`, ...(t.root_app ? [`${apps} → ${t.root_app}`] : [])]} empty="" />
        <MapTile icon={Webhook} title="GitHub webhook" who="Push bo'lganda avto-deploy shu manzilga keladi" hosts={t.hooks_host ? [t.hooks_host] : []} empty="—" />
      </div>
      <Card title="Tekshiruv" icon={CheckCircle2}>
        {checks.map(([ok, text, tab]) => (
          <div key={text} className="row-line" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 20px', borderTop: '1px solid var(--line)' }}>
            {ok ? <CheckCircle2 size={19} color="var(--ok)" /> : <AlertTriangle size={19} color="var(--warn)" />}
            <span className="grow">{text}</span>
            {!ok && <button className="btn btn-sm" onClick={() => onTab(tab)}>Sozlash</button>}
          </div>
        ))}
      </Card>
      <div className="notice notice-warn" style={{ flexDirection: 'column', gap: 6 }}>
        <b>Rollar qanday ajratiladi</b>
        <span>Super admin va dasturchi <b>bitta ilovadan</b> foydalanadi, lekin har biri faqat o'z huquqidagi bo'limlarni ko'radi. Xohlasangiz bitta <b>Umumiy panel</b> domeni (masalan <span className="mono">{t.domain}</span> ning o'zi) qo'ying, yoki ularni ajrating: <span className="mono">admin.{t.domain}</span> — faqat super adminlar, <span className="mono">dev.{t.domain}</span> — faqat dasturchilar. Terminal, fayllar va server loglari xavfsizlik uchun internetdan emas, faqat Tailscale orqali ochiladi.</span>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- panel domains

function SitesEditor({ t, onSaved }: { t: Tunnel; onSaved: () => void }) {
  const [rows, setRows] = useState<SiteRow[]>(t.sites || []);
  const [login, setLogin] = useState(t.login_host || '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { setRows(t.sites || []); setLogin(t.login_host || ''); }, [t.sites, t.login_host]);
  const clean = rows.map((r) => ({ ...r, host: cleanHost(r.host) }));
  const dup = new Set(clean.map((r) => r.host)).size !== clean.length;
  const bad = dup || clean.some((r) => !HOST_RE.test(r.host));
  const loginHosts = clean.filter((r) => LOGIN_PAGES.includes(r.page) && HOST_RE.test(r.host)).map((r) => r.host);
  const loginHost = loginHosts.includes(login) ? login : '';
  const zones = t.zones?.length ? t.zones : t.domain ? [t.domain] : [];
  const dirty = JSON.stringify(clean) !== JSON.stringify(t.sites || []) || loginHost !== (t.login_host || '');

  function add(page: Page, zone = zones[0] || '') {
    const host = zone ? pageHost(page, zone) : '';
    setRows([...rows, { host: clean.some((r) => r.host === host) ? '' : host, page }]);
    if (!loginHost && LOGIN_PAGES.includes(page) && host) setLogin(host);
  }
  async function save() {
    setBusy(true); setMsg(null);
    try {
      const r = await post<{ dns?: { skipped?: string[] } }>('/api/v1/tunnel/sites', { sites: clean, login_host: loginHost });
      const skipped = r.dns?.skipped || [];
      setMsg(skipped.length
        ? { ok: false, text: `Saqlandi, lekin Cloudflare'da bu nomlarda boshqa DNS yozuvi bor (masalan registratorning A yozuvi), shuning uchun ular hali ochilmaydi: ${skipped.join(', ')}. Cloudflare → DNS → Records'da shu nomdagi yozuvlarni o'chiring va bu yerda yana Saqlash bosing.` }
        : { ok: true, text: 'Saqlandi — DNS va tunnel yangilandi (1–2 daqiqada ishlaydi)' });
      onSaved();
    }
    catch (e) { setMsg({ ok: false, text: errText(e) }); } finally { setBusy(false); }
  }
  const callback = `https://${loginHost || '…'}/auth/github/callback`;

  return (
    <>
      <Card title="Panel domenlari" icon={LayoutDashboard} pad>
        <p className="muted" style={{ marginTop: 0 }}>Har bir domen ITC-HOST'ning qaysi qismini ochishini tanlang. Domen shu Cloudflare akkauntidagi istalgan zonada bo'lishi mumkin{zones.length > 1 ? <> ({zones.join(', ')})</> : null}.</p>
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, marginBottom: 6 }}>
          {(Object.keys(PAGES) as Page[]).map((p) => {
            const P = PAGES[p];
            return (
              <div key={p} style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 12, display: 'flex', gap: 10 }}>
                <P.icon size={20} style={{ flex: 'none', marginTop: 2, color: 'var(--accent-2)' }} />
                <span><b style={{ display: 'block' }}>{P.label}</b><span className="muted" style={{ fontSize: 13.5 }}>{P.who}</span></span>
              </div>
            );
          })}
        </div>
        {rows.length === 0 && <Empty icon={Globe} title="Hali domen qo'shilmagan">Pastdagi tugmalar bilan qo'shing — masalan bitta umumiy panel, yoki alohida admin va dasturchi domeni.</Empty>}
        {rows.map((r, i) => {
          const problem = clean[i].host ? hostProblem(clean[i].host, t.zones) : null;
          const isDup = clean[i].host && clean.findIndex((x) => x.host === clean[i].host) !== i;
          return (
            <div key={i} className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
                <input className="input" style={{ flex: '2 1 240px' }} aria-label="Domen" placeholder={`panel.${zones[0] || 'domen.uz'}`} value={r.host} list="cf-zone-hosts"
                  onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, host: e.target.value } : x)))} />
                <select className="input" style={{ flex: '1 1 200px' }} aria-label="Kim kiradi" value={r.page}
                  onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, page: e.target.value as Page } : x)))}>
                  {(Object.keys(PAGES) as Page[]).map((k) => <option key={k} value={k}>{PAGES[k].label}</option>)}
                </select>
                {LOGIN_PAGES.includes(r.page) ? (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }} title="GitHub login shu domenda bo'ladi">
                    <input type="radio" name="login-host" checked={!!clean[i].host && loginHost === clean[i].host} onChange={() => setLogin(clean[i].host)} />Kirish domeni
                  </label>
                ) : <span className="dim" style={{ fontSize: 13, whiteSpace: 'nowrap' }}>login kirish domeni orqali</span>}
                <button className="btn btn-danger" aria-label="O'chirish" onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 size={18} /></button>
              </div>
              {(problem || isDup) && <span className="hint" style={{ color: 'var(--warn-text)' }}><AlertTriangle size={14} style={{ verticalAlign: -2 }} /> {isDup ? 'Bu domen ikki marta yozilgan' : problem}</span>}
            </div>
          );
        })}
        <datalist id="cf-zone-hosts">
          {zones.flatMap((z) => (Object.keys(PAGES) as Page[]).map((p) => <option key={p + z} value={pageHost(p, z)} />))}
        </datalist>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 14 }}>
          {(Object.keys(PAGES) as Page[]).map((p) => <button key={p} className="btn" onClick={() => add(p)}><Plus size={18} />{PAGES[p].label}</button>)}
          <span className="grow" />
          <button className="btn btn-primary" disabled={busy || bad || (!dirty && msg?.ok !== false)} onClick={save}><Save size={18} />{busy ? 'Saqlanmoqda…' : 'Saqlash'}</button>
        </div>
        {rows.length > 0 && !loginHost && <div className="hint" style={{ marginTop: 8, color: 'var(--warn-text)' }}>Kirish domenini tanlang (umumiy yoki admin panel) — aks holda internetdan login ishlamaydi.</div>}
        <Msg msg={msg} />
      </Card>
      <div className="notice notice-warn" style={{ flexDirection: 'column', gap: 8 }}>
        <b>GitHub login uchun muhim</b>
        <span>Barcha domenlar bitta GitHub OAuth App bilan ishlaydi: login <b>kirish domenida</b> bo'ladi va boshqa domenlarga xavfsiz uzatiladi. GitHub → Settings → Developer settings → OAuth Apps → ITC-HOST'da <b>Authorization callback URL</b>ni shunga o'zgartiring:</span>
        {loginHost ? <Copyable text={callback} /> : <code className="mono">{callback}</code>}
        <span className="muted" style={{ color: 'var(--warn-text)' }}>Kirish domeni tanlanmasa, login Tailscale manzilida qoladi (internetdan kirib bo'lmaydi).</span>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- hosting: where projects live

function useHostingSave(t: Tunnel, onSaved: () => void) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const base: Hosting = { apps_domain: t.apps_domain || t.domain || '', hooks_host: t.hooks_host || '', root_app: t.root_app || null, aliases: t.aliases || {} };
  async function save(patch: Partial<Hosting>, ok: string) {
    setBusy(true); setMsg(null);
    try { await post('/api/v1/tunnel/hosting', { ...base, ...patch }); setMsg({ ok: true, text: ok }); onSaved(); return true; }
    catch (e) { setMsg({ ok: false, text: errText(e) }); return false; } finally { setBusy(false); }
  }
  return { busy, msg, save, base };
}

function HostingEditor({ t, apps, onSaved }: { t: Tunnel; apps: App[]; onSaved: () => void }) {
  const { busy, msg, save, base } = useHostingSave(t, onSaved);
  const zones = t.zones?.length ? t.zones : t.domain ? [t.domain] : [];
  // empty = the default hooks.<projects' domain>, which follows the domain when it changes
  const ownHooks = base.hooks_host === `hooks.${base.apps_domain}` ? '' : base.hooks_host;
  const [domain, setDomain] = useState(base.apps_domain);
  const [hooks, setHooks] = useState(ownHooks);
  const [root, setRoot] = useState(base.root_app || '');
  useEffect(() => { setDomain(base.apps_domain); setHooks(ownHooks); setRoot(base.root_app || ''); }, [base.apps_domain, ownHooks, base.root_app]);
  const d = cleanHost(domain);
  const custom = !zones.includes(d);
  const hk = cleanHost(hooks) || `hooks.${d}`;
  const sample = apps.find((a) => a.url)?.name || 'mening-saytim';
  const problem = HOST_RE.test(d) ? hostProblem(`${sample}.${d}`, t.zones) : "Domen noto'g'ri yozilgan";
  const hookProblem = hostProblem(hk, t.zones);
  const webApps = apps.filter((a) => a.current?.web);
  const dirty = d !== base.apps_domain || hk !== base.hooks_host || (root || null) !== base.root_app;
  const moving = d !== base.apps_domain && webApps.length > 0;

  return (
    <Card title="Loyihalar hostingi" icon={Rocket} pad>
      <p className="muted" style={{ marginTop: 0 }}>Dasturchi yoki admin loyiha yuklaganda u avtomatik <span className="mono">&lt;loyiha-nomi&gt;.{d || 'domen'}</span> manzilini oladi. SSL Cloudflare'dan, routerda port ochilmaydi.</p>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16 }}>
        <div className="field">
          <label htmlFor="apps-zone">Loyihalar domeni</label>
          <select id="apps-zone" className="input" value={custom ? '__custom' : d} onChange={(e) => setDomain(e.target.value === '__custom' ? `apps.${zones[0] || ''}` : e.target.value)}>
            {zones.map((z) => <option key={z} value={z}>{z}</option>)}
            <option value="__custom">Boshqa (subdomen)…</option>
          </select>
          {custom && <input className="input" aria-label="Loyihalar domeni" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder={`apps.${zones[0] || 'domen.uz'}`} />}
          <span className="hint">Namuna: <b className="mono">https://{sample}.{d || '…'}</b></span>
          {problem && <span className="hint" style={{ color: 'var(--warn-text)' }}><AlertTriangle size={14} style={{ verticalAlign: -2 }} /> {problem}</span>}
        </div>
        <div className="field">
          <label htmlFor="root-app">Asosiy domenda ochiladigan loyiha</label>
          <select id="root-app" className="input" value={root} onChange={(e) => setRoot(e.target.value)}>
            <option value="">— yo'q (bo'sh) —</option>
            {webApps.map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}
          </select>
          <span className="hint"><span className="mono">https://{d || '…'}</span> ochilganda {root ? <b>{root}</b> : "hech narsa ko'rinmaydi"} (masalan, kompaniya sayti yoki landing).</span>
        </div>
        <div className="field">
          <label htmlFor="hooks-host">GitHub webhook manzili</label>
          <input id="hooks-host" className="input" value={hooks} placeholder={`hooks.${d}`} onChange={(e) => setHooks(e.target.value)} />
          <span className="hint">Bo'sh qolsa <span className="mono">hooks.{d || '…'}</span>. Push → avto-deploy; faqat imzolangan GitHub so'rovlari qabul qilinadi.</span>
          {hookProblem && <span className="hint" style={{ color: 'var(--warn-text)' }}><AlertTriangle size={14} style={{ verticalAlign: -2 }} /> {hookProblem}</span>}
        </div>
      </div>
      {moving && <div className="notice notice-warn" style={{ marginTop: 14 }}><AlertTriangle size={18} style={{ flex: 'none', marginTop: 2 }} />
        <span>{webApps.length} ta ishlayotgan sayt yangi manzilga ko'chadi (qayta deploy shart emas): <span className="mono">{webApps[0].name}.{base.apps_domain}</span> → <span className="mono">{webApps[0].name}.{d}</span>. Eski manzillar ishlamay qoladi. Mavjud webhooklar GitHub'da yangilanishi kerak bo'lishi mumkin.</span></div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
        <button className="btn btn-primary" disabled={busy || !dirty || !HOST_RE.test(d) || !HOST_RE.test(hk)}
          onClick={() => save({ apps_domain: d, hooks_host: hk, root_app: root || null }, "Saqlandi — saytlar yangi manzilga o'tkazildi, DNS 1–2 daqiqada yangilanadi")}>
          <Save size={18} />{busy ? 'Saqlanmoqda…' : 'Saqlash'}
        </button>
      </div>
      <Msg msg={msg} />
    </Card>
  );
}

function AliasEditor({ app, t, onSaved }: { app: App; t: Tunnel; onSaved: () => void }) {
  const { busy, msg, save, base } = useHostingSave(t, onSaved);
  const saved = base.aliases[app.name] || [];
  const savedKey = JSON.stringify(saved);
  const [list, setList] = useState<string[]>(saved);
  const [draft, setDraft] = useState('');
  useEffect(() => setList(JSON.parse(savedKey) as string[]), [savedKey]);
  const h = cleanHost(draft);
  const problem = h ? hostProblem(h, t.zones) : null;
  const dirty = JSON.stringify(list) !== savedKey;
  const main = `${app.name}.${base.apps_domain}`;
  function add() { if (HOST_RE.test(h) && !list.includes(h) && h !== main) { setList([...list, h]); setDraft(''); } }
  return (
    <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        <b style={{ fontSize: 16 }}>{app.name}</b>
        {app.url ? <a className="chip chip-ok mono" href={app.url} target="_blank" rel="noreferrer" style={{ fontSize: 13 }}>{main}<ExternalLink size={13} /></a>
          : <span className="chip chip-mute">Sayt emas (ichki ishlaydi)</span>}
        {base.root_app === app.name && <span className="chip chip-info mono" style={{ fontSize: 13 }}>{base.apps_domain}</span>}
        {list.map((x) => (
          <span key={x} className="chip chip-info mono" style={{ fontSize: 13, paddingRight: 4 }}>{x}
            <button className="icon-btn" style={{ width: 24, height: 24, border: 0 }} aria-label={`${x} ni olib tashlash`} onClick={() => setList(list.filter((y) => y !== x))}><X size={14} /></button>
          </span>
        ))}
      </div>
      {app.url && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        <input className="input" style={{ flex: '1 1 240px' }} aria-label={`${app.name} uchun qo'shimcha domen`} placeholder={`www.${app.name}.uz yoki ${app.name}.${t.zones?.[1] || 'boshqa-domen.uz'}`}
          value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
        <button className="btn" disabled={!HOST_RE.test(h)} onClick={add}><Plus size={18} />Qo'shish</button>
        <button className="btn btn-primary" disabled={busy || !dirty} onClick={() => save({ aliases: { ...base.aliases, [app.name]: list } }, `${app.name}: domenlar saqlandi`)}><Save size={18} />{busy ? '…' : 'Saqlash'}</button>
      </div>}
      {problem && <span className="hint" style={{ color: 'var(--warn-text)' }}><AlertTriangle size={14} style={{ verticalAlign: -2 }} /> {problem}</span>}
      <Msg msg={msg} />
    </div>
  );
}

// ---------------------------------------------------------------- page

/** Every host the panel uses, so a domain move can be previewed before it happens. */
function allHosts(t: Tunnel): string[] {
  const hs = [...(t.sites || []).map((s) => s.host), t.login_host || '', t.apps_domain || '', t.hooks_host || '',
    ...Object.values(t.aliases || {}).flat()];
  return [...new Set(hs.filter(Boolean))];
}
const parentOf = (h: string) => h.split('.').slice(1).join('.');
const moveHost = (h: string, from: string, to: string) => (h === from ? to : h.endsWith('.' + from) ? h.slice(0, -from.length) + to : h);

/** New API token (rotated, expired, or another Cloudflare account); every domain setting is kept or moved. */
function EditTunnel({ t, onClose, onDone }: { t: Tunnel; onClose: () => void; onDone: () => void }) {
  const [token, setToken] = useState('');
  const [domain, setDomain] = useState(t.domain || '');
  const d = cleanHost(domain);
  const hosts = allHosts(t);
  // the old domain: where most of today's hosts live (other than the new main domain)
  const guess = useMemo(() => {
    const n = new Map<string, number>();
    for (const h of hosts) for (const b of [h, parentOf(h)]) if (b.includes('.') && b !== d) n.set(b, (n.get(b) || 0) + (hosts.filter((x) => x === b || x.endsWith('.' + b)).length));
    return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0]?.[0] || '';
  }, [hosts.join(","), d]);
  const offZones = !!t.zones && hosts.some((h) => !zoneOf(h, t.zones));
  const offered = !!guess && (d !== t.domain || offZones);
  const [move, setMove] = useState(true);
  const [from, setFrom] = useState('');
  const f = cleanHost(from || guess);
  const moving = offered && move && HOST_RE.test(f) && f !== d;
  const movedLogin = moving ? moveHost(t.login_host || '', f, d) : '';
  // by default the panel goes on the new main domain itself (itc-host.uz), not panel.itc-host.uz
  const [onApex, setOnApex] = useState(true);
  const newLogin = movedLogin ? (onApex ? d : movedLogin) : t.login_host || '';
  const loginMoves = !!newLogin && newLogin !== t.login_host;
  const plan = moving ? hosts.map((h) => [h, h === t.login_host ? newLogin : moveHost(h, f, d)]).filter(([a, b]) => a !== b) : [];
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<{ moved: boolean; login: string; skipped: string[] } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      const r = await post<{ account_changed?: boolean; login_host?: string; dns?: { skipped?: string[] } }>('/api/v1/tunnel/token',
        { token: token.trim(), domain: d, move_from: moving ? f : '', login_to: movedLogin ? newLogin : '' });
      setToken(''); setDone({ moved: !!r.account_changed, login: r.login_host || newLogin, skipped: r.dns?.skipped || [] }); onDone();
    } catch (x) {
      const m = errText(x);
      // the answer can be cut off when the panel itself is reached through the tunnel being switched
      setErr(loginMoves && /fetch|network|Gateway/i.test(m)
        ? `Javob kelmadi — ehtimol tunnel yangi domenga o'tdi. Bir daqiqadan so'ng https://${newLogin} ni oching.` : m);
    } finally { setBusy(false); }
  }

  const callback = (h: string) => `https://${h}/auth/github/callback`;
  if (done) {
    const moved = !!done.login && done.login !== t.login_host;
    return (
      <Modal title="Token almashtirildi" onClose={onClose} footer={<button className="btn btn-primary" onClick={onClose}>Yopish</button>}>
        <div className="notice notice-ok">Yangi token saqlandi. Tunnel bir necha soniyada qayta ulanadi, DNS 1–2 daqiqada yangilanadi.</div>
        {moved && <div className="notice notice-warn" style={{ flexDirection: 'column', gap: 8 }}>
          <b>Panel yangi manzilga ko'chdi</b>
          <span>GitHub → Settings → Developer settings → OAuth Apps → ITC-HOST'da <b>Authorization callback URL</b>ni shunga almashtiring, aks holda internetdan kirib bo'lmaydi:</span>
          <Copyable text={callback(done.login)} />
          <span>Keyin yangi manzilda qayta kiring: <a href={`https://${done.login}`} className="mono">https://{done.login}</a>. Eski manzil bir daqiqada ishlamay qoladi (Tailscale orqali kirish doim ishlaydi).</span>
        </div>}
        {done.skipped.length > 0 && <div className="notice notice-warn">Cloudflare'da bu nomlarda boshqa DNS yozuvi bor, shuning uchun ular o'zgartirilmadi: <b className="mono">{done.skipped.join(', ')}</b>. Cloudflare → DNS'da ularni o'chiring, bir daqiqadan so'ng ITC-HOST ularni o'zi yozadi (keyingi sinxronda yoki «Panel domenlari»da Saqlash bosilganda).</div>}
        {done.moved && <div className="notice notice-warn">Token boshqa Cloudflare akkauntiga tegishli. Uzilish ogohlantirishini Telegram bot sahifasida qayta yoqing; eski akkauntdagi tunnel va Workerni Cloudflare'da o'chirib qo'yishingiz mumkin.</div>}
      </Modal>
    );
  }
  return (
    <Modal title="Cloudflare ulanishini tahrirlash" onClose={onClose}>
      <form onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <p className="muted" style={{ margin: '-8px 0 0' }}>
          Token muddati tugagan, o'chirilgan yoki boshqa Cloudflare akkauntiga o'tmoqchi bo'lsangiz. Yangi token barcha tekshiruvlardan o'tmaguncha hech narsa o'zgarmaydi.
          {t.token_at ? <> Hozirgi token {ago(t.token_at)} saqlangan.</> : null}
        </p>
        <ol className="steps-list" style={{ fontSize: 14.5 }}>
          <li>dash.cloudflare.com → Profil → <b>API tokens → Create Token</b> (yoki Manage Account → Account API Tokens)</li>
          <li>Account policy: <span className="mono">Cloudflare Tunnel · Edit</span>; ixtiyoriy <span className="mono">Workers Scripts · Edit</span>, <span className="mono">Workers KV Storage · Edit</span></li>
          <li>Zone policy, <b>All zones</b>: <span className="mono">Zone · Edit</span>, <span className="mono">DNS · Edit</span></li>
        </ol>
        <div className="field">
          <label htmlFor="et-token">Yangi API token</label>
          <input id="et-token" className="input mono" type="password" autoComplete="off" autoFocus value={token} onChange={(e) => setToken(e.target.value)} />
          <span className="hint">Token faqat serverda root huquqi bilan saqlanadi va panelga qaytarilmaydi.</span>
        </div>
        <div className="field">
          <label htmlFor="et-domain">Asosiy domen</label>
          <input id="et-domain" className="input" value={domain} onChange={(e) => setDomain(e.target.value)} />
          <span className="hint">Yangi token ko'radigan domen. Boshqa domenga o'tsangiz, pastda hamma manzillarni unga ko'chirish mumkin; tunnel o'sha-o'sha qoladi.</span>
        </div>
        {offered && (
          <div className="ns-box">
            <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontWeight: 600 }}>
              <input type="checkbox" checked={move} onChange={(e) => setMove(e.target.checked)} />
              Barcha manzillarni yangi domenga ko'chirish
            </label>
            {move && <>
              <div className="field">
                <label htmlFor="et-from" style={{ fontSize: 14 }}>Eski domen</label>
                <input id="et-from" className="input" value={from || guess} onChange={(e) => setFrom(e.target.value)} />
              </div>
              {plan.length > 0 ? <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {plan.map(([a, b]) => <span key={a} className="mono" style={{ fontSize: 13.5 }}><span className="dim">{a}</span> → <b>{b}</b></span>)}
              </div> : <span className="hint">Bu domendagi manzil yo'q.</span>}
              {movedLogin && <div className="field">
                <span className="label" style={{ fontSize: 14, fontWeight: 600 }}>Panel manzili</span>
                <label className="radio-card"><input type="radio" name="et-login" checked={onApex} onChange={() => setOnApex(true)} />
                  <span><b className="mono">{d}</b> <span className="hint">— domenning o'zi (tavsiya)</span></span></label>
                {movedLogin !== d && <label className="radio-card"><input type="radio" name="et-login" checked={!onApex} onChange={() => setOnApex(false)} />
                  <span><b className="mono">{movedLogin}</b></span></label>}
              </div>}
              {loginMoves && <span className="hint" style={{ color: 'var(--warn-text)' }}>
                <AlertTriangle size={14} style={{ verticalAlign: -2 }} /> Kirish domeni <b>{newLogin}</b> bo'ladi. Saqlagach GitHub OAuth App'da callback URL'ni <span className="mono">{callback(newLogin)}</span> ga almashtirasiz va yangi manzilda qayta kirasiz.
              </span>}
            </>}
            {!move && <span className="hint" style={{ color: 'var(--warn-text)' }}>Ko'chirmasangiz, eski domendagi manzillar yangi token bilan ishlamaydi va saqlash rad etiladi.</span>}
          </div>
        )}
        {err && <div className="notice notice-bad" role="alert">{err}</div>}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between' }}>
          <button type="button" className="btn" onClick={onClose}>Bekor qilish</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !token.trim() || !HOST_RE.test(d)}><KeyRound size={16} />{busy ? 'Tekshirilmoqda… (1 daqiqagacha)' : moving ? "Saqlash va ko'chirish" : 'Saqlash'}</button>
        </div>
      </form>
    </Modal>
  );
}

const TABS: [string, string][] = [['overview', 'Umumiy'], ['panel', 'Panel domenlari'], ['hosting', 'Loyihalar hostingi'], ['projects', 'Loyiha domenlari'], ['zones', 'Cloudflare domenlari']];

export default function Domains() {
  const tunnel = useData<Tunnel>('/api/v1/tunnel', undefined, 30000);
  const apps = useData<{ apps: App[]; domain: string }>('/api/v1/apps', undefined, 30000);
  const [tab, setTab] = useState(() => new URLSearchParams(location.search).get('tab') || 'overview');
  const [editing, setEditing] = useState(false);
  const t = tunnel.data;
  const list = useMemo(() => apps.data?.apps || [], [apps.data]);
  const reload = () => { tunnel.reload(); apps.reload(); };
  const go = (k: string) => { setTab(k); history.replaceState(null, '', k === 'overview' ? location.pathname : `?tab=${k}`); };

  return (
    <>
      <PageHead icon={Globe} title="Domenlar" sub="Panel, admin, dasturchi va loyihalar qaysi domenda ochilishi — hammasi shu yerda" />
      {tunnel.error && <ErrorBox error={tunnel.error} onRetry={tunnel.reload} />}
      {!t ? <SkelRows n={3} h={60} /> : !t.configured ? <Connect onDone={tunnel.reload} /> : <>
        <div className="card card-pad" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14 }}>
          <span className="stat-icon"><Cloud size={26} /></span>
          <span className="grow"><b style={{ fontSize: 17, display: 'block' }}>Cloudflare ulangan · {t.domain}</b>
            <span className="muted">{t.connections ?? 0} ta ulanish · {(t.hosts || []).length} ta manzil{t.zones ? ` · akkauntda ${t.zones.length} ta domen` : ''}</span></span>
          <StateChip state={t.service === 'active' && t.status === 'healthy' ? 'running' : t.service === 'active' ? 'building' : 'stopped'}
            label={t.service === 'active' ? (t.status === 'healthy' ? 'Tunnel ishlayapti' : 'Tunnel ulanmoqda') : "Tunnel o'chiq"} />
          <button className="btn btn-sm" onClick={() => setEditing(true)}><Pencil size={15} />Tahrirlash</button>
        </div>
        {t.error && <div className="notice notice-warn" style={{ alignItems: 'center' }}><span className="grow">{t.error}</span>
          {/token|Token|1000|Authentication/.test(t.error) && <button className="btn btn-sm" onClick={() => setEditing(true)}><KeyRound size={15} />Tokenni almashtirish</button>}</div>}
        {editing && <EditTunnel t={t} onClose={() => setEditing(false)} onDone={reload} />}
        <div className="tabs" role="tablist">
          {TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => go(k)}>{l}</button>)}
        </div>
        {tab === 'overview' && <Overview t={t} onTab={go} />}
        {tab === 'panel' && <SitesEditor t={t} onSaved={reload} />}
        {tab === 'zones' && <ZonesCard onChanged={tunnel.reload} />}
        {tab === 'hosting' && (apps.data ? <HostingEditor t={t} apps={list} onSaved={reload} /> : <SkelRows n={3} />)}
        {tab === 'projects' && (
          <Card title="Loyiha domenlari" icon={Globe} pad>
            <p className="muted" style={{ marginTop: 0 }}>Har bir sayt o'z manzilidan tashqari istalgan boshqa domeningizda ham ochilishi mumkin (masalan <span className="mono">www.mijoz.uz</span>). Domen shu Cloudflare akkauntida bo'lsa, DNS o'zi yoziladi.</p>
            {!apps.data ? <SkelRows n={2} /> : list.length === 0 ? <Empty title="Hali loyiha yo'q">Loyiha yuklanganda shu yerda ko'rinadi.</Empty>
              : list.map((a) => <AliasEditor key={a.name} app={a} t={t} onSaved={reload} />)}
          </Card>
        )}
        {t.target && (tab === 'projects' || tab === 'panel') && (
          <div className="notice notice-ok" style={{ flexDirection: 'column', gap: 6 }}>
            <b><Server size={16} style={{ verticalAlign: -3 }} /> DNS qo'lda kerak bo'lsa</b>
            <span className="muted">Hamma yozuvlar avtomatik yaratiladi. Agar Cloudflare'da shu nomli eski yozuv bo'lsa, u tegilmaydi — uni o'chiring yoki shu manzilga CNAME (Proxied) qiling:</span>
            <Copyable text={t.target} />
          </div>
        )}
        {tab === 'overview' && t.login_host && <div className="hint" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><LogIn size={15} />GitHub login: <span className="mono">{t.login_host}</span></div>}
      </>}
    </>
  );
}
