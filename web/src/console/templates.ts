/** Ready stacks. Each opens the classic "new service" form with the runtime and starter variables filled in. */
export interface Template { id: string; n: string; d: string; i: string; parts: [string, string][]; kind: 'web' | 'worker' | 'static'; type: string; vars?: string; db?: 'postgres' | 'redis' }
export const TEMPLATES: Template[] = [
  { id: 'django', n: 'Django + PostgreSQL', d: 'Web app with a managed database, wired together with a reference variable.', i: 'globe', parts: [['web', 'web'], ['postgres', 'postgres']], kind: 'web', type: 'django', vars: 'DEBUG=False', db: 'postgres' },
  { id: 'aiogram', n: 'aiogram bot + Redis', d: 'Telegram bot worker with Redis for FSM storage and rate limits.', i: 'cpu', parts: [['bot', 'worker'], ['redis', 'redis']], kind: 'worker', type: 'bot', vars: 'BOT_TOKEN=', db: 'redis' },
  { id: 'fastapi', n: 'FastAPI', d: 'JSON API with health checks and automatic /docs.', i: 'zap', parts: [['api', 'web']], kind: 'web', type: 'fastapi' },
  { id: 'static', n: 'Static site', d: 'Vite, Astro or plain HTML, served over HTTPS with your domain.', i: 'layers', parts: [['site', 'static']], kind: 'static', type: 'static' },
  { id: 'flask', n: 'Flask', d: 'Small site or API served by gunicorn.', i: 'globe', parts: [['web', 'web']], kind: 'web', type: 'flask' },
  { id: 'node', n: 'Node.js (Express)', d: 'Runs the start command from package.json.', i: 'box', parts: [['web', 'web']], kind: 'web', type: 'node', vars: 'NODE_ENV=production' },
];
export const templateUrl = (t: Template, pid?: number | null) =>
  `/new/${t.kind}?type=${t.type}${t.vars ? `&vars=${encodeURIComponent(t.vars)}` : ''}${pid ? `&pid=${pid}` : ''}`;
