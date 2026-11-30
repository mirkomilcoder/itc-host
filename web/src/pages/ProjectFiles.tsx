import { useEffect, useState } from 'react';
import { ChevronRight, FileText, Folder, FolderOpen, Lock, Rocket, Save } from 'lucide-react';
import { get, post } from '../api';
import { bytes, useData } from '../data';
import { Card, Empty, ErrorBox, SkelRows } from '../ui';

interface Item { name: string; dir: boolean; link: boolean; size: number }
interface Listing { path: string; items: Item[]; editable: boolean; local_edits: boolean }

/** Browse and edit the project's code on the server; locked while GitHub auto-deploy is on. */
export default function ProjectFiles({ app, canEdit, onDeploy }: { app: string; canEdit: boolean; onDeploy: () => void }) {
  const [dir, setDir] = useState('');
  const list = useData<Listing>(`/api/v1/apps/${app}/files`, { path: dir });
  const [file, setFile] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [orig, setOrig] = useState('');
  const [loadErr, setLoadErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const editable = canEdit && !!list.data?.editable;
  const dirty = file !== null && text !== orig;

  useEffect(() => {
    if (file === null) return;
    let alive = true;
    setLoadErr(''); setMsg(null);
    get<{ content: string }>(`/api/v1/apps/${app}/file`, { path: file })
      .then((r) => { if (alive) { setText(r.content); setOrig(r.content); } })
      .catch((e) => { if (alive) { setLoadErr(e instanceof Error ? e.message : String(e)); setText(''); setOrig(''); } });
    return () => { alive = false; };
  }, [app, file]);

  function open(it: Item) {
    if (dirty && !confirm("Saqlanmagan o'zgarishlar yo'qoladi. Davom etilsinmi?")) return;
    const p = dir ? `${dir}/${it.name}` : it.name;
    if (it.dir) { setDir(p); setFile(null); } else setFile(p);
  }
  async function save(deploy: boolean) {
    if (file === null) return;
    setBusy(true); setMsg(null);
    try {
      await post(`/api/v1/apps/${app}/files`, { path: file, content: text });
      setOrig(text);
      if (deploy) { await post(`/api/v1/apps/${app}/deploy`, { local: true }); onDeploy(); }
      setMsg({ ok: true, text: deploy ? 'Saqlandi — tahrirlangan koddan deploy boshlandi' : "Saqlandi. Kuchga kirishi uchun «Saqlash va deploy» bosing." });
      list.reload();
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); }
  }

  const crumbs = dir ? dir.split('/') : [];
  return (
    <>
      {list.data && !list.data.editable && (
        <div className="notice notice-warn"><Lock size={18} style={{ flex: 'none' }} />
          <span><b>GitHub'dan avto-deploy yoqilgan</b> — fayllarni faqat ko'rish mumkin. Keyingi push paneldagi tahrirni o'chirib yuborardi. Tahrirlash uchun Sozlamalarda avto-deployni o'chiring yoki o'zgarishni GitHub'ga push qiling.</span></div>
      )}
      {list.data?.local_edits && list.data.editable && (
        <div className="notice notice-info">Paneldagi tahrirlar bor. Tepadagi oddiy <b>Deploy</b> kodni GitHub'dan qayta yuklaydi va bu tahrirlar o'chadi — ularni saqlash uchun «Saqlash va deploy» dan foydalaning.</div>
      )}
      <div className="files-split">
        <Card className="files-tree" title="Fayllar">
          <nav className="crumbs" aria-label="Papka">
            <button onClick={() => { setDir(''); setFile(null); }}><FolderOpen size={15} />{app}</button>
            {crumbs.map((c, i) => (
              <span key={i} style={{ display: 'contents' }}><ChevronRight size={14} className="dim" />
                <button onClick={() => { setDir(crumbs.slice(0, i + 1).join('/')); setFile(null); }}>{c}</button></span>
            ))}
          </nav>
          {list.error ? <div style={{ padding: 16 }}><ErrorBox error={list.error} onRetry={list.reload} /></div>
            : !list.data ? <SkelRows n={6} h={34} />
            : list.data.items.length === 0 ? <Empty title="Papka bo'sh" />
            : list.data.items.map((it) => (
              <button key={it.name} className={`file-row ${file === (dir ? `${dir}/${it.name}` : it.name) ? 'on' : ''}`} onClick={() => open(it)} disabled={it.link}>
                {it.dir ? <Folder size={17} /> : <FileText size={17} />}<span className="grow truncate">{it.name}</span>
                {!it.dir && <span className="dim num">{bytes(it.size)}</span>}
              </button>
            ))}
        </Card>
        <Card className="files-editor" title={file || 'Fayl tanlang'} action={file && editable ? (
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-sm" disabled={busy || !dirty} onClick={() => save(false)}><Save size={15} />Saqlash</button>
            <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => save(true)}><Rocket size={15} />Saqlash va deploy</button>
          </div>) : undefined}>
          {file === null ? <Empty icon={FileText} title="Chapdan fayl tanlang"><span>Matn fayllarini (192 KB gacha) shu yerda ko'rish{canEdit ? ' va tahrirlash' : ''} mumkin.</span></Empty>
            : loadErr ? <div style={{ padding: 16 }}><ErrorBox error={loadErr} /></div>
            : <textarea className="code-edit" spellCheck={false} readOnly={!editable} value={text} aria-label={file}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); if (editable && dirty) save(false); }
                  if (e.key === 'Tab' && editable) {
                    e.preventDefault();
                    const t = e.currentTarget; const s = t.selectionStart;
                    setText(text.slice(0, s) + '  ' + text.slice(t.selectionEnd));
                    requestAnimationFrame(() => { t.selectionStart = t.selectionEnd = s + 2; });
                  }
                }} />}
          {msg && <div className={`notice ${msg.ok ? 'notice-ok' : 'notice-bad'}`} style={{ margin: 12 }} role="status">{msg.text}</div>}
        </Card>
      </div>
    </>
  );
}
