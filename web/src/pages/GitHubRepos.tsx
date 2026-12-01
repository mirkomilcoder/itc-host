import { useMemo, useState } from 'react';
import { Github, Lock, Search, Unplug } from 'lucide-react';
import { post } from '../api';
import { ago, useData } from '../data';

export interface Repo { full_name: string; private: boolean; branch: string; pushed_at: string | null; language: string | null; description: string; admin: boolean }
interface Link { ready: boolean; linked: { login: string; scopes: string; at: number } | null }

const CONNECT_MSG: Record<string, [string, string]> = {
  ok: ['ok', 'GitHub ulandi. Repolaringiz shu yerda.'],
  other: ['bad', "github.com'da boshqa akkaunt ochiq. Panelga kirgan akkaunt bilan ulang."],
  scope: ['bad', 'Repo ruxsati berilmadi, qaytadan urinib ko\'ring.'],
  session: ['bad', 'Sessiya almashdi, qaytadan ulang.'],
  setup: ['bad', 'GitHub OAuth sozlanmagan yoki bu domen asosiy panel emas.'],
  rate: ['bad', "Juda ko'p urinish, birozdan keyin qayta urining."],
};

/** The ?github=… note the connect callback leaves on the page it returns to. */
export function ConnectNotice() {
  const k = new URLSearchParams(location.search).get('github') || '';
  const m = CONNECT_MSG[k];
  return m ? <div className={`notice notice-${m[0]}`} role="status">{m[1]}</div> : null;
}

export const connectUrl = (back: string) => `/auth/github/connect?back=${encodeURIComponent(back)}`;

function ConnectCta({ back }: { back: string }) {
  return (
    <div className="gh-connect">
      <span className="gh-connect-ico"><Github size={22} /></span>
      <div className="grow">
        <b>GitHub'ni ulang</b>
        <span className="muted">Repolaringiz ro'yxati chiqadi, private repolarni ham bir bosishda deploy qilasiz. Token faqat serverda saqlanadi.</span>
      </div>
      <a className="btn btn-primary" href={connectUrl(back)}><Github size={16} />Ulash</a>
    </div>
  );
}

/** Render/Railway-style repo list: search, Private badge, one click to pick. */
export function RepoPicker({ back, selected, onPick }: { back: string; selected: string; onPick: (r: Repo) => void }) {
  const link = useData<Link>('/api/me/github');
  const repos = useData<{ repos: Repo[] }>(link.data?.linked ? '/api/me/github/repos' : null);
  const [q, setQ] = useState('');
  const list = useMemo(() => (repos.data?.repos || []).filter((r) => r.full_name.toLowerCase().includes(q.toLowerCase())).slice(0, 60), [repos.data, q]);
  if (!link.data) return <div className="gh-list"><div className="gh-empty muted">Yuklanmoqda…</div></div>;
  if (!link.data.linked || repos.error === 'github_not_connected') return <ConnectCta back={back} />;
  const me = link.data.linked.login;
  return (
    <div className="gh-list">
      <div className="gh-search">
        <Search size={16} />
        <input placeholder={`${me} repolaridan qidirish`} aria-label="Repo qidirish" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="gh-rows" role="listbox" aria-label="Repolar">
        {repos.error && <div className="gh-empty notice-bad">GitHub javob bermadi: {repos.error}</div>}
        {!repos.data && !repos.error && <div className="gh-empty muted">Repolar yuklanmoqda…</div>}
        {repos.data && list.length === 0 && <div className="gh-empty muted">Repo topilmadi</div>}
        {list.map((r) => (
          <button type="button" key={r.full_name} role="option" aria-selected={selected === r.full_name}
            className="gh-row" onClick={() => onPick(r)}>
            <Github size={16} className="dim" />
            <span className="gh-name" title={r.full_name}>{r.full_name.split('/')[0] === me ? r.full_name.split('/')[1] : r.full_name}</span>
            {r.private && <span className="badge-private"><Lock size={11} />Private</span>}
            {r.language && <span className="dim gh-meta gh-lang">{r.language}</span>}
            {r.pushed_at && <span className="dim gh-meta">{ago(Date.parse(r.pushed_at) / 1000)}</span>}
            <span className="gh-pick">{selected === r.full_name ? 'Tanlandi' : 'Tanlash'}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Profile card: who is connected, and a way out. */
export function GitHubCard() {
  const link = useData<Link>('/api/me/github');
  const [busy, setBusy] = useState(false);
  const l = link.data?.linked;
  return (
    <div className="card card-pad">
      <div className="row-between">
        <div className="gh-connect-head">
          <span className="gh-connect-ico"><Github size={20} /></span>
          <div>
            <b>GitHub ulanishi</b>
            <span className="muted" style={{ display: 'block' }}>
              {l ? <>@{l.login} ulangan · {ago(l.at)}</> : "Repolar ro'yxati va private repolarni deploy qilish uchun."}
            </span>
          </div>
        </div>
        {l
          ? <button className="btn" disabled={busy} onClick={async () => { setBusy(true); await post('/api/me/github/disconnect', {}).catch(() => undefined); setBusy(false); link.reload(); }}><Unplug size={16} />Uzish</button>
          : <a className="btn btn-primary" href={connectUrl('/profile')}><Github size={16} />Ulash</a>}
      </div>
    </div>
  );
}
