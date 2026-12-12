/** The owner's own domain (www.mijoz.uz): add it, point one CNAME, HTTPS comes by itself. */
import { useCallback, useEffect, useState } from 'react';
import { Copy, ExternalLink, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { get, post } from '../../api';
import { ago, stamp } from '../../data';
import { useCopy } from '../../ui';
import type { ProjectCtx } from '../Project';
import { Block, Confirm, Status } from './parts';

export interface CustomDomain {
  host: string; status: 'active' | 'pending' | 'failed'; ssl: string; target: string; error: string;
  txt?: { name: string; value: string } | null; added?: number; checked?: number; apex: boolean;
}
interface List {
  domains: CustomDomain[]; target: string; configured: boolean; per_app: number;
  // the whole server's own domains (Cloudflare's free 100) and Cloudflare's fallback origin, once it is set
  total?: number; max?: number; fallback?: string; fallback_error?: string;
}

const TONE = { active: 'ok', pending: 'warn', failed: 'bad' } as const;
const LABEL = { active: 'Faol — HTTPS bilan', pending: 'DNS kutilmoqda', failed: 'Xato' } as const;

function Val({ text }: { text: string }) {
  const [ok, copy] = useCopy(1500);
  return (
    <span className="copyable">
      <code className="mono">{text}</code>
      <button className="icon-btn sm" aria-label="Nusxalash" title="Nusxalash" onClick={() => copy(text)}>{ok ? '✓' : <Copy size={14} />}</button>
    </span>
  );
}

/** The DNS records to add at the domain's registrar, as a small table people can copy from. */
function Records({ d }: { d: CustomDomain }) {
  const rows: [string, string, string][] = [['CNAME', d.host, d.target]];
  if (d.txt && d.status !== 'active') rows.push(['TXT', d.txt.name, d.txt.value]);
  return (
    <div className="scroll-x">
      <table className="tbl" style={{ minWidth: 480 }}>
        <thead><tr><th>Tur</th><th>Nom</th><th>Qiymat</th></tr></thead>
        <tbody>{rows.map(([k, n, v]) => <tr key={k}><td className="mono">{k}</td><td><Val text={n} /></td><td><Val text={v} /></td></tr>)}</tbody>
      </table>
    </div>
  );
}

export default function CustomDomains({ c, onList }: { c: ProjectCtx; onList?: (hosts: Record<string, CustomDomain>) => void }) {
  const base = `/api/v1/apps/${encodeURIComponent(c.name)}/domains`;
  const [list, setList] = useState<List | null>(null);
  const [err, setErr] = useState('');
  const [host, setHost] = useState('');
  const [busy, setBusy] = useState('');
  const [drop, setDrop] = useState<string | null>(null);
  const load = useCallback((refresh = false) => get<List>(base, refresh ? { refresh: 1 } : undefined).then(setList).catch((e) => setErr(e instanceof Error ? e.message : String(e))), [base]);
  useEffect(() => { void load(true); }, [load]);
  useEffect(() => { if (list) onList?.(Object.fromEntries(list.domains.map((d) => [d.host, d]))); }, [list, onList]);
  // while something waits for DNS, look again now and then (Cloudflare checks the CNAME by itself)
  const waiting = list?.domains.some((d) => d.status === 'pending');
  useEffect(() => { if (!waiting) return; const t = setInterval(() => { void load(true); }, 60000); return () => clearInterval(t); }, [waiting, load]);

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key); setErr('');
    try { await fn(); await load(); c.reload(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(''); }
  }
  const add = () => run('add', async () => { await post(base, { host: host.trim() }); setHost(''); });
  const check = (h: string) => run(h, () => post(`${base}/check`, { host: h }));
  const remove = (h: string) => run(h, () => post(`${base}/remove`, { host: h }));
  const canCheck = c.isOwner || c.canDeploy;
  const full = !!list && !!list.max && (list.total ?? 0) >= list.max;
  const blocked = !list || list.domains.length >= list.per_app || full;
  // Cloudflare's shared entry point for own domains (the fallback origin): set by the panel with the first domain
  const fb = list?.fallback ?? '';
  const fbWait = !!fb && fb !== 'active' && !!list?.domains.some((d) => d.status === 'pending');

  return (
    <Block title="O'z domeningiz" sub="Loyihangizni www.mijoz.uz kabi o'z domeningizda oching. Domen qayerda ro'yxatdan o'tgan bo'lishidan qat'i nazar, bitta CNAME yozuvi yetarli — SSL sertifikat avtomatik chiqariladi va yangilanadi.">
      {!list ? (err ? <p className="hint var-err">{err}</p> : <p className="dim">Yuklanmoqda…</p>) : !list.configured ? (
        <p className="muted" style={{ margin: 0 }}>Server egasi hali Cloudflare'ni ulamagan — o'z domeningizni ulash shundan keyin ochiladi.</p>
      ) : (
        <div className="stack" style={{ gap: 14 }}>
          {c.isOwner && (
            <form className="inline" style={{ gap: 8, flexWrap: 'wrap' }} onSubmit={(e) => { e.preventDefault(); if (host.trim()) void add(); }}>
              <input className="input input-sm mono" aria-label="Domen" placeholder="www.mijoz.uz" value={host} spellCheck={false} autoCapitalize="off"
                onChange={(e) => setHost(e.target.value)} style={{ flex: '1 1 220px', maxWidth: 340 }} disabled={busy === 'add' || blocked} />
              <button className="btn btn-sm btn-primary" disabled={!host.trim() || !!busy || blocked}><Plus size={15} />{busy === 'add' ? 'Ulanmoqda…' : 'Domen ulash'}</button>
              <span className="hint">{full ? `Serverdagi o'z domenlari chegarasi (${list.max} ta) to'lgan — administratorga yozing.` : `Bitta loyihaga ${list.per_app} tagacha domen.`}</span>
            </form>
          )}
          {err && <div className="notice notice-bad">{err}</div>}
          {fbWait && (fb === 'error' || list.fallback_error ? (
            <div className="notice notice-bad">Cloudflare umumiy kirish nuqtasini (Fallback Origin) ishga tushira olmadi{list.fallback_error ? `: ${list.fallback_error}` : ''}. Administratorga yozing.</div>
          ) : (
            <div className="notice notice-warn">Cloudflare umumiy kirish nuqtasini (Fallback Origin) hali tayyorlayapti. Odatda bir necha daqiqa oladi; tayyor bo'lgach domen o'zi tasdiqlanadi.</div>
          ))}
          {!list.domains.length ? (
            <p className="dim" style={{ margin: 0 }}>{c.isOwner ? "Hali domen ulanmagan. Domen nomini yozib «Domen ulash»ni bosing." : "Hali domen ulanmagan. Domenni loyiha egasi ulaydi."}</p>
          ) : list.domains.map((d) => (
            <div key={d.host} className="card" style={{ padding: 14 }}>
              <div className="inline" style={{ gap: 10, flexWrap: 'wrap', justifyContent: 'space-between' }}>
                <span className="inline" style={{ gap: 10, flexWrap: 'wrap' }}>
                  <a href={`https://${d.host}`} target="_blank" rel="noopener noreferrer" className="mono"><b>{d.host}</b> <ExternalLink size={13} /></a>
                  <Status tone={TONE[d.status]} label={LABEL[d.status]} pulse={d.status === 'pending'} />
                </span>
                <span className="inline" style={{ gap: 6 }}>
                  {canCheck && d.status !== 'active' && <button className="btn btn-sm" disabled={!!busy} onClick={() => { void check(d.host); }}><RefreshCw size={14} />{busy === d.host ? 'Tekshirilmoqda…' : 'Tekshirish'}</button>}
                  {c.isOwner && <button className="btn btn-sm btn-danger" disabled={!!busy} aria-label={`${d.host} ni uzish`} onClick={() => setDrop(d.host)}><Trash2 size={14} />Uzish</button>}
                </span>
              </div>
              {d.status === 'active' ? (
                <p className="hint" style={{ margin: '8px 0 0' }}>Tashrif buyuruvchilar shu manzildan HTTPS orqali kiradi. CNAME yozuvini o'chirmang.</p>
              ) : (
                <div className="stack" style={{ gap: 8, marginTop: 10 }}>
                  <p className="muted" style={{ margin: 0 }}>Domeningiz DNS sozlamalariga (registrator yoki DNS provayder paneli) quyidagi yozuv{d.txt ? 'lar' : ''}ni qo'shing:</p>
                  <Records d={d} />
                  <ul className="hint" style={{ margin: 0, paddingLeft: 18 }}>
                    {d.apex && <li>Bu asosiy domen (<span className="mono">{d.host}</span>). Ko'p provayderlar unga CNAME qo'yishga ruxsat bermaydi: «ALIAS», «ANAME» yoki «CNAME flattening» turini tanlang, yoki <span className="mono">www.{d.host}</span> ni ulang.</li>}
                    <li>Domeningiz ham Cloudflare'da bo'lsa, yozuvni «DNS only» (kulrang bulut) qilib qo'shing.</li>
                    <li>DNS yangilanishi bir necha daqiqadan bir necha soatgacha olishi mumkin; sahifa o'zi qayta tekshiradi.</li>
                    <li>7 kun ichida tasdiqlanmagan domen avtomatik bo'shatiladi.</li>
                  </ul>
                  {d.error && <div className={`notice ${d.status === 'failed' ? 'notice-bad' : 'notice-warn'}`}>Cloudflare: {d.error}</div>}
                </div>
              )}
              {d.checked ? <p className="dim sm" style={{ margin: '8px 0 0' }} title={stamp(d.checked)}>Oxirgi tekshiruv: {ago(d.checked)}</p> : null}
            </div>
          ))}
        </div>
      )}
      {drop && <Confirm title={`${drop} uzilsinmi?`} action="Uzish" danger onClose={() => setDrop(null)} onConfirm={() => remove(drop)}>
        <span>Loyiha bu domenda ochilmay qoladi va SSL sertifikat bekor qilinadi. Keyin domeningiz DNS'idan CNAME yozuvini o'chirib qo'ying.</span>
      </Confirm>}
    </Block>
  );
}
