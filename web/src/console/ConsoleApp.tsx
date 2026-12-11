/** Console root: picks the frame for the current route and mounts the floating layers. */
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSession } from '../session';
import { post } from '../api';
import { navigate } from '../ui';
import { useData } from '../data';
import { useKey, typing } from './kit';
import { Layer, ToastLayer } from './Layers';
import { DashShell, NotifPanel, setLogout } from './Shell';
import { Palette, openPalette, shortcutsSheet } from './Palette';
import { NewProjectPalette, openNewProject } from './NewProject';
import { go, useRoute, type View } from './nav';
import { getPrefs, syncPrefsFromServer, usePrefs } from './store';
import { Splash, JUST_SIGNED_IN } from './Auth';
import { useWorkspace } from './model';
import Projects from './pages/Projects';
import { CardLayer } from './social/ProfileCard';

const Pages = {
  templates: lazy(() => import('./pages/Templates')),
  activity: lazy(() => import('./pages/Activity')),
  usage: lazy(() => import('./pages/Usage')),
  team: lazy(() => import('./pages/People')),
  databases: lazy(() => import('./pages/Databases')),
  volumes: lazy(() => import('./pages/Volumes')),
  domains: lazy(() => import('./pages/Domains')),
  crons: lazy(() => import('./pages/Crons')),
  account: lazy(() => import('./pages/Account')),
  chat: lazy(() => import('./pages/Chat')),
  explore: lazy(() => import('./pages/Explore')),
  user: lazy(() => import('./pages/User')),
};
const ProjectView = lazy(() => import('./project/ProjectView'));

const G: Record<string, View> = { h: 'chat', e: 'explore', p: 'projects', t: 'templates', a: 'activity', u: 'usage', m: 'team', d: 'databases', v: 'volumes', o: 'domains', c: 'crons', s: 'account' };

function Fallback() { return <div className="dwrap"><div className="skl" style={{ width: 170, height: 34 }} /><div className="skl" style={{ height: 46, margin: '30px 0' }} /><div className="skl" style={{ height: 300 }} /></div>; }

export default function ConsoleApp({ onLogout }: { onLogout: () => void }) {
  const { theme, ui, density } = usePrefs();
  const r = useRoute();
  const u = useSession().user;
  const ws = useWorkspace();
  const [splash, setSplash] = useState(() => { try { return localStorage.getItem(JUST_SIGNED_IN) === '1'; } catch { return false; } });
  const [boot] = useState(!splash);
  setLogout(onLogout);
  useEffect(() => { syncPrefsFromServer(); document.getElementById('splash')?.remove(); }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme; // classic pages and the splash in index.html follow
    document.documentElement.style.colorScheme = theme;
  }, [theme]);
  const endSplash = useCallback(() => { try { localStorage.removeItem(JUST_SIGNED_IN); } catch { /* */ } setSplash(false); }, []);

  // keyboard: Ctrl K, ?, N, g + letter
  const gPending = useRef(0);
  useKey((e) => {
    if (e.ctrlKey || e.metaKey) { if (e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); } return; }
    if (e.altKey || typing(e) || document.querySelector('.bk')) return;
    const k = e.key.toLowerCase();
    if (e.key === '?') { shortcutsSheet(); return; }
    if (e.key === '/') { e.preventDefault(); openPalette(); return; }
    if (gPending.current && Date.now() - gPending.current < 1200) { gPending.current = 0; if (G[k]) { e.preventDefault(); go(G[k]); } return; }
    if (k === 'g') { gPending.current = Date.now(); return; }
    if (k === 'n' && r?.view !== 'project') { e.preventDefault(); openNewProject(); }
  });

  let body: ReactNode;
  let view: View = r?.view ?? 'projects';
  if (!r) return null;
  const vk = r.view === 'project' ? `p${r.gid}|${r.ptab}` : r.view === 'account' ? 'account' : r.view === 'user' ? `u/${r.login}` : r.view === 'explore' ? `explore/${r.tab || ''}` : r.view; // account tabs animate only their own panel
  if (r.view === 'project') body = <Suspense fallback={<Fallback />}><ProjectView gid={r.gid!} ptab={r.ptab!} sid={r.sid} /></Suspense>;
  else {
    const Page = r.view === 'projects' ? Projects : Pages[r.view as keyof typeof Pages];
    body = <DashShell view={view} viewKey={vk}><Suspense fallback={<Fallback />}><Page /></Suspense></DashShell>;
  }
  void u; void ws; void post; void navigate; void useData; void getPrefs;
  return (
    <div className={`cx ${theme === 'light' ? 'light' : ''} ${ui !== 'default' ? 'ui-' + ui : ''} ${density === 'compact' ? 'compact' : ''} ${boot ? 'boot' : ''}`} data-ui={ui}>
      <div id="app">{body}</div>
      <Layer><NotifPanel /><Palette onNew={() => openNewProject()} /><NewProjectPalette /><CardLayer /></Layer>
      <ToastLayer />
      {splash && <Splash name={(u.name || u.login).split(' ')[0]} login={u.login} avatar={u.avatar} ready={ws.loaded} onDone={endSplash} />}
    </div>
  );
}
