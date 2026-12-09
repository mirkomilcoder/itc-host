/** Admin building blocks: KPI card, meter, score ring, card, rows, labels. */
import type { ReactNode } from 'react';
import { navigate } from '../../ui';
import { Ic } from '../kit';

export type Tone = '' | 'ok' | 'warn' | 'err' | 'ac';
export const pctTone = (p: number | null | undefined): Tone => (p == null ? '' : p >= 90 ? 'err' : p >= 75 ? 'warn' : '');

export function Meter({ pct, tone }: { pct: number; tone?: Tone }) {
  const v = Math.max(0, Math.min(100, pct || 0));
  return <div className={`ameter ${tone ?? pctTone(v)}`} role="meter" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100}><i style={{ transform: `scaleX(${v / 100})` }} /></div>;
}

export function Kpi({ i, label, value, sub, pct, to, children }: { i: string; label: string; value: string; sub?: ReactNode; pct?: number | null; to?: string; children?: ReactNode }) {
  const body = <><span className="h"><Ic n={i} s={16} />{label}</span><b>{value}</b>{pct != null && <Meter pct={pct} />}{children}{sub && <small>{sub}</small>}</>;
  return to ? <button className="akpi" onClick={() => navigate(to)}>{body}</button> : <div className="akpi">{body}</div>;
}

export function Ring({ score, label, size = 112 }: { score: number | null; label: string; size?: number }) {
  const r = 44, c = 2 * Math.PI * r, v = Math.max(0, Math.min(100, score ?? 0));
  const col = score == null ? 'var(--line2)' : v >= 85 ? 'var(--ok)' : v >= 60 ? 'var(--warn)' : 'var(--err)';
  return (
    <div className="aring" style={{ width: size, height: size }} role="img" aria-label={`${label}: ${score ?? '—'} / 100`}>
      <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true"><circle cx="50" cy="50" r={r} fill="none" stroke="var(--s3)" strokeWidth="8" />
        <circle className="a" cx="50" cy="50" r={r} fill="none" stroke={col} strokeWidth="8" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} /></svg>
      <div className="v"><b>{score ?? '—'}</b><small>{label}</small></div>
    </div>
  );
}

export function Card({ title, i, action, children, pad = false }: { title?: ReactNode; i?: string; action?: ReactNode; children: ReactNode; pad?: boolean }) {
  return <section className="apanel">{title != null && <div className="ah">{i && <Ic n={i} s={16} />}<span>{title}</span><span className="sp" />{action}</div>}{pad ? <div className="ab">{children}</div> : children}</section>;
}

export const Pill = ({ tone = '', children }: { tone?: Tone; children: ReactNode }) => <span className={`apill ${tone}`}>{children}</span>;
export const Head = ({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) => (
  <div className="phd"><div style={{ flex: 1, minWidth: 0 }}><h1>{title}</h1>{sub && <p className="sub">{sub}</p>}</div>{children}</div>
);
export const Skel = ({ n = 3, h = 44 }: { n?: number; h?: number }) => <div style={{ display: 'grid', gap: 8, padding: 14 }}>{Array.from({ length: n }, (_, i) => <div key={i} className="skl" style={{ height: h }} />)}</div>;
export function Err({ e, retry }: { e: string | null; retry?: () => void }) {
  if (!e) return null;
  return <div className="notice err" role="alert"><Ic n="alert" s={16} /><span style={{ flex: 1 }}>{ERR[e] || e}</span>{retry && <button className="btn sm" onClick={retry}>Qayta urinish</button>}</div>;
}
export function Blank({ i = 'check', t, children }: { i?: string; t: string; children?: ReactNode }) {
  return <div style={{ padding: '28px 16px', textAlign: 'center', color: 'var(--tx3)', display: 'grid', gap: 8, justifyItems: 'center' }}><Ic n={i} s={22} /><b style={{ color: 'var(--tx2)' }}>{t}</b>{children}</div>;
}

/** Gateway error codes in plain Uzbek. */
export const ERR: Record<string, string> = {
  login: "GitHub login noto'g'ri", github_user: 'Bunday GitHub foydalanuvchi topilmadi', github: "GitHub javob bermadi, keyinroq urinib ko'ring",
  owner: "Bu server egasi — bu amalni bajarib bo'lmaydi", limit_cpu_pct: 'CPU: 0.1 – 4 yadro', limit_mem_mb: 'RAM: 128–16384 MB', limit_disk_gb: 'Disk: 1–200 GB',
  admins_full: "Super adminlar soni to'lgan (egalardan tashqari ko'pi bilan 4 ta)", staff_full: 'Adminlar soni chegarasiga yetdi',
  already_admin: 'Bu foydalanuvchi allaqachon admin yoki super admin', owner_only: 'Buni faqat server egasi qila oladi', super_only: 'Buni faqat super admin qila oladi',
  super: 'Bu amal faqat server egasi va super adminlarga ruxsat etilgan', path: "Bu papkaga ruxsat yo'q", tailscale_only: 'Bu bo‘lim faqat Tailscale orqali ochiladi',
  rate: "Juda ko'p urinish. Birozdan keyin qayta urinib ko'ring", csrf: 'Sahifani yangilang (xavfsizlik tokeni eskirgan)', network: "Server bilan aloqa yo'q",
};
export const errText = (e: unknown) => { const m = e instanceof Error ? e.message : String(e); return ERR[m] || m; };

export const ACTION: Record<string, string> = {
  login: 'panelga kirdi', 'login.mcp': 'MCP bilan kirdi', 'login.denied': "kira olmadi (ruxsat yo'q)", 'api.deploy': 'deploy qildi', 'api.apps': 'servis yaratdi', 'api.rollback': 'orqaga qaytardi',
  'api.control': 'servisni boshqardi', 'api.env': "o'zgaruvchilarni o'zgartirdi", 'dev.add': "dasturchi qo'shdi", 'dev.update': 'dasturchini sozladi', 'dev.remove': "dasturchini o'chirdi",
  'project.share': 'ruxsat berdi', 'project.create': 'loyiha yaratdi', 'db.create': 'baza yaratdi', 'db.credentials': "baza parolini ko'rdi", 'db.delete': "bazani o'chirdi",
  'security.session_end': 'sessiyani tugatdi', 'security.end_all': 'hamma sessiyalarni tugatdi', 'terminal.open': 'terminal ochdi', 'terminal.unlock': 'terminal parolini kiritdi',
  'terminal.app': 'servis konsolini ochdi', 'cron.run': 'rejali ishni ishga tushirdi',
};
export const actionUz = (a: string) => ACTION[a] || a;

/** A device in a few words, from the browser's User-Agent. */
export function device(ua: string): string {
  const tg = ua.startsWith('Telegram Mini App') ? 'Telegram · ' : '';
  const os = /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return tg + ([br, os].filter(Boolean).join(' · ') || "Noma'lum qurilma");
}
export const uptimeUz = (s: number) => { const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600); return d ? `${d} kun ${h} soat` : `${h} soat ${Math.floor((s % 3600) / 60)} daqiqa`; };
