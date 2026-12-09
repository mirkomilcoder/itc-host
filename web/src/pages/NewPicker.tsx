import { useEffect, useMemo, useState } from 'react';
import { Boxes, Database, Github, Link2, Lock, Search } from 'lucide-react';
import { get, post, type App, type Group } from '../api';
import { ago, useData } from '../data';
import { navigate } from '../ui';
import { useSession } from '../App';
import { connectUrl, type Repo } from './GitHubRepos';
import { DB_KINDS, errText } from './groups';

type Src = 'github' | 'url' | 'db' | 'empty';
const CREATE_ERR: Record<string, string> = {
  over_quota_mem: "RAM ulushingizdan ko'p so'raldi", over_quota_cpu: "CPU ulushingizdan ko'p so'raldi",
  too_many_projects: 'Servislar soni chegarasiga yetdingiz', name: "Nomni repo nomidan yasab bo'lmadi",
};
const envQuery = () => new URLSearchParams(location.search).get('env') || '';

/** A service name from a repo: lower-case, letters first, 3–32 characters, free on this server. */
export function nameFor(repo: string, taken: Set<string>): string {
  let n = repo.split('/').pop()!.replace(/\.git$/, '').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^[^a-z]+/, '').replace(/-+/g, '-').slice(0, 28).replace(/-$/, '');
  if (n.length < 3) n = (n + '-app').replace(/^-/, 'app');
  let out = n, i = 2;
  while (taken.has(out)) out = `${n}-${i++}`;
  return out;
}

/** Deploy straight away with the defaults the design promises: type, port and domain are detected. */
export async function quickDeploy(repoUrl: string, name: string, branch: string, priv: string | null, small: boolean, envId = 0) {
  // a developer gets Standart, or the biggest smaller plan their share still fits (the gateway decides)
  const body: Record<string, unknown> = { name, repo: repoUrl, branch, type: null, root_dir: '', ...(small ? {} : { mem_mb: 512, cpus: 0.5 }), autodeploy: true, env: {} };
  if (priv) body.deploy = false; // the deploy key goes on the repo first
  await post('/api/v1/apps', body);
  // every service sits on a project board: the one it was added from, or a new project named after it
  let pid: number | null = null;
  try {
    let env = envId || Number(envQuery()) || 0;
    if (!env) { const r = await post<{ project: Group }>('/api/projects', { name, env: 'Production' }); env = r.project.envs[0].id; pid = r.project.id; }
    else pid = (await get<{ projects: Group[] }>('/api/projects')).projects.find((g) => g.envs.some((e) => e.id === env))?.id ?? null;
    await post('/api/projects/place', { app: name, env });
  } catch { /* the service still exists; its page will offer a project */ }
  const board = (rest: string) => (pid ? `/project/${pid}?s=${encodeURIComponent(`${name}/${rest}`)}` : `/projects/${name}/${rest}`);
  if (priv) {
    try {
      await post('/api/me/github/deploykey', { app: name, repo: priv });
      await post(`/api/v1/apps/${name}/deploy`, {});
    } catch (x) {
      navigate(`${board('settings')}${pid ? '&' : '?'}keyerr=${encodeURIComponent(x instanceof Error ? x.message : String(x))}`);
      return;
    }
  }
  navigate(board('deployments'));
}

const triedConnect = () => { try { return sessionStorage.getItem('itc_gh_auto') === '1'; } catch { return true; } };

function GitHubList({ taken, deployed, small }: { taken: Set<string>; deployed: Set<string>; small: boolean }) {
  const link = useData<{ ready: boolean; linked: { login: string } | null }>('/api/me/github');
  const repos = useData<{ repos: Repo[] }>(link.data?.linked ? '/api/me/github/repos' : null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState<[string, string] | null>(null);
  const list = useMemo(() => (repos.data?.repos || []).filter((r) => r.full_name.toLowerCase().includes(q.toLowerCase())).slice(0, 50), [repos.data, q]);
  const linked = link.data?.linked;
  const missing = !!link.data && (!linked || repos.error === 'github_not_connected');
  // signed in before the login asked for repos (or the token was revoked): connect once, by itself.
  // GitHub answers at once when the app already has the grant; not inside Telegram, not in a loop.
  const auto = missing && !!link.data?.ready && !document.documentElement.classList.contains('tg')
    && !new URLSearchParams(location.search).get('github') && !triedConnect();
  useEffect(() => {
    if (!auto) return;
    try { sessionStorage.setItem('itc_gh_auto', '1'); } catch { /* private mode */ }
    location.href = connectUrl('/new');
  }, [auto]);
  if (auto) return <section className="np-panel" aria-label="GitHub repolar"><div className="np-row np-dim">GitHub ulanmoqda…</div></section>;

  if (missing) {
    return (
      <section className="np-panel" aria-label="GitHub repolar">
        <div className="np-empty">
          <span className="lp-ico"><Github size={18} /></span>
          <b>{repos.error === 'github_not_connected' && linked ? 'GitHub ulanishi eskirdi' : 'Repolarga ruxsat bering'}</b>
          <span>{repos.error === 'github_not_connected' && linked
            ? "GitHub tokeni bekor qilingan. Bir marta qayta ulang — repolaringiz shu yerda chiqadi."
            : "Panelga GitHub bilan kirgansiz, lekin repolarni ko'rishga ruxsat hali berilmagan. Bir marta bosing — keyingi kirishlarda o'zi ulanadi. Token faqat serverda saqlanadi."}</span>
          <a className="btn btn-primary" href={connectUrl('/new')}><Github size={16} />GitHub'ni ulash</a>
        </div>
      </section>
    );
  }
  async function deploy(r: Repo) {
    setBusy(r.full_name); setErr(null);
    try {
      await quickDeploy(r.private ? `git@github.com:${r.full_name}.git` : `https://github.com/${r.full_name}`, nameFor(r.full_name, taken), r.branch, r.private ? r.full_name : null, small);
    } catch (x) {
      const m = errText(x); setErr([r.full_name, CREATE_ERR[m] || m]); setBusy('');
    }
  }
  return (
    <section className="np-panel" aria-label="GitHub repolar">
      <div className="np-tools">
        <label className="np-search"><Search size={16} />
          <input aria-label="Repo qidirish" placeholder="Repo qidiring" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        </label>
        {linked && <span className="btn np-acct"><span className="acct-av" style={{ width: 20, height: 20, borderRadius: '50%', fontSize: 11 }}>{linked.login[0].toUpperCase()}</span>{linked.login}</span>}
      </div>
      {!repos.data && !repos.error && <div className="np-row np-dim">Repolar yuklanmoqda…</div>}
      {repos.error && repos.error !== 'github_not_connected' && <div className="np-row np-err">GitHub javob bermadi: {repos.error}</div>}
      {repos.data && list.length === 0 && <div className="np-row np-dim">Repo topilmadi</div>}
      {list.map((r, i) => {
        const [owner, name] = r.full_name.split('/');
        const here = deployed.has(r.full_name.toLowerCase());
        return (
          <div key={r.full_name} className="np-row">
            <div style={{ minWidth: 0 }}>
              <div className="np-repo"><span className="np-dim">{owner} /</span><b className="truncate">{name}</b>{r.private && <span className="np-lock"><Lock size={10} />Private</span>}</div>
              <div className="np-meta">{[r.language, r.pushed_at ? `${ago(Date.parse(r.pushed_at) / 1000)} yangilangan` : ''].filter(Boolean).join(' · ')}</div>
              {err && err[0] === r.full_name && <div className="np-err" style={{ marginTop: 6 }}>{err[1]}</div>}
            </div>
            {/* a repo already on the server can go up again: a second service (another branch, a staging copy) */}
            <span className="np-acts">
              {here && <span className="np-done">Joylangan</span>}
              <button className={`btn${i === 0 && !here ? ' btn-primary' : ''} np-btn`} disabled={!!busy} onClick={() => deploy(r)}>{busy === r.full_name ? 'Boshlanmoqda…' : here ? 'Yana deploy' : 'Deploy'}</button>
            </span>
          </div>
        );
      })}
      <div className="np-foot">
        <span>Repo ko'rinmayaptimi? GitHub ilovasiga unga ruxsat bering.</span>
        <a href="https://github.com/settings/applications" target="_blank" rel="noopener noreferrer"><Github size={14} />GitHub ruxsatlarini sozlash</a>
      </div>
    </section>
  );
}

function UrlForm({ taken, small }: { taken: Set<string>; small: boolean }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <section className="np-panel np-pad" aria-label="Ochiq repo havolasi">
      <form onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr('');
        try { await quickDeploy(url.trim().replace(/\/+$/, ''), nameFor(url.trim().replace(/\/+$/, ''), taken), 'main', null, small); }
        catch (x) { const m = errText(x); setErr(CREATE_ERR[m] || m); setBusy(false); }
      }} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <b>Ochiq Git repozitoriy</b>
        <span className="np-dim" style={{ fontSize: 13.5 }}>GitHub, GitLab yoki Codeberg'dagi ochiq repo. main tarmog'i deploy qilinadi.</span>
        <div className="np-tools" style={{ padding: 0 }}>
          <label className="np-search"><Link2 size={16} /><input required aria-label="Repo havolasi" placeholder="https://github.com/egasi/repo" value={url} onChange={(e) => setUrl(e.target.value)} /></label>
          <button className="btn btn-primary" style={{ height: 40 }} disabled={busy}>{busy ? 'Boshlanmoqda…' : 'Deploy'}</button>
        </div>
        {err && <div className="np-err">{err}</div>}
      </form>
      <div className="np-foot" style={{ margin: '18px -20px -20px' }}>
        <span>Branch, papka, runtime, resurs va o'zgaruvchilarni oldindan tanlamoqchimisiz?</span>
        <a href="/new/web" onClick={(e) => { e.preventDefault(); navigate('/new/web'); }}>Batafsil sozlash</a>
      </div>
    </section>
  );
}

function DbList() {
  const q = envQuery() ? `?env=${envQuery()}` : '';
  return (
    <section className="np-panel" aria-label="Ma'lumotlar bazasi">
      {DB_KINDS.map(([k, Icon, label, about]) => (
        <div key={k} className="np-row">
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', minWidth: 0 }}>
            <span className="lp-ico"><Icon size={18} strokeWidth={1.8} /></span>
            <div style={{ minWidth: 0 }}><div className="np-repo"><b>{label}</b></div><div className="np-meta">{about}</div></div>
          </div>
          <button className="btn np-btn" onClick={() => navigate(`/new/db-${k}${q}`)}>Yaratish</button>
        </div>
      ))}
    </section>
  );
}

function EmptyProject() {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <section className="np-panel np-pad" aria-label="Bo'sh loyiha">
      <form onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr('');
        try { const r = await post<{ project: Group }>('/api/projects', { name: name.trim(), env: 'Production' }); navigate(`/project/${r.project.id}`); }
        catch (x) { setErr(errText(x)); setBusy(false); }
      }} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <b>Bo'sh loyiha</b>
        <span className="np-dim" style={{ fontSize: 13.5 }}>Sayt, API, bot va bazani bitta loyihada yig'ing. Servislarni keyin canvasga qo'shasiz.</span>
        <div className="np-tools" style={{ padding: 0 }}>
          <label className="np-search"><Boxes size={16} /><input required maxLength={40} aria-label="Loyiha nomi" placeholder="masalan: kafe" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <button className="btn btn-primary" style={{ height: 40 }} disabled={busy || !name.trim()}>{busy ? 'Yaratilmoqda…' : 'Yaratish'}</button>
        </div>
        {err && <div className="np-err">{err}</div>}
      </form>
    </section>
  );
}

/** "Nimani joylaymiz?": the source on the left, what to deploy on the right (NewProject.dc.html). */
export default function NewPicker() {
  const u = useSession().user;
  const [src, setSrc] = useState<Src>('github');
  const apps = useData<{ apps: App[] }>('/api/v1/apps');
  const taken = new Set((apps.data?.apps || []).map((a) => a.name));
  const deployed = new Set((apps.data?.apps || []).map((a) => a.repo.replace(/^(https:\/\/|git@)github\.com[/:]/, '').replace(/\.git$/, '').toLowerCase()));
  const small = !!u.limits; // developers: size picked by the gateway from what their share has left
  const SRC: [Src, string, typeof Github][] = [['github', 'GitHub repo', Github], ['url', 'Ochiq repo havolasi', Link2],
    ['db', "Ma'lumotlar bazasi", Database], ['empty', "Bo'sh loyiha", Boxes]];
  return (
    <div className="np">
      <div>
        <h1 className="np-h1">Nimani joylaymiz?</h1>
        <p className="np-lead">Repo tanlang — turi, porti va domeni avtomatik aniqlanadi. Har bir push yangi deploy qiladi.</p>
      </div>
      <div className="np-body">
        <nav aria-label="Manba" className="np-src">
          {SRC.map(([k, l, Icon]) => (
            <button key={k} className={`np-src-item${src === k ? ' on' : ''}`} aria-current={src === k ? 'true' : undefined} onClick={() => setSrc(k)}><Icon size={18} strokeWidth={1.8} />{l}</button>
          ))}
        </nav>
        <div className="np-main">
          {src === 'github' && <GitHubList taken={taken} deployed={deployed} small={small} />}
          {src === 'url' && <UrlForm taken={taken} small={small} />}
          {src === 'db' && <DbList />}
          {src === 'empty' && <EmptyProject />}
        </div>
      </div>
    </div>
  );
}
