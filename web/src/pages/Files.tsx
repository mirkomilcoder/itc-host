import Select from '../Select';
import { useState } from 'react';
import { ArrowUp, File, Folder, FolderOpen, Link2 } from 'lucide-react';
import type { FsItem } from '../api';
import { ago, bytes, useData } from '../data';
import { Card, Empty, ErrorBox, PageHead, SkelRows } from '../ui';

export default function Files() {
  const [path, setPath] = useState<string | undefined>(undefined);
  const [open, setOpen] = useState<string | null>(null);
  const dir = useData<{ path: string; roots: string[]; items: FsItem[] }>('/api/fs/list', { path });
  const file = useData<{ path: string; size: number; text: string | null; reason?: string }>(open ? '/api/fs/read' : null, { path: open || '' });
  const cur = dir.data?.path || '';
  const crumbs = cur.split('/').filter(Boolean);
  const atRoot = dir.data?.roots.includes(cur);

  return (
    <>
      <PageHead icon={FolderOpen} title="Fayllar" sub="Server fayllarini ko'rish (faqat o'qish). Tahrirlash uchun Terminal bo'limidan foydalaning." />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <button className="icon-btn" disabled={!cur || atRoot} onClick={() => { setPath(cur.split('/').slice(0, -1).join('/') || '/'); setOpen(null); }} aria-label="Yuqoriga"><ArrowUp size={18} /></button>
        <nav aria-label="Joylashuv" className="mono" style={{ flex: '1 1 320px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, minHeight: 44, padding: '0 14px', border: '1px solid var(--line)', borderRadius: 12, background: 'var(--inset)' }}>
          {crumbs.map((c, i) => {
            const p = '/' + crumbs.slice(0, i + 1).join('/');
            return <span key={p}><span className="dim">/</span><button style={{ border: 0, background: 'transparent', color: i === crumbs.length - 1 ? 'var(--text)' : 'var(--muted)', padding: '2px 3px' }} onClick={() => { setPath(p); setOpen(null); }}>{c}</button></span>;
          })}
        </nav>
        <Select className="input" style={{ width: 180, height: 44 }} aria-label="Ildiz papka" value="" onChange={(e) => { if (e.target.value) { setPath(e.target.value); setOpen(null); } }}>
          <option value="">Ruxsat etilgan joylar…</option>
          {dir.data?.roots.map((r) => <option key={r} value={r}>{r}</option>)}
        </Select>
      </div>
      {dir.error && <ErrorBox error={dir.error === 'path' ? "Bu papkaga ruxsat yo'q" : dir.error} />}
      <div className="split">
        <Card className="wide">
          {!dir.data ? <SkelRows n={8} h={34} /> : dir.data.items.length === 0 ? <Empty icon={Folder} title="Papka bo'sh" /> : (
            <div className="scroll-x"><table className="tbl" style={{ minWidth: 560 }}>
              <thead><tr><th>Nomi</th><th>Hajmi</th><th>O'zgartirilgan</th><th>Huquq</th></tr></thead>
              <tbody>{dir.data.items.map((f) => {
                const full = `${cur === '/' ? '' : cur}/${f.name}`;
                const Icon = f.link ? Link2 : f.dir ? Folder : File;
                return (
                  <tr key={f.name} style={open === full ? { background: 'rgba(124,77,255,0.10)' } : undefined}>
                    <td><button style={{ display: 'flex', alignItems: 'center', gap: 10, border: 0, background: 'transparent', color: 'var(--text)', padding: 0, textAlign: 'left' }}
                      onClick={() => (f.dir ? (setPath(full), setOpen(null)) : setOpen(full))}>
                      <Icon size={18} color={f.dir ? 'var(--accent)' : 'var(--muted)'} fill={f.dir ? 'var(--accent-soft)' : 'none'} /><span className="truncate" style={{ maxWidth: 360 }}>{f.name}</span>
                    </button></td>
                    <td className="muted num">{f.dir ? '—' : bytes(f.size)}</td>
                    <td className="muted">{ago(f.mtime)}</td>
                    <td className="mono dim">{f.mode}</td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          )}
        </Card>
        <Card className="narrow" title={open ? open.split('/').pop() : "Fayl tanlang"}>
          {!open ? <Empty icon={File} title="Ko'rish uchun faylni bosing" /> : !file.data ? <SkelRows n={8} h={16} /> :
            file.data.text == null ? <Empty title={file.data.reason === 'binary' ? "Ikkilik fayl — ko'rsatib bo'lmaydi" : `Fayl juda katta (${bytes(file.data.size)})`} /> :
              <pre className="code" style={{ borderRadius: '0 0 16px 16px' }}>{file.data.text}</pre>}
        </Card>
      </div>
    </>
  );
}
