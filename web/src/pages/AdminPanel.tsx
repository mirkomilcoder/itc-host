import { KeyRound, Lock, Network, ShieldCheck } from 'lucide-react';
import type { App, AuditRow, Developer, Status } from '../api';
import { useCan, useSession } from '../App';
import { ago, bytes, clock, useData } from '../data';
import { Empty, ErrorBox, navigate, SkelRows } from '../ui';
import { DpHead, Meter, Pill } from './DevPanel';
import Team from './Team';

const ACTION: Record<string, string> = {
  login: 'panelga kirdi', 'api.deploy': 'deploy qildi', 'api.apps': 'servis yaratdi', 'api.rollback': 'orqaga qaytardi', 'api.control': 'servisni boshqardi',
  'api.env': "o'zgaruvchilarni o'zgartirdi", 'dev.add': "dasturchi qo'shdi", 'dev.update': 'dasturchini sozladi', 'project.share': 'ruxsat berdi', 'project.create': 'loyiha yaratdi',
};

// browsers often lack Uzbek month names ("M12"), so they are spelled out here
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];

/** "Boshqaruv": the whole platform at a glance — health, numbers, what needs attention, who did what. */
export function AdminOverview() {
  const can = useCan();
  const st = useData<Status>(can('monitoring') ? '/api/v1/status' : null, undefined, 15000);
  const apps = useData<{ apps: App[] }>(can('projects') ? '/api/v1/apps' : null, undefined, 30000);
  const devs = useData<{ developers: Developer[] }>(can('developers') ? '/api/admin/users' : null, undefined, 60000);
  const audit = useData<{ audit: AuditRow[] }>(can('audit') ? '/api/admin/audit' : null, { n: 6 }, 30000);
  const s = st.data; const m = s?.metrics;
  const list = apps.data?.apps ?? [];
  const running = list.filter((a) => a.stats).length;
  const failed = list.filter((a) => !a.stats && a.last_deploy?.state === 'failed');
  const warns = s?.checks.filter((c) => c.severity === 'warn' || c.severity === 'crit') ?? [];
  const devList = devs.data?.developers ?? [];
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
    ...devList.filter((d) => d.disabled).map((d) => ['off', `@${d.login} bloklangan`, "Kira olmaydi, servislari ishlayveradi", '/admin/developers'] as [string, string, string, string]),
  ];
  return (
    <>
      <DpHead title="Boshqaruv" sub={`Platforma holati bir qarashda · bugun, ${today}`}>
        {can('developers') && <button className="btn" onClick={() => navigate('/admin/developers')}>Dasturchi qo'shish</button>}
        {can('projects') && <button className="btn btn-primary" onClick={() => navigate('/new')}>Yangi loyiha</button>}
      </DpHead>
      {st.error && <ErrorBox error={st.error} onRetry={st.reload} />}
      {s && (
        <div className={`dp-card dp-banner ${warns.length ? 'warn' : 'ok'}`}>
          <Pill tone={warns.some((c) => c.severity === 'crit') ? 'bad' : warns.length ? 'warn' : 'ok'}>{warns.length ? `${warns.length} ta ogohlantirish` : 'Hamma tizimlar ishlayapti'}</Pill>
          <span className="grow">{warns.length ? warns.map((c) => c.title).join(' · ') : `${s.hostname}: gateway, tunnel, Tailscale va Docker joyida. Sog'lik bahosi ${s.score}/100.`}</span>
          <button className="dp-link" onClick={() => navigate('/admin/monitoring')}>Monitoring →</button>
        </div>
      )}
      <div className="dp-card dp-kpis">
        <div><span>Dasturchilar</span><b>{devs.data ? devList.length : '—'}</b><small>{devs.data ? `${devList.filter((d) => d.online).length} hozir onlayn` : ''}</small></div>
        <div><span>Servislar</span><b>{apps.data ? list.length : '—'}</b><small>{apps.data ? `${list.filter((a) => a.url).length} sayt · ${list.filter((a) => !a.url).length} ishchi` : ''}</small></div>
        <div><span>Ishlayotgan</span><b>{apps.data ? `${running} / ${list.length}` : '—'}</b><small style={{ color: failed.length ? 'var(--bad-text)' : undefined }}>{apps.data ? (failed.length ? `${failed.length} xato` : 'xato yo\'q') : ''}</small></div>
        <div><span>CPU · RAM</span><b>{m ? `${m.cpu?.toFixed(0) ?? '—'}% · ${m.mem?.toFixed(0) ?? '—'}%` : '—'}</b><small>{m ? `${m.cores} yadro · ${bytes(m.mem_total)}` : ''}</small></div>
        <div><span>Disk</span><b>{m?.disk != null ? `${m.disk.toFixed(0)}%` : '—'}</b><small>{s ? s.hostname : ''}</small></div>
      </div>
      <div className="dp-split">
        <section className="dp-card dp-table" aria-label="E'tibor talab qiladi">
          <div className="dp-card-h">E'tibor talab qiladi</div>
          {!s && !apps.data ? <SkelRows n={3} /> : attention.length === 0 ? <Empty icon={ShieldCheck} title="Hammasi joyida"><span>Xato deploy, ogohlantirish yoki bloklangan foydalanuvchi yo'q.</span></Empty>
            : attention.slice(0, 6).map(([tone, title, detail, to], i) => (
              <button key={i} className="dp-ev" onClick={() => navigate(to)}>
                <span className={`dp-dot ${tone}`} />
                <span className="grow" style={{ minWidth: 0 }}><span className="truncate" style={{ display: 'block' }}>{title}</span>{detail && <small className="truncate">{detail}</small>}</span>
                <span className="dp-link">Ko'rish</span>
              </button>
            ))}
        </section>
        <section className="dp-card dp-pad" aria-label="Eng ko'p RAM ajratganlar">
          <b>Eng ko'p RAM ajratganlar</b>
          {!apps.data ? <SkelRows n={3} h={24} /> : top.length === 0 ? <span className="dim">Servis yo'q</span> : top.map(([who, mb]) => (
            <div key={who} className="dp-meter-row">
              <div className="dp-between"><span>@{who}</span><span className="mono dim">{mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb} MB`}</span></div>
              <Meter pct={(mb / topMax) * 100} tone="plain" />
            </div>
          ))}
        </section>
      </div>
      {can('audit') && (
        <section className="dp-card dp-table" aria-label="So'nggi faoliyat">
          <div className="dp-card-h dp-between"><span>So'nggi faoliyat</span><button className="dp-link" onClick={() => navigate('/admin/audit')}>Jurnal</button></div>
          {!audit.data ? <SkelRows n={3} /> : (audit.data.audit ?? []).length === 0 ? <Empty title="Yozuv yo'q" /> : audit.data.audit.slice(0, 6).map((r) => (
            <div key={r.id} className="dp-ev static">
              <span className="mono dim" style={{ width: 70, flex: 'none' }}>{clock(r.ts).slice(0, 5)}</span>
              <span className="grow truncate"><b>@{r.login || '?'}</b> <span className="dim">{ACTION[r.action] ?? r.action}</span> {r.target.replace(/^apps\//, '').replace(/\/[a-z]+$/, '')}</span>
              <span className="dim" style={{ fontSize: 12 }}>{ago(r.ts)}</span>
            </div>
          ))}
        </section>
      )}
    </>
  );
}

/** "Xavfsizlik": how the panel is protected, plus who is signed in right now. */
export function AdminSecurity() {
  const { user } = useSession();
  const st = useData<Status>('/api/v1/status', undefined, 30000);
  const s = st.data;
  const pub = !!user.site?.public;
  const rows: [typeof Lock, string, string, boolean][] = [
    [KeyRound, 'Kirish faqat GitHub orqali', "Parol yo'q — faqat ro'yxatdagi GitHub hisoblari kira oladi. Sessiya cookie: __Host-, HttpOnly, SameSite=Strict.", true],
    [Lock, 'CSRF va Origin tekshiruvi', "Har bir o'zgartiruvchi so'rov sessiya tokeni va panel manzili bilan tekshiriladi.", true],
    [Network, 'Tailscale', s?.tailscale_ip ? `Ulangan · ${s.tailscale_ip}. Terminal, fayllar va server loglari faqat shu tarmoqdan ochiladi.` : "Holat noma'lum", !!s?.tailscale_ip],
    [ShieldCheck, 'Ochiq domen cheklovlari', pub ? "Siz hozir ochiq domendasiz: terminal, fayllar va server loglari bu yerda yopiq." : "Siz hozir Tailscale orqali kirgansiz — hamma bo'lim ochiq.", true],
  ];
  return (
    <>
      <DpHead title="Xavfsizlik" sub="Panel qanday himoyalangan va hozir kim kirgan." />
      <div className="dp-grid2">
        {rows.map(([Icon, t, d, ok]) => (
          <div key={t} className="dp-card dp-sec">
            <span className="dp-tile"><Icon size={18} strokeWidth={1.8} /></span>
            <span className="grow"><b>{t}</b><small>{d}</small></span>
            <Pill tone={ok ? 'ok' : 'warn'}>{ok ? 'Yoqilgan' : 'Tekshiring'}</Pill>
          </div>
        ))}
      </div>
      <Team />
    </>
  );
}
