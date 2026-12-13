/**
 * Every address the service opens at, in one list: the free ITC-HOST subdomain, the server's root domain when this
 * service holds it, and the owner's own domains. An own domain that still waits for DNS unfolds right under its row
 * with the exact record to add (each value with a copy button) and where it stands; the form to attach another one
 * sits at the bottom. The same view serves the Domains tab and the Domains section of the service's settings.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Check, ChevronDown, Copy, ExternalLink, Globe, Lock, LockOpen, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { get, post } from '../../api';
import { ago, stamp, useData } from '../../data';
import { Empty, Link, SkelRows, useCopy } from '../../ui';
import type { ProjectCtx } from '../Project';
import { Block, Confirm, Status, Unsupported } from './parts';

interface Tunnel {
  configured: boolean; domain?: string; hosts?: string[]; root_app?: string | null; service?: string; status?: string;
  apps_domain?: string; target?: string;
}
export interface CustomDomain {
  host: string; status: 'active' | 'pending' | 'failed'; ssl: string; target: string; error: string;
  txt?: { name: string; value: string } | null; added?: number; checked?: number; apex: boolean;
}
interface OwnList {
  domains: CustomDomain[]; target: string; configured: boolean; per_app: number;
  // the whole server's own domains (Cloudflare's free 100) and Cloudflare's fallback origin, once it is set
  total?: number; max?: number; fallback?: string; fallback_error?: string;
}
type Tone = 'ok' | 'warn' | 'bad' | 'mute';

const OWN: Record<CustomDomain['status'], [Tone, string]> = { active: ['ok', 'Faol'], pending: ['warn', 'DNS kutilmoqda'], failed: ['bad', 'Xato'] };

// two-part endings, so the short record name for www.shop.co.uz is "www" and not "www.shop"
const SUFFIX2 = ['co.uz', 'com.uz', 'org.uz', 'net.uz', 'edu.uz', 'gov.uz', 'co.uk', 'com.ru', 'com.tr', 'com.kz'];

/** The registrable domain (mijoz.uz) and what goes in the registrar's "Name" field (www, or @ for the root). */
function splitHost(host: string): { zone: string; name: string } {
  const parts = host.split('.');
  const n = SUFFIX2.some((s) => host.endsWith('.' + s)) ? 3 : 2;
  return { zone: parts.slice(-n).join('.'), name: parts.length <= n ? '@' : parts.slice(0, -n).join('.') };
}

/** What people paste is often a link: keep only the host, in lower case. */
function cleanHost(v: string): string {
  return v.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
}

/** What the last successful deploy reported for "Cloudflare Tunnel (DNS + marshrut): …" (absent = tunnel off). */
function useSyncResult(app: string, deployId?: string) {
  const [res, setRes] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!deployId) { setRes(null); return; }
    let alive = true;
    get<{ text: string }>(`/api/v1/apps/${encodeURIComponent(app)}/deploys/${deployId}`)
      .then((r) => { if (alive) setRes(r.text.match(/Cloudflare Tunnel \(DNS \+ marshrut\): (.+)/)?.[1]?.trim() ?? null); })
      .catch(() => alive && setRes(null));
    return () => { alive = false; };
  }, [app, deployId]);
  return res;
}

function CopyBtn({ text, label }: { text: string; label: string }) {
  const [ok, copy] = useCopy(1500);
  return (
    <button type="button" className="icon-btn sm" aria-label={label} title={ok ? 'Nusxalandi' : 'Nusxalash'} onClick={() => copy(text)}>
      {ok ? <Check size={14} /> : <Copy size={14} />}
    </button>
  );
}

/** A value to type into the registrar's form, with its copy button. */
function Val({ text }: { text: string }) {
  return <span className="dm-val"><code className="mono">{text}</code><CopyBtn text={text} label={`${text} nusxalash`} /></span>;
}

/** Where a waiting domain stands: added, DNS record seen, certificate issued. */
function Progress({ d }: { d: CustomDomain }) {
  const seen = d.status === 'active' || /issuance|deployment/.test(d.ssl);
  const steps: [string, boolean, boolean][] = [
    ['Qo‘shildi', true, false],
    ['DNS yozuvi topildi', seen, !seen && d.status === 'pending'],
    ['SSL tayyor', d.status === 'active', seen && d.status !== 'active'],
  ];
  return (
    <ol className="dm-prog" aria-label="Ulanish holati">
      {steps.map(([l, done, now]) => <li key={l} className={done ? 'done' : now ? 'now' : ''}><i>{done ? <Check size={11} strokeWidth={3} /> : null}</i><span>{l}</span></li>)}
    </ol>
  );
}

/** The records to add at the registrar, laid out like the registrar's own form: type, name, value. */
function Records({ d }: { d: CustomDomain }) {
  const { name } = splitHost(d.host);
  const recs: [string, string, string, string][] = [['CNAME', name, d.host, d.target]];
  if (d.txt) recs.push(['TXT', splitHost(d.txt.name).name, d.txt.name, d.txt.value]);
  return (
    <div className="dm-recs">
      {recs.map(([kind, short, full, value]) => (
        <div key={kind} className="dm-rec">
          <b className="tag mono">{kind}</b>
          <dl>
            <dt>Nom (Host)</dt>
            <dd><Val text={short} />{short !== full && <small className="dim">ba'zi panellarda to‘liq: <span className="mono">{full}</span></small>}</dd>
            <dt>Qiymat</dt>
            <dd><Val text={value} /></dd>
          </dl>
        </div>
      ))}
    </div>
  );
}

function Help({ title, children }: { title: string; children: ReactNode }) {
  return <details className="dm-help"><summary><ChevronDown size={14} />{title}</summary><div className="dm-helpb">{children}</div></details>;
}

/** What to add for a domain that is not live yet, and what to do when it takes long. */
function Setup({ d }: { d: CustomDomain }) {
  const { name, zone } = splitHost(d.host);
  return (
    <div className="dm-setup">
      <Progress d={d} />
      <p className="dm-lead"><b className="mono">{zone}</b> sotib olingan saytda (registrator) «DNS» bo'limiga {d.txt ? 'shu ikki yozuvni' : 'shu yozuvni'} qo'shing:</p>
      <Records d={d} />
      <p className="hint dm-note">
        TTL — avtomatik (yoki 300). CNAME tashrifchilarni loyihangizga yo'naltiradi{d.txt ? ', TXT domen sizniki ekanini tasdiqlaydi (faol bo‘lgach o‘chirsa bo‘ladi)' : ''}.
        {name === '@' && <> «@» — domenning o'zi degani.</>}
      </p>
      {d.error && <div className={`notice ${d.status === 'failed' ? 'notice-bad' : 'notice-warn'}`}>Cloudflare javobi: {d.error}</div>}
      <div className="dm-helps">
        <Help title="Registrator panelida qayerga qo'shiladi?">
          <ol className="steps-list">
            <li>Domen sotib olingan saytga kiring va domeningizni tanlang.</li>
            <li>«DNS», «DNS boshqaruvi», «DNS Zone» yoki «DNS records» bo'limini oching.</li>
            <li>«Yozuv qo'shish» (Add record) ni bosing, turini <b>CNAME</b> qiling.</li>
            <li>«Nom» maydoniga <span className="mono">{name}</span>, «Qiymat» maydoniga <span className="mono">{d.target}</span> ni qo'ying va saqlang.</li>
          </ol>
          <ul className="hint">
            <li><b>Cloudflare</b>: DNS → Records → Add record. Bulutcha kulrang («DNS only») bo'lsin.</li>
            <li><b>Namecheap</b>: Domain List → Manage → Advanced DNS → Add new record.</li>
            <li><b>GoDaddy</b>: domen → DNS → Add.</li>
          </ul>
        </Help>
        <Help title="Uzoq vaqt ulanmayapti?">
          <ul className="hint">
            <li>Shu nomda (<span className="mono">{name}</span>) eski <b>A</b>, <b>AAAA</b> yoki boshqa CNAME yozuvi bo'lsa, o'chiring — bitta nomda ikkita yozuv ishlamaydi.</li>
            <li>Qiymatni nusxalash tugmasi bilan qo'ying — oxirida probel qolmasin.</li>
            {d.apex && <li>Bu asosiy domen. Registrator CNAME qo'ymasa, «ALIAS», «ANAME» yoki «CNAME flattening» turini tanlang, yoki <span className="mono">www.{d.host}</span> ni ulang.</li>}
            <li>Domen Cloudflare'da bo'lsa, yozuv «DNS only» (kulrang bulut) bo'lishi kerak.</li>
            <li>Tekshirish: <span className="mono">nslookup -type=CNAME {d.host}</span> — javobda <span className="mono">{d.target}</span> ko'rinishi kerak.</li>
            <li>7 kun ichida tasdiqlanmagan domen avtomatik bo'shatiladi; keyin qaytadan ulash mumkin.</li>
          </ul>
        </Help>
      </div>
    </div>
  );
}

/** One address: what it is, whether it answers, and what can be done with it. */
function Row({ host, https, tone, label, tags, meta, pulse, actions, children }: {
  host: string; https: boolean; tone: Tone; label: string; tags: ReactNode; meta?: ReactNode; pulse?: boolean; actions?: ReactNode; children?: ReactNode;
}) {
  const href = `${https ? 'https' : 'http'}://${host}`;
  return (
    <li className={`dm-row dm-${tone}`}>
      <div className="dm-line">
        <span className="dm-ico" aria-hidden="true">{https ? <Lock size={16} /> : <LockOpen size={16} />}</span>
        <div className="dm-main">
          <a className="dm-host mono" href={href} target="_blank" rel="noopener noreferrer">{host}<ExternalLink size={13} /></a>
          <span className="dm-meta"><Status tone={tone} label={label} pulse={pulse} />{tags}{meta}</span>
        </div>
        <span className="dm-acts"><CopyBtn text={href} label={`${host} manzilini nusxalash`} />{actions}</span>
      </div>
      {children}
    </li>
  );
}

export default function ProjectDomains({ c }: { c: ProjectCtx }) {
  const a = c.app;
  const base = `/api/v1/apps/${encodeURIComponent(c.name)}/domains`;
  // the tunnel status is owner-only; developers see what the deploy itself reported
  const tunnel = useData<Tunnel>(c.admin ? '/api/v1/tunnel' : null, undefined, 60000);
  const current = a.deploys.find((d) => d.id === a.current?.deploy_id);
  const sync = useSyncResult(c.name, current?.id);
  const web = !!a.current?.web;
  const url = current?.url || a.url || '';
  const host = url.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const https = url.startsWith('https://');
  const t = tunnel.data;

  const [list, setList] = useState<OwnList | null>(null);
  const [err, setErr] = useState('');
  const [typedRaw, setTyped] = useState('');
  const [busy, setBusy] = useState('');
  const [drop, setDrop] = useState<string | null>(null);
  const [shut, setShut] = useState<Record<string, boolean>>({});
  const load = useCallback((refresh = false) => get<OwnList>(base, refresh ? { refresh: 1 } : undefined).then(setList).catch((e) => setErr(e instanceof Error ? e.message : String(e))), [base]);
  useEffect(() => { if (web) void load(true); }, [load, web]);
  // while something waits for DNS, look again now and then (Cloudflare checks the CNAME by itself)
  const waiting = list?.domains.some((d) => d.status === 'pending');
  useEffect(() => { if (!waiting) return; const i = setInterval(() => { void load(true); }, 60000); return () => clearInterval(i); }, [waiting, load]);

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key); setErr('');
    try { await fn(); await load(); c.reload(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(''); }
  }
  const typed = cleanHost(typedRaw);
  const valid = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(typed);
  const typedRoot = valid && splitHost(typed).name === '@';
  const add = () => run('add', async () => { await post(base, { host: typed }); setTyped(''); });
  const check = (h: string) => run(h, () => post(`${base}/check`, { host: h }));
  const remove = (h: string) => run(h, () => post(`${base}/remove`, { host: h }));
  const canCheck = c.isOwner || c.canDeploy;
  const own = list?.configured ? list.domains : [];
  const ownSet = new Set(own.map((d) => d.host));
  const full = !!list?.max && (list.total ?? 0) >= list.max;
  const blocked = !list || own.length >= list.per_app || full;
  // Cloudflare's shared entry point for own domains (the fallback origin): set by the panel with the first domain
  const fb = list?.fallback ?? '';
  const fbWait = !!fb && fb !== 'active' && own.some((d) => d.status === 'pending');

  // addresses the panel manages by itself: the subdomain, the root domain, extra names an admin attached
  const sys: { host: string; kind: string; primary: boolean }[] = [];
  if (web && host) sys.push({ host, kind: 'ITC-HOST subdomeni', primary: true });
  const apex = t?.apps_domain || t?.domain;
  if (web && t?.configured && t.root_app === c.name && apex) sys.push({ host: apex, kind: 'Asosiy domen (root)', primary: false });
  for (const h of a.domains || []) if (web && h !== host && !ownSet.has(h) && !sys.some((r) => r.host === h)) sys.push({ host: h, kind: "Qo'shimcha domen", primary: false });

  const dns = (h: string): [Tone, string] => {
    if (t?.configured) return t.hosts?.includes(h) ? ['ok', 'Faol'] : ['warn', 'Keyingi deployda'];
    if (sync === undefined) return ['mute', 'Tekshirilmoqda…'];
    if (sync === 'ok') return ['ok', 'Faol'];
    if (sync?.startsWith('xato')) return ['bad', 'DNS xatosi'];
    return ['mute', 'Faqat ichki tarmoq'];
  };
  const tunnelOn = !!t?.configured || sync === 'ok';
  const loading = c.admin && !t && !tunnel.error;
  const count = list?.configured ? <span className="tag" title="O'z domenlaringiz / chegara">{own.length} / {list.per_app}</span> : undefined;

  return (
    <Block title="Domenlar" flush action={web ? count : undefined}
      sub="Servis ochiladigan manzillar. ITC-HOST subdomeni bepul va o'zi sozlanadi; o'z domeningizni bitta DNS yozuvi bilan ulaysiz.">
      {loading ? <div className="dm-pad"><SkelRows n={2} /></div> : !web ? (
        <Empty icon={Globe} title="Bu servis sayt sifatida ochilmagan">
          <span>{a.current?.container ? 'Ichki servis (bot / worker) sifatida ishlayapti — tashqi manzil berilmaydi.' : 'Muvaffaqiyatli deploydan keyin manzil paydo bo\'ladi.'}
            {c.isOwner && a.current?.container && <> Sayt bo'lishi kerak bo'lsa: <button className="linkish" onClick={() => c.go('settings')}>Sozlamalar → Tarmoq</button>.</>}</span>
        </Empty>
      ) : (
        <>
          <ul className="dm-list">
            {sys.map((r) => {
              const [tone, label] = dns(r.host);
              return (
                <Row key={r.host} host={r.host} https={https} tone={tone} label={label}
                  tags={<><span className="tag">{r.kind}</span>{r.primary && <span className="tag tag-ok">Asosiy</span>}</>}
                  meta={<span>{https ? 'HTTPS · avtomatik' : 'Faqat HTTP'}</span>} />
              );
            })}
            {own.map((d) => {
              const [tone, label] = OWN[d.status];
              const live = d.status === 'active';
              const open = !live && !shut[d.host];
              return (
                <Row key={d.host} host={d.host} https tone={tone} label={label} pulse={d.status === 'pending'}
                  tags={<span className="tag">O'z domeni</span>}
                  meta={d.checked ? <span title={stamp(d.checked)}>tekshirildi {ago(d.checked)}</span> : undefined}
                  actions={<>
                    {canCheck && !live && <button type="button" className="icon-btn sm" disabled={!!busy} aria-label={`${d.host} ni hozir tekshirish`} title="Hozir tekshirish" onClick={() => { void check(d.host); }}><RefreshCw size={14} className={busy === d.host ? 'spin' : ''} /></button>}
                    {!live && <button type="button" className="icon-btn sm" aria-expanded={open} aria-label="DNS ko'rsatmasi" title={open ? 'Yashirish' : "DNS ko'rsatmasi"} onClick={() => setShut({ ...shut, [d.host]: open })}><ChevronDown size={14} className={open ? 'rot' : ''} /></button>}
                    {c.isOwner && <button type="button" className="icon-btn sm danger" disabled={!!busy} aria-label={`${d.host} ni uzish`} title="Uzish" onClick={() => setDrop(d.host)}><Trash2 size={14} /></button>}
                  </>}>
                  {open && <Setup d={d} />}
                </Row>
              );
            })}
          </ul>

          {err && <div className="dm-pad"><div className="notice notice-bad">{err}</div></div>}
          {fbWait && <div className="dm-pad">{fb === 'error' || list?.fallback_error ? (
            <div className="notice notice-bad">Cloudflare umumiy kirish nuqtasini (Fallback Origin) ishga tushira olmadi{list?.fallback_error ? `: ${list.fallback_error}` : ''}. Administratorga yozing.</div>
          ) : (
            <div className="notice notice-warn">Cloudflare umumiy kirish nuqtasini (Fallback Origin) tayyorlayapti — odatda bir necha daqiqa. Tayyor bo'lgach domen o'zi tasdiqlanadi.</div>
          )}</div>}

          {!list ? (!err && <div className="dm-pad dim">Yuklanmoqda…</div>) : !list.configured ? (
            <div className="dm-add"><p className="muted" style={{ margin: 0 }}>O'z domeningizni ulash server egasi Cloudflare'ni ulagandan keyin ochiladi{c.admin ? <> — <Link to="/domains">Domenlar sahifasi</Link></> : ''}.</p></div>
          ) : c.isOwner ? (
            <form className="dm-add" onSubmit={(e) => { e.preventDefault(); if (valid && !blocked) void add(); }}>
              <label htmlFor={`dm-in-${c.name}`}><b>O'z domeningizni ulash</b></label>
              {!own.length && (
                <ol className="dm-how">
                  <li>Domenni yozing</li><li>Ko'rsatilgan CNAME yozuvini registratorda qo'shing</li><li>Panel o'zi tekshiradi (odatda 5–30 daqiqa)</li>
                </ol>
              )}
              <div className="dm-form">
                <input id={`dm-in-${c.name}`} className="input mono" placeholder="www.mijoz.uz" value={typedRaw} spellCheck={false} autoCapitalize="off" autoComplete="off"
                  aria-invalid={!!typedRaw.trim() && !valid} onChange={(e) => setTyped(e.target.value)} disabled={busy === 'add' || blocked} />
                <button className="btn btn-primary" disabled={!valid || !!busy || blocked}><Plus size={15} />{busy === 'add' ? 'Ulanmoqda…' : 'Ulash'}</button>
              </div>
              {typedRaw.trim() && !valid ? <span className="hint var-err">Bu domen nomiga o'xshamaydi. Faqat nomni yozing, masalan <span className="mono">www.mijoz.uz</span>.</span>
                : typedRoot ? <span className="hint">Bu asosiy domen — ko'p registratorlar unga CNAME qo'ymaydi. <span className="mono">www.{typed}</span> ni ulash osonroq.</span>
                : <span className="hint">{full ? `Serverdagi o'z domenlari chegarasi (${list.max} ta) to'lgan — administratorga yozing.`
                  : own.length >= list.per_app ? `Bitta servisga ${list.per_app} tagacha domen — yangisini ulash uchun bittasini uzing.`
                  : "https:// yoki / yozish shart emas. HTTPS sertifikat bepul va o'zi yangilanadi."}</span>}
            </form>
          ) : !own.length ? (
            <div className="dm-add"><p className="dim" style={{ margin: 0 }}>O'z domeni hali ulanmagan. Domenni servis egasi ulaydi.</p></div>
          ) : null}

          <div className="dm-foot">
            {tunnelOn ? (
              <Help title="Texnik: ITC-HOST subdomeni DNS yozuvi">
                <p className="hint" style={{ marginTop: 0 }}>Bu yozuvni panel har deploydan keyin Cloudflare'da o'zi yaratadi yoki yangilaydi — siz hech narsa qo'shmaysiz. Sertifikatni Cloudflare chiqaradi, server bilan aloqa shifrlangan tunnel orqali.</p>
                <div className="scroll-x">
                  <table className="tbl" style={{ minWidth: 420 }}>
                    <thead><tr><th>Tur</th><th>Nom</th><th>Qiymat</th><th>Proxy</th></tr></thead>
                    <tbody>{(sys.length ? sys.map((r) => r.host) : [host || `${c.name}.…`]).map((h) => (
                      <tr key={h}><td className="mono">CNAME</td><td className="mono">{h}</td><td className="mono">{t?.target || '<tunnel-id>.cfargotunnel.com'}</td><td>Yoqilgan</td></tr>
                    ))}</tbody>
                  </table>
                </div>
                {sync?.startsWith('xato') && <div className="notice notice-bad" style={{ marginTop: 8 }}>Oxirgi deploydagi sinxron natijasi: {sync}</div>}
              </Help>
            ) : (
              <Unsupported title="Cloudflare ulanmagan">
                Servis hozircha faqat server ichki tarmog'ida (Tailscale) va SSL'siz ochiladi. Internetga chiqarish uchun server egasi Cloudflare'ni ulaydi
                {c.admin ? <> — <Link to="/domains">Domenlar sahifasi</Link></> : ''}; shundan keyin DNS va SSL o'zi sozlanadi.
              </Unsupported>
            )}
          </div>
        </>
      )}
      {drop && <Confirm title={`${drop} uzilsinmi?`} action="Uzish" danger onClose={() => setDrop(null)} onConfirm={() => remove(drop)}>
        <span>Servis bu domenda ochilmay qoladi va SSL sertifikat bekor qilinadi. Keyin domeningiz DNS'idan CNAME yozuvini o'chirib qo'ying.</span>
      </Confirm>}
    </Block>
  );
}
