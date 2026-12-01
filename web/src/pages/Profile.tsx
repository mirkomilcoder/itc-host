import { useState } from 'react';
import { Activity, Clock, Crown, Github, Laptop, LogOut, Monitor, MonitorSmartphone, Moon, ShieldCheck, Smartphone, Sun, UserRound } from 'lucide-react';
import { post, type AuditRow } from '../api';
import { roleName, useSession } from '../App';
import { ago, stamp, useData } from '../data';
import { Card, Empty, PageHead, setThemePref, SkelRows, useTheme, type ThemePref } from '../ui';
import TelegramCard from './TelegramCard';
import { ConnectNotice, GitHubCard } from './GitHubRepos';

interface MySession { created: number; last_seen: number; ip: string; ua: string; current: boolean }

const ACTION: Record<string, string> = {
  login: 'Panelga kirdi', 'login.denied': 'Kirish rad etildi', 'terminal.open': 'Terminal ochdi', 'profile.logout_others': 'Boshqa qurilmalardan chiqdi',
  'api.deploy': 'Deploy qildi', 'api.control': 'Ilovani boshqardi', 'api.rollback': 'Orqaga qaytardi', 'api.apps': 'Loyiha yaratdi', 'api.env': "O'zgaruvchilarni o'zgartirdi",
  'dev.add': "Dasturchi qo'shdi", 'dev.update': 'Dasturchini sozladi', 'dev.remove': "Dasturchini o'chirdi", 'project.share': 'Loyiha ulashdi',
  'admin.add': "Admin qo'shdi", 'admin.remove': 'Adminni olib tashladi', 'github.connect': "GitHub'ni uladi", 'github.disconnect': "GitHub'ni uzdi",
  'github.deploykey': "Repoga deploy kaliti qo'shdi",
};

const MODES: [ThemePref, string, typeof Sun][] = [['dark', "Qorong'i", Moon], ['light', "Yorug'", Sun], ['system', 'Tizim', Monitor]];

/** Dark / light / follow the OS, with a tiny preview of each. */
function ThemeCard() {
  const [pref] = useTheme();
  return (
    <div className="card card-pad">
      <div className="row-between">
        <div><b>Ko'rinish</b><span className="muted" style={{ display: 'block' }}>Panel mavzusi shu brauzerda saqlanadi.</span></div>
        <div className="theme-pick" role="radiogroup" aria-label="Mavzu">
          {MODES.map(([k, l, Icon]) => (
            <button key={k} role="radio" aria-checked={pref === k} className={`theme-opt theme-${k}`} onClick={() => setThemePref(k)}>
              <span className="theme-prev" aria-hidden="true"><i /><i /><i /></span>
              <span className="theme-lbl"><Icon size={14} />{l}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function device(ua: string): [string, typeof Laptop] {
  const mobile = /iPhone|iPad|Android|Mobile/i.test(ua);
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Qurilma';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Brauzer';
  return [`${br} · ${os}`, mobile ? Smartphone : Laptop];
}

export default function Profile() {
  const s = useSession();
  const u = s.user;
  const sessions = useData<{ sessions: MySession[] }>('/api/me/sessions', undefined, 30000);
  const activity = useData<{ audit: AuditRow[] }>('/api/me/activity', undefined, 30000);
  const [msg, setMsg] = useState('');
  const roleLabel = roleName(u);
  const others = (sessions.data?.sessions || []).filter((x) => !x.current).length;

  async function endOthers() {
    try { const r = await post<{ ended: number }>('/api/me/sessions/end-others'); setMsg(`${r.ended} ta boshqa sessiya yopildi`); sessions.reload(); }
    catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  }

  return (
    <>
      <PageHead icon={UserRound} title="Profil" sub="Hisobingiz, qurilmalaringiz va faoliyatingiz" />
      <section className="hero profile-hero">
        <span className="profile-ring"><span className="avatar">{u.avatar ? <img src={u.avatar} alt="" /> : u.login[0].toUpperCase()}</span></span>
        <div style={{ flex: '1 1 260px', minWidth: 0 }}>
          <h2 className="truncate" style={{ fontSize: 'clamp(24px, 5vw, 34px)', fontWeight: 800, letterSpacing: '-0.02em' }}>{u.name}</h2>
          <div className="muted" style={{ fontSize: 16 }}>@{u.login} · GitHub ID {u.id}</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
            <span className={`chip ${u.role === 'admin' ? 'chip-warn' : 'chip-info'}`}>{u.owner ? <Crown size={13} /> : <ShieldCheck size={13} />}{roleLabel}</span>
            <span className="chip chip-mute"><Clock size={13} />Sessiya {new Date(s.expires * 1000).toLocaleTimeString('uz-UZ', { hour12: false, hour: '2-digit', minute: '2-digit' })} gacha</span>
          </div>
        </div>
        <a className="btn" href={`https://github.com/${u.login}`} target="_blank" rel="noopener noreferrer"><Github size={18} />GitHub profili</a>
      </section>
      <p className="hint" style={{ margin: '-8px 0 0' }}>Rasm va ism GitHub'dan olinadi — o'zgartirish uchun GitHub profilingizni yangilang, keyingi kirishda shu yerda ham yangilanadi.</p>

      <ConnectNotice />
      <ThemeCard />
      <GitHubCard />
      <TelegramCard />

      {u.limits && (
        <div className="grid g3">
          {[['CPU ulushi', `${u.limits.cpu_pct}%`], ['RAM', `${u.limits.mem_mb} MB`], ['Disk', `${u.limits.disk_gb} GB`]].map(([k, v]) => (
            <div key={k} className="card card-pad"><div className="muted">{k}</div><div className="stat-value num">{v}</div></div>
          ))}
        </div>
      )}

      <div className="split">
        <Card className="wide" title="Qurilmalar va sessiyalar" icon={MonitorSmartphone}
          action={others > 0 ? <button className="btn btn-sm btn-danger" onClick={endOthers}><LogOut size={14} />Boshqalaridan chiqish ({others})</button> : undefined}>
          {msg && <div className="notice notice-ok" style={{ margin: '0 16px 12px' }}>{msg}</div>}
          {!sessions.data ? <SkelRows n={2} h={52} /> : sessions.data.sessions.map((x, i) => {
            const [label, Icon] = device(x.ua);
            return (
              <div key={i} className="row-line" style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '14px 20px' }}>
                <span className="stat-icon" style={{ width: 44, height: 44 }}><Icon size={22} /></span>
                <span className="grow"><b style={{ display: 'block' }}>{label} {x.current && <span className="chip chip-ok" style={{ marginLeft: 6 }}>Shu qurilma</span>}</b>
                  <span className="dim" style={{ fontSize: 13 }}>{x.ip} · kirgan {ago(x.created)} · faol {ago(x.last_seen)}</span></span>
              </div>
            );
          })}
        </Card>
        <Card className="narrow" title="Mening faoliyatim" icon={Activity}>
          {!activity.data ? <SkelRows n={4} h={30} /> : activity.data.audit.length === 0 ? <Empty title="Hozircha yozuv yo'q" /> : (
            <ul className="timeline">
              {activity.data.audit.slice(0, 15).map((a) => (
                <li key={a.id} className={a.ok ? '' : 'bad'}>
                  <b>{ACTION[a.action] || a.action}</b>{a.target && <span className="mono dim"> {a.target}</span>}
                  <span className="dim" title={stamp(a.ts)}>{ago(a.ts)} · {a.ip}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
