import Select from '../Select';
import { useEffect, useState } from 'react';
import {
  BookOpen, Box, Cpu, FileText, GitBranch, GitCommitHorizontal, HardDrive, History, KeyRound, MemoryStick, Pause, Pencil, Play, Rocket,
  Send, SquareTerminal, XCircle, Zap,
} from 'lucide-react';
import { get, type App, type AppDetail, type AuditRow, type Deploy, type Usage } from '../api';
import { useSession } from '../App';
import { ago, bytes, stamp, useData } from '../data';
import { memText } from '../plans';
import { ACTION } from './Profile';
import { Card, Empty, ErrorBox, navigate, PageHead, SkelRows, StateChip } from '../ui';
import { trigger } from './project/deploy';

const DSTATE = (d: Deploy) => (d.state === 'running' ? 'building' : d.state);

function useMyApps() {
  return useData<{ apps: App[] }>('/api/v1/apps', undefined, 20000);
}

/** Every deploy of every project the developer can see, newest first. */
export function DevDeploys() {
  const apps = useMyApps();
  const [rows, setRows] = useState<Deploy[] | null>(null);
  const [err, setErr] = useState('');
  const [filter, setFilter] = useState<'all' | 'failed' | 'success'>('all');
  const names = (apps.data?.apps || []).map((a) => a.name).join(',');

  useEffect(() => {
    if (!apps.data) return;
    let alive = true;
    const load = () => Promise.all(apps.data!.apps.map((a) => get<AppDetail>(`/api/v1/apps/${a.name}`).then((d) => d.deploys.map((x) => ({ ...x, app: a.name }))).catch(() => [])))
      .then((all) => { if (alive) setRows(all.flat().sort((a, b) => b.started - a.started).slice(0, 100)); })
      .catch((e) => alive && setErr(String(e)));
    load();
    const t = setInterval(load, 15000);
    return () => { alive = false; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [names]);

  const shown = (rows || []).filter((d) => filter === 'all' || (filter === 'failed' ? ['failed', 'error'].includes(d.state) : d.state === 'success'));
  const ok = (rows || []).filter((d) => d.state === 'success').length;
  const bad = (rows || []).filter((d) => ['failed', 'error'].includes(d.state)).length;
  return (
    <>
      <PageHead icon={Rocket} title="Deploylar" sub="Barcha loyihalaringizdagi deploylar tarixi — har 15 soniyada yangilanadi.">
        <div className="seg" role="tablist">
          {([['all', 'Hammasi'], ['success', `Muvaffaqiyatli · ${ok}`], ['failed', `Xato · ${bad}`]] as const).map(([k, l]) => (
            <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}>{l}</button>
          ))}
        </div>
      </PageHead>
      {err && <ErrorBox error={err} />}
      <Card>
        {!rows ? <SkelRows n={5} h={56} /> : shown.length === 0 ? <Empty icon={Rocket} title="Deploy topilmadi"><span>Loyihada <b>Deploy</b> tugmasini bosing yoki GitHub'ga push qiling — avto-deploy o'zi ishga tushadi.</span></Empty>
          : shown.map((d) => (
            <button key={`${d.app}/${d.id}`} className="row-line list-btn" onClick={() => navigate(`/projects/${d.app}/deployments/${d.id}`)}>
              <StateChip state={DSTATE(d)} />
              <span className="grow" style={{ minWidth: 0 }}>
                <b className="truncate" style={{ display: 'block' }}>{d.app}</b>
                <span className="dim truncate" style={{ display: 'block', fontSize: 13 }}>
                  {d.commit && <><GitCommitHorizontal size={13} style={{ verticalAlign: -2 }} /> <span className="mono">{d.commit.slice(0, 7)}</span> · </>}
                  {trigger(d).label} ({trigger(d).detail}) · {d.step}{d.error ? ` · ${d.error}` : ''}
                </span>
              </span>
              <span className="dim" style={{ whiteSpace: 'nowrap' }}>{ago(d.started)}</span>
            </button>
          ))}
      </Card>
    </>
  );
}

type ActKind = 'all' | 'deploy' | 'change' | 'failed';
const kindOfAct = (a: AuditRow): ActKind => (/deploy$|rollback$|control$/.test(a.action) ? 'deploy' : 'change');
const dayOf = (ts: number) => {
  const d = new Date(ts * 1000), today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Bugun';
  if (d.toDateString() === y.toDateString()) return 'Kecha';
  return d.toLocaleDateString('uz-UZ', { day: 'numeric', month: 'long', year: 'numeric' });
};

/** Everything the user did in the panel — deploys, settings, projects — by day, newest first. */
export function DevActivity() {
  const act = useData<{ audit: AuditRow[] }>('/api/me/activity?limit=300', undefined, 20000);
  const [filter, setFilter] = useState<ActKind>('all');
  const rows = act.data?.audit ?? [];
  const shown = rows.filter((a) => filter === 'all' || (filter === 'failed' ? !a.ok : kindOfAct(a) === filter));
  const days: [string, AuditRow[]][] = [];
  for (const a of shown) {
    const d = dayOf(a.ts);
    if (days[days.length - 1]?.[0] === d) days[days.length - 1][1].push(a); else days.push([d, [a]]);
  }
  const bad = rows.filter((a) => !a.ok).length;
  // the service a row is about, when there is one: "apps/<name>/…" or a bare name
  const appOf = (a: AuditRow) => a.target.match(/^apps\/([a-z0-9-]+)/)?.[1];
  return (
    <>
      <PageHead icon={History} title="Faollik" sub="Panelda nima qilganingiz: deploylar, sozlamalar, loyihalar. Har 20 soniyada yangilanadi.">
        <div className="seg" role="tablist">
          {([['all', 'Hammasi'], ['deploy', 'Deploylar'], ['change', "O'zgarishlar"], ['failed', `Xatolar · ${bad}`]] as const).map(([k, l]) => (
            <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}>{l}</button>
          ))}
        </div>
      </PageHead>
      {act.error && <ErrorBox error={act.error} onRetry={act.reload} />}
      {!act.data ? <Card><SkelRows n={6} h={48} /></Card> : shown.length === 0 ? (
        <Card><Empty icon={History} title="Hali faollik yo'q"><span>Deploy qilsangiz yoki sozlamani o'zgartirsangiz, shu yerda ko'rinadi.</span></Empty></Card>
      ) : days.map(([d, list]) => (
        <section key={d} className="act-day">
          <div className="act-day-h">{d}</div>
          <Card>
            {list.map((a) => {
              const app = appOf(a);
              return (
                <button key={a.id} className="row-line list-btn act-row" disabled={!app} onClick={() => app && navigate(`/projects/${app}`)}>
                  <span className={`act-ico ${a.ok ? kindOfAct(a) : 'bad'}`}>{!a.ok ? <XCircle size={15} /> : kindOfAct(a) === 'deploy' ? <Rocket size={15} /> : <Pencil size={15} />}</span>
                  <span className="grow" style={{ minWidth: 0 }}>
                    <b className="truncate" style={{ display: 'block', fontWeight: 500 }}>{ACTION[a.action] || a.action}{!a.ok && <span className="act-fail"> · bajarilmadi</span>}</b>
                    {(app || a.target) && <span className="dim truncate mono" style={{ display: 'block', fontSize: 12.5 }}>{app || a.target}</span>}
                  </span>
                  <span className="dim" style={{ whiteSpace: 'nowrap', fontSize: 13 }} title={stamp(a.ts)}>{new Date(a.ts * 1000).toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit' })}</span>
                </button>
              );
            })}
          </Card>
        </section>
      ))}
    </>
  );
}

/** Live logs of one project, picked from a list. */
export function DevLogs() {
  const apps = useMyApps();
  const list = apps.data?.apps || [];
  const [pick, setPick] = useState('');
  const [paused, setPaused] = useState(false);
  const [q, setQ] = useState('');
  const name = pick || list[0]?.name || '';
  const logs = useData<{ text: string }>(name ? `/api/v1/apps/${name}/logs` : null, { lines: 400 }, paused ? 0 : 4000);
  const lines = (logs.data?.text || '').split('\n').filter((l) => !q || l.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <PageHead icon={FileText} title="Loglar" sub="Loyiha konteyneridan jonli loglar (oxirgi 400 qator).">
        {list.length > 0 && <Select className="input" style={{ width: 220 }} aria-label="Loyiha" value={name} onChange={(e) => setPick(e.target.value)}>
          {list.map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}
        </Select>}
        <button className="btn" onClick={() => setPaused((p) => !p)}>{paused ? <><Play size={17} />Davom etish</> : <><Pause size={17} />To'xtatish</>}</button>
      </PageHead>
      {!apps.data ? <Card><SkelRows n={6} h={18} /></Card> : list.length === 0 ? <Card><Empty icon={FileText} title="Loyiha yo'q" /></Card> : (
        <Card title={name} action={<input className="input" style={{ width: 220, height: 40 }} placeholder="Filtr…" value={q} onChange={(e) => setQ(e.target.value)} />}>
          {logs.error ? <div style={{ padding: 20 }}><ErrorBox error={logs.error} /></div>
            : !logs.data ? <SkelRows n={6} h={18} />
              : <pre className="code" style={{ maxHeight: '65vh' }}>{lines.join('\n') || "Log bo'sh"}</pre>}
        </Card>
      )}
    </>
  );
}

function Meter({ label, icon: Icon, used, total, fmt }: { label: string; icon: typeof Cpu; used: number; total: number; fmt: (n: number) => string }) {
  const pct = total ? Math.min(100, (used / total) * 100) : 0;
  return (
    <div className="card stat" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span className="stat-icon"><Icon size={24} strokeWidth={1.8} /></span>
        <span className="grow"><span className="muted">{label}</span><span className="stat-value num" style={{ display: 'block', fontSize: 22 }}>{fmt(used)} / {fmt(total)}</span></span>
      </span>
      <div className="meter"><i style={{ width: `${pct}%`, background: pct >= 90 ? 'var(--bad)' : pct >= 75 ? 'var(--warn)' : undefined }} /></div>
    </div>
  );
}

/** Quota vs. what the developer's own projects reserve, plus live use per project. */
export function DevUsage() {
  const { user } = useSession();
  const lim = user.limits;
  const usage = useData<Usage>('/api/me/usage', undefined, 60000);
  const apps = useMyApps();
  const mine = (apps.data?.apps || []).filter((a) => a.my_role === 'owner');
  const mem = mine.reduce((s, a) => s + a.mem_mb, 0);
  const cpu = mine.reduce((s, a) => s + a.cpus, 0);
  return (
    <>
      <PageHead icon={Cpu} title="Resurslar" sub="Ulushingiz va loyihalaringiz qancha band qilgani. Limitni server egasi belgilaydi." />
      {!lim ? <Card><SkelRows n={3} /></Card> : (
        <div className="grid g4">
          <Meter label="RAM (loyihalarga ajratilgan)" icon={MemoryStick} used={mem} total={lim.mem_mb} fmt={memText} />
          <Meter label="CPU (yadro)" icon={Cpu} used={cpu} total={lim.cpu_pct / 100} fmt={(n) => n.toFixed(2).replace(/\.?0+$/, '')} />
          <Meter label="Disk" icon={HardDrive} used={usage.data?.used ?? 0} total={lim.disk_gb * 1024 ** 3} fmt={(n) => bytes(n)} />
          <Meter label="Loyihalar" icon={Box} used={usage.data?.projects_owned ?? mine.length} total={usage.data?.projects_max ?? 10} fmt={String} />
        </div>
      )}
      <Card title="Loyihalar bo'yicha (jonli)">
        {!apps.data ? <SkelRows n={3} /> : !apps.data.apps.length ? <Empty title="Loyiha yo'q" /> : (
          <div className="scroll-x">
            <table className="tbl" style={{ minWidth: 620 }}>
              <thead><tr><th>Loyiha</th><th>Holat</th><th>CPU hozir</th><th>RAM hozir</th><th>Limit</th><th>Avto-deploy</th></tr></thead>
              <tbody>{apps.data.apps.map((a) => (
                <tr key={a.name} onClick={() => navigate(`/projects/${a.name}`)} style={{ cursor: 'pointer' }}>
                  <td><b>{a.name}</b></td>
                  <td><StateChip state={a.stats ? 'running' : a.last_deploy?.state === 'failed' ? 'failed' : 'stopped'} /></td>
                  <td className="num">{a.stats?.cpu || '—'}</td>
                  <td className="num">{a.stats?.mem?.split('/')[0].trim() || '—'}</td>
                  <td className="num dim">{memText(a.mem_mb)} · {a.cpus} CPU</td>
                  <td>{a.autodeploy ? <span className="chip chip-ok">Yoqiq</span> : <span className="chip chip-mute">O'chiq</span>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

const GUIDE: { icon: typeof Cpu; title: string; body: React.ReactNode }[] = [
  { icon: Rocket, title: '1. Loyiha yaratish', body: <><b>Yangi loyiha</b> → GitHub repo havolasi va branch. Tur o'zi aniqlanadi: Django, FastAPI, Flask, Node, bot, statik sayt yoki <span className="mono">Dockerfile</span>. Monorepo bo'lsa — <b>papka</b>ni kiriting. Private repo: <span className="mono">git@github.com:…</span> manzil va «Deploy kaliti».</> },
  { icon: GitBranch, title: '2. Deploy va avto-deploy', body: <>Push qilsangiz server o'zi yangi commitni deploy qiladi. Bosqichlar: kod → build → ishga tushirish → sog'liq tekshiruvi → trafik. Biror bosqichda xato bo'lsa <b>eski versiya ishlashda qoladi</b>.</> },
  { icon: Pause, title: '3. To\'xtatish va qaytarish', body: <>Ketayotgan deployni <b>Deployni to'xtatish</b> bilan bekor qiling — ishlab turgan versiya o'zgarmaydi. Eski <b>Tayyor</b> deployga <b>Shu versiyaga qaytish</b> bilan bir zumda qayting (oxirgi 3 ta obraz saqlanadi).</> },
  { icon: KeyRound, title: '4. O\'zgaruvchilar', body: <>Servis → <b>O'zgaruvchilar</b>: kalitlarni qo'shing yoki <span className="mono">.env</span> ni joylang. <span className="mono">PORT</span> avtomatik beriladi — ilova <span className="mono">0.0.0.0:$PORT</span> ni tinglasin. Saqlagach qayta deploy qiling.</> },
  { icon: SquareTerminal, title: '5. Terminal va itc', body: <>Chap menyudagi <b>Terminal</b> — shaxsiy Linux muhitingiz, unda <span className="mono">itc</span> buyrug'i: <span className="mono">itc deploy</span>, <span className="mono">itc cancel</span>, <span className="mono">itc logs</span>. Servis ichidagi <b>Shell</b> esa konteyner ichida: <span className="mono">python manage.py migrate</span>.</> },
  { icon: Zap, title: '6. Resurslar va disk', body: <>Har servisga reja (RAM/CPU) tanlaysiz; jami ulushingizdan oshmaydi. Fayllar deploydan keyin ham qolishi uchun Sozlamalar → <b>Disk</b> (masalan <span className="mono">/data</span>).</> },
  { icon: Send, title: '7. Telegram', body: <><b>Sozlamalar → Telegramni ulash</b>: deploy tugadi / xato / to'xtatildi, servis yiqildi — hammasi haqida xabar keladi.</> },
];

export function DevGuide() {
  return (
    <>
      <PageHead icon={BookOpen} title="Qo'llanma" sub="ITC-HOST'da loyihani ishga tushirish — qisqa va aniq." />
      <div className="grid g3">
        {GUIDE.map((g) => (
          <div key={g.title} className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}><span className="stat-icon" style={{ width: 44, height: 44 }}><g.icon size={22} /></span><b style={{ fontSize: 17 }}>{g.title}</b></span>
            <span className="muted" style={{ lineHeight: 1.6 }}>{g.body}</span>
          </div>
        ))}
      </div>
      <Card title="Tez-tez uchraydigan xatolar" pad>
        <ul className="checks">
          <li><b>"Ilova ishga tushmadi"</b> — ilova <span className="mono">PORT</span> o'zgaruvchisidagi portni va <span className="mono">0.0.0.0</span> manzilni tinglayotganini tekshiring.</li>
          <li><b>Build xatosi</b> — Deploylar → log: yetishmayotgan paket yoki noto'g'ri Node/Python versiyasi.</li>
          <li><b>Xotira tugadi (OOM)</b> — Sozlamalar tabida RAM ni oshiring.</li>
          <li><b>Repo topilmadi</b> — manzilni tekshiring; private repo bo'lsa loyihadagi «Deploy kaliti»ni GitHub → Settings → Deploy keys'ga qo'shing.</li>
          <li><b>Deploy kutilmaganda to'xtadi</b> — server qayta yongan yoki build xotirani tugatgan: qayta Deploy bosing, takrorlansa rejani oshiring.</li>
          <li><b>Polling bot sog'liq tekshiruvidan o'tmadi</b> — Sozlamalar → «Sayt sifatida ochish» → Yo'q.</li>
        </ul>
        <p className="hint" style={{ margin: '12px 0 0' }}>To'liq qo'llanma: <a href="https://github.com/mirkomilcoder/itc-host/blob/main/docs/QOLLANMA.md" target="_blank" rel="noopener noreferrer">docs/QOLLANMA.md</a></p>
      </Card>
    </>
  );
}

