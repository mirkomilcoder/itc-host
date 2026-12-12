/**
 * The owner's own domain (www.mijoz.uz), laid out as three plain steps: write the domain, add one DNS record at the
 * domain's registrar, wait while the panel checks it. Every value has a copy button, every field says what it means,
 * and each domain shows where it stands (record seen, certificate issued) and what to do when something is off.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Check, Copy, ExternalLink, Plus, RefreshCw, Trash2 } from 'lucide-react';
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
const LABEL = { active: 'Ishlayapti — HTTPS faol', pending: 'DNS yozuvi kutilmoqda', failed: 'Xato — pastdagi sababni ko‘ring' } as const;

// two-part endings, so the short record name for www.shop.co.uz is "www" and not "www.shop"
const SUFFIX2 = ['co.uz', 'com.uz', 'org.uz', 'net.uz', 'edu.uz', 'gov.uz', 'co.uk', 'com.ru', 'com.tr', 'com.kz'];

/** The registrable domain (mijoz.uz) and what goes in the registrar's "Name" field (www, or @ for the root). */
function splitHost(host: string): { zone: string; name: string } {
  const parts = host.split('.');
  const n = SUFFIX2.some((s) => host.endsWith('.' + s)) ? 3 : 2;
  const zone = parts.slice(-n).join('.');
  const name = parts.length <= n ? '@' : parts.slice(0, -n).join('.');
  return { zone, name };
}

/** What people paste is often a link: keep only the host, in lower case. */
function cleanHost(v: string): string {
  return v.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
}

function Val({ text }: { text: string }) {
  const [ok, copy] = useCopy(1500);
  return (
    <span className="copyable">
      <code className="mono">{text}</code>
      <button type="button" className="icon-btn sm" aria-label={`${text} nusxalash`} title="Nusxalash" onClick={() => copy(text)}>{ok ? <Check size={14} /> : <Copy size={14} />}</button>
    </span>
  );
}

/** One DNS record as labelled fields, so it reads the same as the registrar's own form. */
function Record({ kind, name, full, value, note }: { kind: string; name: string; full: string; value: string; note: ReactNode }) {
  return (
    <div className="cd-rec">
      <div className="cd-f"><small>Tur (Type)</small><b className="mono">{kind}</b></div>
      <div className="cd-f"><small>Nom (Name / Host)</small><Val text={name} />{name !== full && <span className="hint">Ba'zi panellar to'liq nomni so'raydi: <span className="mono">{full}</span></span>}</div>
      <div className="cd-f"><small>Qiymat (Value / Target)</small><Val text={value} /></div>
      <div className="cd-f"><small>TTL</small><span>Avtomatik (yoki 300)</span></div>
      <p className="hint cd-note">{note}</p>
    </div>
  );
}

/** Where a waiting domain stands: added, DNS record seen, certificate issued. */
function Progress({ d }: { d: CustomDomain }) {
  const dnsSeen = d.status === 'active' || /issuance|deployment/.test(d.ssl);
  const steps: [string, boolean, boolean][] = [
    ['Domen qo‘shildi', true, false],
    ['DNS yozuvi topildi', dnsSeen, !dnsSeen && d.status === 'pending'],
    ['SSL sertifikat chiqarildi', d.status === 'active', dnsSeen && d.status !== 'active'],
  ];
  return (
    <ol className="cd-prog" aria-label="Ulanish holati">
      {steps.map(([l, done, now]) => <li key={l} className={done ? 'done' : now ? 'now' : ''}><i>{done ? <Check size={12} /> : null}</i>{l}</li>)}
    </ol>
  );
}

function Help({ title, children }: { title: string; children: ReactNode }) {
  return <details className="cd-help"><summary>{title}</summary><div className="cd-helpb">{children}</div></details>;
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
  const typed = cleanHost(host);
  const valid = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(typed);
  const typedRoot = valid && splitHost(typed).name === '@';
  const add = () => run('add', async () => { await post(base, { host: typed }); setHost(''); });
  const check = (h: string) => run(h, () => post(`${base}/check`, { host: h }));
  const remove = (h: string) => run(h, () => post(`${base}/remove`, { host: h }));
  const canCheck = c.isOwner || c.canDeploy;
  const full = !!list && !!list.max && (list.total ?? 0) >= list.max;
  const blocked = !list || list.domains.length >= list.per_app || full;
  // Cloudflare's shared entry point for own domains (the fallback origin): set by the panel with the first domain
  const fb = list?.fallback ?? '';
  const fbWait = !!fb && fb !== 'active' && !!list?.domains.some((d) => d.status === 'pending');

  return (
    <Block title="O'z domeningizni ulash" sub="Loyihangiz www.mijoz.uz kabi o'z domeningizda ochiladi. Kerak bo'lgani — domen sotib olingan joyda bitta DNS yozuvi. HTTPS sertifikatni panel o'zi oladi va yangilab turadi, pul to'lanmaydi.">
      {!list ? (err ? <p className="hint var-err">{err}</p> : <p className="dim">Yuklanmoqda…</p>) : !list.configured ? (
        <p className="muted" style={{ margin: 0 }}>Server egasi hali Cloudflare'ni ulamagan — o'z domeningizni ulash shundan keyin ochiladi.</p>
      ) : (
        <div className="stack" style={{ gap: 16 }}>
          <ol className="cd-steps">
            <li><b>Domenni yozing</b><span>Masalan <span className="mono">www.mijoz.uz</span> va «Domen ulash»ni bosing.</span></li>
            <li><b>DNS yozuvini qo'shing</b><span>Domen sotib olingan saytda (registrator) panel ko'rsatgan CNAME yozuvini qo'shing.</span></li>
            <li><b>Kuting</b><span>Panel o'zi tekshiradi. Odatda 5–30 daqiqa, ba'zan bir necha soat. Tayyor bo'lgach holat yashil bo'ladi.</span></li>
          </ol>

          {c.isOwner && (
            <form className="stack" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); if (valid) void add(); }}>
              <div className="inline" style={{ gap: 8, flexWrap: 'wrap' }}>
                <input className="input mono" aria-label="Domen nomi" placeholder="www.mijoz.uz" value={host} spellCheck={false} autoCapitalize="off"
                  onChange={(e) => setHost(e.target.value)} style={{ flex: '1 1 240px', maxWidth: 380 }} disabled={busy === 'add' || blocked} />
                <button className="btn btn-primary" disabled={!valid || !!busy || blocked}><Plus size={15} />{busy === 'add' ? 'Ulanmoqda…' : 'Domen ulash'}</button>
              </div>
              {host.trim() && !valid ? <span className="hint var-err">Bu domen nomiga o'xshamaydi. Faqat nomni yozing, masalan <span className="mono">www.mijoz.uz</span>.</span>
                : typedRoot ? <span className="hint">Bu asosiy domen. Ko'p registratorlar unga CNAME qo'yishga ruxsat bermaydi — <span className="mono">www.{typed}</span> ni ulash osonroq.</span>
                : <span className="hint">{full ? `Serverdagi o'z domenlari chegarasi (${list.max} ta) to'lgan — administratorga yozing.` : `https:// yoki / yozish shart emas. Bitta loyihaga ${list.per_app} tagacha domen.`}</span>}
            </form>
          )}
          {err && <div className="notice notice-bad">{err}</div>}
          {fbWait && (fb === 'error' || list.fallback_error ? (
            <div className="notice notice-bad">Cloudflare umumiy kirish nuqtasini (Fallback Origin) ishga tushira olmadi{list.fallback_error ? `: ${list.fallback_error}` : ''}. Administratorga yozing.</div>
          ) : (
            <div className="notice notice-warn">Cloudflare umumiy kirish nuqtasini (Fallback Origin) hali tayyorlayapti. Odatda bir necha daqiqa oladi; tayyor bo'lgach domen o'zi tasdiqlanadi.</div>
          ))}

          {!list.domains.length ? (
            <p className="dim" style={{ margin: 0 }}>{c.isOwner ? 'Hali domen ulanmagan.' : 'Hali domen ulanmagan. Domenni loyiha egasi ulaydi.'}</p>
          ) : list.domains.map((d) => {
            const { name, zone } = splitHost(d.host);
            return (
              <div key={d.host} className="card cd-card">
                <div className="inline" style={{ gap: 10, flexWrap: 'wrap', justifyContent: 'space-between' }}>
                  <span className="inline" style={{ gap: 10, flexWrap: 'wrap' }}>
                    <a href={`https://${d.host}`} target="_blank" rel="noopener noreferrer" className="mono"><b>{d.host}</b> <ExternalLink size={13} /></a>
                    <Status tone={TONE[d.status]} label={LABEL[d.status]} pulse={d.status === 'pending'} />
                  </span>
                  <span className="inline" style={{ gap: 6 }}>
                    {canCheck && d.status !== 'active' && <button className="btn btn-sm" disabled={!!busy} onClick={() => { void check(d.host); }}><RefreshCw size={14} />{busy === d.host ? 'Tekshirilmoqda…' : 'Hozir tekshirish'}</button>}
                    {c.isOwner && <button className="btn btn-sm btn-danger" disabled={!!busy} aria-label={`${d.host} ni uzish`} onClick={() => setDrop(d.host)}><Trash2 size={14} />Uzish</button>}
                  </span>
                </div>
                <Progress d={d} />
                {d.status === 'active' ? (
                  <div className="notice notice-ok" style={{ marginTop: 10 }}><span>Tayyor. Sayt <b className="mono">https://{d.host}</b> manzilida ochiladi. DNS'dagi CNAME yozuvini o'chirmang — o'chirilsa sayt shu manzilda ochilmay qoladi.</span></div>
                ) : (
                  <div className="stack" style={{ gap: 10, marginTop: 12 }}>
                    <p className="muted" style={{ margin: 0 }}><b className="mono">{zone}</b> domeni sotib olingan saytga kiring, «DNS» bo'limini oching va quyidagi yozuv{d.txt ? 'larni' : 'ni'} qo'shing:</p>
                    <Record kind="CNAME" name={name} full={d.host} value={d.target}
                      note={<>Bu yozuv <span className="mono">{d.host}</span> ga kelgan tashrifchilarni loyihangizga yo'naltiradi.{name === '@' && <> «@» — domenning o'zi degani.</>}</>} />
                    {d.txt && <Record kind="TXT" name={splitHost(d.txt.name).name} full={d.txt.name} value={d.txt.value}
                      note="Bu yozuv domen sizniki ekanini tasdiqlaydi. Domen faol bo'lgach uni o'chirsangiz ham bo'ladi." />}
                    {d.error && <div className={`notice ${d.status === 'failed' ? 'notice-bad' : 'notice-warn'}`}>Cloudflare javobi: {d.error}</div>}
                    <Help title="Registrator panelida qayerga qo'shiladi?">
                      <ol className="steps-list">
                        <li>Domen sotib olingan saytga kiring va domeningizni tanlang.</li>
                        <li>«DNS», «DNS boshqaruvi», «DNS Zone» yoki «DNS records» bo'limini oching.</li>
                        <li>«Yozuv qo'shish» (Add record) ni bosing, turini <b>CNAME</b> qiling.</li>
                        <li>«Nom» maydoniga <span className="mono">{name}</span>, «Qiymat» maydoniga <span className="mono">{d.target}</span> ni nusxalab qo'ying va saqlang.</li>
                      </ol>
                      <ul className="hint" style={{ margin: '8px 0 0', paddingLeft: 18 }}>
                        <li><b>Cloudflare</b>: DNS → Records → Add record. Bulutchani kulrang («DNS only») qiling, to'q sariq bo'lmasin.</li>
                        <li><b>Namecheap</b>: Domain List → Manage → Advanced DNS → Add new record.</li>
                        <li><b>GoDaddy</b>: domen → DNS → Add.</li>
                        <li>Boshqa registratorlarda bo'lim odatda «DNS записи», «DNS zona» yoki «DNS boshqaruvi» deb ataladi.</li>
                      </ul>
                    </Help>
                    <Help title="Uzoq vaqt ulanmayapti — nima qilish kerak?">
                      <ul className="hint" style={{ margin: 0, paddingLeft: 18 }}>
                        <li>Shu nomda (<span className="mono">{name}</span>) eski <b>A</b>, <b>AAAA</b> yoki boshqa CNAME yozuvi bo'lsa, uni o'chiring — bitta nomda ikkita yozuv ishlamaydi.</li>
                        <li>Qiymat oxirida ortiqcha probel qolmaganini tekshiring; eng yaxshisi nusxalash tugmasidan foydalaning.</li>
                        {d.apex && <li>Bu asosiy domen. Registrator CNAME qo'ymasa, «ALIAS», «ANAME» yoki «CNAME flattening» turini tanlang, yoki <span className="mono">www.{d.host}</span> ni ulang.</li>}
                        <li>Domen Cloudflare'da bo'lsa, yozuv «DNS only» (kulrang bulut) bo'lishi kerak.</li>
                        <li>Yangi qo'shilgan yozuv internetga tarqalishi uchun vaqt kerak. «Hozir tekshirish» bilan qayta tekshiring.</li>
                        <li>Kompyuterdan tekshirish: <span className="mono">nslookup -type=CNAME {d.host}</span> — javobda <span className="mono">{d.target}</span> ko'rinishi kerak.</li>
                        <li>7 kun ichida tasdiqlanmagan domen avtomatik bo'shatiladi; keyin qaytadan ulash mumkin.</li>
                      </ul>
                    </Help>
                  </div>
                )}
                {d.checked ? <p className="dim sm" style={{ margin: '8px 0 0' }} title={stamp(d.checked)}>Oxirgi tekshiruv: {ago(d.checked)}{d.status === 'pending' ? ' · sahifa har daqiqada o‘zi tekshiradi' : ''}</p> : null}
              </div>
            );
          })}
        </div>
      )}
      {drop && <Confirm title={`${drop} uzilsinmi?`} action="Uzish" danger onClose={() => setDrop(null)} onConfirm={() => remove(drop)}>
        <span>Loyiha bu domenda ochilmay qoladi va SSL sertifikat bekor qilinadi. Keyin domeningiz DNS'idan CNAME yozuvini o'chirib qo'ying.</span>
      </Confirm>}
    </Block>
  );
}
