import { useState } from 'react';
import { Github } from 'lucide-react';
import { post } from '../api';
import { Modal } from '../ui';

const TYPES: [string, string][] = [
  ['', 'Avtomatik aniqlash'], ['django', 'Django'], ['fastapi', 'FastAPI'], ['flask', 'Flask'], ['node', 'Node.js'],
  ['static', 'Statik sayt'], ['bot', 'Telegram bot'], ['dockerfile', 'Dockerfile'],
];

export default function NewProject({ onClose, onCreated }: { onClose: () => void; onCreated: (name: string) => void }) {
  const [repo, setRepo] = useState('');
  const [name, setName] = useState('');
  const [branch, setBranch] = useState('main');
  const [type, setType] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const guessName = (r: string) => r.replace(/\/+$/, '').split('/').pop()?.replace(/\.git$/, '').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^[^a-z]+/, '').slice(0, 32) || '';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      await post('/api/v1/apps', { name, repo: repo.trim(), branch: branch.trim() || 'main', type: type || null });
      onCreated(name);
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x));
    } finally { setBusy(false); }
  }

  return (
    <Modal title="Yangi loyiha yaratish" onClose={onClose}>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="field">
          <label htmlFor="np-repo">GitHub repozitoriy</label>
          <div style={{ position: 'relative' }}>
            <Github size={18} style={{ position: 'absolute', left: 12, top: 13, color: 'var(--dim)' }} />
            <input id="np-repo" className="input" style={{ paddingLeft: 38 }} required placeholder="https://github.com/egasi/repo" value={repo}
              onChange={(e) => { setRepo(e.target.value); if (!name || name === guessName(repo)) setName(guessName(e.target.value)); }} />
          </div>
          <span className="hint">Hozircha ochiq (public) repolar. main ga push qilinganda avtomatik deploy yoqiladi.</span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
          <div className="field">
            <label htmlFor="np-name">Loyiha nomi</label>
            <input id="np-name" className="input" required pattern="[a-z][a-z0-9-]{2,31}" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="np-branch">Tarmoq (branch)</label>
            <input id="np-branch" className="input" value={branch} onChange={(e) => setBranch(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="np-type">Turi</label>
            <select id="np-type" className="input" value={type} onChange={(e) => setType(e.target.value)}>
              {TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
        </div>
        <span className="hint">Nom: 3–32 belgi, kichik lotin harflari, raqam va "-". Manzil: &lt;nom&gt;.&lt;domen&gt;</span>
        {err && <div className="notice notice-bad" role="alert">{err}</div>}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Bekor qilish</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Yaratilmoqda…' : 'Yaratish va deploy'}</button>
        </div>
      </form>
    </Modal>
  );
}
