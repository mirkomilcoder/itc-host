import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, Cloud, Code2, Copy, Crown, ExternalLink, Globe, KeyRound, LayoutDashboard, LogIn,
  Plus, Rocket, Save, Server, Trash2, Webhook, X, type LucideIcon,
} from 'lucide-react';
import { post, type App } from '../api';
import { useData } from '../data';
import { Card, Empty, ErrorBox, PageHead, SkelRows, StateChip } from '../ui';

type Page = 'panel' | 'admin' | 'developer';
interface SiteRow { host: string; page: Page }
interface Tunnel {
  configured: boolean; service?: string; status?: string; connections?: number; domain?: string;
  sites?: SiteRow[] | null; login_host?: string; hosts?: string[]; error?: string;
  apps_domain?: string; hooks_host?: string; root_app?: string | null; aliases?: Record<string, string[]>;
  zones?: string[]; target?: string;
}
interface Hosting { apps_domain: string; hooks_host: string; root_app: string | null; aliases: Record<string, string[]> }

const PAGES: Record<Page, { label: string; who: string; icon: LucideIcon; prefix: string }> = {
  panel: { label: 'Umumiy panel', who: "Super adminlar va dasturchilar — har kim faqat o'z menyusini ko'radi", icon: LayoutDashboard, prefix: 'panel' },
  admin: { label: 'Admin panel', who: "Faqat server egasi va super adminlar. Dasturchi bu domenga kira olmaydi", icon: Crown, prefix: 'admin' },
  developer: { label: 'Dasturchi portali', who: "Faqat dasturchilar. Super adminlar bu domendan kirmaydi", icon: Code2, prefix: 'dev' },
};
const LOGIN_PAGES: Page[] = ['panel', 'admin'];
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
      <code className="mono" style={{ padding: '6px 10px', background: '#0F0C1F', borderRadius: 8, wordBreak: 'break-all' }}>{text}</code>
      <button className="btn btn-sm" onClick={() => { navigator.clipboard?.writeText(text); setOk(true); setTimeout(() => setOk(false), 1500); }}>
        {ok ? <CheckCircle2 size={15} /> : <Copy size={15} />}{ok ? 'Nusxalandi' : 'Nusxalash'}
      </button>
    </span>
  );
}

function Msg({ msg }: { msg: { ok: boolean; text: string } | null }) {
  return msg ? <div className={`notice ${msg.ok ? 'notice-ok' : 'notice-bad'}`} role="status" style={{ marginTop: 12 }}>{msg.text}</div> : null;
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
        <li>dash.cloudflare.com → <b>Manage Account → Account API Tokens → Create</b>. Ruxsatlar: <span className="mono">Account · Cloudflare Tunnel · Edit</span>, <span className="mono">Zone · DNS · Edit</span>, <span className="mono">Zone · Zone · Read</span> (barcha domenlar uchun).</li>
        <li>Asosiy domen va tokenni kiriting — tunnel va DNS o'zi yaratiladi, routerda port ochilmaydi. Panel, admin va loyiha domenlarini keyin shu sahifada tanlaysiz.</li>
      </ol>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14, marginTop: 12 }}>
        <div className="field"><label htmlFor="cf-domain">Asosiy domen</label>
          <input id="cf-domain" className="input" placeholder="milano-kafe.uz" value={domain} onChange={(e) => setDomain(e.target.value)} /></div>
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
          <div key={text} className="row-line" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 20px', borderTop: '1px solid #1D1835' }}>
            {ok ? <CheckCircle2 size={19} color="var(--ok)" /> : <AlertTriangle size={19} color="var(--warn)" />}
            <span className="grow">{text}</span>
            {!ok && <button className="btn btn-sm" onClick={() => onTab(tab)}>Sozlash</button>}
          </div>
        ))}
      </Card>
      <div className="notice notice-warn" style={{ flexDirection: 'column', gap: 6 }}>
        <b>Rollar qanday ajratiladi</b>
        <span>Super admin va dasturchi <b>bitta ilovadan</b> foydalanadi, lekin har biri faqat o'z huquqidagi bo'limlarni ko'radi. Xohlasangiz bitta <b>Umumiy panel</b> domeni (masalan <span className="mono">panel.{t.domain}</span>) qo'ying, yoki ularni ajrating: <span className="mono">admin.{t.domain}</span> — faqat super adminlar, <span className="mono">dev.{t.domain}</span> — faqat dasturchilar. Terminal, fayllar va server loglari xavfsizlik uchun internetdan emas, faqat Tailscale orqali ochiladi.</span>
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
    const host = zone ? `${PAGES[page].prefix}.${zone}` : '';
    setRows([...rows, { host: clean.some((r) => r.host === host) ? '' : host, page }]);
    if (!loginHost && LOGIN_PAGES.includes(page) && host) setLogin(host);
  }
  async function save() {
    setBusy(true); setMsg(null);
    try { await post('/api/v1/tunnel/sites', { sites: clean, login_host: loginHost }); setMsg({ ok: true, text: 'Saqlandi — DNS va tunnel yangilandi (1–2 daqiqada ishlaydi)' }); onSaved(); }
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
          {zones.flatMap((z) => (Object.keys(PAGES) as Page[]).map((p) => <option key={p + z} value={`${PAGES[p].prefix}.${z}`} />))}
        </datalist>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 14 }}>
          {(Object.keys(PAGES) as Page[]).map((p) => <button key={p} className="btn" onClick={() => add(p)}><Plus size={18} />{PAGES[p].label}</button>)}
          <span className="grow" />
          <button className="btn btn-primary" disabled={busy || bad || !dirty} onClick={save}><Save size={18} />{busy ? 'Saqlanmoqda…' : 'Saqlash'}</button>
        </div>
        {rows.length > 0 && !loginHost && <div className="hint" style={{ marginTop: 8, color: 'var(--warn-text)' }}>Kirish domenini tanlang (umumiy yoki admin panel) — aks holda internetdan login ishlamaydi.</div>}
        <Msg msg={msg} />
      </Card>
      <div className="notice notice-warn" style={{ flexDirection: 'column', gap: 8 }}>
        <b>GitHub login uchun muhim</b>
        <span>Barcha domenlar bitta GitHub OAuth App bilan ishlaydi: login <b>kirish domenida</b> bo'ladi va boshqa domenlarga xavfsiz uzatiladi. GitHub → Settings → Developer settings → OAuth Apps → ITC-HOST'da <b>Authorization callback URL</b>ni shunga o'zgartiring:</span>
        {loginHost ? <Copyable text={callback} /> : <code className="mono">{callback}</code>}
        <span className="muted" style={{ color: '#E8D6B0' }}>Kirish domeni tanlanmasa, login Tailscale manzilida qoladi (internetdan kirib bo'lmaydi).</span>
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

const TABS: [string, string][] = [['overview', 'Umumiy'], ['panel', 'Panel domenlari'], ['hosting', 'Loyihalar hostingi'], ['projects', 'Loyiha domenlari']];

export default function Domains() {
  const tunnel = useData<Tunnel>('/api/v1/tunnel', undefined, 30000);
  const apps = useData<{ apps: App[]; domain: string }>('/api/v1/apps', undefined, 30000);
  const [tab, setTab] = useState(() => new URLSearchParams(location.search).get('tab') || 'overview');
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
        </div>
        {t.error && <div className="notice notice-warn">{t.error}</div>}
        <div className="tabs" role="tablist">
          {TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => go(k)}>{l}</button>)}
        </div>
        {tab === 'overview' && <Overview t={t} onTab={go} />}
        {tab === 'panel' && <SitesEditor t={t} onSaved={reload} />}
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
