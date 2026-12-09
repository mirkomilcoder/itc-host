import Select from '../Select';
import { useEffect, useState, type ReactNode } from 'react';
import { Github, Plus, Trash2 } from 'lucide-react';
import { get, post, type Group } from '../api';
import { useData } from '../data';
import { navigate } from '../ui';
import { useSession } from '../App';
import { memText, PLANS, type Plan } from '../plans';
import { DB_KINDS, KINDS, type Kind } from './groups';
import { ConnectNotice, RepoPicker, type Repo } from './GitHubRepos';
import NewPicker from './NewPicker';
import { DB_NAME_PATTERN, dbErr } from './DbTools';

const CREATE_ERR: Record<string, string> = {
  over_quota_mem: "RAM ulushingizdan ko'p so'raldi", over_quota_cpu: "CPU ulushingizdan ko'p so'raldi",
  too_many_projects: 'Servislar soni chegarasiga yetdingiz', name: "Nom noto'g'ri: 3–32 belgi, kichik lotin harflari, raqam va \"-\"",
};

const RUNTIMES: Record<Kind, [string, string][]> = {
  static: [['static', 'Statik (HTML / React / Vue build)']],
  web: [['', 'Avtomatik aniqlash'], ['django', 'Django'], ['fastapi', 'FastAPI'], ['flask', 'Flask'], ['node', 'Node.js (server)'], ['spa', 'Frontend (Vite / React build)'], ['dockerfile', 'Dockerfile']],
  private: [['', 'Avtomatik aniqlash'], ['django', 'Django'], ['fastapi', 'FastAPI'], ['flask', 'Flask'], ['node', 'Node.js'], ['dockerfile', 'Dockerfile']],
  worker: [['bot', 'Python bot / ishchi'], ['dockerfile', 'Dockerfile'], ['node', 'Node.js']],
};

/** Instance sizes, like Render's instance types; anything above the developer's share is greyed out. */

const envQuery = () => new URLSearchParams(location.search).get('env') || '';
const qs = { get: (k: string) => new URLSearchParams(location.search).get(k) };

/** One Render-style form section: title and explanation on the left, controls on the right. */
function Row({ title, about, children }: { title: string; about?: ReactNode; children: ReactNode }) {
  return (
    <div className="form-row">
      <div><b>{title}</b>{about && <span className="hint" style={{ display: 'block', marginTop: 4 }}>{about}</span>}</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>{children}</div>
    </div>
  );
}

/** Where the new service goes: an environment of a project the user manages, or nowhere. */
function PlaceSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const groups = useData<{ projects: Group[] }>('/api/projects');
  const opts = (groups.data?.projects || []).filter((g) => g.can_manage).flatMap((g) => g.envs.map((e) => [String(e.id), `${g.name} / ${e.name}`]));
  return (
    <Select className="input" aria-label="Loyiha" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">— Loyihasiz —</option>
      {opts.map(([id, l]) => <option key={id} value={id}>{l}</option>)}
    </Select>
  );
}

const DB_SIZES: [number, string][] = [[128, 'Mikro'], [256, 'Kichik'], [512, 'Standart'], [1024, "O'rta"], [2048, 'Katta']];

function NewDatabase({ kind }: { kind: string }) {
  const [, , label, about] = DB_KINDS.find(([k]) => k === kind) || DB_KINDS[0];
  const groups = useData<{ projects: Group[] }>('/api/projects');
  const [name, setName] = useState('');
  const [env, setEnv] = useState(envQuery);
  const [mem, setMem] = useState(kind === 'redis' ? 128 : 256);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    // the database goes onto the chosen project's board, and we go back to that board
    const eid = Number(env) || null;
    const pid = eid ? groups.data?.projects.find((g) => g.envs.some((x) => x.id === eid))?.id : undefined;
    try {
      await post('/api/me/databases', { name, kind, mem_mb: mem, ...(eid ? { env: eid } : {}) });
      navigate(pid ? `/project/${pid}` : '/projects');
    } catch (x) { setErr(dbErr(x)); setBusy(false); }
  }
  return (
    <form onSubmit={submit} style={{ display: 'contents' }}>
      <div className="page-head"><div className="grow"><h1>Yangi {label}</h1><p>{about}</p></div></div>
      <div className="card card-pad">
        <Row title="Nomi" about="3–32 belgi: kichik lotin harflari, raqam va '-'. Harf bilan boshlanib, harf yoki raqam bilan tugasin.">
          <input className="input" required pattern={DB_NAME_PATTERN} value={name} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder="masalan: kafe-db" />
        </Row>
        <Row title="Loyiha" about="Baza shu loyiha doskasida chiqadi.">
          <PlaceSelect value={env} onChange={setEnv} />
        </Row>
        <Row title="Xotira (RAM)" about="Bazaga ajratiladigan RAM sizning umumiy ulushingizdan olinadi. Disk hajmi cheklanmagan.">
          <div className="chips">{DB_SIZES.filter(([m]) => kind !== 'mongodb' || m >= 256).map(([m, l]) => <button key={m} type="button" aria-pressed={mem === m} onClick={() => setMem(m)}>{l} · {memText(m)}</button>)}</div>
        </Row>
      </div>
      <div className="notice" style={{ fontSize: 13.5 }}>Parol avtomatik yaratiladi. Baza tayyor bo'lgach, doskada uni bosing: «Ulanish» bo'limida host, port, foydalanuvchi va parol, «Konsol»da SQL, «Sozlamalar»da servisga ulash bor.</div>
      {err && <div className="notice notice-bad" role="alert">{err}</div>}
      <div className="form-actions"><button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Yaratilmoqda… (1–2 daqiqa)' : `${label} yaratish`}</button></div>
    </form>
  );
}

function NewServiceForm({ kind }: { kind: Kind }) {
  const K = KINDS[kind];
  const lim = useSession().user.limits;
  const maxMem = lim?.mem_mb ?? 16384, maxCpu = lim ? lim.cpu_pct / 100 : 16;
  const fits = (p: Plan) => p.mem <= maxMem && p.cpu <= maxCpu + 1e-9;
  const [repo, setRepo] = useState(() => qs.get('repo') || '');
  const [src, setSrc] = useState<'github' | 'url'>('github');
  const [picked, setPicked] = useState<Repo | null>(null);
  const [name, setName] = useState('');
  const [branch, setBranch] = useState('main');
  const [rootDir, setRootDir] = useState('');
  // a template (Shablonlar) opens this form with the runtime and starter variables filled in
  const [type, setType] = useState(() => { const t = qs.get('type'); return RUNTIMES[kind].some(([v]) => v === t) ? t! : RUNTIMES[kind][0][0]; });
  const [size, setSize] = useState(() => Math.max(0, ...PLANS.map((p, i) => (p.mem <= 512 && fits(p) ? i : 0))));
  const [env, setEnv] = useState(envQuery());
  const groups = useData<{ projects: Group[] }>('/api/projects');
  const [vars, setVars] = useState<[string, string][]>(() => (qs.get('vars') || '').split(';').filter((x) => x.includes('='))
    .map((x) => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)] as [string, string]));
  const [auto, setAuto] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // opened with ?repo=https://github.com/owner/name: that repo is already chosen, never asked again
  useEffect(() => {
    const m = (qs.get('repo') || '').match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/);
    if (!m) return;
    get<{ repos: Repo[] }>('/api/me/github/repos').then((d) => {
      const r = d.repos.find((x) => x.full_name.toLowerCase() === m[1].toLowerCase());
      if (r) { setPicked(r); setBranch(r.branch); setName((n) => n || guess(r.full_name)); } else setSrc('url');
    }).catch(() => setSrc('url'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const guess = (r: string) => r.replace(/\/+$/, '').split('/').pop()?.replace(/\.git$/, '').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^[^a-z]+/, '').slice(0, 32) || '';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    const { mem: mem_mb, cpu: cpus } = PLANS[size];
    const body: Record<string, unknown> = {
      name, repo: repo.trim(), branch: branch.trim() || 'main', type: type || null, root_dir: rootDir.trim(),
      mem_mb, cpus, autodeploy: auto, env: Object.fromEntries(vars.filter(([k]) => k.trim()).map(([k, v]) => [k.trim(), v])),
    };
    if (kind === 'private' || kind === 'worker') body.public = false;
    const priv = src === 'github' && picked?.private;
    if (src === 'github') {
      if (!picked) { setErr('Repo tanlang'); setBusy(false); return; }
      body.repo = priv ? `git@github.com:${picked.full_name}.git` : `https://github.com/${picked.full_name}`;
      if (priv) body.deploy = false; // the deploy key goes on the repo first
    }
    try {
      await post('/api/v1/apps', body);
      if (env) await post('/api/projects/place', { app: name, env: Number(env) }).catch(() => undefined);
      if (priv && picked) {
        try {
          await post('/api/me/github/deploykey', { app: name, repo: picked.full_name });
          await post(`/api/v1/apps/${name}/deploy`, {});
        } catch (x) {
          const m = x instanceof Error ? x.message : String(x);
          navigate(`/projects/${name}/settings?keyerr=${encodeURIComponent(m)}`);
          return;
        }
      }
      // back on the project board, with the new service's deploys open
      const pid = env ? groups.data?.projects.find((g) => g.envs.some((e) => String(e.id) === env))?.id : undefined;
      navigate(pid ? `/project/${pid}?s=${encodeURIComponent(name)}` : `/projects/${name}`);
    } catch (x) {
      const m = x instanceof Error ? x.message : String(x);
      setErr(CREATE_ERR[m] || m); setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} style={{ display: 'contents' }}>
      <div className="page-head">
        <span className="ph-icon"><K.icon size={24} strokeWidth={1.9} /></span>
        <div className="grow"><h1>Yangi {K.label.toLowerCase()}</h1><p>{K.about}</p></div>
      </div>

      <div className="card card-pad">
        <Row title="Manba kod" about={src === 'github' ? "GitHub repolaringiz, private ham. Private repoga faqat o'qish huquqli deploy kaliti o'zi qo'shiladi." : "Istalgan ochiq Git repozitoriy manzili."}>
          <ConnectNotice />
          <div className="seg" role="tablist" style={{ alignSelf: 'flex-start' }}>
            <button type="button" role="tab" aria-selected={src === 'github'} onClick={() => setSrc('github')}><Github size={15} />GitHub repolarim</button>
            <button type="button" role="tab" aria-selected={src === 'url'} onClick={() => setSrc('url')}>Ochiq URL</button>
          </div>
          {src === 'github' && (
            <RepoPicker back={location.pathname} selected={picked?.full_name || ''} onPick={(r) => {
              setPicked(r); setBranch(r.branch);
              const g = guess(r.full_name);
              if (!name || name === guess(picked?.full_name || '')) setName(g);
            }} />
          )}
          {src === 'url' && <div style={{ position: 'relative' }}>
            <Github size={18} style={{ position: 'absolute', left: 12, top: 14, color: 'var(--dim)' }} />
            <input className="input" style={{ paddingLeft: 38 }} required placeholder="https://github.com/egasi/repo" value={repo} aria-label="Repozitoriy manzili"
              onChange={(e) => { setRepo(e.target.value); if (!name || name === guess(repo)) setName(guess(e.target.value)); }} />
          </div>}
        </Row>
        <Row title="Nomi" about={kind === 'web' || kind === 'static' ? <>Servis manzili: <span className="mono">&lt;nom&gt;.&lt;domen&gt;</span>. 3–32 belgi, kichik lotin harflari, raqam va "-".</> : '3–32 belgi, kichik lotin harflari, raqam va "-".'}>
          <input className="input" required pattern="[a-z][a-z0-9-]{2,31}" aria-label="Servis nomi" value={name} onChange={(e) => setName(e.target.value)} placeholder="masalan: kafe-sayt" />
        </Row>
        <Row title="Loyiha" about="Servisni loyiha va muhitga joylang. Keyin ham ko'chirish mumkin.">
          <PlaceSelect value={env} onChange={setEnv} />
        </Row>
        <Row title="Tarmoq (branch)" about="Shu tarmoqqa push qilinganda servis yangilanadi.">
          <input className="input mono" aria-label="Branch" value={branch} onChange={(e) => setBranch(e.target.value)} />
        </Row>
        <Row title="Ildiz papka" about="Ixtiyoriy. Kod repo ichidagi papkada bo'lsa (masalan backend yoki apps/web). Bo'sh qolsa o'zi topadi.">
          <input className="input mono" aria-label="Ildiz papka" placeholder="masalan: backend" value={rootDir} onChange={(e) => setRootDir(e.target.value)} />
        </Row>
        <Row title="Runtime" about="Avtomatik: requirements.txt, package.json, index.html yoki Dockerfile bo'yicha aniqlanadi.">
          <Select className="input" aria-label="Runtime" value={type} onChange={(e) => setType(e.target.value)} disabled={RUNTIMES[kind].length < 2}>
            {RUNTIMES[kind].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
        </Row>
      </div>

      <div className="card card-pad">
        <Row title="Resurslar" about={lim ? `Sizning ulushingiz: ${maxMem} MB RAM · ${maxCpu.toFixed(1)} CPU.` : 'Servisga ajratiladigan RAM va CPU.'}>
          <div className="size-grid" role="radiogroup" aria-label="Resurs hajmi">
            {PLANS.map((s, i) => (
              <button key={s.id} type="button" role="radio" aria-checked={size === i} className="size-card" disabled={!fits(s)} onClick={() => setSize(i)}>
                <b>{s.name}</b><span className="num">{memText(s.mem)} RAM · {s.cpu} CPU</span><span className="dim">{s.fits}</span>
              </button>
            ))}
          </div>
        </Row>
      </div>

      <div className="card card-pad">
        <Row title="Muhit o'zgaruvchilari" about="Kalit va qiymatlar konteynerga env sifatida beriladi. Keyin ham Environment bo'limida o'zgartirish mumkin.">
          {vars.map(([k, v], i) => (
            <div key={i} className="env-pair">
              <input className="input mono" placeholder="KALIT" aria-label="Kalit" value={k} onChange={(e) => setVars(vars.map((p, j) => (j === i ? [e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'), p[1]] : p)))} />
              <input className="input mono" placeholder="qiymat" aria-label="Qiymat" value={v} onChange={(e) => setVars(vars.map((p, j) => (j === i ? [p[0], e.target.value] : p)))} />
              <button type="button" className="icon-btn" aria-label="O'chirish" onClick={() => setVars(vars.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
            </div>
          ))}
          <button type="button" className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setVars([...vars, ['', '']])}><Plus size={15} />O'zgaruvchi qo'shish</button>
        </Row>
        <Row title="Avtomatik deploy" about={`${branch || 'main'} tarmog'iga yangi commit tushsa, servis o'zi qayta deploy bo'ladi.`}>
          <button type="button" className="switch" role="switch" aria-checked={auto} aria-label="Avtomatik deploy" onClick={() => setAuto(!auto)} />
        </Row>
      </div>

      {err && <div className="notice notice-bad" role="alert">{err}</div>}
      <div className="form-actions">
        <button type="button" className="btn" onClick={() => history.back()}>Orqaga</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Yaratilmoqda…' : `${K.label}ni deploy qilish`}</button>
      </div>
    </form>
  );
}

export default function NewService({ kind }: { kind: string }) {
  if (kind.startsWith('db-')) return <NewDatabase kind={kind.slice(3)} />;
  if (kind in KINDS) return <NewServiceForm kind={kind as Kind} />;
  return <NewPicker />;
}
