import Select from '../../Select';
import { useState } from 'react';
import type { FsItem } from '../../api';
import { bytes, useData } from '../../data';
import { Ic } from '../kit';
import { ago } from '../fmt';
import { Blank, Card, Err, Head, Skel } from './ui';

export default function Files() {
  const [path, setPath] = useState<string | undefined>(undefined);
  const [open, setOpen] = useState<string | null>(null);
  const dir = useData<{ path: string; roots: string[]; items: FsItem[] }>('/api/fs/list', { path });
  const file = useData<{ path: string; size: number; text: string | null; reason?: string }>(open ? '/api/fs/read' : null, { path: open || '' });
  const cur = dir.data?.path || '';
  const crumbs = cur.split('/').filter(Boolean);
  const atRoot = !!dir.data?.roots.includes(cur);
  const go = (p: string) => { setPath(p); setOpen(null); };
  const items = [...(dir.data?.items || [])].sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
  return (
    <div className="wrap" style={{ maxWidth: 1500 }}>
      <Head title="Fayllar" sub="Server fayllarini ko'rish (faqat o'qish). O'zgartirish uchun Terminaldan foydalaning." />
      <div className="row w" style={{ gap: 8, marginBottom: 12 }}>
        <button className="ib" style={{ width: 38, height: 38 }} disabled={!cur || atRoot} aria-label="Yuqoriga" onClick={() => go(cur.split('/').slice(0, -1).join('/') || '/')}><Ic n="chev" s={16} className="flip" /></button>
        <nav aria-label="Joylashuv" className="inp mono" style={{ flex: '1 1 320px', display: 'flex', alignItems: 'center', gap: 2, overflowX: 'auto', whiteSpace: 'nowrap' }}>
          {crumbs.map((c, i) => { const p = '/' + crumbs.slice(0, i + 1).join('/'); return <span key={p}><span className="dim">/</span><button style={{ padding: '0 3px', color: i === crumbs.length - 1 ? 'var(--tx)' : 'var(--tx2)' }} onClick={() => go(p)}>{c}</button></span>; })}
        </nav>
        <Select className="inp" style={{ width: 200 }} aria-label="Ruxsat etilgan joylar" value="" onChange={(e) => e.target.value && go(e.target.value)}><option value="">Ruxsat etilgan joylar…</option>{dir.data?.roots.map((r) => <option key={r} value={r}>{r}</option>)}</Select>
      </div>
      <Err e={dir.error} retry={dir.reload} />
      <div className="agrid" style={{ gridTemplateColumns: 'minmax(0,1.2fr) minmax(0,1fr)' }}>
        <Card>
          {!dir.data ? <Skel n={8} h={30} /> : !items.length ? <Blank i="folder" t="Papka bo'sh" /> : <div className="scroll" style={{ maxHeight: 'calc(100vh - 290px)', overflow: 'auto' }}><table className="tb"><thead><tr><th>Nomi</th><th className="num">Hajmi</th><th>O'zgartirilgan</th><th>Huquq</th></tr></thead><tbody>
            {items.map((f) => { const full = `${cur === '/' ? '' : cur}/${f.name}`; return (
              <tr key={f.name} className="clk" style={open === full ? { background: 'var(--acs)' } : undefined} onClick={() => (f.dir ? go(full) : setOpen(full))}>
                <td><span className="row" style={{ gap: 8 }}><Ic n={f.link ? 'link' : f.dir ? 'folder' : 'list'} s={15} /><span style={{ maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis' }}>{f.name}</span></span></td>
                <td className="num dim">{f.dir ? '—' : bytes(f.size)}</td><td className="dim nowrap">{ago(f.mtime)}</td><td className="mono dim">{f.mode}</td></tr>); })}
          </tbody></table></div>}
        </Card>
        <Card title={open ? open.split('/').pop() : 'Fayl tanlang'} i="list">
          {!open ? <Blank i="list" t="Ko'rish uchun faylni bosing" /> : !file.data ? (file.error ? <Err e={file.error} /> : <Skel n={8} h={16} />)
            : file.data.text == null ? <Blank i="info" t={file.data.reason === 'binary' ? "Ikkilik fayl — ko'rsatib bo'lmaydi" : `Fayl juda katta (${bytes(file.data.size)})`} />
              : <pre className="apre">{file.data.text}</pre>}
        </Card>
      </div>
    </div>
  );
}
