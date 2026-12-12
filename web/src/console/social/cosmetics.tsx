/**
 * Everything a profile can wear: banners (static and live), avatar decorations, name effects, full-card
 * effects, level and badges. The server says who may wear what (gateway/social.py); this file draws it.
 * All motion is CSS (transform / opacity / background-position) and stops under prefers-reduced-motion.
 */
import { memo, type CSSProperties, type ReactNode } from 'react';
import { Av, Ic } from '../kit';
import type { Card, Level, Presence } from './types';

export const BANNERS: Record<string, { name: string; live: boolean }> = {
  midnight: { name: 'Midnight', live: false }, ocean: { name: 'Ocean', live: false }, sunset: { name: 'Sunset', live: false },
  forest: { name: 'Forest', live: false }, aurora: { name: 'Aurora', live: true }, synthwave: { name: 'Synthwave', live: true },
  nebula: { name: 'Nebula', live: true }, stars: { name: 'Starfield', live: true }, waves: { name: 'Waves', live: true },
  matrix: { name: 'Matrix', live: true }, inferno: { name: 'Inferno', live: true }, prism: { name: 'Prism', live: true },
};
export const DECORATIONS: Record<string, string> = {
  none: 'None', ring: 'Halo', pulse: 'Pulse', neon: 'Neon', orbit: 'Orbit', bloom: 'Bloom', flame: 'Flame', sakura: 'Sakura wreath',
  aurora: 'Aurora halo', crown: 'Crown', hologram: 'Hologram', thunder: 'Thunder ring', galaxy: 'Galaxy',
};
export const NAME_FX: Record<string, string> = { none: 'Plain', gradient: 'Gradient', toon: 'Toon', pop: 'Pop', glow: 'Neon glow', chrome: 'Chrome', rainbow: 'Rainbow' };
export const EFFECTS: Record<string, string> = {
  none: 'None', rain: 'Rain', neonrain: 'Neon rain', sparkles: 'Sparkles', snow: 'Snowfall', fireflies: 'Fireflies', butterflies: 'Butterflies', sakura: 'Sakura', hearts: 'Hearts',
  koi: 'Koi pond', crystals: 'Crystals', confetti: 'Confetti', embers: 'Embers', aurora: 'Northern lights', storm: 'Thunderstorm',
  kitty: 'Space cat', warp: 'Hyperspace', astronaut: 'Astronaut', phoenix: 'Phoenix', starfall: 'Starfall',
};
/** The three rains a profile can play over its card (the only effects still offered). */
export const RAINS = ['none', 'rain', 'storm', 'neonrain'] as const;
export const RAIN_NAMES: Record<string, string> = { none: 'No rain', rain: 'Rain', storm: 'Thunderstorm', neonrain: 'Neon rain' };
/** A border around the whole card (Discord's profile frames). */
export const FRAMES: Record<string, string> = { none: 'None', frost: 'Frost', circuit: 'Circuit', neon: 'Neon', gilded: 'Gilded', cosmic: 'Cosmic' };
/** Level tiers: colour and gem per tier (the same order as the server's LEVELS). */
export const TIER: Record<string, { c: string; c2: string }> = {
  newbie: { c: '#8b93a7', c2: '#c3c8d4' }, bronze: { c: '#c07a3c', c2: '#f0b27a' }, silver: { c: '#9aa7bd', c2: '#e6ecf5' },
  gold: { c: '#e0a100', c2: '#ffe27a' }, platinum: { c: '#2fbfa8', c2: '#9ff5e4' }, diamond: { c: '#3d8bff', c2: '#a8e1ff' },
  legend: { c: '#a64dff', c2: '#ff7ad9' },
};

const spans = (n: number) => Array.from({ length: n }, (_, i) => <i key={i} style={{ '--k': i } as CSSProperties} />);

/** Banner art. `still` freezes a live banner (lists of many cards). */
export const Banner = memo(function Banner({ k, img, still = false, className = '', children }: { k: string; img?: string; still?: boolean; className?: string; children?: ReactNode }) {
  const key = BANNERS[k] ? k : 'midnight';
  // an uploaded banner (GIF / WebP may move) sits on top of the chosen art, which shows while it loads
  return <div className={`bnr b-${key} ${img ? 'has-img' : ''} ${still ? 'still' : ''} ${className}`} aria-hidden="true">{spans(key === 'stars' || key === 'matrix' ? 3 : 4)}
    {img && img.startsWith('/api/social/media/') && <img className="bnrimg" src={img} alt="" loading="lazy" decoding="async" draggable={false} />}{children}</div>;
});

/** Avatar with its decoration and presence dot. */
export function DecoAv({ c, sz, deco, presence, ring = 'var(--s1)' }: { c: Pick<Card, 'login' | 'name' | 'avatar'>; sz: number; deco?: string; presence?: Presence; ring?: string }) {
  const d = deco && DECORATIONS[deco] && deco !== 'none' ? deco : '';
  return (
    <span className={`dav ${d ? 'd-' + d : ''}`} style={{ '--sz': `${sz}px`, '--ring': ring } as CSSProperties}>
      {d && <span className="dav-fx" aria-hidden="true">{d === 'orbit' || d === 'galaxy' ? <><b /><b /><b /></> : d === 'crown' ? <Ic n="crown" s={Math.round(sz * 0.36)} />
        : d === 'flame' || d === 'hologram' || d === 'aurora' ? <><b /><b /></> : d === 'sakura' ? Array.from({ length: 7 }, (_, i) => <b key={i} style={{ '--k': i } as CSSProperties} />)
        : d === 'bloom' ? Array.from({ length: 8 }, (_, i) => <b key={i} style={{ '--k': i } as CSSProperties} />) : d === 'thunder' ? <ThunderRing /> : null}</span>}
      <Av u={c} sz={sz} />
      {presence && <PresenceDot p={presence} sz={Math.max(10, Math.round(sz * 0.26))} />}
    </span>
  );
}

export function PresenceDot({ p, sz = 12 }: { p: Presence; sz?: number }) {
  const label = { online: 'Online', idle: 'Idle', dnd: 'Do not disturb', invisible: 'Invisible', offline: 'Offline' }[p];
  return <span className={`pdot p-${p}`} style={{ width: sz, height: sz }} title={label} aria-label={label} />;
}

export function NameFx({ c, children }: { c: Pick<Card, 'name_fx' | 'accent' | 'accent2'>; children: ReactNode }) {
  const fx = c.name_fx && c.name_fx !== 'none' && NAME_FX[c.name_fx] ? c.name_fx : '';
  const st = { '--a1': c.accent || '#8b97ff', '--a2': c.accent2 || c.accent || '#c08bff' } as CSSProperties;
  return <span className={`nfx ${fx ? 'nf-' + fx : ''}`} style={st}>{children}</span>;
}

/** A border drawn over the edge of the whole card (it sits on top, so it can glow over the banner). */
export const Frame = memo(function Frame({ k }: { k?: string }) {
  if (!k || k === 'none' || !FRAMES[k]) return null;
  return <span className={`pfr fr-${k}`} aria-hidden="true">{k === 'gilded' || k === 'circuit' ? <><b /><b /><b /><b /></> : null}</span>;
});

/** Stable pseudo-random numbers per particle, so an effect looks the same every time it opens. */
const rnd = (i: number, m: number) => ((i * 9301 + 49297 * (m + 1)) % 233280) / 233280;

/** Particles in three depths: far ones are small, slow and soft, near ones big, quick and sharp. */
function parts(n: number, inner?: (i: number) => ReactNode, slow = 1) {
  return Array.from({ length: n }, (_, i) => {
    const z = i % 3;
    return <i key={i} className={`z${z}`} style={{ '--x': `${Math.round(rnd(i, 1) * 100)}%`, '--y': `${Math.round(rnd(i, 2) * 100)}%`,
      '--d': `${(-rnd(i, 3) * 9).toFixed(2)}s`, '--t': `${((4 + rnd(i, 4) * 5) * (1.45 - z * 0.25) * slow).toFixed(2)}s`,
      '--s': ((0.5 + z * 0.3) * (0.8 + rnd(i, 5) * 0.4)).toFixed(2), '--h': Math.round(rnd(i, 6) * 360),
      '--a': `${Math.round((i / n) * 360 + rnd(i, 7) * 12)}deg` } as CSSProperties}>{inner?.(i)}</i>;
  });
}

const Butterfly = () => (
  <svg viewBox="0 0 40 30"><g className="w"><path d="M20 15 C10 -2 -2 4 3 13 C-1 22 10 30 20 16 Z" /></g>
    <g transform="translate(40 0) scale(-1 1)"><g className="w"><path d="M20 15 C10 -2 -2 4 3 13 C-1 22 10 30 20 16 Z" /></g></g>
    <ellipse cx="20" cy="15.5" rx="1.4" ry="6.5" fill="#2a1d3a" /></svg>
);
const Koi = ({ c }: { c: string }) => (
  <svg viewBox="0 0 64 26"><path className="ktl" d="M46 13 L62 3 Q57 13 62 23 Z" fill={c} opacity=".85" />
    <path d="M3 13 C14 1 36 2 48 13 C36 24 14 25 3 13 Z" fill="#fff8f0" /><path d="M12 7 C20 4 28 6 30 11 C24 13 16 12 12 7 Z M30 16 C36 14 42 15 44 18 C38 21 33 20 30 16 Z" fill={c} />
    <path d="M24 5 L30 -1 L33 6 Z M24 21 L30 27 L33 20 Z" fill={c} opacity=".6" /><circle cx="9" cy="11.5" r="1.4" fill="#2b1d16" /></svg>
);

/** The Discord "profile effect": a layered animation over the whole card. Positions are fixed per index, so it never jumps. */
export const Effect = memo(function Effect({ k }: { k: string }) {
  if (!k || k === 'none' || !EFFECTS[k]) return null;
  const body = (() => {
    switch (k) {
      case 'kitty': case 'astronaut': return <><Sprite k={k} />{parts(9)}</>;
      case 'phoenix': return <><b className="heat" /><b className="wisp" /><b className="wisp" /><b className="wisp" /><Sprite k="phoenix" />{parts(16)}</>;
      case 'butterflies': return parts(7, () => <Butterfly />, 1.3);
      case 'koi': return <><b className="pond" /><span className="koi k1"><Koi c="#ff6a3d" /></span><span className="koi k2"><Koi c="#f5b52a" /></span>{parts(6)}</>;
      case 'aurora': return <><b className="rb" /><b className="rb" /><b className="rb" />{parts(14)}</>;
      case 'rain': return <>{parts(44, undefined, 0.22)}<b className="mist" /></>;
      case 'neonrain': return <>{parts(36, undefined, 0.26)}<b className="glow" /></>;
      case 'storm': return <><b className="flash" /><svg className="bolt" viewBox="0 0 60 200"><polyline points="34,0 22,62 36,66 16,130 30,134 8,200" /></svg>{parts(26, undefined, 0.25)}</>;
      case 'warp': return <><b className="core" />{parts(30, undefined, 0.35)}</>;
      case 'crystals': return parts(9, undefined, 1.4);
      case 'hearts': return parts(16, () => '♥');
      default: return parts(k === 'starfall' ? 7 : k === 'fireflies' ? 12 : 16);
    }
  })();
  return <div className={`pfx e-${k}`} aria-hidden="true">{body}</div>;
});

/** The decoration of the thunder ring: a jagged arc that crawls around the avatar. */
function ThunderRing() {
  const zig = (r1: number, r2: number, from: number, n: number) => Array.from({ length: n + 1 }, (_, i) => {
    const a = ((from + i * 9) * Math.PI) / 180, r = i % 2 ? r2 : r1;
    return `${(50 + Math.cos(a) * r).toFixed(1)},${(50 + Math.sin(a) * r).toFixed(1)}`;
  }).join(' ');
  return <svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" /><polyline className="z1" points={zig(44, 50, -30, 9)} /><polyline className="z2" points={zig(45, 51, 110, 8)} /><polyline className="z3" points={zig(43, 50, 230, 9)} /></svg>;
}

/** The big animated figure of the hero effects: drawn in SVG, so it stays sharp and light. */
function Sprite({ k }: { k: 'kitty' | 'astronaut' | 'phoenix' }) {
  if (k === 'phoenix') return (
    <svg className="sprite phoenix" viewBox="0 0 160 120">
      <defs><linearGradient id="phx" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#ff3d00" /><stop offset=".55" stopColor="#ff9a1f" /><stop offset="1" stopColor="#ffe9a3" /></linearGradient></defs>
      <g className="pwl"><path d="M80 60 C60 30 30 18 4 22 C22 30 30 40 34 50 C22 48 14 52 8 60 C30 58 52 64 80 66 Z" fill="url(#phx)" /></g>
      <g className="pwr"><path d="M80 60 C100 30 130 18 156 22 C138 30 130 40 126 50 C138 48 146 52 152 60 C130 58 108 64 80 66 Z" fill="url(#phx)" /></g>
      <path className="ptl" d="M74 70 C70 92 62 104 52 116 C66 108 76 98 80 86 C84 98 94 108 108 116 C98 104 90 92 86 70 Z" fill="url(#phx)" opacity=".9" />
      <path d="M80 44 C88 44 92 52 90 62 C88 72 72 72 70 62 C68 52 72 44 80 44 Z" fill="#ffd36b" /><path d="M80 38 L86 46 L80 44 L74 46 Z" fill="#ffe9a3" /><circle cx="80" cy="52" r="1.8" fill="#5a1300" />
    </svg>);
  if (k === 'kitty') return (
    <svg className="sprite kitty" viewBox="0 0 120 120">
      <defs><radialGradient id="kg" cx="50%" cy="40%" r="60%"><stop offset="0" stopColor="#ffd39a" /><stop offset="1" stopColor="#f08a3e" /></radialGradient></defs>
      <g className="ktail"><path d="M84 92 q26 -4 22 -30 q-2 -10 -10 -6 q6 10 -2 22 q-6 8 -16 6z" fill="url(#kg)" /></g>
      <ellipse cx="58" cy="86" rx="30" ry="24" fill="url(#kg)" />
      <g className="khead">
        <path d="M30 50 L34 20 L50 38 Z" fill="#f08a3e" /><path d="M86 50 L82 20 L66 38 Z" fill="#f08a3e" />
        <path d="M35 44 L37 28 L46 38 Z" fill="#ffb3a7" /><path d="M81 44 L79 28 L70 38 Z" fill="#ffb3a7" />
        <ellipse cx="58" cy="56" rx="30" ry="25" fill="url(#kg)" />
        <path d="M44 44 q4 -6 8 0 M64 44 q4 -6 8 0" stroke="#c4611f" strokeWidth="2" fill="none" />
        <g className="keyes"><ellipse cx="47" cy="56" rx="4.5" ry="6" fill="#2b1d16" /><ellipse cx="69" cy="56" rx="4.5" ry="6" fill="#2b1d16" />
          <circle cx="48.5" cy="54" r="1.6" fill="#fff" /><circle cx="70.5" cy="54" r="1.6" fill="#fff" /></g>
        <path d="M55 64 h6 l-3 3z" fill="#e0637a" /><path d="M58 67 q-4 5 -8 2 M58 67 q4 5 8 2" stroke="#7a3b22" strokeWidth="1.6" fill="none" />
        <path d="M30 62 h-14 M30 66 l-13 3 M86 62 h14 M86 66 l13 3" stroke="#fff3" strokeWidth="1.4" />
      </g>
      <ellipse cx="44" cy="106" rx="9" ry="6" fill="#ffd39a" /><ellipse cx="72" cy="106" rx="9" ry="6" fill="#ffd39a" />
    </svg>);
  return (
    <svg className="sprite astro" viewBox="0 0 120 120">
      <defs><linearGradient id="av" x1="0" x2="1"><stop offset="0" stopColor="#7fd6ff" /><stop offset="1" stopColor="#7b6bff" /></linearGradient></defs>
      <rect x="40" y="58" width="40" height="38" rx="14" fill="#eef2fb" /><rect x="34" y="64" width="10" height="24" rx="5" fill="#dfe5f2" /><rect x="76" y="64" width="10" height="24" rx="5" fill="#dfe5f2" />
      <rect x="44" y="92" width="12" height="16" rx="5" fill="#dfe5f2" /><rect x="64" y="92" width="12" height="16" rx="5" fill="#dfe5f2" />
      <rect x="50" y="70" width="20" height="12" rx="3" fill="#c7d0e2" /><circle cx="55" cy="76" r="2" fill="#4de1b0" /><circle cx="63" cy="76" r="2" fill="#ff7a90" />
      <circle cx="60" cy="42" r="26" fill="#eef2fb" /><ellipse cx="60" cy="43" rx="19" ry="16" fill="url(#av)" />
      <path d="M48 36 q6 -8 16 -6" stroke="#fff9" strokeWidth="3" fill="none" strokeLinecap="round" />
      <path className="aflag" d="M86 60 v-30 l18 6 -18 6" stroke="#cfd6e6" strokeWidth="2" fill="#7b6bff" />
    </svg>);
}

/** Tech-stack chips: the "game collection" row of a card, here the tools someone builds with. */
export const STACK: Record<string, [string, string, string]> = {
  python: ['Py', 'Python', '#3776ab'], node: ['JS', 'Node.js', '#5fa04e'], typescript: ['TS', 'TypeScript', '#3178c6'], react: ['⚛', 'React', '#149eca'],
  vue: ['V', 'Vue', '#42b883'], go: ['Go', 'Go', '#00add8'], rust: ['Rs', 'Rust', '#ce422b'], java: ['J', 'Java', '#e76f00'], php: ['php', 'PHP', '#777bb4'],
  csharp: ['C#', 'C#', '#68217a'], docker: ['🐳', 'Docker', '#2496ed'], postgres: ['Pg', 'PostgreSQL', '#336791'], mysql: ['My', 'MySQL', '#00758f'],
  redis: ['R', 'Redis', '#dc382d'], mongodb: ['M', 'MongoDB', '#47a248'], sqlite: ['Sq', 'SQLite', '#0f80cc'], telegram: ['✈', 'Telegram bots', '#26a5e4'],
  django: ['Dj', 'Django', '#0c4b33'], fastapi: ['Fa', 'FastAPI', '#05998b'], nextjs: ['N', 'Next.js', '#111111'], linux: ['🐧', 'Linux', '#e2a610'], git: ['Git', 'Git', '#f05032'],
};
export function StackRow({ list, label, t }: { list: string[]; label?: string; t: (s: string) => string }) {
  const items = list.filter((k) => STACK[k]);
  if (!items.length) return null;
  return (
    <div className="stackw">
      {label && <b>{t(label)}</b>}
      <span className="stackl">{items.map((k, i) => { const [g, name, c] = STACK[k]; return <span key={k} className="stk" style={{ '--c': c, '--i': i } as CSSProperties} data-tip={name} aria-label={name}>{g}</span>; })}</span>
    </div>
  );
}

/** A project's little mascot: happy while its services run, worried while one deploys, sad when one is down. */
export function Mascot({ mood, sz = 44, seed = 0 }: { mood: 'happy' | 'busy' | 'sad' | 'sleep'; sz?: number; seed?: number }) {
  const hue = (seed * 47) % 360;
  const label = { happy: 'All services are running', busy: 'Deploying…', sad: 'A service is down', sleep: 'Nothing is running yet' }[mood];
  return (
    <span className={`mascot m-${mood}`} style={{ width: sz, height: sz, '--mh': hue } as CSSProperties} title={label} role="img" aria-label={label}>
      <svg viewBox="0 0 64 64">
        <ellipse className="msh" cx="32" cy="58" rx="16" ry="3" />
        <g className="mbody">
          <path d="M12 38 q0 -24 20 -24 q20 0 20 24 v10 q0 6 -6 6 h-28 q-6 0 -6 -6z" className="mfill" />
          <path d="M22 16 l-4 -8 M42 16 l4 -8" className="mant" /><circle cx="18" cy="7" r="2.5" className="mtip" /><circle cx="46" cy="7" r="2.5" className="mtip" />
          {mood === 'sleep' ? <><path d="M21 34 q4 3 8 0 M35 34 q4 3 8 0" className="mline" /><text x="46" y="20" className="mz">z</text></>
            : mood === 'sad' ? <><circle cx="25" cy="33" r="3" className="meye" /><circle cx="39" cy="33" r="3" className="meye" /><path d="M20 27 l8 2 M44 27 l-8 2" className="mline" /><path className="mtear" d="M24 38 q-2 4 0 6 q2 -2 0 -6z" /></>
            : <><g className="mblink"><circle cx="25" cy="33" r="3.2" className="meye" /><circle cx="39" cy="33" r="3.2" className="meye" /></g><circle cx="26" cy="32" r="1" fill="#fff" /><circle cx="40" cy="32" r="1" fill="#fff" /></>}
          {mood === 'happy' && <><path d="M26 41 q6 6 12 0" className="mline" /><circle cx="19" cy="40" r="3" className="mcheek" /><circle cx="45" cy="40" r="3" className="mcheek" /></>}
          {mood === 'busy' && <><ellipse cx="32" cy="43" rx="3" ry="2.4" className="mline" /><path className="msweat" d="M48 22 q-3 5 0 7 q3 -2 0 -7z" /></>}
          {mood === 'sad' && <path d="M26 45 q6 -5 12 0" className="mline" />}
        </g>
      </svg>
    </span>
  );
}
export function moodOf(services: { state: string | null; health?: string | null; type?: string | null }[]): 'happy' | 'busy' | 'sad' | 'sleep' {
  const apps = services.filter((s) => s.type !== 'database');
  if (apps.some((s) => s.state === 'running')) return 'busy';
  if (apps.some((s) => s.health === 'down' || s.state === 'failed')) return 'sad';
  if (apps.some((s) => s.health === 'up' || s.state === 'success')) return 'happy';
  return 'sleep';
}

export function LevelPill({ l, sm = false }: { l: Level; sm?: boolean }) {
  const t = TIER[l.key] || TIER.newbie;
  return <span className={`lvp t-${l.key} ${sm ? 'sm' : ''}`} style={{ '--t1': t.c, '--t2': t.c2 } as CSSProperties} title={`${l.name} · ${l.xp} XP`}><Ic n="gem" s={sm ? 11 : 13} /><b>{sm ? l.n : `${l.n} · ${l.name}`}</b></span>;
}

export function LevelBar({ l }: { l: Level }) {
  const t = TIER[l.key] || TIER.newbie;
  const pct = l.next == null ? 100 : Math.max(2, Math.round(((l.xp - l.floor) / (l.next - l.floor)) * 100));
  return (
    <div className="lvbar" style={{ '--t1': t.c, '--t2': t.c2 } as CSSProperties}>
      <div className="row" style={{ gap: 8 }}><LevelPill l={l} /><span className="sp" /><small className="mono">{l.next == null ? `${l.xp} XP · max` : `${l.xp} / ${l.next} XP`}</small></div>
      <div className="lvtrack"><i style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

/** Badge key -> [icon, label, description, tone]. */
export const BADGES: Record<string, [string, string, string, string]> = {
  owner: ['crown', 'Server owner', 'Runs this ITC-HOST server.', 'gold'],
  super: ['shield', 'Super admin', 'Full control of the panel.', 'ac'],
  admin: ['shield', 'Admin', 'Helps run the server.', 'ac'],
  developer: ['term', 'Developer', 'Builds and deploys on this server.', 'mut'],
  early: ['sparkles', 'Early member', 'One of the first ten people here.', 'pink'],
  streak7: ['flame', '7-day streak', 'Worked seven days in a row.', 'fire'],
  streak30: ['flame', '30-day streak', 'A whole month without a break.', 'fire'],
  streak100: ['flame', '100-day streak', 'One hundred days in a row. Legendary.', 'fire'],
  committer: ['commit', '100 contributions', 'A hundred commits on GitHub.', 'ok'],
  first_deploy: ['rocket', 'First deploy', 'Shipped something to the world.', 'c2'],
  shipper: ['rocket', 'Shipper', 'Fifty deploys and counting.', 'c2'],
  builder: ['layers', 'Builder', 'Created five projects.', 'ac'],
  chatter: ['chat', 'Chatterbox', 'A hundred messages in the chat.', 'pink'],
  legend: ['trophy', 'Legend', 'Reached the top level.', 'gold'],
  night_owl: ['moon', 'Night coder', 'Ten times shipped something after midnight.', 'c2'],
  steady: ['activity', 'Steady', 'A service stayed up a whole week without a break.', 'ok'],
  ironclad: ['shield', '100% uptime month', 'A service stayed up thirty days in a row.', 'ok'],
  champion: ['medal', 'Weekly champion', 'Finished every challenge of a week.', 'gold'],
  challenger: ['target', 'Challenger', 'Finished a weekly challenge.', 'ac'],
};
export function BadgeRow({ list, t, size = 26 }: { list: string[]; t: (s: string) => string; size?: number }) {
  return <div className="bdgrow">{list.filter((b) => BADGES[b]).map((b, i) => { const [ic, l, d, tone] = BADGES[b]; return <span key={b} className={`sbdg tn-${tone}`} style={{ width: size, height: size, '--i': i } as CSSProperties} data-tip={`${t(l)} · ${t(d)}`} aria-label={t(l)}><Ic n={ic} s={Math.round(size * 0.55)} /></span>; })}</div>;
}

/** The colour theme of a card: one colour, or a two-colour gradient (Discord profile themes). */
export function themeStyle(c: Pick<Card, 'accent' | 'accent2'>): CSSProperties {
  if (!c.accent) return {};
  return { '--pa': c.accent, '--pb': c.accent2 || c.accent } as CSSProperties;
}
