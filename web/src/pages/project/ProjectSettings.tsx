import { useEffect, useRef, useState } from 'react';
import {
  AlarmClock, Box, Copy, Cpu, GitBranch, Github, Globe, HardDrive, Info, KeyRound, RefreshCw, Save, Search, Square, Trash2, TriangleAlert, Variable, Webhook, type LucideIcon,
} from 'lucide-react';
import { get, post } from '../../api';
import { useSession } from '../../App';
import { ago, stamp } from '../../data';
import { navigate, NumInput, numOk } from '../../ui';
import { memText, planOf, PLANS } from '../../plans';
import { MoveDialog, placeOf } from '../groups';
import type { ProjectCtx } from '../Project';
import { Block, Confirm, Flash, Row } from './parts';
import { CronList } from '../DevTools';

const TYPES: [string, string][] = [
  ['', 'Avtomatik aniqlash'], ['django', 'Django'], ['fastapi', 'FastAPI'], ['flask', 'Flask'], ['node', 'Node.js (server)'],
  ['spa', 'Frontend (Vite / React / Vue build)'], ['static', 'Statik sayt'], ['bot', 'Bot / worker'], ['dockerfile', "Repodagi Dockerfile"],
];
const SITE_REQUIRED = ['django', 'fastapi', 'flask', 'spa', 'static'];
const NODE_VERSIONS = ['24', '22', '20', '18'];
// same rules as the server (engine.VOLUME_RE / HEALTH_PATH_RE); the server checks again
const PATH_OK = /^(|\/[A-Za-z0-9._-]{1,100}(\/[A-Za-z0-9._-]{1,100}){0,5})$/;
const HEALTH_OK = /^(|\/[A-Za-z0-9._~/-]{0,200})$/;
const SYSTEM_DIRS = ['/bin', '/boot', '/dev', '/etc', '/lib', '/lib32', '/lib64', '/libx32', '/proc', '/run', '/sbin', '/sys', '/usr', '/var/run'];
const volOk = (v: string) => PATH_OK.test(v) && !v.split('/').includes('..') && !SYSTEM_DIRS.some((d) => v === d || v.startsWith(d + '/'));
const bytesText = (n: number) => (n < 1024 ** 2 ? `${Math.max(1, Math.round(n / 1024))} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);
// Railway's order: where the code comes from first, the dangerous part last
// Render's settings page: a small icon list on the left that follows you as you scroll
const SECTIONS: [string, string, LucideIcon][] = [
  ['source', 'Manba', GitBranch], ['build', 'Build', Box], ['network', 'Tarmoq', Globe], ['resources', 'Resurslar', Cpu],
  ['disk', 'Disk', HardDrive], ['env', "O'zgaruvchilar", Variable], ['cron', 'Rejali ishlar', AlarmClock], ['general', 'Umumiy', Info], ['danger', 'Xavfli zona', TriangleAlert],
];

/** Which section is in view: the first one whose top has passed the upper third of the screen. */
function useSpy(body: React.RefObject<HTMLDivElement | null>, ids: string[]): [string, (id: string) => void] {
  const [on, setOn] = useState(ids[0]);
  const lock = useRef(0);
  useEffect(() => {
    const els = ids.map((k) => body.current?.querySelector<HTMLElement>(`#s-${k}`)).filter(Boolean) as HTMLElement[];
    if (!els.length) return;
    const seen = new Map<string, boolean>();
    const io = new IntersectionObserver((list) => {
      list.forEach((e) => seen.set(e.target.id.slice(2), e.isIntersecting));
      if (Date.now() < lock.current) return; // a click is scrolling there: don't flicker through the ones in between
      const first = ids.find((k) => seen.get(k));
      if (first) setOn(first);
    }, { rootMargin: '-15% 0px -55% 0px' });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [body, ids.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (id: string) => {
    lock.current = Date.now() + 700;
    setOn(id);
    document.getElementById(`s-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  return [on, go];
}

interface Hook { enabled: boolean; url: string | null; deliveries: { ts: number; event: string; result: string; detail: string }[]; secret?: string }

function Copyable({ text }: { text: string }) {
  const [ok, setOk] = useState(false);
  return (
    <span className="copyable">
      <code className="mono">{text}</code>
      <button className="icon-btn sm" aria-label="Nusxalash" title="Nusxalash" onClick={() => navigator.clipboard?.writeText(text).then(() => { setOk(true); setTimeout(() => setOk(false), 1400); }).catch(() => {})}>
        {ok ? '✓' : <Copy size={14} />}
      </button>
    </span>
  );
}

function WebhookRow({ c }: { c: ProjectCtx }) {
  const [h, setH] = useState<Hook | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [off, setOff] = useState(false);
  useEffect(() => { get<Hook>(`/api/v1/apps/${c.name}/webhook`).then(setH).catch((e) => setErr(String(e.message || e))); }, [c.name]);
  async function set(body: object) {
    setBusy(true); setErr('');
    try { setH(await post<Hook>(`/api/v1/apps/${c.name}/webhook`, body)); c.reload(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  return (
    <Row label="GitHub webhook" help="Push bo'lishi bilan deploy (avto-deploy esa har daqiqada tekshiradi). Webhook URL va kalitni repo → Settings → Webhooks'ga qo'shing; Content type: application/json.">
      {!h ? (err ? <span className="hint var-err">{err}</span> : <span className="dim">Yuklanmoqda…</span>) : (
        <div className="stack">
          <div className="inline">
            <span className={`status st-${h.enabled ? 'ok' : 'mute'}`}><i />{h.enabled ? 'Yoqilgan' : "O'chiq"}</span>
            {h.enabled ? <>
              <button className="btn btn-sm" disabled={busy} onClick={() => set({ rotate: true })}><RefreshCw size={14} />Kalitni yangilash</button>
              <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => setOff(true)}>O'chirish</button>
            </> : <button className="btn btn-sm" disabled={busy} onClick={() => set({ enabled: true })}><Webhook size={14} />Yoqish</button>}
          </div>
          {h.enabled && (h.url ? <Copyable text={h.url} /> : <span className="hint">Webhook URL Cloudflare ulangandan keyin paydo bo'ladi (GitHub serverga internetdan kirishi kerak).</span>)}
          {h.secret && <div className="notice notice-warn" style={{ flexDirection: 'column', gap: 6 }}><b>Maxfiy kalit — faqat hozir ko'rsatiladi</b><Copyable text={h.secret} /></div>}
          {h.deliveries.length > 0 && (
            <ul className="mini-list">
              {h.deliveries.slice(0, 4).map((x, i) => <li key={i}><span className="dim" title={stamp(x.ts)}>{ago(x.ts)}</span><span className="mono">{x.event}</span><span>{x.result}</span></li>)}
            </ul>
          )}
          {err && <span className="hint var-err">{err}</span>}
        </div>
      )}
      {off && <Confirm title="Webhook o'chirilsinmi?" action="O'chirish" danger onClose={() => setOff(false)} onConfirm={() => set({ enabled: false })}>
        <span>GitHub push'lari endi deployni boshlamaydi. Kalit o'chiriladi — qayta yoqsangiz yangi kalitni GitHub'ga kiritishingiz kerak.</span>
      </Confirm>}
    </Row>
  );
}

const GH_KEY_ERR: Record<string, string> = {
  github_not_connected: "Avval Profil sahifasida GitHub'ni ulang, so'ng shu yerda kalitni avtomatik qo'shing.",
  github_repo_admin: "Bu repoda admin huquqingiz yo'q: kalitni repo egasi qo'shishi kerak.",
  github_key: "GitHub kalitni qabul qilmadi. Ochiq kalitni qo'lda Deploy keys'ga qo'shing.",
};

function DeployKeyRow({ c }: { c: ProjectCtx }) {
  const [key, setKey] = useState('');
  const [err, setErr] = useState(() => GH_KEY_ERR[new URLSearchParams(location.search).get('keyerr') || ''] || '');
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(false);
  const gh = /^git@github\.com:([\w.-]+\/[\w.-]+?)(\.git)?$/.exec(c.app.repo || '')?.[1];
  return (
    <Row label="Deploy kaliti (yopiq repolar)" help="Yopiq repo uchun repo manzilini git@github.com:egasi/repo.git ko'rinishiga o'zgartiring va shu ochiq kalitni repo → Settings → Deploy keys'ga qo'shing. Yopiq kalit serverdan chiqmaydi.">
      <div className="stack">
        {key ? <Copyable text={key} /> : <button className="btn btn-sm" disabled={busy} onClick={async () => {
          setBusy(true); setErr('');
          try { setKey((await post<{ public_key: string }>(`/api/v1/apps/${c.name}/deploykey`)).public_key); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
        }}><KeyRound size={14} />Ochiq kalitni ko'rsatish</button>}
        {gh && (added ? <span className="hint">Kalit {gh} repoga qo'shildi, endi deploy qiling.</span> : <button className="btn btn-sm" disabled={busy} onClick={async () => {
          setBusy(true); setErr('');
          try { await post('/api/me/github/deploykey', { app: c.name, repo: gh }); setAdded(true); }
          catch (e) { const m = e instanceof Error ? e.message : String(e); setErr(GH_KEY_ERR[m] || m); } finally { setBusy(false); }
        }}><Github size={14} />GitHub'ga avtomatik qo'shish</button>)}
        {err && <span className="hint var-err">{err}</span>}
      </div>
    </Row>
  );
}

export default function ProjectSettings({ c }: { c: ProjectCtx }) {
  const a = c.app;
  const lim = useSession().user.limits;
  const init = {
    repo: a.repo, branch: a.branch, root_dir: a.root_dir || '', type: a.type || '', node_version: a.node_version || '', port: a.port || 0, public: a.public ?? null,
    mem_mb: a.mem_mb, cpus: a.cpus, volume: a.volume || '', health_path: a.health_path || '', watch_paths: a.watch_paths || '',
  };
  const [f, setF] = useState(init);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [danger, setDanger] = useState<'stop' | 'delete' | null>(null);
  const [moving, setMoving] = useState(false);
  const place = placeOf(c.groups, a.name);
  const sig = JSON.stringify(init);
  useEffect(() => { setF(JSON.parse(sig)); }, [sig]);
  const changed = (Object.keys(init) as (keyof typeof init)[]).filter((k) => f[k] !== init[k]);
  const maxMem = lim?.mem_mb ?? 16384;
  const maxCpu = lim ? lim.cpu_pct / 100 : 16;
  const siteLocked = SITE_REQUIRED.includes(f.type || a.current?.type || '');
  // "Sozlamalardan qidirish": a section without the words in it hides; a row that doesn't match inside one that does fades
  const [q, setQ] = useState('');
  const [hidden, setHidden] = useState<string[]>([]);
  const body = useRef<HTMLDivElement>(null);
  const [cur, goTo] = useSpy(body, SECTIONS.map(([k]) => k));
  useEffect(() => {
    const s = q.trim().toLowerCase();
    const off: string[] = [];
    for (const [k] of SECTIONS) {
      const el = body.current?.querySelector<HTMLElement>(`#s-${k}`);
      if (!el) continue;
      const hit = !s || (el.textContent || '').toLowerCase().includes(s);
      el.hidden = !hit;
      if (!hit) off.push(k);
    }
    setHidden(off);
  }, [q]);

  async function save(body: object, note: string) {
    setBusy(true); setMsg(null);
    try { await post(`/api/v1/apps/${c.name}/settings`, body); setMsg({ ok: true, text: note }); c.reload(); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); }
  }
  const saveForm = () => save(Object.fromEntries(changed.map((k) => [k, k === 'type' ? f.type || null : f[k]])), "Saqlandi — o'zgarishlar keyingi deploydan kuchga kiradi");
  const errText = (m: string) => ({
    over_quota_mem: "RAM ulushingiz yetmaydi — boshqa loyihalaringiz bilan birga ulushdan oshib ketadi",
    over_quota_cpu: "CPU ulushingiz yetmaydi — boshqa loyihalaringiz bilan birga ulushdan oshib ketadi",
    plan: "Faqat standart rejalardan birini tanlash mumkin",
  }[m] || m);

  return (
    <div className="settings">
      <div className="settings-filter">
        <Search size={15} />
        <input aria-label="Sozlamalardan qidirish" placeholder="Sozlamalardan qidirish…" value={q} onChange={(e) => setQ(e.target.value)} />
        {q && <button className="linkish" onClick={() => setQ('')}>Tozalash</button>}
      </div>
      <nav className="settings-nav" aria-label="Sozlamalar bo'limlari">
        {SECTIONS.filter(([k]) => k !== 'env' || !a.env_admin?.hidden).map(([k, l, Icon]) => (
          <a key={k} href={`#s-${k}`} aria-current={cur === k ? 'true' : undefined} className={`${k === 'danger' ? 'danger' : ''}${hidden.includes(k) ? ' off' : ''}`}
            onClick={(e) => { e.preventDefault(); goTo(k); }}><Icon size={16} strokeWidth={1.9} /><span>{l}</span></a>
        ))}
      </nav>
      <div className="settings-body" ref={body}>
        {msg && <Flash msg={{ ...msg, text: errText(msg.text) }} onClose={() => setMsg(null)} />}
        {q && hidden.length === SECTIONS.length && <div className="dim" style={{ padding: '8px 2px' }}>«{q}» bo'yicha sozlama topilmadi</div>}

        <div id="s-source"><Block title="Manba">
          <Row label="Repozitoriy" help="Boshqa repoga ulash mumkin: https://github.com/egasi/repo yoki yopiq repo uchun git@github.com:egasi/repo.git.">
            <span className="src-repo">
              <Github size={16} />
              <input className="input input-sm mono" aria-label="Repozitoriy" value={f.repo} onChange={(e) => setF({ ...f, repo: e.target.value.trim() })} spellCheck={false} />
            </span>
          </Row>
          <Row label="Branch" help="Shu branchga push qilinganda servis o'zi qayta deploy bo'ladi (avto-deploy yoqiq bo'lsa).">
            <input className="input input-sm mono" aria-label="Branch" value={f.branch} onChange={(e) => setF({ ...f, branch: e.target.value.trim() })} spellCheck={false} />
          </Row>
          <Row label="Avto-deploy" help={<>Har daqiqada <span className="mono">{a.branch}</span> tekshiriladi; yangi commit bo'lsa deploy boshlanadi. Xato bo'lsa eski versiya ishlashda qoladi.</>}>
            <button className="switch" role="switch" aria-checked={!!a.autodeploy} aria-label="Avto-deploy" disabled={busy}
              onClick={() => save({ autodeploy: !a.autodeploy }, a.autodeploy ? "Avto-deploy o'chirildi" : 'Avto-deploy yoqildi')} />
          </Row>
          <Row label="Qayta deploy" help="Branchdagi oxirgi commitni hozir qayta yig'ib ishga tushiradi.">
            <button className="btn btn-sm" disabled={!c.canDeploy || !!c.busy} onClick={() => c.deploy()}><RefreshCw size={14} />Qayta deploy qilish</button>
          </Row>
          <Row label="Loyiha papkasi" help="Monorepo uchun (masalan backend yoki apps/web). Bo'sh — repo ildizi yoki avtomatik topiladi.">
            <input className="input input-sm mono" aria-label="Loyiha papkasi" placeholder="(repo ildizi)" value={f.root_dir} onChange={(e) => setF({ ...f, root_dir: e.target.value.trim() })} spellCheck={false} />
          </Row>
          <Row label="Kuzatiladigan papkalar" help={<>Push faqat shu yo'llarga tegsa deploy bo'ladi — bitta repodagi bir nechta servis uchun. Har qatorda bittadan: <span className="mono">backend/</span>, <span className="mono">*.py</span>, istisno: <span className="mono">!docs/**</span>. Bo'sh — har push deploy.</>}>
            <div className="stack">
              <textarea className="input input-sm mono" aria-label="Kuzatiladigan papkalar" rows={3} placeholder={f.root_dir ? `${f.root_dir}/` : 'backend/'} value={f.watch_paths}
                onChange={(e) => setF({ ...f, watch_paths: e.target.value })} spellCheck={false} />
              {a.watch_skip && <span className="hint">Oxirgi o'tkazib yuborilgan push: <span className="mono">{a.watch_skip.sha.slice(0, 7)}</span> · <span title={stamp(a.watch_skip.ts)}>{ago(a.watch_skip.ts)}</span></span>}
            </div>
          </Row>
          <WebhookRow c={c} />
          <DeployKeyRow c={c} />
        </Block></div>

        <div id="s-build"><Block title="Build">
          <Row label="Freymvork" help={a.current?.type ? <>Oxirgi deployda aniqlangan: <span className="mono">{a.current.type}</span></> : 'requirements.txt, package.json, index.html yoki Dockerfile bo\'yicha aniqlanadi.'}>
            <select className="input input-sm" aria-label="Freymvork" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </Row>
          <Row label="Node versiyasi" help={<>Avtomatik: <span className="mono">.nvmrc</span>, <span className="mono">package.json → engines.node</span> yoki <span className="mono">render.yaml</span> bo'yicha, bo'lmasa 22 (LTS). Repoda Dockerfile bo'lsa, o'sha ishlatiladi.</>}>
            <select className="input input-sm" aria-label="Node versiyasi" value={f.node_version} onChange={(e) => setF({ ...f, node_version: e.target.value })}>
              <option value="">Avtomatik (loyihadan)</option>{NODE_VERSIONS.map((v) => <option key={v} value={v}>Node {v}</option>)}
            </select>
          </Row>
        </Block></div>

        <div id="s-network"><Block title="Tarmoq">
          <Row label="Port" help={<>Ilova <span className="mono">0.0.0.0:$PORT</span> da tinglashi kerak. 0 — avtomatik (shablonlar 8000, Dockerfile'da EXPOSE).</>}>
            <NumInput className="input input-sm mono" label="Port" min={0} max={65535} value={f.port} onChange={(n) => setF({ ...f, port: n })} style={{ maxWidth: 140 }} />
          </Row>
          <Row label="Sayt sifatida ochish" help={siteLocked ? 'Veb-freymvorklar har doim sayt sifatida ochiladi.' : "Bot va workerlar uchun «Yo'q» — tashqi manzil berilmaydi, sog'liq tekshiruvi HTTP so'ramaydi."}>
            <select className="input input-sm" aria-label="Sayt sifatida ochish" disabled={siteLocked} value={f.public === null ? 'auto' : f.public ? 'yes' : 'no'}
              onChange={(e) => setF({ ...f, public: e.target.value === 'auto' ? null : e.target.value === 'yes' ? 1 : 0 })}>
              <option value="auto">Avtomatik (turiga qarab)</option><option value="yes">Ha — subdomen bilan</option><option value="no">Yo'q — ichki servis</option>
            </select>
          </Row>
          <Row label="Health tekshiruv yo'li" help={<>Yangi versiya shu manzilda 2xx/3xx javob bermaguncha trafik unga o'tmaydi (120 soniyagacha kutiladi). Bo'sh — <span className="mono">/</span> dagi istalgan javob yetarli.</>}>
            <input className="input input-sm mono" aria-invalid={!HEALTH_OK.test(f.health_path)} aria-label="Health tekshiruv yo'li" placeholder="/health" value={f.health_path}
              onChange={(e) => setF({ ...f, health_path: e.target.value.trim() })} spellCheck={false} style={{ maxWidth: 260 }} />
          </Row>
          <Row label="Domenlar" help={a.url ? a.url.replace(/^https?:\/\//, '') : undefined}><button className="linkish" onClick={() => c.go('domains')}>Domenlarni sozlash →</button></Row>
        </Block></div>

        <div id="s-resources"><Block title="Resurs rejasi" sub={lim ? `Ulushingiz: ${memText(maxMem)} RAM · ${maxCpu} yadro CPU — barcha servislaringiz uchun birga` : undefined}>
          <div className="plan-pick" role="radiogroup" aria-label="Resurs rejasi">
            {PLANS.map((p) => {
              const on = p.mem === f.mem_mb && Math.abs(p.cpu - f.cpus) < 1e-9;
              const over = p.mem > maxMem || p.cpu > maxCpu + 1e-9;
              return (
                <button key={p.id} type="button" role="radio" aria-checked={on} className="size-card" disabled={over || !c.isOwner}
                  title={over ? 'Ulushingizdan katta' : undefined} onClick={() => setF({ ...f, mem_mb: p.mem, cpus: p.cpu })}>
                  <b>{p.name}</b><span className="num">{memText(p.mem)} RAM · {p.cpu} CPU</span><span className="dim">{p.fits}</span>
                </button>
              );
            })}
          </div>
          {!planOf(init.mem_mb, init.cpus) && <p className="hint" style={{ margin: '10px 0 0' }}>Hozirgi hajm ({init.mem_mb} MB · {init.cpus} CPU) standart rejalarga kirmaydi — bittasini tanlang.</p>}
          <p className="hint" style={{ margin: '10px 0 0' }}>Konteyner RAM chegarasidan oshsa, Docker uni qayta ishga tushiradi. Yangi reja keyingi deploydan kuchga kiradi.</p>
        </Block></div>

        <div id="s-disk"><Block title="Doimiy disk" sub="Deploylar orasida saqlanadigan papka: Telegram sessiyalari, yuklangan fayllar, SQLite.">
          <Row label="Disk papkasi" help={<>Konteyner ichidagi papka, masalan <span className="mono">/data</span>. Kod papkasi (<span className="mono">/app</span>) yoki tizim papkalari bo'lmaydi. Disk ulangan servis yangilanganda eski versiya avval to'xtaydi — bir necha soniya uzilish bo'ladi, lekin fayllar ikki nusxadan buzilmaydi.</>}>
            <div className="stack">
              <span className="inline">
                <input className="input input-sm mono" aria-invalid={!volOk(f.volume)} aria-label="Disk papkasi" placeholder="(disk yo'q)" value={f.volume}
                  onChange={(e) => setF({ ...f, volume: e.target.value.trim() })} spellCheck={false} style={{ maxWidth: 260 }} />
                {!f.volume && !init.volume && <button className="btn btn-sm" onClick={() => setF({ ...f, volume: '/data' })}><HardDrive size={14} />/data qo'shish</button>}
              </span>
              {!volOk(f.volume) && <span className="hint var-err">Masalan /data yoki /app/storage — tizim papkalari mumkin emas</span>}
              {a.disk?.exists && <span className="hint">Band: <b>{a.disk.bytes != null ? bytesText(a.disk.bytes) : '—'}</b>{!a.volume && ' · disk uzilgan, ma\'lumot saqlanib turibdi — papkani qayta kiritsangiz yana ulanadi'}</span>}
              {init.volume && !f.volume && <span className="hint">Disk uziladi, lekin ma'lumot o'chmaydi. Butunlay o'chirish — faqat servis bilan birga.</span>}
            </div>
          </Row>
        </Block></div>

        {!a.env_admin?.hidden && <div id="s-env"><Block title="O'zgaruvchilar">
          <Row label="Muhit o'zgaruvchilari" help="Konteynerga deploy paytida beriladi."><button className="linkish" onClick={() => c.go('variables')}>{a.env.length} ta o'zgaruvchi →</button></Row>
        </Block></div>}

        <div id="s-cron"><Block flush title="Rejali ishlar" sub="Shu servis ichida jadval bo'yicha ishlaydigan buyruqlar: zaxira, hisobot, tozalash.">
          <CronList app={a.name} />
        </Block></div>

        <div id="s-general"><Block title="Umumiy">
          <Row label="Servis nomi" help="Subdomen va konteyner nomi shundan olinadi; o'zgartirib bo'lmaydi."><code className="mono">{a.name}</code></Row>
          <Row label="Loyiha va muhit" help="Servis qaysi loyiha doskasida turishi. Manzil va konteyner o'zgarmaydi.">
            <span className="inline">{place ? <span>{place.group.name} / {place.env.name}</span> : <span className="dim">Loyihasiz</span>}
              <button className="btn btn-sm" onClick={() => setMoving(true)}>Ko'chirish</button></span>
          </Row>
          <Row label="Yaratgan"><span>@{a.created_by} · <span title={stamp(a.created_at)}>{ago(a.created_at)}</span></span></Row>
          <Row label="Sizning huquqingiz"><span>{c.admin ? 'Super admin' : { owner: 'Egasi', deploy: 'Deploy', view: "Ko'rish" }[c.role]}</span></Row>
        </Block></div>

        <div id="s-danger"><Block title="Xavfli zona">
          <div className="danger-zone">
            {c.canDeploy && a.current?.container && (
              <Row label="Servisni to'xtatish" help="Konteyner to'xtaydi, sayt javob bermaydi. «Qo'lda deploy» menyusidan qayta ishga tushirish mumkin.">
                <button className="btn btn-sm btn-danger" onClick={() => setDanger('stop')}><Square size={14} />To'xtatish</button>
              </Row>
            )}
            <Row label="Servisni o'chirish" help="Konteyner, sayt manzili, deploylar, obrazlar, env va paneldagi fayl tahrirlari butunlay o'chadi. GitHub'dagi repo o'zgarmaydi. Qaytarib bo'lmaydi.">
              <button className="btn btn-sm btn-solid-danger" onClick={() => setDanger('delete')}><Trash2 size={14} />Servisni o'chirish</button>
            </Row>
          </div>
        </Block></div>
      </div>

      {changed.length > 0 && (
        <div className="savebar" role="region" aria-label="Saqlanmagan sozlamalar">
          <span className="grow"><b>{changed.length} ta sozlama o'zgardi</b><span className="dim"> · keyingi deploydan kuchga kiradi</span></span>
          <button className="btn btn-sm" disabled={busy} onClick={() => setF(init)}>Bekor qilish</button>
          <button className="btn btn-sm btn-primary" disabled={busy || !f.repo || !f.branch || !numOk([f.port, 0, 65535]) || !volOk(f.volume) || !HEALTH_OK.test(f.health_path)} onClick={saveForm}><Save size={15} />Saqlash</button>
        </div>
      )}

      {moving && <MoveDialog app={a.name} groups={c.groups} current={place?.env.id ?? null} onClose={() => setMoving(false)}
        onMoved={() => { setMoving(false); c.reload(); c.reloadGroups(); }} />}
      {danger === 'stop' && (
        <Confirm title="Servis to'xtatilsinmi?" action="To'xtatish" danger onClose={() => setDanger(null)}
          onConfirm={() => c.act("To'xtatish", `/api/v1/apps/${c.name}/control`, { op: 'stop' })}>
          <span><b>{c.name}</b> konteyneri to'xtaydi va {a.url ? 'sayt ochilmay qoladi' : 'ishlashdan to\'xtaydi'}. Keyingi deploy yoki «Ishga tushirish» uni qayta yoqadi.</span>
        </Confirm>
      )}
      {danger === 'delete' && (
        <Confirm title="Loyihani o'chirish" action="Butunlay o'chirish" danger typed={c.name} onClose={() => setDanger(null)}
          onConfirm={async () => { await post(`/api/v1/apps/${c.name}/delete`, { confirm: c.name }); navigate(place ? `/project/${place.group.id}` : '/'); }}>
          <span>Bu amal <b>qaytarib bo'lmaydi</b>. {a.deploys.length} ta deploy, {a.env.length} ta o'zgaruvchi, Docker obrazlari{a.disk?.exists ? ', doimiy disk ichidagi barcha fayllar' : ''} va {a.url ? 'domen marshruti' : 'konteyner'} o'chiriladi.</span>
        </Confirm>
      )}
    </div>
  );
}
