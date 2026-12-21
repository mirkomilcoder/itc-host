/** Boshqaruv: the whole platform at a glance — health, numbers, what needs attention, who did what. */
import type { App, AuditRow, Database, Developer, Status } from '../../api';
import { bytes, memory, useData } from '../../data';
import { usePresence } from '../../presence';
import { useSession } from '../../session';
import { navigate } from '../../ui';
import { Av, Ic } from '../kit';
import { ago, fmtMb } from '../fmt';
import { useCan } from './AdminApp';
import { actionUz, Blank, Card, Err, Kpi, Meter, Pill, Ring, Skel, uptimeUz, type Tone } from './ui';

export interface Security { denied: AuditRow[]; denied_24h: number; failed_24h: number; failed_ips: number; sessions: number; session_ips: number; supers: number; admins: number; no_telegram: string[]; bot: boolean }
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const greet = () => { const h = new Date().getHours(); return h < 5 ? 'Xayrli tun' : h < 12 ? 'Xayrli tong' : h < 18 ? 'Xayrli kun' : 'Xayrli kech'; };

export default function Overview() {
  const can = useCan();
  const me = useSession().user;
  const pr = usePresence();
  const st = useData<Status>(can('monitoring') ? '/api/v1/status' : null, undefined, 15000);
  const apps = useData<{ apps: App[] }>(can('projects') ? '/api/v1/apps' : null, undefined, 30000);
  const dbs = useData<{ databases: Database[] }>(can('projects') ? '/api/me/databases' : null, undefined, 60000);
  const devs = useData<{ developers: Developer[] }>(can('developers') ? '/api/admin/users' : null, undefined, 60000);
  const audit = useData<{ audit: AuditRow[] }>(can('audit') ? '/api/admin/audit' : null, { n: 8 }, 30000);
  const sec = useData<Security>(can('sessions') ? '/api/admin/security' : null, undefined, 60000);
  const s = st.data, m = s?.metrics, mem = memory(m);
  const list = apps.data?.apps ?? [];
  const running = list.filter((a) => a.stats).length;
  const failed = list.filter((a) => !a.stats && a.last_deploy?.state === 'failed');
  const warns = s?.checks.filter((c) => c.severity === 'warn' || c.severity === 'crit') ?? [];
  const devList = devs.data?.developers ?? [];
  const online = devList.filter((d) => (pr.live ? pr.online.has(d.gh_id) : d.online));
  const dbList = dbs.data?.databases ?? [];
  const now = new Date();
  const byOwner = new Map<string, number>();
  list.forEach((a) => { const k = a.owner?.login || a.created_by || '?'; byOwner.set(k, (byOwner.get(k) ?? 0) + a.mem_mb); });
  const top = [...byOwner.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const topMax = Math.max(1, ...top.map(([, v]) => v));
  const attention: [Tone, string, string, string][] = [
    ...failed.map((a) => ['err', `${a.name} — oxirgi deploy xato`, a.last_deploy?.error || a.last_deploy?.step || '', `/projects/${a.name}`] as [Tone, string, string, string]),
    ...warns.map((c) => [c.severity === 'crit' ? 'err' : 'warn', c.title, c.detail, '/admin/monitoring'] as [Tone, string, string, string]),
    ...(sec.data?.denied_24h ? [['warn', `${sec.data.denied_24h} ta rad etilgan kirish (24 soat)`, "Ro'yxatda yo'q GitHub hisoblari kirishga urindi", '/admin/security'] as [Tone, string, string, string]] : []),
    ...devList.filter((d) => d.disabled).map((d) => ['', `@${d.login} bloklangan`, 'Kira olmaydi, servislari ishlayveradi', '/admin/developers'] as [Tone, string, string, string]),
  ];
  const quick: [string, string, string, boolean][] = [
    ['plus', 'Yangi servis', '/new', can('projects')], ['users', "Dasturchi qo'shish", '/admin/developers', can('developers')],
    ['globe', 'Domenlar', '/admin/domains', can('domains')], ['activity', 'Monitoring', '/admin/monitoring', can('monitoring')],
    ['lock', 'Xavfsizlik', '/admin/security', can('sessions')], ['term', 'Terminal', '/admin/terminal', can('terminal')],
  ];
  return (
    <div className="wrap">
      <section className="ahero">
        <div className="t">
          <span className="dim sm">Bugun, {now.getDate()}-{MONTHS[now.getMonth()]}</span>
          <h1>{greet()}, {(me.name || me.login).split(' ')[0]}</h1>
          <p>{s ? <><b className="mono">{s.hostname}</b> · {s.os} · {uptimeUz(s.uptime)} dan beri ishlayapti</> : 'Platforma holati bir qarashda'}</p>
          <div className="pills">
            {s && (warns.length ? <Pill tone={warns.some((c) => c.severity === 'crit') ? 'err' : 'warn'}>{warns.length} ta ogohlantirish</Pill> : <Pill tone="ok"><i className="live" style={{ width: 7, height: 7 }} />Server tizimlari ishlayapti</Pill>)}
            {failed.length > 0 && <Pill tone="err">{failed.length} ta servis ishlamayapti</Pill>}
            {s && <Pill tone={s.tailscale_ip ? 'ok' : 'warn'}>Tailscale {s.tailscale_ip ? 'ulangan' : "yo'q"}</Pill>}
            {sec.data && <Pill tone="ac">{sec.data.sessions} ta faol sessiya</Pill>}
          </div>
        </div>
        {can('monitoring') && <Ring score={s?.score ?? null} label="sog'lik" />}
      </section>
      <Err e={st.error} retry={st.reload} />

      <div className="akpis">
        {can('projects') && <Kpi i="box" label="Servislar" value={apps.data ? `${running} / ${list.length}` : '—'} to="/admin/projects" pct={apps.data && list.length ? (running / list.length) * 100 : null}
          sub={apps.data ? (failed.length ? `${failed.length} tasida xato` : `${list.filter((a) => a.url).length} sayt · ${list.filter((a) => !a.url).length} ishchi`) : ''} />}
        {can('developers') && <Kpi i="users" label="Dasturchilar" value={devs.data ? String(devList.length) : '—'} to="/admin/developers" sub={devs.data ? `${online.length} hozir onlayn` : ''} />}
        {can('projects') && <Kpi i="db" label="Bazalar" value={dbs.data ? String(dbList.length) : '—'} to="/admin/databases" sub={dbs.data ? `${dbList.filter((d) => d.state === 'running').length} ishlayapti` : ''} />}
        {can('monitoring') && <>
          <Kpi i="cpu" label="Protsessor" value={m?.cpu != null ? `${m.cpu.toFixed(0)}%` : '—'} pct={m?.cpu} sub={m ? `${m.cores} yadro${m.temp ? ` · ${m.temp.toFixed(0)}°C` : ''}` : ''} />
          <Kpi i="gauge" label={mem?.hasSwap ? 'Xotira (RAM + SWAP)' : 'Xotira'} value={mem ? `${mem.pct.toFixed(0)}%` : '—'} pct={mem?.pct} sub={mem ? `RAM ${bytes(mem.ram.used)} / ${bytes(mem.ram.total)}` : ''} />
          <Kpi i="disk" label="Disk" value={m?.disk != null ? `${m.disk.toFixed(0)}%` : '—'} pct={m?.disk} sub={s?.hostname} />
        </>}
      </div>

      <div className="row w" style={{ gap: 8, marginBottom: 18 }}>
        {quick.filter((q) => q[3]).map(([i, l, to]) => <button key={to} className="btn" onClick={() => navigate(to)}><Ic n={i} s={15} />{l}</button>)}
      </div>

      <div className="agrid">
        <Card title="E'tibor talab qiladi" i="alert">
          {!s && !apps.data && (can('monitoring') || can('projects')) ? <Skel n={3} /> : attention.length === 0 ? <Blank i="check" t="Hammasi joyida">Xato deploy, ogohlantirish yoki rad etilgan kirish yo'q.</Blank>
            : attention.slice(0, 6).map(([tone, t, d, to], i) => (
              <button key={i} className="arow" onClick={() => navigate(to)}><span className={`adot ${tone}`} /><span className="m"><b>{t}</b>{d && <small>{d}</small>}</span><Ic n="chev" s={15} /></button>))}
        </Card>
        {sec.data ? (
          <Card title="Xavfsizlik · 24 soat" i="lock" action={<button className="btn ghost sm" onClick={() => navigate('/admin/security')}>Batafsil</button>} pad>
            <div className="g2" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              {([['Rad etilgan kirish', sec.data.denied_24h, sec.data.denied_24h > 0], ['Faol sessiya', `${sec.data.sessions} · ${sec.data.session_ips} IP`, false], ['Rad etilgan amal', sec.data.failed_24h, sec.data.failed_24h > 20], ['Ogohlantirishsiz admin', sec.data.no_telegram.length, sec.data.no_telegram.length > 0]] as [string, string | number, boolean][])
                .map(([l, v, bad]) => <div key={l} className="akpi" style={{ padding: 12 }}><span className="h">{l}</span><b style={{ fontSize: 20, color: bad ? 'var(--warn)' : undefined }}>{v}</b></div>)}
            </div>
          </Card>
        ) : can('projects') && <RamTop top={top} max={topMax} loading={!apps.data} />}
      </div>

      <div className="agrid">
        {sec.data && can('projects') && <RamTop top={top} max={topMax} loading={!apps.data} />}
        {can('developers') && (
          <Card title={`Onlayn dasturchilar · ${online.length}`} i="users" action={<button className="btn ghost sm" onClick={() => navigate('/admin/developers')}>Dasturchilar</button>}>
            {!devs.data ? <Skel n={2} /> : online.length === 0 ? <Blank i="users" t="Hozir hech bir dasturchi onlayn emas" /> : online.slice(0, 6).map((d) => (
              <div key={d.gh_id} className="arow"><Av u={{ login: d.login, avatar: d.avatar }} sz={28} /><span className="m"><b>@{d.login}</b><small>{Object.keys(d.projects).length} loyiha</small></span><i className="live" style={{ width: 8, height: 8 }} /></div>))}
          </Card>
        )}
      </div>

      {can('audit') && (
        <Card title="So'nggi faoliyat" i="history" action={<button className="btn ghost sm" onClick={() => navigate('/admin/audit')}>Jurnal</button>}>
          {!audit.data ? <Skel n={3} /> : audit.data.audit.length === 0 ? <Blank i="history" t="Yozuv yo'q" /> : audit.data.audit.slice(0, 8).map((r) => (
            <div key={r.id} className="arow"><span className={`adot ${r.ok ? 'ok' : 'err'}`} /><span className="m"><b>@{r.login || '?'} <span style={{ fontWeight: 400, color: 'var(--tx2)' }}>{actionUz(r.action)}</span> {r.target.replace(/^apps\//, '')}</b></span><span className="dim sm">{ago(r.ts)}</span></div>))}
        </Card>
      )}
    </div>
  );
}

function RamTop({ top, max, loading }: { top: [string, number][]; max: number; loading: boolean }) {
  return (
    <Card title="Eng ko'p RAM ajratganlar" i="gauge" pad>
      {loading ? <Skel n={3} h={24} /> : top.length === 0 ? <span className="dim">Servis yo'q</span> : <div style={{ display: 'grid', gap: 12 }}>{top.map(([who, mb]) => (
        <div key={who} style={{ display: 'grid', gap: 6 }}><div className="row" style={{ justifyContent: 'space-between' }}><span>@{who}</span><span className="mono dim">{fmtMb(mb)}</span></div><Meter pct={(mb / max) * 100} tone="ac" /></div>))}</div>}
    </Card>
  );
}
