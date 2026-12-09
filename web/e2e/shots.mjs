// Screenshots of the real console for every interface x theme x screen:  node e2e/shots.mjs <outDir> [screens...]
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const out = process.argv[2] || 'shots';
const only = process.argv.slice(3);
mkdirSync(out, { recursive: true });
const PORT = 4190;
const srv = spawn('node', ['e2e/mock-gateway.mjs', String(PORT)], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
const UIS = ['default', 'term', 'dock', 'focus', 'orbit'], THEMES = ['dark', 'light'];
const SCREENS = { projects: '/', templates: '/templates', activity: '/activity', usage: '/usage', team: '/team', databases: '/databases', volumes: '/volumes', domains: '/domains', crons: '/cron', account: '/profile', 'project-canvas': '/project/1', 'project-observability': '/project/1/observability', 'project-logs': '/project/1/logs', 'project-activity': '/project/1/activity', 'project-settings': '/project/1/settings' };
const b = await chromium.launch();
const errs = new Set();
for (const ui of UIS) for (const theme of THEMES) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(([ui, theme]) => localStorage.setItem('itc-host-console', JSON.stringify({ theme, ui, density: 'comfortable', lang: 'en' })), [ui, theme]);
  await ctx.request.post(`http://localhost:${PORT}/api/me/prefs`, { headers: { 'x-itc-csrf': 'mock-csrf' }, data: { ui, theme } });
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => errs.add(String(e).slice(0, 200)));
  pg.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.add(m.text().slice(0, 200)); });
  for (const [name, path] of Object.entries(SCREENS)) {
    if (only.length && !only.includes(name)) continue;
    await pg.goto(`http://localhost:${PORT}${path}`);
    await pg.waitForTimeout(1500);
    await pg.screenshot({ path: `${out}/${ui}-${theme}-${name}.png` });
  }
  await ctx.close();
}
console.log([...errs].join('\n') || 'no console errors');
await b.close(); srv.kill();
