import { RotateCcw } from 'lucide-react';
import { ConnChip, TerminalView } from './Terminal';

/** Shell inside the project's running container (lazy: xterm is heavy). */
export default function ProjectTerminal({ app }: { app: string }) {
  return (
    <TerminalView path={`/api/apps/${app}/terminal`} toolbar={(conn, restart) => (
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
        <span className="grow muted">Loyiha konteyneri ichida: <span className="mono">python manage.py migrate</span>, <span className="mono">npm run …</span>, fayllarni ko'rish. O'zgarishlar keyingi deployda yo'qoladi — doimiy fayllar uchun repo yoki ma'lumotlar bazasidan foydalaning.</span>
        <ConnChip conn={conn} />
        <button className="btn btn-sm" onClick={restart}><RotateCcw size={15} />Qayta ulanish</button>
      </div>
    )} />
  );
}
