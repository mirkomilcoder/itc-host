import { useState } from 'react';
import { ArrowLeft, Github, Laptop, LogOut, Smartphone } from 'lucide-react';
import { cores, post, type AuditRow } from '../api';
import { roleName, useSession } from '../App';
import { ago, stamp, useData } from '../data';
import { Link, Logo, setThemePref, SkelRows, useTheme, type ThemePref } from '../ui';
import TelegramCard from './TelegramCard';
import McpTokens from './McpTokens';
import { ConnectNotice, connectUrl } from './GitHubRepos';

interface MySession { created: number; last_seen: number; ip: string; ua: string; current: boolean }

export const ACTION: Record<string, string> = {
  login: 'Panelga kirdi', 'login.mcp': 'MCP bilan kirdi', 'login.denied': 'Kirish rad etildi', 'terminal.open': 'Terminal ochdi', 'profile.logout_others': 'Boshqa qurilmalardan chiqdi',
  'api.deploy': 'Deploy qildi', 'api.control': 'Ilovani boshqardi', 'api.rollback': 'Orqaga qaytardi', 'api.apps': 'Loyiha yaratdi', 'api.env': "O'zgaruvchilarni o'zgartirdi",
  'dev.add': "Dasturchi qo'shdi", 'dev.update': 'Dasturchini sozladi', 'dev.remove': "Dasturchini o'chirdi", 'project.share': 'Loyiha ulashdi',
  'admin.add': "Admin qo'shdi", 'admin.remove': 'Adminni olib tashladi', 'github.connect': "GitHub'ni uladi", 'github.disconnect': "GitHub'ni uzdi",
  'github.deploykey': "Repoga deploy kaliti qo'shdi", 'api.settings': "Sozlamalarni o'zgartirdi", 'api.delete': "O'chirdi",
  'api.databases': 'Baza yaratdi', 'api.attach': 'Bazani uladi', 'project.create': 'Loyiha ochdi', 'project.rename': "Loyiha nomini o'zgartirdi",
  'project.delete': "Loyihani o'chirdi", 'project.place': "Servisni ko'chirdi", 'project.env.add': "Muhit qo'shdi", 'api.domains': 'Domen sozladi',
  'mcp.token_create': 'MCP token yaratdi', 'mcp.token_revoke': "MCP tokenni o'chirdi", 'mcp.deploy': 'Claude Code: deploy', 'mcp.control': 'Claude Code: boshqaruv',
  'mcp.rollback': 'Claude Code: orqaga qaytarish', 'mcp.write_file': 'Claude Code: fayl yozdi', 'mcp.set_variables': "Claude Code: o'zgaruvchilar",
};
const MODES: [ThemePref, string, string][] = [
  ['dark', "Qorong'i", 'linear-gradient(135deg,#0A0A0D 50%,#17171D 50%)'],
  ['light', "Yorug'", 'linear-gradient(135deg,#FFFFFF 50%,#F1F1F4 50%)'],
  ['system', "Tizim bo'yicha", 'linear-gradient(135deg,#0A0A0D 50%,#FFFFFF 50%)'],
];
const SECTIONS: [string, string][] = [['profil', 'Profil'], ['ulanishlar', 'Ulanishlar'], ['mcp', 'Claude Code / Codex (MCP)'], ['korinish', "Ko'rinish"], ['sessiyalar', 'Sessiyalar']];

function device(ua: string): [string, typeof Laptop] {
  const mobile = /iPhone|iPad|Android|Mobile/i.test(ua);
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Qurilma';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Brauzer';
  return [`${br} · ${os}`, mobile ? Smartphone : Laptop];
}

function GitHubSection() {
  const link = useData<{ ready: boolean; linked: { login: string; scopes: string; at: number } | null }>('/api/me/github');
  const [busy, setBusy] = useState(false);
  const l = link.data?.linked;
  return (
    <section className="card ac-card" aria-label="GitHub ulanishi">
      <div className="ac-row">
        <div><h2>GitHub</h2><p>Repolaringizni ko'rish va private repolarni deploy qilish uchun.</p></div>
        {link.data && (l ? <span className="lp-pill lp-ok"><i />Ulangan</span> : <span className="lp-pill lp-off"><i />Ulanmagan</span>)}
      </div>
      {l ? (
        <div className="ac-box">
          <div className="ac-item">
            <Github size={20} />
            <div style={{ flex: 1, minWidth: 0 }}><div className="ac-item-t">{l.login}</div><div className="ac-item-s">Barcha repolar · private ham · {ago(l.at)} ulangan</div></div>
            <a className="btn" href="https://github.com/settings/applications" target="_blank" rel="noopener noreferrer">Sozlash</a>
            <button className="btn btn-danger-ghost" disabled={busy} onClick={async () => { setBusy(true); await post('/api/me/github/disconnect', {}).catch(() => undefined); setBusy(false); link.reload(); }}>Uzish</button>
          </div>
        </div>
      ) : link.data && <a className="btn btn-primary" style={{ alignSelf: 'flex-start' }} href={connectUrl('/profile')}><Github size={16} />GitHub'ni ulash</a>}
    </section>
  );
}

export default function Profile() {
  const s = useSession();
  const u = s.user;
  const [pref] = useTheme();
  const sessions = useData<{ sessions: MySession[] }>('/api/me/sessions', undefined, 30000);
  const activity = useData<{ audit: AuditRow[] }>('/api/me/activity', undefined, 30000);
  const [msg, setMsg] = useState('');
  const [at, setAt] = useState('profil');
  const others = (sessions.data?.sessions || []).filter((x) => !x.current).length;

  async function endOthers() {
    try { const r = await post<{ ended: number }>('/api/me/sessions/end-others'); setMsg(`${r.ended} ta boshqa sessiya yopildi`); sessions.reload(); }
    catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  }
  const go = (id: string) => { setAt(id); document.getElementById(`ac-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

  return (
    <div className="ac-shell">
      <aside className="ac-side">
        <Link to="/" className="brand"><Logo size={38} /><b>ITC-<span>HOST</span></b></Link>
        <Link to="/" className="nav-item"><ArrowLeft size={18} strokeWidth={1.8} />Loyihalarga qaytish</Link>
        <nav aria-label="Profil" className="ac-nav">
          <div className="ac-sec">HISOB</div>
          {SECTIONS.map(([id, l]) => <button key={id} className="nav-item" aria-current={at === id ? 'page' : undefined} onClick={() => go(id)}>{l}</button>)}
        </nav>
      </aside>
      <main className="ac-main">
        <div className="ac-col">
          <div id="ac-profil">
            <h1 className="np-h1">Profil</h1>
            <p className="np-lead">Siz GitHub orqali kirasiz — parol saqlanmaydi.</p>
          </div>
          <ConnectNotice />

          <section className="card ac-card" aria-label="Shaxsiy ma'lumot">
            <div className="ac-row" style={{ alignItems: 'center' }}>
              <span className="ac-av">{u.avatar ? <img src={u.avatar} alt="" /> : u.login[0]?.toUpperCase()}</span>
              <div style={{ flex: 1, minWidth: 0 }}><div className="ac-name truncate">{u.name}</div><div className="ac-item-s">@{u.login} · {roleName(u)}</div></div>
              <a className="btn" href="https://github.com/settings/profile" target="_blank" rel="noopener noreferrer">Rasmni almashtirish</a>
            </div>
            <div className="ac-fields">
              <label className="ac-fld">Ism<input className="ac-inp" value={u.name} readOnly /></label>
              <label className="ac-fld">GitHub<input className="ac-inp" value={`@${u.login}`} readOnly /></label>
            </div>
            <p className="ac-hint">Ism va rasm GitHub profilingizdan olinadi; u yerda o'zgartirsangiz, keyingi kirishda shu yerda ham yangilanadi.</p>
            {u.limits && (
              <div className="pp-tiles">
                <div className="pp-tile"><span>CPU ulushi</span><b className="mono">{cores(u.limits.cpu_pct)}</b></div>
                <div className="pp-tile"><span>RAM</span><b className="mono">{u.limits.mem_mb} MB</b></div>
                <div className="pp-tile"><span>Disk</span><b className="mono">{u.limits.disk_gb} GB</b></div>
              </div>
            )}
          </section>

          <div id="ac-ulanishlar" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <GitHubSection />
            <TelegramCard />
          </div>

          <McpTokens />

          <section id="ac-korinish" className="card ac-card" aria-label="Ko'rinish">
            <div><h2>Ko'rinish</h2><p>Faqat shu brauzer uchun saqlanadi.</p></div>
            <div className="ac-modes" role="radiogroup" aria-label="Mavzu">
              {MODES.map(([k, l, bg]) => (
                <button key={k} role="radio" aria-checked={pref === k} className={`ac-seg${pref === k ? ' on' : ''}`} onClick={() => setThemePref(k)}>
                  <span className="ac-prev" style={{ background: bg }} /><span>{l}</span>
                </button>
              ))}
            </div>
          </section>

          <section id="ac-sessiyalar" className="card ac-card" aria-label="Qurilmalar va sessiyalar">
            <div><h2>Qurilmalar va sessiyalar</h2><p>Hozir hisobingizga kirib turgan brauzerlar.</p></div>
            {msg && <div className="notice notice-ok">{msg}</div>}
            <div className="ac-box">
              {!sessions.data ? <SkelRows n={2} h={52} /> : sessions.data.sessions.map((x, i) => {
                const [label, Icon] = device(x.ua);
                return (
                  <div key={i} className="ac-item">
                    <Icon size={20} />
                    <div style={{ flex: 1, minWidth: 0 }}><div className="ac-item-t">{label}{x.current && <span className="lp-pill lp-ok" style={{ marginLeft: 8, height: 20 }}><i />Shu qurilma</span>}</div>
                      <div className="ac-item-s">{x.ip} · kirgan {ago(x.created)} · faol {ago(x.last_seen)}</div></div>
                  </div>
                );
              })}
            </div>
            {activity.data && activity.data.audit.length > 0 && (
              <div className="ac-box">
                {activity.data.audit.slice(0, 8).map((a) => (
                  <div key={a.id} className="ac-item ac-log">
                    <span className="dot" style={{ background: a.ok ? 'var(--ok)' : 'var(--bad)' }} />
                    <div style={{ flex: 1, minWidth: 0 }} className="truncate"><b style={{ fontWeight: 500 }}>{ACTION[a.action] || a.action}</b>{a.target && <span className="mono ac-item-s"> {a.target}</span>}</div>
                    <span className="ac-item-s" title={stamp(a.ts)}>{ago(a.ts)}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card ac-card ac-danger" aria-label="Xavfli hudud">
            <div className="ac-row" style={{ alignItems: 'center' }}>
              <div><h2>Barcha sessiyalardan chiqish</h2><p>Boshqa qurilmalardagi kirishlar darhol yopiladi.</p></div>
              <button className="btn ac-dng" disabled={others === 0} onClick={endOthers}><LogOut size={15} />Hammasidan chiqish{others ? ` (${others})` : ''}</button>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
