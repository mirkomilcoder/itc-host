import Select from '../Select';
import { useMemo, useState } from 'react';
import { AlarmClock, BellRing, Bot, Boxes, Code2, Globe, LayoutTemplate, Lock, Pencil, Play, Plus, Search, Server, Trash2, Zap } from 'lucide-react';
import { post, type App } from '../api';
import { ago, stamp, useData } from '../data';
import { Card, Empty, ErrorBox, Modal, navigate, PageHead, SkelRows } from '../ui';
import TelegramCard from './TelegramCard';

// ---------------------------------------------------------------- Shablonlar

interface Tpl { id: string; cat: 'web' | 'bot' | 'static' | 'api'; name: string; about: string; kind: string; type: string; parts: string[]; vars?: string; db?: string; tip: string }

/** Ready stacks: each opens the new-service form with the runtime and starter variables filled in. */
const TEMPLATES: Tpl[] = [
  { id: 'django', cat: 'web', name: 'Django + Postgres', about: 'Admin panel, migratsiyalar va statik fayllar bilan sayt.', kind: 'web', type: 'django',
    parts: ['Veb servis', 'Postgres'], vars: 'DEBUG=False', db: 'postgres', tip: 'Deploydan keyin doskada Postgres qo\'shing — DATABASE_URL o\'zi ulanadi.' },
  { id: 'fastapi', cat: 'api', name: 'FastAPI', about: 'Tezkor REST API, /docs sahifasi bilan.', kind: 'web', type: 'fastapi', parts: ['Veb servis'], tip: 'Ilova 0.0.0.0:$PORT da tinglashi kerak.' },
  { id: 'flask', cat: 'web', name: 'Flask', about: 'Kichik sayt yoki API — gunicorn bilan.', kind: 'web', type: 'flask', parts: ['Veb servis'], tip: 'app.py ichida app = Flask(__name__) bo\'lsin.' },
  { id: 'node', cat: 'api', name: 'Node.js (Express)', about: 'package.json dagi start buyrug\'i bilan ishlaydi.', kind: 'web', type: 'node', parts: ['Veb servis'], vars: 'NODE_ENV=production', tip: 'process.env.PORT ni tinglang.' },
  { id: 'aiogram', cat: 'bot', name: 'Telegram bot (aiogram)', about: 'Polling bot — tashqi manzil kerak emas.', kind: 'worker', type: 'bot', parts: ['Bot', 'Redis (ixtiyoriy)'], vars: 'BOT_TOKEN=', db: 'redis', tip: 'BOT_TOKEN ga @BotFather bergan tokenni yozing.' },
  { id: 'worker', cat: 'bot', name: 'Fon ishchisi', about: 'Navbat, rejali hisob-kitob, uzoq ishlar.', kind: 'worker', type: 'bot', parts: ['Ishchi'], tip: 'Rejali ishlar uchun «Rejali ishlar» bo\'limidan ham foydalaning.' },
  { id: 'static', cat: 'static', name: 'React / Vue sayt', about: 'Vite build — tez, keshlangan statik sayt.', kind: 'static', type: 'static', parts: ['Statik sayt'], tip: 'npm run build natijasi (dist) avtomatik topiladi.' },
  { id: 'html', cat: 'static', name: 'Oddiy HTML sayt', about: 'index.html bor papka — portfolio, landing.', kind: 'static', type: 'static', parts: ['Statik sayt'], tip: 'Repo ildizida index.html bo\'lsin.' },
  { id: 'docker', cat: 'api', name: 'O\'z Dockerfile\'im', about: 'Istalgan til: repodagi Dockerfile bo\'yicha yig\'iladi.', kind: 'web', type: 'dockerfile', parts: ['Dockerfile'], tip: 'EXPOSE bilan portni ko\'rsating.' },
];
const CATS: [string, string][] = [['all', 'Hammasi'], ['web', 'Veb sayt'], ['api', 'API'], ['bot', 'Bot va ishchi'], ['static', 'Statik']];
const TPL_ICON = { web: Globe, api: Code2, bot: Bot, static: LayoutTemplate } as const;

export function DevTemplates() {
  const [cat, setCat] = useState('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Tpl | null>(null);
  const s = q.trim().toLowerCase();
  const list = TEMPLATES.filter((t) => (cat === 'all' || t.cat === cat) && (!s || `${t.name} ${t.about}`.toLowerCase().includes(s)));
  const go = (t: Tpl) => navigate(`/new/${t.kind}?type=${t.type}${t.vars ? `&vars=${encodeURIComponent(t.vars)}` : ''}`);
  return (
    <>
      <PageHead icon={Boxes} title="Shablonlar" sub="Tayyor to'plamlar — tanlang, repo ko'rsating, qolganini panel o'zi sozlaydi.">
        <label className="search-box" style={{ width: 280, maxWidth: '100%', height: 40 }}>
          <Search size={15} /><input aria-label="Shablon qidirish" placeholder="Django, bot, React…" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      </PageHead>
      <div className="seg" role="tablist" aria-label="Turkum" style={{ alignSelf: 'flex-start', flexWrap: 'wrap' }}>
        {CATS.map(([k, l]) => <button key={k} role="tab" aria-selected={cat === k} onClick={() => setCat(k)}>{l}</button>)}
      </div>
      {list.length === 0 ? <Empty icon={Boxes} title="Shablon topilmadi"><span>Boshqa so'z bilan qidiring.</span></Empty> : (
        <div className="tpl-grid">
          {list.map((t) => {
            const Icon = TPL_ICON[t.cat];
            return (
              <article key={t.id} className="tpl-card">
                <div className="tpl-top"><span className={`tpl-ico tpl-${t.cat}`}><Icon size={20} /></span><b>{t.name}</b></div>
                <p>{t.about}</p>
                <div className="tpl-parts">{t.parts.map((p) => <span key={p}>{p}</span>)}</div>
                <div className="tpl-acts">
                  <button className="btn btn-primary btn-sm grow" onClick={() => go(t)}><Zap size={14} />Deploy qilish</button>
                  <button className="btn btn-sm" onClick={() => setOpen(t)}>Batafsil</button>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {open && (
        <Modal title={open.name} onClose={() => setOpen(null)} footer={<><button className="btn" onClick={() => setOpen(null)}>Yopish</button><button className="btn btn-primary" onClick={() => go(open)}>Deploy qilish</button></>}>
          <p className="dim" style={{ margin: 0 }}>{open.about}</p>
          <ul className="tpl-steps">
            <li><b>1.</b> GitHub repongizni tanlang — til avtomatik tekshiriladi.</li>
            <li><b>2.</b> Freymvork: <span className="mono">{open.type}</span>{open.vars && <> · boshlang'ich o'zgaruvchilar: <span className="mono">{open.vars}</span></>}</li>
            {open.db && <li><b>3.</b> Doskada <b>Qo'shish → Ma'lumotlar bazasi → {open.db === 'redis' ? 'Redis' : 'Postgres'}</b> — ulanish satri o'zi yoziladi.</li>}
          </ul>
          <div className="notice">{open.tip}</div>
        </Modal>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Rejali ishlar (cron)

export interface CronJob {
  id: number; app: string; name: string; cmd: string; schedule: string; enabled: boolean; running: boolean;
  created_login: string; last_at: number | null; last_code: number | null; last_ms: number | null; last_out: string | null; next_at: number | null;
  locked?: boolean; // the service's owner keeps its secrets from the caller
}
const PRESETS: [string, string][] = [
  ['*/15 * * * *', 'Har 15 daqiqa'], ['0 * * * *', 'Har soat'], ['0 3 * * *', 'Har kuni 03:00'], ['0 9 * * 1-5', 'Ish kunlari 09:00'],
  ['0 3 * * 0', 'Har yakshanba'], ['0 3 1 * *', 'Har oy 1-kuni'],
];
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
/** "bugun 03:00", "ertaga 03:00" or "14-dekabr 03:00". */
function when(ts: number): string {
  const d = new Date(ts * 1000), now = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 864e5);
  return days === 0 ? `bugun ${hm}` : days === 1 ? `ertaga ${hm}` : `${d.getDate()}-${MONTHS[d.getMonth()]} ${hm}`;
}
const DAYS = ['yakshanba', 'dushanba', 'seshanba', 'chorshanba', 'payshanba', 'juma', 'shanba'];

/** "0 3 * * *" → "Har kuni 03:00" — plain words for the common shapes, the expression itself otherwise. */
export function cronText(expr: string): string {
  const hit = PRESETS.find(([e]) => e === expr);
  if (hit) return hit[1];
  const [mi, h, dom, mon, dow] = expr.split(' ');
  const at = /^\d+$/.test(mi) && /^\d+$/.test(h) ? `${h.padStart(2, '0')}:${mi.padStart(2, '0')}` : '';
  if (at && dom === '*' && mon === '*' && dow === '*') return `Har kuni ${at}`;
  if (at && dom === '*' && mon === '*' && /^\d$/.test(dow)) return `Har ${DAYS[+dow]} ${at}`;
  if (/^\*\/\d+$/.test(mi) && h === '*' && dom === '*') return `Har ${mi.slice(2)} daqiqa`;
  if (mi === '0' && /^\*\/\d+$/.test(h) && dom === '*') return `Har ${h.slice(2)} soatda`;
  return expr;
}
const CRON_ERR: Record<string, string> = {
  schedule: "Jadval noto'g'ri: 5 ta maydon kerak, masalan «0 3 * * *»", cmd: 'Buyruq bo\'sh yoki juda uzun (500 belgigacha, bitta qator)',
  name: 'Nomini yozing (40 belgigacha)', project: 'Bu servisga ish qo\'shishga huquqingiz yo\'q', too_many: 'Bitta servisga 20 tagacha ish',
};
const cronErr = (e: unknown) => { const m = e instanceof Error ? e.message : String(e); return CRON_ERR[m] || m; };

function CronForm({ apps, job, app, onDone, onClose }: { apps: string[]; job?: CronJob; app?: string; onDone: () => void; onClose: () => void }) {
  const [f, setF] = useState({ app: job?.app || app || apps[0] || '', name: job?.name || '', cmd: job?.cmd || '', schedule: job?.schedule || '0 3 * * *' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function save() {
    setBusy(true); setErr('');
    try {
      if (job) await post(`/api/me/cron/${job.id}`, { name: f.name, cmd: f.cmd, schedule: f.schedule });
      else await post('/api/me/cron', f);
      onDone();
    } catch (e) { setErr(cronErr(e)); setBusy(false); }
  }
  return (
    <Modal title={job ? 'Ishni tahrirlash' : 'Yangi rejali ish'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Bekor qilish</button><button className="btn btn-primary" disabled={busy || !f.app || !f.name.trim() || !f.cmd.trim()} onClick={save}>{job ? 'Saqlash' : 'Qo\'shish'}</button></>}>
      <div className="cron-form">
        {!job && !app && (
          <label>Servis<Select className="input" value={f.app} onChange={(e) => setF({ ...f, app: e.target.value })}>{apps.map((a) => <option key={a}>{a}</option>)}</Select></label>
        )}
        <label>Nomi<input className="input" value={f.name} maxLength={40} placeholder="Masalan: bazani zaxiralash" onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>Buyruq<input className="input mono" value={f.cmd} maxLength={500} spellCheck={false} placeholder="python manage.py clearsessions" onChange={(e) => setF({ ...f, cmd: e.target.value })} />
          <span className="hint">Servis konteyneri ichida, uning o'zgaruvchilari bilan ishlaydi. 10 daqiqagacha.</span></label>
        <div className="cron-when">
          <span>Qachon</span>
          <div className="chips">{PRESETS.map(([e, l]) => <button key={e} type="button" aria-pressed={f.schedule === e} onClick={() => setF({ ...f, schedule: e })}>{l}</button>)}</div>
          <input className="input mono" aria-label="Cron ifoda" value={f.schedule} spellCheck={false} onChange={(e) => setF({ ...f, schedule: e.target.value })} />
          <span className="hint">{cronText(f.schedule.trim().split(/\s+/).join(' '))} · server vaqti bo'yicha</span>
        </div>
        {err && <div className="notice notice-bad">{err}</div>}
      </div>
    </Modal>
  );
}

/** The job list itself — the Rejali ishlar page and a service's settings both use it. */
export function CronList({ app }: { app?: string }) {
  const jobs = useData<{ jobs: CronJob[] }>('/api/me/cron', undefined, 15000);
  const apps = useData<{ apps: App[] }>(app ? null : '/api/v1/apps');
  const [edit, setEdit] = useState<CronJob | 'new' | null>(null);
  const [out, setOut] = useState<CronJob | null>(null);
  const [err, setErr] = useState('');
  const rows = (jobs.data?.jobs || []).filter((j) => !app || j.app === app);
  const names = app ? [app] : (apps.data?.apps || []).map((a) => a.name);
  async function act(path: string, body?: object) {
    setErr('');
    try { await post(path, body); jobs.reload(); } catch (e) { setErr(cronErr(e)); }
  }
  return (
    <>
      {err && <ErrorBox error={err} />}
      <Card title={`${rows.length} ta ish`} icon={AlarmClock}
        action={<button className="btn btn-sm btn-primary" disabled={!names.length} onClick={() => setEdit('new')}><Plus size={14} />Ish qo'shish</button>}>
        {!jobs.data ? <SkelRows n={3} h={64} /> : rows.length === 0
          ? <Empty icon={AlarmClock} title="Hali rejali ish yo'q"><span>Zaxira, hisobot yoki tozalashni jadvalga qo'ying — server o'zi ishga tushiradi.</span></Empty>
          : rows.map((j) => (
            <div key={j.id} className={`cron-row${j.enabled ? '' : ' off'}`}>
              <span className="grow cron-main">
                <b>{j.name}{!app && <span className="dim"> · {j.app}</span>}</b>
                {j.locked ? <span className="dim cron-locked"><Lock size={12} />Buyruq va natija yashirin — loyiha egasi ruxsat bermagan</span>
                  : <code className="mono truncate">{j.cmd}</code>}
                <span className="dim">{cronText(j.schedule)}{j.next_at ? <> · keyingisi <span title={stamp(j.next_at)}>{when(j.next_at)}</span></> : " · o'chirilgan"}</span>
              </span>
              <button className="cron-last" onClick={() => j.last_at && !j.locked && setOut(j)} disabled={!j.last_at || j.locked}>
                {j.running ? <span className="st-run">Ishlayapti…</span> : j.last_at == null ? <span className="dim">Hali ishlamagan</span>
                  : <><span className={j.last_code === 0 ? 'st-ok' : 'st-bad'}>{j.last_code === 0 ? 'Muvaffaqiyatli' : `Xato · kod ${j.last_code}`}</span><span className="dim">{ago(j.last_at)}</span></>}
              </button>
              {!j.locked && <span className="cron-acts">
                <button className="icon-btn" title="Hozir ishga tushirish" aria-label="Hozir ishga tushirish" disabled={j.running} onClick={() => act(`/api/me/cron/${j.id}/run`)}><Play size={15} /></button>
                <button className="icon-btn" title="Tahrirlash" aria-label="Tahrirlash" onClick={() => setEdit(j)}><Pencil size={15} /></button>
                <button className="icon-btn" title="O'chirish" aria-label="O'chirish" onClick={() => confirm(`«${j.name}» o'chirilsinmi?`) && act(`/api/me/cron/${j.id}/delete`)}><Trash2 size={15} /></button>
                <button className="switch" role="switch" aria-checked={j.enabled} aria-label="Yoqilgan" onClick={() => act(`/api/me/cron/${j.id}`, { enabled: !j.enabled })} />
              </span>}
            </div>
          ))}
      </Card>
      {edit && <CronForm apps={names} app={app} job={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); jobs.reload(); }} />}
      {out && (
        <Modal title={`${out.name} — oxirgi natija`} onClose={() => setOut(null)}>
          <span className="dim">{out.last_at && stamp(out.last_at)} · {out.last_ms != null ? `${(out.last_ms / 1000).toFixed(1)} s` : ''} · kod {out.last_code}</span>
          <pre className="cron-out mono">{out.last_out || '(chiqish bo\'sh)'}</pre>
        </Modal>
      )}
    </>
  );
}

export function DevCron() {
  return (
    <>
      <PageHead icon={AlarmClock} title="Rejali ishlar" sub="Buyruqni jadval bo'yicha servis ichida ishga tushiring — zaxira, hisobot, tozalash. Xato bo'lsa Telegram'ga xabar keladi." />
      <CronList />
    </>
  );
}

// ---------------------------------------------------------------- Bildirishnomalar

type Prefs = Record<'deploys' | 'failures_only' | 'alerts' | 'logins' | 'cron', boolean>;
const PREF_ROWS: [keyof Prefs, string, string][] = [
  ['deploys', 'Deploylar', 'Servislaringiz deploy bo\'lganda yoki yiqilganda'],
  ['failures_only', 'Faqat xatolar', 'Muvaffaqiyatli deploylar haqida yozmaslik'],
  ['alerts', 'Server ogohlantirishlari', 'Disk, xotira, servis ishlamay qolsa'],
  ['cron', 'Rejali ishlar', 'Ish xato bilan tugasa'],
  ['logins', 'Yangi kirishlar', 'Hisobingizga yangi qurilmadan kirilganda'],
];

export function DevNotify() {
  const d = useData<{ prefs: Prefs }>('/api/me/notify');
  const [p, setP] = useState<Prefs | null>(null);
  const prefs = p || d.data?.prefs;
  const [err, setErr] = useState('');
  async function flip(k: keyof Prefs) {
    if (!prefs) return;
    const next = { ...prefs, [k]: !prefs[k] };
    setP(next); setErr('');
    try { setP((await post<{ prefs: Prefs }>('/api/me/notify', { [k]: next[k] })).prefs); } catch (e) { setP(prefs); setErr(String(e instanceof Error ? e.message : e)); }
  }
  const events = useData<{ jobs: CronJob[] }>('/api/me/cron');
  const failing = useMemo(() => (events.data?.jobs || []).filter((j) => j.last_code != null && j.last_code !== 0), [events.data]);
  return (
    <>
      <PageHead icon={BellRing} title="Bildirishnomalar" sub="Nima bo'lganini Telegram orqali darhol bilib turing. Har bir turini o'zingiz tanlaysiz." />
      <TelegramCard />
      {err && <ErrorBox error={err} />}
      <Card title="Qachon xabar beramiz" icon={BellRing}>
        {!prefs ? <SkelRows n={5} h={52} /> : PREF_ROWS.map(([k, t, about]) => (
          <div key={k} className={`pref-row${k === 'failures_only' && !prefs.deploys ? ' off' : ''}`}>
            <span className="grow"><b>{t}</b><span className="dim">{about}</span></span>
            <button className="switch" role="switch" aria-checked={prefs[k]} aria-label={t} disabled={k === 'failures_only' && !prefs.deploys} onClick={() => flip(k)} />
          </div>
        ))}
      </Card>
      {failing.length > 0 && (
        <Card title="E'tibor talab qiladi" icon={Server}>
          {failing.map((j) => (
            <button key={j.id} className="row-line list-btn" onClick={() => navigate('/cron')}>
              <span className="st-bad">●</span><span className="grow"><b>{j.name}</b> <span className="dim">· {j.app} · rejali ish xato bilan tugadi</span></span>
              <span className="dim">{j.last_at && ago(j.last_at)}</span>
            </button>
          ))}
        </Card>
      )}
    </>
  );
}
