import { useState } from 'react';
import { Copy, Database as DbIcon, ExternalLink, Globe, Layers, Server, Users } from 'lucide-react';
import type { App, Database, MemberRole } from '../api';
import { useSession } from '../App';
import { bytes, duration, useData } from '../data';
import { Empty, ErrorBox, navigate, SkelRows } from '../ui';

/** Page title block of the developer panel (design: 28px title, one line of help, actions on the right). */
export function DpHead({ title, sub, children }: { title: string; sub: string; children?: React.ReactNode }) {
  return (
    <div className="dp-head">
      <div><h1>{title}</h1><p>{sub}</p></div>
      {children && <div className="dp-actions">{children}</div>}
    </div>
  );
}

export function Pill({ tone, children, dot = true }: { tone: 'ok' | 'warn' | 'bad' | 'off' | 'acc'; children: React.ReactNode; dot?: boolean }) {
  return <span className={`dp-pill ${tone}`}>{dot && <i />}{children}</span>;
}

/** A usage bar; it turns amber/red near the limit unless it is only a comparison (`tone="plain"`). */
export function Meter({ pct, tone }: { pct: number; tone?: 'warn' | 'bad' | 'plain' }) {
  const t = tone === 'plain' ? undefined : tone ?? (pct >= 90 ? 'bad' : pct >= 75 ? 'warn' : undefined);
  return <span className={`dp-bar ${t ?? ''}`}><i style={{ width: `${Math.max(1.5, Math.min(100, pct))}%` }} /></span>;
}

function copy(text: string) { navigator.clipboard?.writeText(text).catch(() => undefined); }

const KIND: Record<string, string> = { postgres: 'PostgreSQL', redis: 'Redis', mysql: 'MySQL', mariadb: 'MariaDB', mongo: 'MongoDB' };

/** Databases wired to the developer's services: state, size, and how to connect from inside the network. */
export function DevDatabases() {
  const dbs = useData<{ databases: Database[] }>('/api/me/databases', undefined, 30000);
  const list = dbs.data?.databases ?? [];
  const [pick, setPick] = useState('');
  const sel = list.find((d) => d.name === pick) ?? list[0];
  const url = sel && (sel.kind === 'redis' ? `redis://${sel.host}:${sel.port}` : `${sel.kind === 'postgres' ? 'postgresql' : sel.kind}://${sel.name}:••••@${sel.host}:${sel.port}/${sel.name}`);
  return (
    <>
      <DpHead title="Ma'lumotlar bazalari" sub="Bazalar faqat ichki tarmoqda — internetdan ochiq emas. Servisga ulangan baza ulanish satrini env'ga o'zi yozadi." />
      {dbs.error && <ErrorBox error={dbs.error} onRetry={dbs.reload} />}
      {!dbs.data ? <div className="dp-card"><SkelRows n={3} h={64} /></div> : list.length === 0 ? (
        <div className="dp-card"><Empty icon={DbIcon} title="Hali baza yo'q"><span>PostgreSQL yoki Redis kerak bo'lsa, loyiha ichida <b>+ Qo'shish → Ma'lumotlar bazasi</b> ni tanlang yoki administratordan so'rang — u servisingizga ulanadi va shu yerda ko'rinadi.</span></Empty></div>
      ) : (
        <div className="dp-split">
          <div className="dp-stack">
            {list.map((d) => (
              <button key={d.name} className={`dp-card dp-db${sel?.name === d.name ? ' on' : ''}`} onClick={() => setPick(d.name)}>
                <span className="dp-tile"><DbIcon size={20} strokeWidth={1.8} /></span>
                <span className="grow" style={{ minWidth: 0 }}>
                  <b className="truncate" style={{ display: 'block' }}>{d.name}</b>
                  <span className="dp-sub truncate" style={{ display: 'block' }}>{KIND[d.kind] ?? d.kind} · {d.mem_mb} MB · {d.attached.length ? `${d.attached.join(', ')} ga ulangan` : 'ulanmagan'}</span>
                </span>
                <Pill tone={d.state === 'running' ? 'ok' : 'off'}>{d.state === 'running' ? 'Ishlayapti' : "To'xtagan"}</Pill>
              </button>
            ))}
          </div>
          {sel && (
            <section className="dp-card dp-pad" aria-label={`${sel.name} ulanish`}>
              <b>{sel.name} · ulanish</b>
              <div className="dp-kv"><span>Turi</span><span>{KIND[sel.kind] ?? sel.kind} <span className="dim mono">({sel.image})</span></span></div>
              <div className="dp-kv"><span>Host (ichki)</span><span className="mono">{sel.host}</span></div>
              <div className="dp-kv"><span>Port</span><span className="mono">{sel.port}</span></div>
              <div className="dp-kv"><span>Xotira</span><span className="mono">{sel.mem_mb} MB</span></div>
              <div className="dp-kv"><span>Ulangan servislar</span><span>{sel.attached.join(', ') || '—'}</span></div>
              <div className="dp-code mono">{url}</div>
              <div className="dp-row-btns">
                <button className="btn" onClick={() => copy(url!)}><Copy size={15} />Nusxa olish</button>
                {sel.attached[0] && <button className="btn" onClick={() => navigate(`/projects/${sel.attached[0]}/variables`)}>Env'ni ko'rish</button>}
              </div>
              <p className="dp-note">Parol servisingiz env'ida (<span className="mono">DATABASE_URL</span>) yashirin saqlanadi — uni loyiha → O'zgaruvchilar bo'limida ko'rasiz.</p>
            </section>
          )}
        </div>
      )}
    </>
  );
}

/** Every address the developer's services answer on: the free itc-host.uz one and any custom domains. */
export function DevDomains() {
  const apps = useData<{ apps: App[]; domain?: string }>('/api/v1/apps', undefined, 30000);
  const rows = (apps.data?.apps ?? []).flatMap((a) => {
    const hosts = new Set<string>();
    if (a.url) hosts.add(a.url.replace(/^https?:\/\//, '').replace(/\/.*$/, ''));
    (a.domains ?? []).forEach((d) => hosts.add(d));
    return [...hosts].map((h) => ({ host: h, app: a, own: !h.endsWith('.itc-host.uz') }));
  });
  const workers = (apps.data?.apps ?? []).filter((a) => !a.url && !(a.domains ?? []).length);
  return (
    <>
      <DpHead title="Domenlar" sub="Har bir sayt bepul *.itc-host.uz manzil oladi. SSL sertifikat avtomatik chiqariladi va yangilanadi." />
      {apps.error && <ErrorBox error={apps.error} onRetry={apps.reload} />}
      <section className="dp-card dp-table" aria-label="Domenlar">
        <div className="dp-tr dp-th dp-dom"><span>Domen</span><span>Servis</span><span>SSL</span><span>Turi</span><span /></div>
        {!apps.data ? <SkelRows n={3} /> : rows.length === 0 ? <Empty icon={Globe} title="Hali domen yo'q"><span>Sayt deploy qilinganda unga manzil o'zi beriladi.</span></Empty>
          : rows.map((r) => (
            <div key={r.host} className="dp-tr dp-dom">
              <span className="mono truncate">{r.host}</span>
              <button className="dp-link truncate" onClick={() => navigate(`/projects/${r.app.name}`)}>{r.app.name}</button>
              <span><Pill tone="ok">Avto SSL</Pill></span>
              <span>{r.own ? <Pill tone="acc" dot={false}>O'z domeni</Pill> : <Pill tone="off" dot={false}>Bepul</Pill>}</span>
              <a href={`https://${r.host}`} target="_blank" rel="noopener noreferrer" className="dp-open">Ochish <ExternalLink size={13} /></a>
            </div>
          ))}
      </section>
      <div className="dp-split">
        <section className="dp-card dp-pad" aria-label="O'z domeningizni ulash">
          <b>O'z domeningizni ulash</b>
          <ol className="dp-steps">
            <li><span>1</span>Domeningiz registratorida (masalan, ahost.uz yoki Cloudflare) <span className="mono">CNAME</span> yozuvini servisingiz manziliga — <span className="mono">{rows.find((r) => !r.own)?.host ?? 'nom.itc-host.uz'}</span> ga yo'naltiring.</li>
            <li><span>2</span>Domenni qaysi servisga ulash kerakligini administratorga yuboring — u bir bosishda biriktiradi.</li>
            <li><span>3</span>DNS tarqalgach SSL o'zi chiqadi; domen shu jadvalda <b>O'z domeni</b> bo'lib ko'rinadi.</li>
          </ol>
        </section>
        <section className="dp-card dp-pad" aria-label="Manzilsiz servislar">
          <b>Manzilsiz servislar</b>
          <p className="dp-note" style={{ marginTop: 6 }}>Botlar va fon ishchilari internetga port ochmaydi — ularga domen kerak emas.</p>
          {workers.length === 0 ? <span className="dim" style={{ fontSize: 13 }}>Yo'q</span> : workers.map((a) => (
            <div key={a.name} className="dp-kv"><span>{a.name}</span><span className="dim">{a.type ?? 'ishchi'}</span></div>
          ))}
        </section>
      </div>
    </>
  );
}

interface MyServer { hostname: string; os: string; uptime: number; health: 'ok' | 'warn' | 'crit'; metrics: { cpu: number | null; mem: number | null; disk: number | null; cores: number; mem_total: number; mem_used: number; load1: number | null } }

/** "Mening serverim": the machine the developer's services run on, and their share of it. */
export function DevServer() {
  const { user } = useSession();
  const srv = useData<MyServer>('/api/me/server', undefined, 15000);
  const apps = useData<{ apps: App[] }>('/api/v1/apps', undefined, 20000);
  const m = srv.data?.metrics;
  const mine = (apps.data?.apps ?? []).filter((a) => !a.my_role || a.my_role === 'owner');
  const myMem = mine.reduce((s, a) => s + a.mem_mb, 0) * 1024 ** 2;
  const total = m?.mem_total ?? 0;
  const others = Math.max(0, (m?.mem_used ?? 0) - myMem);
  const share = (n: number) => (total ? (n / total) * 100 : 0);
  const health = srv.data?.health;
  return (
    <>
      <div className="dp-hero">
        <span className="dp-tile big"><Server size={24} strokeWidth={1.8} /></span>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="dp-title-row"><h1>Mening serverim</h1>{health && <Pill tone={health === 'ok' ? 'ok' : health === 'warn' ? 'warn' : 'bad'}>{health === 'ok' ? "Sog'lom" : health === 'warn' ? 'Ogohlantirish bor' : 'Muammo bor'}</Pill>}</div>
          <p>Servislaringiz ishlayotgan server: <b className="mono">{srv.data?.hostname || '…'}</b>. {user.limits ? 'Siz uning administrator ajratgan ulushidan foydalanasiz.' : ''}</p>
        </div>
      </div>
      {srv.error && <ErrorBox error={srv.error} onRetry={srv.reload} />}
      <div className="dp-stats">
        <div className="dp-card dp-stat"><span>Protsessor</span><b>{m ? `${m.cores} yadro` : '—'}</b><small>yuklama {m?.cpu != null ? `${m.cpu.toFixed(0)}%` : '—'}</small></div>
        <div className="dp-card dp-stat"><span>Xotira</span><b>{m ? bytes(m.mem_total) : '—'}</b><small>band {m?.mem != null ? `${m.mem.toFixed(0)}%` : '—'}</small></div>
        <div className="dp-card dp-stat"><span>Disk</span><b>{m?.disk != null ? `${m.disk.toFixed(0)}%` : '—'}</b><small>band</small></div>
        <div className="dp-card dp-stat"><span>Ishlab turibdi</span><b>{srv.data ? duration(srv.data.uptime) : '—'}</b><small>oxirgi qayta yuklashdan beri</small></div>
      </div>
      {user.limits && <section className="dp-card dp-pad" aria-label="Sizning ulushingiz">
        <div className="dp-between"><b>Server xotirasida sizning ulushingiz</b><span className="dim" style={{ fontSize: 13 }}>Limitingiz <span className="mono" style={{ color: 'var(--text)' }}>{user.limits ? `${user.limits.mem_mb} MB` : '—'}</span> · ajratilgan <span className="mono" style={{ color: 'var(--text)' }}>{bytes(myMem)}</span></span></div>
        <div className="dp-stackbar" role="img" aria-label="Server xotirasi taqsimoti">
          <i style={{ width: `${share(myMem)}%`, background: 'var(--accent)' }} />
          <i style={{ width: `${share(others)}%`, background: 'var(--dim)', opacity: 0.45 }} />
        </div>
        <div className="dp-legend">
          <span><b style={{ background: 'var(--accent)' }} />Siz · {bytes(myMem)}</span>
          <span><b style={{ background: 'var(--dim)', opacity: 0.45 }} />Boshqalar va tizim · {bytes(others)}</span>
          <span><b style={{ background: 'var(--bar)', border: '1px solid var(--line-2)' }} />Bo'sh · {bytes(Math.max(0, total - (m?.mem_used ?? 0)))}</span>
        </div>
      </section>}
      <div className="dp-split">
        <section className="dp-card dp-table" aria-label="Shu serverdagi servislaringiz">
          <div className="dp-card-h">Shu serverdagi servislaringiz</div>
          {!apps.data ? <SkelRows n={3} /> : (apps.data.apps.length === 0 ? <Empty icon={Layers} title="Servis yo'q" /> : apps.data.apps.map((a) => (
            <button key={a.name} className="dp-tr dp-srv" onClick={() => navigate(`/projects/${a.name}`)}>
              <span className="truncate">{a.name}</span>
              <span className="mono dim">{a.stats?.mem?.split('/')[0].trim() || '—'}</span>
              <span className="mono dim">{a.stats?.cpu ? `${a.stats.cpu} CPU` : '—'}</span>
              <span>{a.stats ? <Pill tone="ok">Faol</Pill> : <Pill tone="off">To'xtagan</Pill>}</span>
            </button>
          )))}
        </section>
        <section className="dp-card dp-pad" aria-label="Server ma'lumoti">
          <b>Server ma'lumoti</b>
          <div className="dp-kv"><span>Nomi</span><span className="mono">{srv.data?.hostname || '—'}</span></div>
          <div className="dp-kv"><span>Tizim</span><span>{srv.data?.os || '—'}</span></div>
          <div className="dp-kv"><span>Runtime</span><span>Docker</span></div>
          <div className="dp-kv"><span>Yuklama (1 daq)</span><span className="mono">{m?.load1?.toFixed(2) ?? '—'}</span></div>
          <p className="dp-note">Server sozlamalarini faqat administrator o'zgartiradi. Ko'proq resurs kerak bo'lsa — <button className="dp-link" onClick={() => navigate('/usage')}>Resurslar</button> sahifasidan limitingizni ko'ring.</p>
        </section>
      </div>
    </>
  );
}

const ROLE: Record<MemberRole, [string, 'acc' | 'off' | 'ok']> = { owner: ['Egasi', 'acc'], deploy: ['Dasturchi', 'ok'], view: ['Kuzatuvchi', 'off'] };

/** Who works on which service: the developer's own services and the ones shared with them. */
export function DevTeam() {
  const { user } = useSession();
  const team = useData<{ projects: { app: string; my_role: MemberRole; members: { gh_id: number; login: string; avatar: string; role: MemberRole }[] }[] }>('/api/me/members');
  const list = team.data?.projects ?? [];
  const own = list.filter((p) => p.my_role === 'owner');
  const shared = list.filter((p) => p.my_role !== 'owner');
  const card = (p: (typeof list)[number]) => (
    <section key={p.app} className="dp-card dp-table" aria-label={p.app}>
      <div className="dp-card-h dp-between"><button className="dp-link" onClick={() => navigate(`/projects/${p.app}`)}><b>{p.app}</b></button><Pill tone={ROLE[p.my_role][1]} dot={false}>{ROLE[p.my_role][0]}</Pill></div>
      {p.members.map((m) => (
        <div key={m.gh_id} className="dp-member">
          <span className="dp-av">{m.avatar ? <img src={m.avatar} alt="" /> : (m.login || '?')[0].toUpperCase()}</span>
          <span className="grow truncate">{m.login || `#${m.gh_id}`}{m.gh_id === user.id && <span className="dim"> (siz)</span>}</span>
          <Pill tone={ROLE[m.role][1]} dot={false}>{ROLE[m.role][0]}</Pill>
        </div>
      ))}
    </section>
  );
  return (
    <>
      <DpHead title="Jamoa" sub="Servislaringizda kim ishlaydi. Yangi a'zoni administrator qo'shadi — u faqat berilgan servisni ko'radi." />
      {team.error && <ErrorBox error={team.error} onRetry={team.reload} />}
      {!team.data ? <div className="dp-card"><SkelRows n={4} /></div> : list.length === 0 ? <div className="dp-card"><Empty icon={Users} title="Hali servis yo'q" /></div> : (
        <div className="dp-split even">
          <div className="dp-stack"><div className="dp-label">Sizning servislaringiz · {own.length}</div>{own.length ? own.map(card) : <span className="dim">Yo'q</span>}</div>
          <div className="dp-stack"><div className="dp-label">Sizga ulashilgan · {shared.length}</div>{shared.length ? shared.map(card) : <span className="dim">Yo'q</span>}</div>
        </div>
      )}
      <section className="dp-card dp-table" aria-label="Rollar">
        <div className="dp-card-h">Rollar nimaga ruxsat beradi</div>
        <div className="dp-tr dp-th dp-roles"><span>Amal</span><span>Kuzatuvchi</span><span>Dasturchi</span><span>Egasi</span></div>
        {([['Loglar va metrikalarni ko\'rish', 1, 1, 1], ["Deploy, qayta ishga tushirish, orqaga qaytarish", 0, 1, 1], ["O'zgaruvchilar, webhook, sozlamalar", 0, 0, 1], ["Servisni o'chirish", 0, 0, 1]] as const).map(([l, ...v]) => (
          <div key={l} className="dp-tr dp-roles"><span>{l}</span>{v.map((x, i) => <span key={i} style={{ color: x ? 'var(--ok-text)' : 'var(--dim)' }}>{x ? '✓' : '—'}</span>)}</div>
        ))}
      </section>
    </>
  );
}
