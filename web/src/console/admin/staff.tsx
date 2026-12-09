/** Shared by Developers and Admins: limits picker and admin level + permissions. */
import { PERMS, type Limits, type Perm } from '../../api';
import { Seg, Switch } from '../kit';

export type StaffLevel = 'super' | 'admin';
export const DEFAULT_PERMS: Perm[] = ['projects', 'monitoring'];
const CPU: [number, string][] = [[25, '¼'], [50, '½'], [100, '1'], [150, '1.5'], [200, '2'], [300, '3'], [400, '4']];
const MEM: [number, string][] = [[512, '512 MB'], [1024, '1 GB'], [2048, '2 GB'], [3072, '3 GB'], [4096, '4 GB'], [8192, '8 GB']];
export const limitsOk = (l: Limits) => l.cpu_pct >= 10 && l.cpu_pct <= 400 && l.mem_mb >= 128 && l.mem_mb <= 16384 && l.disk_gb >= 1 && l.disk_gb <= 200 && [l.cpu_pct, l.mem_mb, l.disk_gb].every(Number.isInteger);
export const cores = (pct: number) => `${+(pct / 100).toFixed(2)} yadro`;

export function LimitFields({ v, set }: { v: Limits; set: (l: Limits) => void }) {
  const num = (k: keyof Limits, label: string, min: number, max: number) => (
    <div className="fld"><label htmlFor={`lim-${k}`}>{label}</label><input id={`lim-${k}`} className="inp mono" type="number" inputMode="numeric" min={min} max={max} value={Number.isFinite(v[k]) ? v[k] : ''} onChange={(e) => set({ ...v, [k]: Math.round(+e.target.value) })} /><span className="hint">{min} – {max}</span></div>
  );
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="fld"><label>CPU — protsessor yadrosi</label><div className="row w" style={{ gap: 6 }} role="radiogroup" aria-label="CPU">{CPU.map(([p, l]) => <button key={p} type="button" role="radio" aria-checked={v.cpu_pct === p} className={`chip ${v.cpu_pct === p ? 'on' : ''}`} onClick={() => set({ ...v, cpu_pct: p })}>{l} yadro</button>)}</div>
        <span className="hint">Hozir: <b>{cores(v.cpu_pct)}</b>. Dasturchining barcha servislari va terminali shu ulushni birga ishlatadi. Oddiy sayt yoki bot uchun ½ yadro yetadi.</span></div>
      <div className="fld"><label>RAM</label><div className="row w" style={{ gap: 6 }} role="radiogroup" aria-label="RAM">{MEM.map(([mb, l]) => <button key={mb} type="button" role="radio" aria-checked={v.mem_mb === mb} className={`chip ${v.mem_mb === mb ? 'on' : ''}`} onClick={() => set({ ...v, mem_mb: mb })}>{l}</button>)}</div></div>
      <div className="g2" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>{num('mem_mb', 'RAM (MB, aniq)', 128, 16384)}{num('disk_gb', 'Disk (GB)', 1, 200)}</div>
    </div>
  );
}

export function LevelPerms({ level, setLevel, perms, setPerms, canSuper }: { level: StaffLevel; setLevel: (l: StaffLevel) => void; perms: Perm[]; setPerms: (p: Perm[]) => void; canSuper: boolean }) {
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div className="fld"><label>Daraja</label><Seg<StaffLevel> label="Daraja" opts={canSuper ? [['admin', 'Admin'], ['super', 'Super admin']] : [['admin', 'Admin']]} val={level} onChange={setLevel} /></div>
      {level === 'super' ? <div className="notice warn">Super admin hamma narsani qiladi: terminal, fayllar, domenlar, dasturchilar va adminlar. Faqat to'liq ishonadigan odamni tanlang.</div> : (
        <div role="group" aria-label="Huquqlar">{PERMS.map(([k, l, h]) => <div key={k} className="mperm"><div style={{ flex: 1 }}><b>{l}</b><p>{h}</p></div><Switch on={perms.includes(k)} label={l} onChange={(on) => setPerms(on ? [...perms, k] : perms.filter((x) => x !== k))} /></div>)}</div>
      )}
    </div>
  );
}
