/** Sign-in (GitHub only) and the post-sign-in loading splash. Both are skipped for a returning, signed-in person. */
import { useEffect, useRef, useState } from 'react';
import { authConfig } from '../api';
import { Av, Ic, Mark } from './kit';
import { useT } from './i18n';
import { reducedMotion } from './kit';

const CLOUD_D = 'M26 58C27 44 37 36 50 36C54 20 66 11 80 11C95 11 107 21 110 36C124 39 133 50 133 63C133 79 121 89 105 89H78';
export const JUST_SIGNED_IN = 'itc-just-signed-in';

const ERRORS: Record<string, [string, string]> = {
  denied: ['This GitHub account is not allowed here.', 'Ask your administrator to add your GitHub login.'],
  state: ['The sign-in link expired.', 'Start again from the button below.'],
  portal: ['This is the developer portal.', 'Use the portal address you were given.'],
  admin_only: ['This domain is for administrators only.', 'Developers use their own portal address.'],
  github: ['GitHub could not be reached.', 'Try again in a moment. Nothing changed on your account.'],
  rate: ['Too many attempts.', 'Wait a minute and try again.'],
  setup: ['GitHub sign-in is not configured on this server yet.', 'The server owner sets it in /etc/itc-host/gateway.env.'],
};

/** Living background: service nodes, links, deploy pulses and speed streaks. One rAF loop, stopped on unmount. */
export function BgCanvas({ converge = false }: { converge?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const conv = useRef(0);
  useEffect(() => { if (converge && !conv.current) conv.current = 1; }, [converge]);
  useEffect(() => {
    const cv = ref.current!;
    const ctx = cv.getContext('2d')!;
    let W = 0, H = 0, raf = 0;
    const mouse = { x: -9999, y: -9999, tx: 0, ty: 0, px: 0, py: 0 };
    type N = { x: number; y: number; vx: number; vy: number; z: number; r: number; c: number[] };
    const nodes: N[] = [], pulses: { a: N; b: N; t: number; d: number; c: number[] }[] = [], streaks: { x: number; y: number; len: number; v: number; w: number }[] = [];
    let last = performance.now(), acc = 0, sacc = 0;
    const COLS = [[22, 211, 247], [60, 110, 255], [154, 60, 245]];
    const reduce = reducedMotion();
    const resize = () => {
      const r = cv.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
      W = r.width; H = r.height; cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = Math.min(110, Math.round(W * H / 15000));
      nodes.length = 0;
      for (let i = 0; i < n; i++) nodes.push({ x: Math.random() * W, y: Math.random() * H, vx: (Math.random() - .5) * .18, vy: (Math.random() - .5) * .18, z: .3 + Math.random() * .9, r: 1 + Math.random() * 1.8, c: COLS[Math.random() * 3 | 0] });
    };
    resize();
    const ro = new ResizeObserver(resize); ro.observe(cv);
    const mm = (e: PointerEvent) => { const r = cv.getBoundingClientRect(); mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; mouse.tx = mouse.x / W - .5; mouse.ty = mouse.y / H - .5; };
    addEventListener('pointermove', mm);
    const d2 = (a: { x: number; y: number }, b: { x: number; y: number }) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
    const frame = (t: number) => {
      const dt = Math.min(50, t - last); last = t;
      mouse.px += (mouse.tx - mouse.px) * .05; mouse.py += (mouse.ty - mouse.py) * .05;
      ctx.clearRect(0, 0, W, H);
      ctx.globalAlpha = conv.current ? Math.max(0, 1 - conv.current / 900) : 1;
      const P = nodes.map((n) => ({ n, x: n.x - mouse.px * 60 * n.z, y: n.y - mouse.py * 60 * n.z }));
      const R2 = 150 * 150;
      for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
        const d = d2(P[i], P[j]);
        if (d < R2) { ctx.strokeStyle = `rgba(110,135,255,${(1 - d / R2) * .32 * Math.min(P[i].n.z, P[j].n.z)})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(P[i].x, P[i].y); ctx.lineTo(P[j].x, P[j].y); ctx.stroke(); }
      }
      P.forEach((p) => {
        const d = d2(p, mouse);
        if (d < 40000) { const a = (1 - d / 40000) * .55, g = ctx.createLinearGradient(mouse.x, mouse.y, p.x, p.y); g.addColorStop(0, `rgba(22,211,247,${a})`); g.addColorStop(1, `rgba(154,60,245,${a * .4})`); ctx.strokeStyle = g; ctx.beginPath(); ctx.moveTo(mouse.x, mouse.y); ctx.lineTo(p.x, p.y); ctx.stroke(); }
      });
      P.forEach(({ n, x, y }) => {
        const [r, g, b] = n.c;
        ctx.fillStyle = `rgba(${r},${g},${b},${.35 + .5 * n.z})`; ctx.beginPath(); ctx.arc(x, y, n.r * n.z + .4, 0, 7); ctx.fill();
        if (conv.current) { conv.current += dt; const k = Math.min(.16, conv.current / 4000); n.x += (W / 2 - n.x) * k; n.y += (H / 2 - 40 - n.y) * k; }
        else if (!reduce) { n.x += n.vx * dt * .06; n.y += n.vy * dt * .06; if (n.x < -20) n.x = W + 20; if (n.x > W + 20) n.x = -20; if (n.y < -20) n.y = H + 20; if (n.y > H + 20) n.y = -20; }
      });
      if (!reduce) {
        acc += dt;
        if (acc > 140 && pulses.length < 26) {
          acc = 0; const a = P[Math.random() * P.length | 0]; let best: typeof a | null = null, bd = R2;
          P.forEach((b) => { if (b === a) return; const d = d2(a, b); if (d < bd && Math.random() < .5) { bd = d; best = b; } });
          if (best) pulses.push({ a: a.n, b: (best as typeof a).n, t: 0, d: 600 + Math.random() * 700, c: COLS[Math.random() * 3 | 0] });
        }
        for (let i = pulses.length - 1; i >= 0; i--) {
          const p = pulses[i]; p.t += dt; const q = p.t / p.d;
          if (q >= 1) { pulses.splice(i, 1); continue; }
          const ax = p.a.x - mouse.px * 60 * p.a.z, ay = p.a.y - mouse.py * 60 * p.a.z, bx = p.b.x - mouse.px * 60 * p.b.z, by = p.b.y - mouse.py * 60 * p.b.z;
          const x = ax + (bx - ax) * q, y = ay + (by - ay) * q, [r, g, b] = p.c;
          const gr = ctx.createRadialGradient(x, y, 0, x, y, 10); gr.addColorStop(0, 'rgba(255,255,255,.95)'); gr.addColorStop(.3, `rgba(${r},${g},${b},.8)`); gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
          ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(x, y, 10, 0, 7); ctx.fill();
        }
        sacc += dt;
        if (sacc > 520) { sacc = 0; streaks.push({ x: -300, y: H * (.15 + Math.random() * .7), len: 140 + Math.random() * 260, v: .9 + Math.random() * 1.3, w: 1 + Math.random() * 2.2 }); }
        for (let i = streaks.length - 1; i >= 0; i--) {
          const s = streaks[i]; s.x += s.v * dt;
          if (s.x - s.len > W) { streaks.splice(i, 1); continue; }
          const g = ctx.createLinearGradient(s.x - s.len, 0, s.x, 0); g.addColorStop(0, 'rgba(43,92,255,0)'); g.addColorStop(.7, 'rgba(60,140,255,.35)'); g.addColorStop(1, 'rgba(180,230,255,.9)');
          ctx.strokeStyle = g; ctx.lineWidth = s.w; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(s.x - s.len, s.y); ctx.lineTo(s.x, s.y); ctx.stroke();
        }
        raf = requestAnimationFrame(frame);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); removeEventListener('pointermove', mm); };
  }, []);
  return <canvas className="bgcv" id="bgcv" ref={ref} aria-hidden="true" />;
}

export function HeroLogo({ s = 70 }: { s?: number }) {
  return (
    <div className="hlogo">
      <span className="halo" />
      <span className="hero-mark"><MarkHero s={s} /></span>
      <div className="hword" aria-label="ITC-HOST">
        {'ITC-'.split('').map((c, i) => <span key={i} style={{ ['--i' as string]: i }}>{c}</span>)}
        {'HOST'.split('').map((c, i) => <span className="g" key={i} style={{ ['--i' as string]: i + 4 }}>{c}</span>)}
      </div>
    </div>
  );
}
function MarkHero({ s }: { s: number }) {
  // the prototype adds a flash and a light spark that runs along the cloud outline to the mark
  return (
    <span style={{ display: 'contents' }} ref={(el) => {
      const svg = el?.parentElement?.querySelector('svg.lgm');
      if (!svg || svg.querySelector('.lg-spark')) return;
      svg.classList.add('hero');
      svg.insertAdjacentHTML('beforeend', `<circle class="lg-flash" cx="68" cy="63" r="30" fill="#8fa6ff"/><circle class="lg-spark" r="6" fill="#fff" style="offset-path:path('${CLOUD_D}');filter:drop-shadow(0 0 6px #7fd8ff) drop-shadow(0 0 14px #2b5cff)"/>`);
    }}><Mark s={s} /></span>
  );
}

export function AuthScreen() {
  const t = useT();
  const [cfg, setCfg] = useState<{ configured: boolean } | null>(null);
  const [going, setGoing] = useState(false);
  const code = new URLSearchParams(location.search).get('login_error');
  useEffect(() => {
    authConfig().then(setCfg).catch(() => setCfg({ configured: false }));
    if (code) history.replaceState(null, '', '/');
  }, [code]);
  const err = code ? ERRORS[code] || ['Sign-in did not finish.', 'Try again. Nothing changed on your account.'] : cfg && !cfg.configured ? ERRORS.setup : null;
  const start = () => {
    setGoing(true);
    try { localStorage.setItem(JUST_SIGNED_IN, '1'); } catch { /* private mode */ }
    location.href = '/auth/github';
  };
  return (
    <div className="auth2">
      <BgCanvas />
      <span className="orb o1" /><span className="orb o2" /><span className="orb o3" />
      <div className="vign" />
      <div className="acard">
        <div className="lines"><span style={{ left: 0, top: 80, width: 120 }} /><span style={{ right: 0, top: 200, width: 90 }} /><span style={{ left: 30, top: 180, width: 110 }} /><span style={{ left: 0, top: 330, width: 60 }} /></div>
        <div className="logo"><HeroLogo s={64} /></div>
        <h1 className="ttl" style={{ fontSize: 17, color: 'var(--tx2)', fontWeight: 500 }}>{err ? 'Sign-in didn’t finish' : going ? 'Signing you in…' : 'Ship from GitHub. Watch it run.'}</h1>
        <p className="sub" />
        <div className="acts" style={{ display: 'grid', gap: 12 }}>
          {err && <div className="errbox" role="alert" style={{ textAlign: 'left' }}><Ic n="alert" /><div><b>{err[0]}</b><p className="mut sm" style={{ marginTop: 3 }}>{err[1]}</p></div></div>}
          <button className="btn pri gh2" disabled={going || !cfg?.configured} onClick={start}>{going ? <span className="spin" /> : <Ic n="github" s={20} />} {going ? 'Opening GitHub…' : err ? 'Try again' : t('Continue with GitHub')}</button>
        </div>
        <a className="promo" href="https://itc-academy.uz" target="_blank" rel="noopener">
          <span className="pr-top">
            <span className="pr-badge"><Ic n="sparkles" s={13} /> ITC Academy × ITC-HOST</span>
            <span className="pr-live"><i /> o‘quvchilar uchun</span>
          </span>
          <b className="pr-h">O‘rgan. Yarat. <span>Deploy qil.</span></b>
          <span className="pr-p">ITC Academy’da istalgan yo‘nalishda dasturlashni o‘rganing — loyihangiz darsdan to‘g‘ri haqiqiy serverga, ITC‑HOST’ga chiqadi.</span>
          <span className="pr-flow">
            <span><Ic n="book" s={14} /> O‘qish</span><Ic n="chev" s={12} />
            <span><Ic n="github" s={14} /> GitHub</span><Ic n="chev" s={12} />
            <span><Ic n="rocket" s={14} /> Deploy</span>
          </span>
          <span className="pr-cta">Kursni tanlash — itc-academy.uz <Ic n="ext" s={14} /></span>
        </a>
        <div className="pr-note">Only GitHub sign-in is supported.</div>
      </div>
    </div>
  );
}

/** Splash after sign-in: ring progress, steps, "Welcome back", then the logo flies to the top-left. */
export function Splash({ name, avatar, login, ready, onDone }: { name: string; avatar?: string; login: string; ready: boolean; onDone: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pct, setPct] = useState(0);
  const [step, setStep] = useState(0);
  const [phase, setPhase] = useState<'run' | 'done' | 'fly' | 'out'>('run');
  const steps = ['Connecting to GitHub', 'Loading your workspace', 'Syncing projects', 'Checking service health', 'Warming up the canvas'];
  const readyRef = useRef(ready); readyRef.current = ready;
  useEffect(() => {
    const t0 = performance.now() + 700, D = 1800;
    let raf = 0, finished = false;
    const tick = (t: number) => {
      const q = Math.min(1, Math.max(0, (t - t0) / D));
      const e = q < .5 ? 4 * q * q * q : 1 - Math.pow(-2 * q + 2, 3) / 2;
      // never claim 100% before the data really arrived
      const cap = readyRef.current ? 1 : .92;
      const v = Math.min(e, cap);
      setPct(Math.round(v * 100)); setStep(Math.min(steps.length - 1, Math.floor(v * steps.length)));
      if (q >= 1 && readyRef.current && !finished) { finished = true; setPhase('done'); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (phase !== 'done') return;
    const rm = reducedMotion();
    const a = setTimeout(() => {
      setPhase('fly');
      const sp = ref.current, logo = sp?.querySelector<SVGElement>('.hlogo .lgm'), tgt = document.querySelector<SVGElement>('.dtop .lgm, .ptop .lgm');
      if (sp && logo && tgt && !rm) {
        const A = logo.getBoundingClientRect(), B = tgt.getBoundingClientRect();
        const clone = logo.cloneNode(true) as SVGElement;
        clone.classList.remove('hero');
        clone.querySelectorAll('.lg-flash,.lg-spark').forEach((n) => n.remove());
        clone.querySelectorAll<SVGElement>('.lg-cloud,.lg-h,.lg-sp').forEach((n) => { n.style.animation = 'none'; n.style.opacity = '1'; n.style.strokeDashoffset = '0'; });
        clone.style.cssText = `position:fixed;left:${A.left}px;top:${A.top}px;width:${A.width}px;height:${A.height}px;z-index:120;transition:transform .85s cubic-bezier(.7,0,.2,1),filter .85s;filter:drop-shadow(0 0 30px rgba(43,92,255,.7))`;
        (document.querySelector('.cx') || document.body).appendChild(clone);
        (tgt as unknown as HTMLElement).style.opacity = '0';
        requestAnimationFrame(() => requestAnimationFrame(() => {
          clone.style.transform = `translate(${B.left + B.width / 2 - (A.left + A.width / 2)}px,${B.top + B.height / 2 - (A.top + A.height / 2)}px) scale(${B.width / A.width})`;
          clone.style.filter = 'none';
        }));
        setTimeout(() => { (tgt as unknown as HTMLElement).style.opacity = ''; clone.remove(); }, 900);
      }
      setTimeout(() => setPhase('out'), rm ? 0 : 500);
      setTimeout(onDone, rm ? 50 : 1300);
    }, rm ? 0 : 700);
    return () => clearTimeout(a);
  }, [phase, onDone]);
  const r = 942 * (1 - pct / 100);
  return (
    <div className={`splash ${phase === 'done' ? 'done' : ''} ${phase === 'fly' ? 'done fly' : ''} ${phase === 'out' ? 'done fly out' : ''}`} ref={ref}>
      <BgCanvas converge={phase !== 'run'} />
      <svg className="ring" viewBox="0 0 300 300" aria-hidden="true">
        <defs><linearGradient id="ringg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#16d3f7" /><stop offset=".5" stopColor="#2b5cff" /><stop offset="1" stopColor="#9a3cf5" /></linearGradient></defs>
        <circle className="r3" cx="150" cy="150" r="140" /><circle className="r1" cx="150" cy="150" r="150" transform="scale(.995) translate(.75 .75)" />
        <circle className="r2" cx="150" cy="150" r="150" style={{ strokeDashoffset: phase === 'run' ? r : 0 }} />
      </svg>
      <div className="in" role="status" aria-live="polite">
        <HeroLogo s={74} />
        <div className="sp-meta"><div className="bar2"><i style={{ width: pct + '%' }} /></div><div className="sp-step"><span style={phase !== 'run' ? { color: 'var(--ok)' } : undefined}>{phase === 'run' ? steps[step] : 'Ready'}</span></div><div className="sp-pct">{pct}%</div></div>
        {phase !== 'run' && <div className="greet2"><Av u={{ login, name, avatar }} sz={30} /><span>Welcome back, <b>{name}</b></span></div>}
      </div>
      {phase !== 'run' && <span className="glowc" />}
    </div>
  );
}

/** Signed in on the other kind of domain (an admin on the developer portal, or the reverse): every API there is
 *  refused, so instead of a broken panel say plainly where this person's own panel is. */
export function WrongPortal({ admin, home, onLogout }: { admin: boolean; home: string; onLogout: () => void }) {
  const host = home.replace(/^https:\/\//, '');
  return (
    <div className="auth2">
      <BgCanvas />
      <span className="orb o1" /><span className="orb o2" /><span className="orb o3" />
      <div className="vign" />
      <div className="acard">
        <div className="logo"><HeroLogo s={64} /></div>
        <h1 className="ttl" style={{ fontSize: 19 }}>{admin ? 'Bu dasturchilar portali' : 'Bu admin portali'}</h1>
        <p className="sub" style={{ fontSize: 15, marginTop: 8 }}>{admin ? 'Admin panel boshqa manzilda ochiladi:' : 'Sizning panelingiz boshqa manzilda:'} <b className="mono">{host}</b></p>
        <div className="acts" style={{ display: 'grid', gap: 12 }}>
          <a className="btn pri gh2" href={home + '/' + (admin ? 'admin' : '')}><Ic n={admin ? 'shield' : 'grid'} s={19} /> {admin ? 'Admin paneliga o‘tish' : 'Panelga o‘tish'}</a>
          <button className="btn ghost" onClick={onLogout}><Ic n="logout" s={17} /> Chiqish</button>
        </div>
      </div>
    </div>
  );
}
