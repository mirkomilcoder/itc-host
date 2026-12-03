import { useState } from 'react';
import { Github } from 'lucide-react';
import { post, type App, type DeviceRequest } from '../api';
import { useData } from '../data';
import { useSession } from '../App';
import { Modal } from '../ui';

const ERR: Record<string, string> = {
  over_quota_mem: "RAM ulushingiz yetmaydi (boshqa loyihalaringiz bilan birga)", over_quota_cpu: "CPU ulushingiz yetmaydi (boshqa loyihalaringiz bilan birga)",
  too_many_projects: "Loyihalar soni chegarasiga yetdingiz", name: "Nom noto'g'ri",
};

const TYPES: [string, string][] = [
  ['', 'Avtomatik aniqlash'], ['django', 'Django'], ['fastapi', 'FastAPI'], ['flask', 'Flask'], ['node', 'Node.js'],
  ['spa', 'Frontend (Vite / React / Vue build)'], ['static', 'Statik sayt (HTML)'], ['dockerfile', 'Dockerfile'],
];

export default function NewProject({ onClose, onCreated }: { onClose: () => void; onCreated: (name: string) => void }) {
  const [repo, setRepo] = useState('');
  const [name, setName] = useState('');
  const [branch, setBranch] = useState('main');
  const [type, setType] = useState('');
  const lim = useSession().user.limits;
  // a developer's share covers all their own projects together: offer only what is left
  const mine = (useData<{ apps: App[] }>(lim ? '/api/v1/apps' : null).data?.apps || []).filter((a) => a.my_role === 'owner');
  const maxMem = lim ? Math.max(0, lim.mem_mb - mine.reduce((n, a) => n + a.mem_mb, 0)) : 8192;
  const maxCpu = lim ? Math.max(0, Math.round((lim.cpu_pct / 100 - mine.reduce((n, a) => n + a.cpus, 0)) * 10) / 10) : 16;
  const [mem, setMem] = useState(Math.min(512, maxMem));
  const [cpus, setCpus] = useState(Math.min(1, maxCpu));
  const memV = Math.min(mem, maxMem), cpuV = Math.min(cpus, maxCpu); // the share may shrink once the list loads
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Faza 3.1: where to run it — a recorded choice only, server is the only one that actually deploys today
  const devices = (useData<{ devices: DeviceRequest[] }>('/api/me/devices').data?.devices || []).filter((d) => d.status === 'connected');
  const [target, setTarget] = useState('server');

  const guessName = (r: string) => r.replace(/\/+$/, '').split('/').pop()?.replace(/\.git$/, '').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^[^a-z]+/, '').slice(0, 32) || '';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      await post('/api/v1/apps', { name, repo: repo.trim(), branch: branch.trim() || 'main', type: type || null, mem_mb: memV, cpus: cpuV });
      if (target !== 'server') {
        try { await post(`/api/me/apps/${name}/target`, { target }); } catch { /* a recorded preference only — the project is already created */ }
      }
      onCreated(name);
    } catch (x) {
      const m = x instanceof Error ? x.message : String(x);
      setErr(ERR[m] || m);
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
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
          <div className="field">
            <label htmlFor="np-mem">RAM: <b className="num">{memV} MB</b>{lim && <span className="dim"> / qolgan ulush {maxMem} MB</span>}</label>
            <input id="np-mem" type="range" min={128} max={Math.max(maxMem, 128)} step={64} value={memV} onChange={(e) => setMem(Number(e.target.value))} />
          </div>
          <div className="field">
            <label htmlFor="np-cpu">CPU: <b className="num">{cpuV.toFixed(1)} yadro</b>{lim && <span className="dim"> / qolgan {maxCpu.toFixed(1)}</span>}</label>
            <input id="np-cpu" type="range" min={0.1} max={Math.max(maxCpu, 0.1)} step={0.1} value={cpuV} onChange={(e) => setCpus(Number(e.target.value))} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="np-target">Qayerda ishga tushirilsin?</label>
          <select id="np-target" className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="server">ITC-HOST server</option>
            {devices.map((d) => <option key={d.id} value={`device:${d.id}`}>{d.label}</option>)}
          </select>
          {target !== 'server' && <span className="hint">Hozircha faqat belgilanadi — qurilmada ishga tushirishning o'zi keyinroq qo'shiladi.</span>}
        </div>
        <span className="hint">Turi bo'sh qolsa avtomatik aniqlanadi: requirements.txt / package.json / index.html / Dockerfile bo'yicha. Nom: 3–32 belgi, kichik lotin harflari, raqam va "-". Manzil: &lt;nom&gt;.&lt;domen&gt;</span>
        {err && <div className="notice notice-bad" role="alert">{err}</div>}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Bekor qilish</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Yaratilmoqda…' : 'Yaratish va deploy'}</button>
        </div>
      </form>
    </Modal>
  );
}
