import { useState, type ReactNode } from 'react';
import {
  Activity, AlertTriangle, BellRing, Bot, Cloud, CloudOff, Cpu, Database, FolderKanban, Globe, HardDrive, KeyRound, Lock, LogOut, MemoryStick,
  MonitorSmartphone, Network, Plus, ScrollText, Server, ShieldAlert, ShieldCheck, UserCog, UserX, Users, type LucideIcon,
} from 'lucide-react';
import { post, type App, type AuditRow, type Database as Db, type Developer, type Status } from '../api';
import { useCan, useSession } from '../App';
import { ago, bytes, clock, memory, useData } from '../data';
import { memText } from '../plans';
import { Empty, ErrorBox, MemBar, navigate, SkelRows } from '../ui';
import { DpHead, Meter, Pill } from './DevPanel';
import Team from './Team';

const ACTION: Record<string, string> = {
  login: 'panelga kirdi', 'login.mcp': 'MCP bilan kirdi', 'login.denied': 'kira olmadi (ruxsat yo\'q)', 'api.deploy': 'deploy qildi', 'api.apps': 'servis yaratdi', 'api.rollback': 'orqaga qaytardi',
  'api.control': 'servisni boshqardi', 'api.env': "o'zgaruvchilarni o'zgartirdi", 'dev.add': "dasturchi qo'shdi", 'dev.update': 'dasturchini sozladi',
  'project.share': 'ruxsat berdi', 'project.create': 'loyiha yaratdi', 'db.create': 'baza yaratdi', 'db.credentials': "baza parolini ko'rdi",
  'db.delete': "bazani o'chirdi", 'security.session_end': 'sessiyani tugatdi', 'security.end_all': 'hamma sessiyalarni tugatdi',
};

// browsers often lack Uzbek month names ("M12"), so they are spelled out here
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];

interface Security {
  denied: AuditRow[]; denied_24h: number; failed_24h: number; failed_ips: number; sessions: number; session_ips: number;
  supers: number; admins: number; no_telegram: string[]; bot: boolean;
}
interface SessionRow { sid: string; gh_id: number; login: string; created: number; last_seen: number; ip: string; ua: string; current: boolean; protected?: boolean }

const greet = () => { const h = new Date().getHours(); return h < 5 ? 'Xayrli tun' : h < 12 ? 'Xayrli tong' : h < 18 ? 'Xayrli kun' : 'Xayrli kech'; };
const uptime = (s: number) => { const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600); return d ? `${d} kun ${h} soat` : `${h} soat ${Math.floor((s % 3600) / 60)} daqiqa`; };
const pctTone = (p: number | null | undefined) => (p == null ? undefined : p >= 90 ? 'bad' : p >= 75 ? 'warn' : undefined);

/** A device in a few words, from the browser's User-Agent. */
export function device(ua: string): string {
  const tg = ua.startsWith('Telegram Mini App') ? 'Telegram · ' : '';
  const os = /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return tg + ([br, os].filter(Boolean).join(' · ') || 'Noma\'lum qurilma');
}

/** Health or security score as a ring: green from 85, amber from 60. */
function ScoreRing({ score, label, size = 112 }: { score: number | null; label: string; size?: number }) {
  const r = 44, c = 2 * Math.PI * r, v = Math.max(0, Math.min(100, score ?? 0));
  const tone = score == null ? 'var(--line-2)' : v >= 85 ? 'var(--ok, #22c55e)' : v >= 60 ? 'var(--warn, #f59e0b)' : 'var(--bad, #ef4444)';
  return (
    <div className="ad-ring" style={{ width: size, height: size }} role="img" aria-label={`${label}: ${score ?? '—'} / 100`}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--bar)" strokeWidth="8" />
        <circle cx="50" cy="50" r={r} fill="none" stroke={tone} strokeWidth="8" strokeLinecap="round"
          strokeDasharray={`${(v / 100) * c} ${c}`} transform="rotate(-90 50 50)" className="ad-ring-arc" />
      </svg>
      <div><b>{score ?? '—'}</b><small>{label}</small></div>
    </div>
  );
}

function Kpi({ icon: Icon, label, value, sub, sub2, pct, bar, to }: { icon: LucideIcon; label: string; value: string; sub?: string; sub2?: string; pct?: number | null; bar?: ReactNode; to?: string }) {
  const body = (
    <>
      <div className="ad-kpi-top"><span className="ad-kpi-ico"><Icon size={17} strokeWidth={1.8} /></span><span>{label}</span></div>
      <b>{value}</b>
      {bar ?? (pct != null ? <Meter pct={pct} tone={pctTone(pct)} /> : null)}
      {sub && <small>{sub}</small>}
      {sub2 && <small>{sub2}</small>}
    </>
  );
  return to ? <button className="dp-card ad-kpi" onClick={() => navigate(to)}>{body}</button> : <div className="dp-card ad-kpi">{body}</div>;
}

/** "Boshqaruv": the whole platform at a glance — health, numbers, what needs attention, security, who did what. */
export function AdminOverview() {
  const can = useCan();
  const me = useSession().user;
  const st = useData<Status>(can('monitoring') ? '/api/v1/status' : null, undefined, 15000);
  const apps = useData<{ apps: App[] }>(can('projects') ? '/api/v1/apps' : null, undefined, 30000);
  const dbs = useData<{ databases: Db[] }>(can('projects') ? '/api/me/databases' : null, undefined, 60000);
  const devs = useData<{ developers: Developer[] }>(can('developers') ? '/api/admin/users' : null, undefined, 60000);
  const audit = useData<{ audit: AuditRow[] }>(can('audit') ? '/api/admin/audit' : null, { n: 8 }, 30000);
  const sec = useData<Security>(can('sessions') ? '/api/admin/security' : null, undefined, 60000);
  const s = st.data; const m = s?.metrics;
  const mem = memory(m);
  const list = apps.data?.apps ?? [];
  const running = list.filter((a) => a.stats).length;
  const failed = list.filter((a) => !a.stats && a.last_deploy?.state === 'failed');
  const warns = s?.checks.filter((c) => c.severity === 'warn' || c.severity === 'crit') ?? [];
  const devList = devs.data?.developers ?? [];
  const online = devList.filter((d) => d.online);
  const dbList = dbs.data?.databases ?? [];
  const now = new Date();
  const today = `${now.getDate()}-${MONTHS[now.getMonth()]}`;
  // who reserves the most memory: services grouped by their owner
  const byOwner = new Map<string, number>();
  list.forEach((a) => { const k = a.owner?.login || a.created_by || '?'; byOwner.set(k, (byOwner.get(k) ?? 0) + a.mem_mb); });
  const top = [...byOwner.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const topMax = Math.max(1, ...top.map(([, v]) => v));
  const attention: [string, string, string, string][] = [
    ...failed.map((a) => ['bad', `${a.name} — oxirgi deploy xato`, a.last_deploy?.error || a.last_deploy?.step || '', `/projects/${a.name}/deployments`] as [string, string, string, string]),
    ...warns.map((c) => [c.severity === 'crit' ? 'bad' : 'warn', c.title, c.detail, '/admin/monitoring'] as [string, string, string, string]),
    ...(sec.data?.denied_24h ? [['warn', `${sec.data.denied_24h} ta rad etilgan kirish (24 soat)`, "Ro'yxatda yo'q GitHub hisoblari kirishga urindi", '/admin/security'] as [string, string, string, string]] : []),
    ...devList.filter((d) => d.disabled).map((d) => ['off', `@${d.login} bloklangan`, 'Kira olmaydi, servislari ishlayveradi', '/admin/developers'] as [string, string, string, string]),
  ];
  const quick: [LucideIcon, string, string, boolean][] = [
    [Plus, 'Yangi loyiha', '/new', can('projects')],
    [UserCog, "Dasturchi qo'shish", '/admin/developers', can('developers')],
    [Database, 'Baza yaratish', '/new/db-postgres', can('projects')],
    [Globe, 'Domenlar', '/admin/domains', can('domains')],
    [Activity, 'Monitoring', '/admin/monitoring', can('monitoring')],
    [ShieldCheck, 'Xavfsizlik', '/admin/security', can('sessions')],
    [ScrollText, 'Jurnal', '/admin/audit', can('audit')],
    [BellRing, 'Bildirishnomalar', '/admin/notify', can('bot')],
  ];
  const first = (me.name || me.login).split(' ')[0];

  return (
    <>
      <section className="dp-card ad-hero">
        <div className="ad-hero-text">
          <span className="ad-eyebrow">Bugun, {today}</span>
          <h1>{greet()}, {first}</h1>
          <p>{s ? <><b className="mono">{s.hostname}</b> · {s.os} · {uptime(s.uptime)} dan beri ishlayapti</> : 'Platforma holati bir qarashda'}</p>
          <div className="ad-chips">
            {s ? (warns.length
              ? <Pill tone={warns.some((c) => c.severity === 'crit') ? 'bad' : 'warn'}>{warns.length} ta ogohlantirish</Pill>
              : <Pill tone="ok">Hamma tizimlar ishlayapti</Pill>) : null}
            {s && <Pill tone={s.tailscale_ip ? 'ok' : 'warn'}>Tailscale {s.tailscale_ip ? 'ulangan' : "yo'q"}</Pill>}
            {sec.data && <Pill tone="acc">{sec.data.sessions} ta faol sessiya</Pill>}
          </div>
        </div>
        {can('monitoring') && <ScoreRing score={s?.score ?? null} label="sog'lik" />}
      </section>
      {st.error && <ErrorBox error={st.error} onRetry={st.reload} />}

      <div className="ad-kpis">
        <Kpi icon={FolderKanban} label="Servislar" value={apps.data ? `${running} / ${list.length}` : '—'} to="/admin/projects"
          sub={apps.data ? (failed.length ? `${failed.length} tasida xato` : `${list.filter((a) => a.url).length} sayt · ${list.filter((a) => !a.url).length} ishchi`) : ''}
          pct={apps.data && list.length ? (running / list.length) * 100 : null} />
        <Kpi icon={Users} label="Dasturchilar" value={devs.data ? String(devList.length) : '—'} to="/admin/developers" sub={devs.data ? `${online.length} hozir onlayn` : ''} />
        <Kpi icon={Database} label="Bazalar" value={dbs.data ? String(dbList.length) : '—'} to="/admin/databases"
          sub={dbs.data ? `${dbList.filter((d) => d.state === 'running').length} ishlayapti` : ''} />
        <Kpi icon={Cpu} label="Protsessor" value={m?.cpu != null ? `${m.cpu.toFixed(0)}%` : '—'} pct={m?.cpu} sub={m ? `${m.cores} yadro${m.temp ? ` · ${m.temp.toFixed(0)}°C` : ''}` : ''} />
        <Kpi icon={MemoryStick} label={mem?.hasSwap ? 'Xotira (RAM + SWAP)' : 'Xotira'} value={mem ? `${mem.pct.toFixed(0)}%` : '—'}
          bar={mem ? <MemBar m={mem} /> : undefined}
          sub={mem ? `RAM ${bytes(mem.ram.used)} / ${bytes(mem.ram.total)}` : ''}
          sub2={mem ? (mem.hasSwap ? `SWAP ${bytes(mem.swap.used)} / ${bytes(mem.swap.total)}` : mem.swapKnown ? "SWAP o'chirilgan" : `SWAP ${bytes(mem.swap.used)}`) : ''} />
        <Kpi icon={HardDrive} label="Disk" value={m?.disk != null ? `${m.disk.toFixed(0)}%` : '—'} pct={m?.disk} sub={s ? s.hostname : ''} />
      </div>

      <nav className="ad-quick" aria-label="Tez amallar">
        {quick.filter(([, , , ok]) => ok).map(([Icon, label, to]) => (
          <button key={to} className="dp-card ad-q" onClick={() => navigate(to)}><span className="ad-kpi-ico"><Icon size={18} strokeWidth={1.8} /></span>{label}</button>
        ))}
      </nav>

      <div className="dp-split">
        <section className="dp-card dp-table" aria-label="E'tibor talab qiladi">
          <div className="dp-card-h">E'tibor talab qiladi</div>
          {!s && !apps.data ? <SkelRows n={3} /> : attention.length === 0 ? <Empty icon={ShieldCheck} title="Hammasi joyida"><span>Xato deploy, ogohlantirish, rad etilgan kirish yoki bloklangan foydalanuvchi yo'q.</span></Empty>
            : attention.slice(0, 6).map(([tone, title, detail, to], i) => (
              <button key={i} className="dp-ev" onClick={() => navigate(to)}>
                <span className={`dp-dot ${tone}`} />
                <span className="grow" style={{ minWidth: 0 }}><span className="truncate" style={{ display: 'block' }}>{title}</span>{detail && <small className="truncate">{detail}</small>}</span>
                <span className="dp-link">Ko'rish</span>
              </button>
            ))}
        </section>
        {sec.data ? (
          <section className="dp-card dp-pad ad-secmini" aria-label="Xavfsizlik">
            <div className="dp-between"><b>Xavfsizlik · 24 soat</b><button className="dp-link" onClick={() => navigate('/admin/security')}>Batafsil →</button></div>
            <div className="ad-secgrid">
              <div className={sec.data.denied_24h ? 'warn' : ''}><span>Rad etilgan kirish</span><b>{sec.data.denied_24h}</b></div>
              <div><span>Faol sessiya</span><b>{sec.data.sessions}</b><small>{sec.data.session_ips} ta IP</small></div>
              <div className={sec.data.failed_24h > 20 ? 'warn' : ''}><span>Rad etilgan amal</span><b>{sec.data.failed_24h}</b></div>
              <div className={sec.data.no_telegram.length ? 'warn' : ''}><span>Ogohlantirishsiz admin</span><b>{sec.data.no_telegram.length}</b></div>
            </div>
          </section>
        ) : (
          <section className="dp-card dp-pad" aria-label="Eng ko'p RAM ajratganlar"><RamTop top={top} topMax={topMax} loading={!apps.data} /></section>
        )}
      </div>

      <div className="dp-split">
        {sec.data && <section className="dp-card dp-pad" aria-label="Eng ko'p RAM ajratganlar"><RamTop top={top} topMax={topMax} loading={!apps.data} /></section>}
        {can('developers') && (
          <section className="dp-card dp-table" aria-label="Hozir onlayn">
            <div className="dp-card-h dp-between"><span>Hozir onlayn · {online.length}</span><button className="dp-link" onClick={() => navigate('/admin/developers')}>Dasturchilar</button></div>
            {!devs.data ? <SkelRows n={2} /> : online.length === 0 ? <div className="svp-card-empty">Hozir hech kim onlayn emas.</div> : online.slice(0, 6).map((d) => (
              <div key={d.gh_id} className="dp-member">
                <span className="dp-av">{d.avatar ? <img src={d.avatar} alt="" width={30} height={30} /> : d.login.slice(0, 1).toUpperCase()}</span>
                <span className="grow truncate"><b>@{d.login}</b> <span className="dim">{Object.keys(d.projects).length} loyiha</span></span>
                <span className="ad-online" aria-label="onlayn" />
              </div>
            ))}
          </section>
        )}
      </div>

      {can('audit') && (
        <section className="dp-card dp-table" aria-label="So'nggi faoliyat">
          <div className="dp-card-h dp-between"><span>So'nggi faoliyat</span><button className="dp-link" onClick={() => navigate('/admin/audit')}>Jurnal</button></div>
          {!audit.data ? <SkelRows n={3} /> : (audit.data.audit ?? []).length === 0 ? <Empty title="Yozuv yo'q" /> : audit.data.audit.slice(0, 8).map((r) => (
            <div key={r.id} className="dp-ev static">
              <span className={`dp-dot ${r.ok ? '' : 'bad'}`} />
              <span className="mono dim ad-time">{clock(r.ts).slice(0, 5)}</span>
              <span className="grow truncate"><b>@{r.login || '?'}</b> <span className="dim">{ACTION[r.action] ?? r.action}</span> {r.target.replace(/^apps\//, '').replace(/\/[a-z]+$/, '')}</span>
              <span className="dim ad-ago">{ago(r.ts)}</span>
            </div>
          ))}
        </section>
      )}
    </>
  );
}

function RamTop({ top, topMax, loading }: { top: [string, number][]; topMax: number; loading: boolean }) {
  return (
    <>
      <b>Eng ko'p RAM ajratganlar</b>
      {loading ? <SkelRows n={3} h={24} /> : top.length === 0 ? <span className="dim">Servis yo'q</span> : top.map(([who, mb]) => (
        <div key={who} className="dp-meter-row">
          <div className="dp-between"><span>@{who}</span><span className="mono dim">{memText(mb)}</span></div>
          <Meter pct={(mb / topMax) * 100} tone="plain" />
        </div>
      ))}
    </>
  );
}

type Item = { icon: LucideIcon; title: string; text: string; ok: boolean | null; fix?: [string, string] };

/** "Xavfsizlik": a score and a checklist of how the panel is protected, refused sign-ins, and every
 *  live session with a button to end it (or all of them at once, in an emergency). */
export function AdminSecurity() {
  const { user } = useSession();
  const can = useCan();
  const st = useData<Status>('/api/v1/status', undefined, 30000);
  const sec = useData<Security>('/api/admin/security', undefined, 30000);
  const sess = useData<{ sessions: SessionRow[]; can_end: boolean }>('/api/sessions', undefined, 20000);
  const tun = useData<{ configured: boolean; panel_access?: boolean }>(can('domains') ? '/api/v1/tunnel' : null, undefined, 120000);
  const watch = useData<{ enabled: boolean }>(can('bot') ? '/api/admin/bot/watch' : null, undefined, 120000);
  const outage = useData<{ enabled: boolean }>(can('domains') ? '/api/v1/tunnel/outage' : null, undefined, 120000);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<[boolean, string] | null>(null);
  const s = st.data, d = sec.data;
  const pub = !!user.site?.public;

  const items: Item[] = [
    { icon: KeyRound, title: 'Kirish faqat GitHub yoki ulangan Telegram orqali', text: "Parol yo'q. Faqat ro'yxatdagi GitHub hisoblari kiradi; Mini App faqat Telegram imzosi va ulangan akkaunt bilan ochiladi. Cookie: HttpOnly, Secure, SameSite=Strict.", ok: true },
    { icon: Lock, title: 'CSRF va Origin tekshiruvi', text: "Har bir o'zgartiruvchi so'rov sessiya tokeni va panel manzili bilan tekshiriladi. Sessiya bazada faqat xesh ko'rinishida saqlanadi.", ok: true },
    { icon: Network, title: 'Tailscale', text: s?.tailscale_ip ? `Ulangan · ${s.tailscale_ip}. Terminal, fayllar va server loglari faqat shu tarmoqdan ochiladi.` : "Tailscale ulanmagan yoki holati noma'lum.", ok: s ? !!s.tailscale_ip : null },
    { icon: ShieldCheck, title: 'Ochiq domen cheklovlari', text: pub ? 'Siz hozir ochiq domendasiz: terminal, fayllar va server loglari bu yerda yopiq.' : "Siz Tailscale orqali kirgansiz — hamma bo'lim ochiq.", ok: true },
    ...(tun.data?.configured ? [{ icon: Cloud, title: 'Cloudflare 2FA (Access)', text: tun.data.panel_access ? "Panelga kirishdan oldin Cloudflare e-pochta kodi so'raydi." : "O'chiq: panel faqat GitHub bilan himoyalangan. Qo'shimcha qatlam uchun yoqing.", ok: !!tun.data.panel_access, fix: ['/admin/system', 'Sozlash'] as [string, string] }] : []),
    ...(d ? [{ icon: BellRing, title: 'Kirish ogohlantirishlari (Telegram)', ok: d.bot && d.no_telegram.length === 0, fix: ['/profile', 'Telegramni ulash'] as [string, string],
      text: !d.bot ? "Bot ulanmagan — yangi kirishlar haqida hech kim xabar olmaydi." : d.no_telegram.length ? `Telegram ulamagan adminlar: ${d.no_telegram.map((l) => '@' + l).join(', ')}. Ularning akkauntiga kirilsa xabar kelmaydi.` : "Har bir admin o'z akkauntiga kirilganda Telegram'da xabar oladi." }] : []),
    ...(watch.data ? [{ icon: Bot, title: 'Uzilish ogohlantirishi', text: watch.data.enabled ? "Server javob bermay qolsa, 2 daqiqada Telegram'ga xabar keladi." : "O'chiq: server o'chsa, buni bilmay qolasiz.", ok: watch.data.enabled, fix: ['/admin/notify', 'Yoqish'] as [string, string] }] : []),
    ...(outage.data ? [{ icon: CloudOff, title: 'Uzilish sahifasi', text: outage.data.enabled ? "Server internetsiz qolsa, loyihalar «Vaqtinchalik server muammosi» sahifasini ko'rsatadi." : "O'chiq: tashrif buyuruvchilar Cloudflare'ning xato sahifasini ko'radi.", ok: outage.data.enabled, fix: ['/admin/notify', 'Yoqish'] as [string, string] }] : []),
    ...(d ? [{ icon: UserX, title: 'Rad etilgan kirishlar (24 soat)', text: d.denied_24h ? `${d.denied_24h} ta urinish: ro'yxatda yo'q GitHub hisoblari kirmoqchi bo'ldi. Pastdagi ro'yxatni ko'ring.` : "Begona hisoblardan kirish urinishi bo'lmadi.", ok: d.denied_24h === 0 }] : []),
    ...(d ? [{ icon: ShieldAlert, title: 'Super adminlar soni', text: `${d.supers} ta super admin (+ server egasi). Kamroq — xavfsizroq: har biri hamma narsani boshqara oladi.`, ok: d.supers <= 4, fix: ['/admin/admins', 'Adminlar'] as [string, string] }] : []),
  ];
  const known = items.filter((i) => i.ok !== null);
  const score = known.length ? Math.round((known.filter((i) => i.ok).length / known.length) * 100) : null;

  async function act(fn: () => Promise<unknown>, ok: string) {
    setBusy(true); setMsg(null);
    try { await fn(); setMsg([true, ok]); sess.reload(); sec.reload(); }
    catch (e) { const m = e instanceof Error ? e.message : String(e); setMsg([false, m === 'super' ? 'Bu amal faqat server egasi va super adminlarga ruxsat etilgan' : m === 'owner' ? "Server egasining sessiyasini faqat o'zi tugata oladi — egalar bir-birini boshqara olmaydi" : m]); }
    finally { setBusy(false); }
  }
  const endAll = () => {
    if (!confirm("Sizdan boshqa HAMMA foydalanuvchilar paneldan chiqariladi (adminlar ham). Ular qayta kirishlari kerak bo'ladi. Davom etilsinmi?")) return;
    act(async () => { const r = await post<{ ended: number }>('/api/sessions/end-all'); setMsg([true, `${r.ended} ta sessiya tugatildi`]); }, '');
  };

  return (
    <>
      <DpHead title="Xavfsizlik" sub="Panel qanday himoyalangan, kim kirmoqchi bo'ldi va hozir kim ichkarida." />
      <section className="dp-card ad-hero ad-sechero">
        <ScoreRing score={score} label="xavfsizlik" />
        <div className="ad-hero-text">
          <h2>{score == null ? 'Tekshirilmoqda…' : score >= 85 ? 'Yaxshi himoyalangan' : score >= 60 ? "Yaxshilash mumkin" : "E'tibor bering"}</h2>
          <p>{known.filter((i) => !i.ok).length ? `${known.filter((i) => !i.ok).length} ta tavsiya bor — pastdagi ro'yxatda «Sozlash» tugmasi bilan tuzating.` : "Barcha tekshiruvlar o'tdi."}</p>
          {sess.data?.can_end && <div className="dp-row-btns"><button className="btn btn-danger" disabled={busy} onClick={endAll}><LogOut size={16} />Hamma sessiyalarni tugatish</button></div>}
        </div>
      </section>
      {msg && <div className={`notice ${msg[0] ? 'notice-ok' : 'notice-bad'}`} role="status">{msg[1]}</div>}
      {(st.error || sec.error) && <ErrorBox error={st.error || sec.error || ''} onRetry={() => { st.reload(); sec.reload(); }} />}

      <div className="ad-checks">
        {items.map((i) => (
          <div key={i.title} className={`dp-card ad-check ${i.ok === null ? '' : i.ok ? 'ok' : 'warn'}`}>
            <span className="ad-kpi-ico"><i.icon size={18} strokeWidth={1.8} /></span>
            <span className="grow"><b>{i.title}</b><small>{i.text}</small>
              {!i.ok && i.fix && <button className="dp-link ad-fix" onClick={() => navigate(i.fix![0])}>{i.fix[1]} →</button>}</span>
            <Pill tone={i.ok === null ? 'off' : i.ok ? 'ok' : 'warn'}>{i.ok === null ? '…' : i.ok ? 'Yaxshi' : 'Tavsiya'}</Pill>
          </div>
        ))}
      </div>

      <section className="dp-card dp-table" aria-label="Faol sessiyalar">
        <div className="dp-card-h dp-between"><span>Faol sessiyalar · {sess.data?.sessions.length ?? '…'}</span><span className="dim" style={{ fontSize: 12.5 }}>Siz: @{user.login}</span></div>
        {!sess.data ? <SkelRows n={3} /> : sess.data.sessions.map((r) => (
          <div key={r.sid} className="ad-sess">
            <span className="ad-kpi-ico"><MonitorSmartphone size={17} strokeWidth={1.8} /></span>
            <span className="grow" style={{ minWidth: 0 }}>
              <b>@{r.login}</b>{r.current && <span className="chip chip-ok" style={{ marginLeft: 8 }}>Siz</span>}{r.protected && <span className="chip" style={{ marginLeft: 8 }}>Server egasi</span>}
              <small className="truncate">{device(r.ua)} · <span className="mono">{r.ip}</span> · kirgan {ago(r.created)} · faol {ago(r.last_seen)}</small>
            </span>
            {sess.data!.can_end && !r.current && !r.protected && (
              <button className="btn btn-sm" disabled={busy} onClick={() => { if (confirm(`@${r.login} ning shu sessiyasi tugatilsinmi? U qayta kirishi kerak bo'ladi.`)) act(() => post('/api/sessions/revoke', { sid: r.sid }), 'Sessiya tugatildi'); }}>Tugatish</button>
            )}
          </div>
        ))}
      </section>

      {d && (
        <section className="dp-card dp-table" aria-label="Rad etilgan kirishlar">
          <div className="dp-card-h">Rad etilgan kirishlar · 24 soat</div>
          {d.denied.length === 0 ? <Empty icon={ShieldCheck} title="Urinish yo'q"><span>Begona GitHub hisoblari kirishga urinmadi.</span></Empty> : d.denied.map((r) => (
            <div key={r.id} className="dp-ev static">
              <AlertTriangle size={15} className="ad-warn-ico" />
              <span className="mono dim ad-time">{clock(r.ts).slice(0, 5)}</span>
              <span className="grow truncate"><b>@{r.login || '?'}</b> <span className="dim">kira olmadi</span></span>
              <span className="mono dim">{r.ip}</span>
            </div>
          ))}
        </section>
      )}

      <Team sessions={false} />
      <p className="hint" style={{ margin: 0 }}><Server size={13} style={{ verticalAlign: -2 }} /> Sessiya 7 kun yoki uzoq harakatsizlikdan keyin o'zi tugaydi. Har bir kirish va xavfsizlik amali «Faoliyat jurnali»ga yoziladi.</p>
    </>
  );
}
