/** Account settings: Profile · Appearance · Notifications · Devices · API tokens · MCP · GitHub · Workspace. */
import Select from '../../Select';
import { useState, type ReactNode } from 'react';
import { post } from '../../api';
import { ago, useData } from '../../data';
import { useSession } from '../../session';
import { Av, copyText, Empty, Ic, Seg, Switch } from '../kit';
import { tx, useT } from '../i18n';
import { go, useRoute } from '../nav';
import { logout } from '../Shell';
import { confirmBox, openModal, setPrefs, toast, usePrefs, type Lang, type UiKind } from '../store';
import { shortcutsSheet } from '../Palette';
import { ProfileEditor } from '../social/ProfileEditor';

const TABS: [string, string, string, string][] = [
  ['profile', 'Profile', 'palette', 'Status, banner, effects and your README.'], ['appearance', 'Appearance', 'sun', 'Theme, interface, density and language.'],
  ['notifications', 'Notifications', 'bell', 'What Telegram tells you about.'], ['devices', 'Devices', 'server', 'Where you are signed in.'],
  ['mcp', 'API & MCP', 'key', 'Tokens for scripts, CI and AI assistants.'],
  ['github', 'GitHub', 'github', 'Repository access for deploys.'], ['workspace', 'Workspace', 'layers', 'Your limits and defaults.'],
];

function Profile() {
  const t = useT();
  return <>
    <ProfileEditor />
    <div className="scard" style={{ marginTop: 20 }}><div className="row w" style={{ gap: 16 }}><span className="snic"><Ic n="github" s={18} /></span><div style={{ flex: 1 }}><b>{t('Avatar and name')}</b><p className="mut sm">{t('They come from your GitHub account, so they match everywhere you work.')}</p></div><a className="btn" href="https://github.com/settings/profile" target="_blank" rel="noopener noreferrer"><Ic n="github" s={15} /> {t('Change on GitHub')}</a></div></div>
    <div className="scard danger"><div className="row w" style={{ gap: 16 }}><span className="snic" style={{ background: 'var(--errs)', color: 'var(--err)' }}><Ic n="logout" s={18} /></span><div style={{ flex: 1 }}><b>{t('Sign out')}</b><p className="mut sm">{t('Ends the session on this device.')}</p></div><button className="btn danger" onClick={() => logout()}>{t('Sign out')}</button></div></div>
  </>;
}

const PV: Record<UiKind, ReactNode> = {
  default: <span className="uip def"><span className="s"><i /><i /><i /><i /></span><span className="m"><b /><span><i /><i /></span></span></span>,
  term: <span className="uip term"><span className="s"><em>projects</em><em>activity</em><em>usage</em><em>domains</em></span><span className="m"><q>12/13 online</q><span><i /><i /></span></span></span>,
  dock: <span className="uip dock"><span className="nv"><i className="on" /><i /><i /><i /></span><span className="hd"><b /><span><em /><em /><em /></span></span><span className="cs"><i /><i /></span><span className="dk"><i className="on" /><i /><i /></span></span>,
  focus: <span className="uip focus"><span className="r"><i className="on" /><i /><i /><i /></span><span className="l"><i className="on" /><i /><i /><i /></span><span className="d"><b /><em /><span><i /><i /><i /></span></span></span>,
  orbit: <span className="uip orbit"><span className="t" /><span className="c" /><span className="c" /><span className="r"><i /><i className="on" /><i /><i /></span></span>,
};
function Appearance() {
  const p = usePrefs();
  const t = useT();
  const ui = (v: UiKind, n: string, d: string, isNew = false) => <button key={v} className={`uic ${p.ui === v ? 'on' : ''}`} aria-pressed={p.ui === v} onClick={() => setPrefs({ ui: v })}>{PV[v]}<span className="uin"><span><b>{n}</b>{isNew && <span className="new">NEW</span>}<small>{d}</small></span>{p.ui === v && <span className="ck"><Ic n="check" s={16} /></span>}</span></button>;
  const th = (v: 'dark' | 'light', l: string) => <button key={v} className={`thc ${p.theme === v ? 'on' : ''}`} aria-pressed={p.theme === v} onClick={() => setPrefs({ theme: v })}><span className={`thp ${v}`}><i /><i /><i /><em /></span><span className="row" style={{ gap: 8 }}><Ic n={v === 'dark' ? 'moon' : 'sun'} s={15} />{t(l)}{p.theme === v && <><span className="sp" /><span style={{ color: 'var(--ac2)' }}><Ic n="check" s={15} /></span></>}</span></button>;
  return <>
    <div className="scard"><b>{t('Theme')}</b><p className="mut sm" style={{ margin: '4px 0 14px' }}>Dark is easier on the eyes at night. Light is better in bright rooms.</p><div className="thg">{th('dark', 'Dark')}{th('light', 'Light')}</div></div>
    <div className="scard"><b>{t('Interface')}</b><p className="mut sm" style={{ margin: '4px 0 14px' }}>How the console looks and feels. Works with both dark and light.</p><div className="uig">
      {ui('default', 'Default', 'Brand colours, soft depth, gradients')}{ui('term', 'Terminal', 'Warm graphite, mono type, keyboard-first')}{ui('dock', 'Dock', 'Top navigation, floating islands, signal amber')}{ui('focus', 'Focus', 'Pick a project, see everything about it on one screen')}{ui('orbit', 'Orbit', 'Spatial: glass in depth, 3D cards, rail on the right', true)}</div></div>
    <div className="scard"><div className="row w" style={{ gap: 16 }}><div style={{ flex: 1 }}><b>{t('Density')}</b><p className="mut sm">{t('Compact fits more rows in tables and logs.')}</p></div><Seg label="Density" opts={[['comfortable', t('Comfortable')], ['compact', t('Compact')]]} val={p.density} onChange={(v) => setPrefs({ density: v })} /></div></div>
    <div className="scard"><div className="row w" style={{ gap: 16 }}><div style={{ flex: 1 }}><b>{t('Language')}</b><p className="mut sm">English, O‘zbekcha, Русский.</p></div><Seg<Lang> label="Language" opts={[['en', 'English'], ['uz', 'O‘zbek'], ['ru', 'Русский']]} val={p.lang} onChange={(v) => setPrefs({ lang: v })} /></div></div>
    <div className="scard"><div className="row w" style={{ gap: 16 }}><div style={{ flex: 1 }}><b>{t('Keyboard shortcuts')}</b><p className="mut sm">Press <kbd>?</kbd> anywhere, or <kbd>Ctrl</kbd> <kbd>K</kbd> to search.</p></div><button className="btn" onClick={() => shortcutsSheet()}><Ic n="kb" s={15} /> Show shortcuts</button></div></div>
  </>;
}

const NOTIFY: [string, string, string][] = [['deploys', 'Deploys', 'A message when a deploy finishes.'], ['failures_only', 'Only failures', 'Skip successful deploys.'], ['alerts', 'Alerts', 'A service crashed or a health check failed.'], ['logins', 'Sign-ins', 'Someone signed in to your account.'], ['cron', 'Cron jobs', 'A scheduled job failed.']];
function Notifications() {
  const tr = useT();
  const d = useData<{ prefs: Record<string, boolean> }>('/api/me/notify');
  const tg = useData<{ linked: boolean }>('/api/me/telegram');
  const [p, setP] = useState<Record<string, boolean> | null>(null);
  const cur = p || d.data?.prefs;
  if (!cur) return <div className="skl" style={{ height: 200 }} />;
  const flip = async (k: string, v: boolean) => {
    const prev = cur; const next = { ...cur, [k]: v }; setP(next); // optimistic
    try { await post('/api/me/notify', { [k]: v }); } catch { setP(prev); toast(tx("Could not save. Nothing changed."), 'err'); }
  };
  return <>
    {tg.data && !tg.data.linked && <div className="scard"><div className="row w" style={{ gap: 16 }}><span className="snic"><Ic n="mail" s={18} /></span><div style={{ flex: 1 }}><b>{tr('Telegram is not linked')}</b><p className="mut sm">Link it from the classic profile page to receive these messages.</p></div><a className="btn" href="/profile/classic">{tr('Link Telegram')}</a></div></div>}
    <div className="scard">{NOTIFY.map(([k, l, h]) => <div key={k} className="mperm"><div style={{ flex: 1 }}><b>{l}</b><p>{h}</p></div><Switch on={!!cur[k]} label={l} onChange={(v) => { void flip(k, v); }} /></div>)}</div>
  </>;
}

interface Sess { created: number; last_seen: number; ip: string; ua: string; current: boolean }
function Devices() {
  const tr = useT();
  const d = useData<{ sessions: Sess[] }>('/api/me/sessions', undefined, 30000);
  const ss = d.data?.sessions || [];
  const mcp = (useData<{ tokens: Tok[] }>('/api/me/mcp-tokens', undefined, 30000).data?.tokens || []).filter((t) => t.last_used);
  return <>
    <div className="scard">{!d.data ? <div className="skl" style={{ height: 100 }} /> : ss.map((s, i) => <div key={i} className="mcl"><span className="mclic"><Ic n={/iphone|android|mobile/i.test(s.ua) ? 'zap' : 'server'} s={16} /></span><div style={{ flex: 1 }}><b>{s.ua || 'Unknown browser'}{s.current && <span className="tag ac" style={{ marginLeft: 8 }}>{tr('This device')}</span>}</b><p>{s.ip} · active {ago(s.last_seen)} · signed in {ago(s.created)}</p></div></div>)}</div>
    {mcp.length > 0 && <div className="scard">{mcp.map((t) => <div key={t.id} className="mcl"><span className="mclic"><Ic n="key" s={16} /></span><div style={{ flex: 1 }}><b>{t.last_client || 'MCP client'}<span className="tag" style={{ marginLeft: 8 }}>MCP bilan</span></b><p>{t.last_ip || '—'} · token «{t.name}» · active {ago(t.last_used!)}</p></div></div>)}</div>}
    {ss.length > 1 && <div className="scard danger"><div className="row w" style={{ gap: 16 }}><div style={{ flex: 1 }}><b>{tr('Sign out other devices')}</b><p className="mut sm">{tr('Keeps only this browser signed in.')}</p></div><button className="btn danger" onClick={async () => { if (!(await confirmBox({ title: tx("Sign out other devices?"), body: 'Every other session ends now.', ok: 'Sign out others', danger: true }))) return; try { await post('/api/me/sessions/end-others', {}); d.reload(); toast(tx("Signed out other devices"), 'ok'); } catch { toast(tx("Could not sign out other devices"), 'err'); } }}>{tr('Sign out others')}</button></div></div>}
  </>;
}

interface Tok { id: number; name: string; hint: string; scope: string; created_at: number; expires_at: number; last_used: number | null; last_ip?: string | null; last_client?: string | null; kind?: 'pat' | 'oauth'; redirect_host?: string | null }
interface Toks { tokens: Tok[]; scopes: string[]; days: number[]; url: string; local_url?: string; public?: boolean }
const SCOPE: Record<string, string> = { read: 'Read only', deploy: 'Read and deploy', write: 'Full access to my services', admin: 'Administrator: the whole server' };
const SCOPE_ABOUT: Record<string, string> = {
  read: 'Services, status, logs and code. Changes nothing.',
  deploy: 'Also deploy, stop, restart and roll back.',
  write: 'Also code, variables (write only), settings and domains.',
  admin: 'Every service and the server: monitoring, databases, domains, people, audit. Within your admin permissions.',
};
function newToken(t: Toks, reload: () => void) {
  const f = { name: '', scope: t.scopes.includes('write') ? 'write' : t.scopes[0] || 'read', days: t.days[1] || 30 };
  openModal({
    title: tx("New API token"),
    render: () => <div style={{ display: 'grid', gap: 14 }}>
      <p className="mut sm" style={{ margin: 0 }}>{tx('For clients that send a fixed header (Cursor, VS Code, scripts, CI). Claude connects without a token: just paste the URL.')}</p>
      <div className="fld"><label htmlFor="tn">{tx('Name')}</label><input id="tn" className="inp" autoFocus maxLength={40} placeholder="Laptop · Cursor" onChange={(e) => { f.name = e.target.value; }} /></div>
      <div className="fld"><label htmlFor="ts">{tx('Access')}</label><Select id="ts" className="inp" defaultValue={f.scope} onChange={(e) => { f.scope = e.target.value; }}>{t.scopes.map((s) => <option key={s} value={s}>{tx(SCOPE[s] || s)}</option>)}</Select></div>
      <div className="fld"><label htmlFor="td">{tx('Expires after')}</label><Select id="td" className="inp" defaultValue={f.days} onChange={(e) => { f.days = +e.target.value; }}>{t.days.map((d) => <option key={d} value={d}>{d} {tx('days')}</option>)}</Select></div></div>,
    foot: (close) => <><span className="sp" /><button className="btn ghost" onClick={close}>{tx('Cancel')}</button><button className="btn pri" onClick={async () => {
      try {
        const r = await post<{ token: string }>('/api/me/mcp-tokens', f); close(); reload();
        openModal({ title: tx("Copy your token now"), render: () => <div style={{ display: 'grid', gap: 12 }}><p className="mut">{tx('It is shown once. Store it in a password manager.')}</p><code className="mcode">{r.token}</code></div>, foot: (c2) => <><span className="sp" /><button className="btn pri" onClick={() => { void copyText(r.token, tx('Token copied')); c2(); }}><Ic n="copy" s={14} /> {tx('Copy and close')}</button></> });
      } catch (e) { toast(e instanceof Error ? e.message : tx('Could not create the token'), 'err'); }
    }}>{tx('Create token')}</button></>,
  });
}

/** A value with its own copy button, one line, never wrapped mid-token. */
function CopyLine({ v, label, msg }: { v: string; label: string; msg?: string }) {
  return <div className="mcpline"><code className="mcode" title={v}>{v}</code><button className="btn" aria-label={label} onClick={() => { void copyText(v, msg || tx('Copied')); }}><Ic n="copy" s={15} /> {tx('Copy')}</button></div>;
}

function Step({ n, title, children }: { n: number; title: string; children?: ReactNode }) {
  return <li className="mcpstep"><span className="mcpn">{n}</span><div><b>{title}</b>{children && <div className="mcpstepb">{children}</div>}</div></li>;
}

type Client = 'claude' | 'code' | 'other';
function Connect({ t }: { t: Toks }) {
  const tr = useT();
  const [c, setC] = useState<Client>('claude');
  const code = `claude mcp add --transport http itc-host ${t.url}`;
  const cfg = `{\n  "mcpServers": {\n    "itc-host": {\n      "url": "${t.url}",\n      "headers": { "Authorization": "Bearer <token>" }\n    }\n  }\n}`;
  return <div className="scard mcphero">
    <div className="row" style={{ gap: 14, alignItems: 'flex-start' }}><span className="mcpic"><Ic n="zap" s={20} /></span><div style={{ flex: 1, minWidth: 0 }}>
      <b>{tr('Connect Claude to ITC-HOST')}</b>
      <p className="mut sm" style={{ marginTop: 3 }}>{tr('Claude sees your services, reads logs, deploys and fixes things for you. You sign in with GitHub and choose how much it may do; nothing to copy but the address.')}</p></div></div>
    <div className="fld" style={{ marginTop: 14 }}><label>{tr('Server URL')}</label><CopyLine v={t.url} label={tx('Copy the server URL')} msg={tx('URL copied')} /></div>
    {t.public === false && <p className="mcpwarn"><Ic n="alert" s={15} /><span>{tr('This address works only inside your Tailscale network. claude.ai reaches the server through a public domain: connect one in Admin → Domains, then come back here.')}</span></p>}
    <div style={{ marginTop: 16 }}><Seg<Client> label={tx('Where you use Claude')} val={c} onChange={setC} opts={[['claude', tr('Claude (web, Desktop, phone)')], ['code', 'Claude Code'], ['other', tr('Other clients')]]} /></div>
    {c === 'claude' && <ol className="mcpsteps">
      <Step n={1} title={tr('Open Connectors in Claude')}><p>{tr('Settings → Connectors → Add custom connector. On Team and Enterprise plans an Owner adds it once in Organization settings.')}</p>
        <a className="btn sm" href="https://claude.ai/settings/connectors" target="_blank" rel="noopener noreferrer"><Ic n="ext" s={14} /> {tr('Open claude.ai connectors')}</a></Step>
      <Step n={2} title={tr('Paste the address')}><p>{tr('Name: ITC-HOST. Remote MCP server URL: the address above. Leave the advanced settings empty.')}</p></Step>
      <Step n={3} title={tr('Press Connect and allow')}><p>{tr('A page of this panel opens: sign in with GitHub, choose the access and press «Ruxsat berish». It works in Claude Desktop and on the phone at once.')}</p></Step>
    </ol>}
    {c === 'code' && <ol className="mcpsteps">
      <Step n={1} title={tr('Add the server in a terminal')}><CopyLine v={code} label={tx('Copy the command')} msg={tx('Command copied')} /></Step>
      <Step n={2} title={tr('Sign in')}><p>{tr('In Claude Code type /mcp, pick itc-host and choose Authenticate. The browser opens the same consent page.')}</p></Step>
    </ol>}
    {c === 'other' && <ol className="mcpsteps">
      <Step n={1} title={tr('Make a token below')}><p>{tr('Cursor, VS Code and scripts send a fixed header. Give each its own token so you can revoke one alone.')}</p></Step>
      <Step n={2} title={tr('Put it in the client’s MCP config')}><pre className="mpre">{cfg}</pre><button className="btn ghost sm" onClick={() => { void copyText(cfg, tx('Config copied')); }}><Ic n="copy" s={14} /> {tr('Copy config')}</button></Step>
    </ol>}
    <div className="mcpsafe"><Ic n="shield" s={15} /><span>{tr('Variable values never leave the server, logs hide them, and every change Claude makes is in the audit log. Sign-ins are announced on Telegram.')}</span></div>
  </div>;
}

function TokRow({ x, reload }: { x: Tok; reload: () => void }) {
  const tr = useT();
  const oauth = x.kind === 'oauth';
  const where = oauth ? (x.redirect_host || '—') : `…${x.hint}`;
  return <div className="mcl"><span className={`mclic ${x.scope === 'admin' ? 'adm' : ''}`}><Ic n={oauth ? 'link' : 'key'} s={15} /></span><div style={{ flex: 1, minWidth: 0 }}>
    <b>{oauth ? (x.last_client || x.name) : x.name}<span className={`tag ${x.scope === 'admin' ? 'err' : ''}`} style={{ marginLeft: 8 }}>{tr(SCOPE[x.scope] || x.scope)}</span></b>
    <p>{where} · {x.last_used ? `${tr('used')} ${ago(x.last_used)}${x.last_ip ? ' · ' + x.last_ip : ''}` : tr('never used')} · {tr('until')} {new Date(x.expires_at * 1000).toLocaleDateString()}</p></div>
    <button className="btn ghost sm" onClick={async () => { if (!(await confirmBox({ title: tx(oauth ? 'Disconnect this app?' : 'Revoke token?'), body: `${tx('Anything using it stops working now:')} **${x.name}**`, ok: tx(oauth ? 'Disconnect' : 'Revoke token'), danger: true }))) return; try { await post(`/api/me/mcp-tokens/${x.id}/revoke`); reload(); toast(`${tx('Revoked')} **${x.name}**`, 'ok'); } catch { toast(tx("Could not revoke"), 'err'); } }}>{tr(oauth ? 'Disconnect' : 'Revoke')}</button></div>;
}

function Tokens({ showUrl = false }: { showUrl?: boolean }) {
  const tr = useT();
  const d = useData<Toks>('/api/me/mcp-tokens');
  if (!d.data) return <div className="skl" style={{ height: 160 }} />;
  const t = d.data;
  const apps = t.tokens.filter((x) => x.kind === 'oauth');
  const pats = t.tokens.filter((x) => x.kind !== 'oauth');
  return <>
    {showUrl && <Connect t={t} />}
    <div className="scard"><div className="row w" style={{ gap: 12, marginBottom: 12 }}><div style={{ flex: 1 }}><b>{tr('Connected apps')}</b><p className="mut sm">{tr('Claude and other apps you allowed on the consent page. Each keeps working until it expires or you disconnect it.')}</p></div></div>
      {apps.length ? <div className="mlist">{apps.map((x) => <TokRow key={x.id} x={x} reload={d.reload} />)}</div>
        : <p className="mut sm" style={{ margin: 0 }}>{tr('Nothing connected yet.')}</p>}</div>
    <div className="scard"><div className="row w" style={{ gap: 12, marginBottom: 12 }}><div style={{ flex: 1 }}><b>{tr('Personal tokens')}</b><p className="mut sm">{tr('For clients with a fixed header and for scripts.')}</p></div><button className="btn pri sm" onClick={() => newToken(t, d.reload)}><Ic n="plus" s={14} /> {tr('New token')}</button></div>
      {pats.length ? <div className="mlist">{pats.map((x) => <TokRow key={x.id} x={x} reload={d.reload} />)}</div>
        : <Empty i="key" t={tx("No tokens yet")} p={tx("Create one for a script, CI job or AI assistant.")} />}</div>
    {showUrl && <div className="scard"><b>{tr('What each access level allows')}</b><div style={{ marginTop: 8 }}>{t.scopes.map((s) => <div key={s} className="mperm"><div style={{ flex: 1 }}><b>{tr(SCOPE[s] || s)}</b><p className="mut sm">{tr(SCOPE_ABOUT[s] || '')}</p></div></div>)}</div></div>}
  </>;
}

function GitHub() {
  const tr = useT();
  const d = useData<{ ready: boolean; linked: { login: string; scopes: string; at: number } | null }>('/api/me/github');
  if (!d.data) return <div className="skl" style={{ height: 120 }} />;
  const l = d.data.linked;
  return <div className="scard"><div className="row w" style={{ gap: 16 }}><span className="snic"><Ic n="github" s={18} /></span><div style={{ flex: 1 }}>{l ? <><b>Connected as @{l.login}</b><p className="mut sm">Access: {l.scopes || 'public repositories'} · since {ago(l.at)}</p></> : <><b>{tr('Not connected')}</b><p className="mut sm">Connect to deploy private repositories and set up push-to-deploy.</p></>}</div>
    {l ? <button className="btn danger" onClick={async () => { if (!(await confirmBox({ title: tx("Disconnect GitHub?"), body: 'Private repositories stop deploying on push until you connect again.', ok: 'Disconnect', danger: true }))) return; try { await post('/api/me/github/disconnect', {}); d.reload(); toast(tx("Disconnected GitHub"), 'ok'); } catch { toast(tx("Could not disconnect"), 'err'); } }}>{tr('Disconnect')}</button>
      : <a className="btn pri" href="/auth/github?repo=1"><Ic n="github" s={15} /> Connect GitHub</a>}</div></div>;
}

function Workspace() {
  const tr = useT();
  const u = useSession().user;
  const L = u.limits;
  const row = (l: string, v: string) => <div className="mperm"><div style={{ flex: 1 }}><b>{l}</b></div><span className="mono">{v}</span></div>;
  return <div className="scard"><div className="row" style={{ gap: 8, marginBottom: 8 }}><b style={{ flex: 1 }}>{tr('Limits')}</b><span className="tag"><Ic n="shield" s={12} /> Set by your administrator</span></div>
    {L ? <>{row('CPU', `${(L.cpu_pct / 100).toFixed(2)} vCPU`)}{row('Memory', `${L.mem_mb} MB`)}{row('Disk', `${L.disk_gb} GB`)}</> : <p className="mut sm">{tr('Administrators have no limits.')}</p>}
    <p className="mut sm" style={{ marginTop: 12 }}>Need more? Ask your administrator.</p><div style={{ marginTop: 10 }}><button className="btn sm" onClick={() => go('usage')}>{tr('See usage')}</button></div></div>;
}

/** One number in the header: projects, services, devices. */
function Stat({ i, n, l, onClick }: { i: string; n: number | undefined; l: string; onClick: () => void }) {
  return <button className="acst" onClick={onClick}><span className="acsti"><Ic n={i} s={17} /></span><span><b>{n ?? '–'}</b><small>{l}</small></span></button>;
}

export default function Account() {
  const t = useT();
  const u = useSession().user;
  const k = useRoute()?.tab || 'profile';
  const cur = TABS.find((x) => x[0] === (k === 'tokens' ? 'mcp' : k)) || TABS[0]; // /profile/tokens is the same page now
  const projects = useData<{ projects: unknown[] }>('/api/projects');
  const apps = useData<{ apps: unknown[] }>('/api/v1/apps');
  const sess = useData<{ sessions: unknown[] }>('/api/me/sessions');
  const body = { profile: <Profile />, appearance: <Appearance />, notifications: <Notifications />, devices: <Devices />, mcp: <Tokens showUrl />, github: <GitHub />, workspace: <Workspace /> }[cur[0]];
  return (
    <div className="acx">
      <header className="achero">
        <span className="bigav"><Av u={u} sz={60} /></span>
        <div className="achi">
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}><h1>{u.name || u.login}</h1>
            <span className={`tag ${u.role === 'admin' ? 'ac' : ''}`}><Ic n={u.role === 'admin' ? 'shield' : 'term'} s={12} /> {u.owner ? t('Owner') : u.role === 'admin' ? t('Administrator') : t('Developer')}</span></div>
          <p>@{u.login} · {t('Account settings')}</p>
        </div>
        <div className="acsts">
          <Stat i="layers" n={projects.data?.projects.length} l={t('Projects')} onClick={() => go('projects')} />
          <Stat i="box" n={apps.data?.apps.length} l={t('Services')} onClick={() => go('projects')} />
          <Stat i="server" n={sess.data?.sessions.length} l={t('Devices')} onClick={() => go('account', { tab: 'devices' })} />
        </div>
      </header>
      <div className="aclay">
        <nav className="acnav" aria-label={tx("Settings")}>{TABS.map(([v, l, i, d]) => (
          <button key={v} className={`acni ${cur[0] === v ? 'on' : ''}`} aria-current={cur[0] === v ? 'page' : undefined} onClick={() => go('account', { tab: v })}>
            <span className="snic"><Ic n={i} s={17} /></span><span><b>{t(l)}</b><small>{t(d)}</small></span></button>))}</nav>
        <main className="acmain"><div className="fadein" key={cur[0]}><div className="achead"><h2>{t(cur[1])}</h2><p>{t(cur[3])}</p></div><div className="sbody">{body}</div></div></main>
      </div>
    </div>
  );
}
