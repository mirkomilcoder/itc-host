import { useEffect, useState } from 'react';
import { Github, Headphones, Lock, ShieldCheck, Zap } from 'lucide-react';
import { authConfig } from '../api';
import { Logo } from '../ui';

const ERRORS: Record<string, string> = {
  denied: "Bu GitHub akkauntga panelga kirish ruxsati yo'q.",
  state: "Kirish havolasi eskirgan yoki buzilgan. Qaytadan urinib ko'ring.",
  portal: "Bu dasturchilar portali. Super admin panel domeni orqali kiradi.",
  admin_only: "Bu domen faqat super adminlar uchun. Dasturchilar o'z portali domeni orqali kiradi.",
  github: "GitHub bilan bog'lanib bo'lmadi. Birozdan keyin qayta urinib ko'ring.",
  rate: "Juda ko'p urinish. Bir daqiqadan keyin qayta urinib ko'ring.",
  setup: 'GitHub orqali kirish hali sozlanmagan (server: /etc/itc-host/gateway.env).',
};

function ServerArt() {
  const racks = [[150, 300, 60, 150], [220, 250, 80, 205], [310, 190, 100, 265], [420, 240, 76, 215], [40, 330, 54, 120]];
  return (
    <svg viewBox="0 0 520 520" style={{ width: '100%', maxWidth: 500, height: 'auto' }} aria-hidden="true">
      <defs>
        <radialGradient id="lg-glow" cx="0.5" cy="0.36" r="0.5"><stop offset="0" stopColor="#7C4DFF" stopOpacity="0.55" /><stop offset="1" stopColor="#7C4DFF" stopOpacity="0" /></radialGradient>
        <linearGradient id="lg-cloud" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7C4DFF" /><stop offset="1" stopColor="#2A1766" /></linearGradient>
        <linearGradient id="lg-rack" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1E1A33" /><stop offset="1" stopColor="#0B0916" /></linearGradient>
      </defs>
      <circle cx="260" cy="200" r="240" fill="url(#lg-glow)" />
      <path d="M120 250a70 70 0 01-6-139A100 100 0 01300 80a85 85 0 0196 82 62 62 0 01-10 88z" fill="url(#lg-cloud)" />
      <ellipse cx="260" cy="458" rx="220" ry="30" fill="#7C4DFF" opacity="0.14" />
      {racks.map(([x, y, w, h]) => (
        <g key={x}>
          <rect x={x} y={y} width={w} height={h} rx="4" fill="url(#lg-rack)" stroke="#2E2650" />
          {Array.from({ length: Math.floor((h - 20) / 16) }, (_, i) => (
            <rect key={i} x={x + 10} y={y + 12 + i * 16} width={w - 24} height="3" rx="1.5" fill="#6E3BFF" opacity={0.35 + ((i * 37 + x) % 60) / 100} />
          ))}
          <rect x={x + w - 8} y={y} width="2" height={h} fill="#8B5CF6" opacity="0.7" />
        </g>
      ))}
    </svg>
  );
}

export default function Login() {
  const [cfg, setCfg] = useState<{ configured: boolean; telegram_url: string } | null>(null);
  const [going, setGoing] = useState(false);
  const err = new URLSearchParams(location.search).get('login_error');

  useEffect(() => {
    authConfig().then(setCfg).catch(() => setCfg({ configured: false, telegram_url: '' }));
    if (err) history.replaceState(null, '', '/');
  }, [err]);

  const telegram = cfg?.telegram_url || 'https://t.me/mirkomilcoder';

  return (
    <div className="login">
      <header style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <Logo size={72} />
        <div>
          <div style={{ fontWeight: 800, fontSize: 26 }}>ITC-<span style={{ color: '#8B5CF6' }}>HOST</span></div>
          <div className="muted" style={{ fontSize: 14 }}>Next-Gen Hosting Platform</div>
        </div>
      </header>

      <main className="login-main">
        <section className="login-hero" style={{ display: 'flex', flexDirection: 'column', gap: 20, minWidth: 0 }}>
          <h1 style={{ fontSize: 80, lineHeight: 1, fontWeight: 800, letterSpacing: '-0.03em' }}>ITC-<span style={{ color: '#7C4DFF' }}>HOST</span></h1>
          <p style={{ margin: 0, fontSize: 36, lineHeight: 1.22, fontWeight: 600, color: '#DDD7F2' }}>
            Loyihalaringiz uchun<br />eng ishonchli <span style={{ color: '#8B5CF6' }}>hosting!</span>
          </p>
          <p className="muted" style={{ margin: 0, fontSize: 17, maxWidth: 460 }}>Tez, xavfsiz va qulay boshqaruv paneli bilan loyihalaringizni oson boshqaring.</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            {[[Zap, 'Ultra tez', 'serverlar'], [ShieldCheck, 'Yuqori', 'xavfsizlik'], [Headphones, '24/7', "qo'llab-quvvatlash"]].map(([I, a, b]) => {
              const Icon = I as typeof Zap;
              return <div key={a as string} className="feature"><Icon size={26} color="#8B5CF6" strokeWidth={1.8} /><span style={{ fontSize: 13.5, lineHeight: 1.35 }}>{a as string}<br />{b as string}</span></div>;
            })}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 14, color: '#D9D3F0' }}>
            <span className="dot" style={{ background: 'var(--ok)', boxShadow: '0 0 8px var(--ok)' }} />Barcha tizimlar ishlamoqda
            <span className="dim">|</span>99.9% Uptime
          </div>
        </section>

        <div className="login-art" style={{ display: 'flex', justifyContent: 'center' }}><ServerArt /></div>

        <section className="login-card" aria-label="Kirish">
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, textAlign: 'center' }}>
            <Logo size={96} />
            <h2 style={{ fontSize: 30, fontWeight: 800, marginTop: 6 }}>Xush kelibsiz!</h2>
            <p className="muted" style={{ margin: 0, fontSize: 15.5 }}>ITC-HOST paneliga kirish uchun GitHub akkauntingiz bilan kiring</p>
          </div>

          {err && <div className="notice notice-bad" role="alert">{ERRORS[err] || 'Kirishda xato yuz berdi.'}</div>}
          {cfg && !cfg.configured && !err && <div className="notice notice-warn">{ERRORS.setup}</div>}

          <button className="gh-btn" disabled={going || !cfg?.configured} onClick={() => { setGoing(true); location.href = '/auth/github'; }}>
            <Github size={22} />{going ? 'GitHub ochilmoqda…' : 'GitHub orqali kirish'}
          </button>

          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '12px 14px', border: '1px solid #2A2345', borderRadius: 12, background: '#0F0C1F', fontSize: 13, color: '#C4BDE0', lineHeight: 1.55 }}>
            <Lock size={16} style={{ flex: 'none', marginTop: 2, color: '#8B5CF6' }} />
            Faqat ruxsat berilgan GitHub akkauntlar kira oladi. Parol saqlanmaydi; sessiya 2 soat harakatsizlikdan keyin yopiladi.
          </div>

          <p style={{ margin: 0, textAlign: 'center', color: '#C4BDE0', fontSize: 15 }}>
            Hisobingiz yo'qmi? <a href={telegram} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 600 }}>Ro'yxatdan o'tish</a>
          </p>
        </section>
      </main>

      <footer style={{ display: 'flex', flexWrap: 'wrap', gap: 16, justifyContent: 'center', color: '#A9A2C6', fontSize: 13.5 }}>
        <span>© 2026 ITC-HOST. Barcha huquqlar himoyalangan.</span>
        <a href={telegram} target="_blank" rel="noopener noreferrer" style={{ color: '#A9A2C6' }}>Telegram</a>
        <a href="https://github.com/mirkomilcoder" target="_blank" rel="noopener noreferrer" style={{ color: '#A9A2C6' }}>GitHub</a>
      </footer>
    </div>
  );
}
