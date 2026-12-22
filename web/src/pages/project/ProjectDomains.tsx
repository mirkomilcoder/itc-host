import { useEffect, useState } from 'react';
import { Copy, ExternalLink, Globe, LockKeyhole } from 'lucide-react';
import { get, post } from '../../api';
import { useData } from '../../data';
import { Empty, Link, SkelRows, useCopy } from '../../ui';
import CustomDomains, { type CustomDomain } from './CustomDomains';
import type { ProjectCtx } from '../Project';
import { Block, Status, Unsupported } from './parts';

interface Tunnel {
  configured: boolean; domain?: string; hosts?: string[]; root_app?: string | null; service?: string; status?: string;
  apps_domain?: string; target?: string;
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

export default function ProjectDomains({ c }: { c: ProjectCtx }) {
  const a = c.app;
  // the tunnel status is owner-only; developers see what the deploy itself reported
  const tunnel = useData<Tunnel>(c.admin ? '/api/v1/tunnel' : null, undefined, 60000);
  const current = a.deploys.find((d) => d.id === a.current?.deploy_id);
  const sync = useSyncResult(c.name, current?.id);
  const [copied, copy] = useCopy(1500);
  const web = !!a.current?.web;
  const url = current?.url || a.url || '';
  const host = url.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const https = url.startsWith('https://');
  const t = tunnel.data;
  const [own, setOwn] = useState<Record<string, CustomDomain>>({});
  // the main address: browsers that open any other address of the project are sent there (301)
  const [main, setMain] = useState<string | null | undefined>(undefined);
  const [mainBusy, setMainBusy] = useState('');
  const [mainErr, setMainErr] = useState('');
  useEffect(() => {
    let alive = true;
    get<{ primary: string | null }>(`/api/v1/apps/${c.name}/primary`).then((r) => alive && setMain(r.primary)).catch(() => alive && setMain(null));
    return () => { alive = false; };
  }, [c.name]);
  const choose = async (h: string | null) => {
    setMainBusy(h || '-'); setMainErr('');
    try { setMain((await post<{ primary: string | null }>(`/api/v1/apps/${c.name}/primary`, { host: h || '' })).primary); }
    catch (e) { setMainErr(e instanceof Error ? e.message : String(e)); }
    finally { setMainBusy(''); }
  };

  const rows: { host: string; kind: string; primary: boolean }[] = [];
  if (web && host) rows.push({ host, kind: 'ITC-HOST subdomeni', primary: !main });
  const apex = t?.apps_domain || t?.domain;
  if (web && t?.configured && t.root_app === c.name && apex) rows.push({ host: apex, kind: 'Asosiy domen (root)', primary: false });
  // extra domains the owner attached on the Domains page (the API lists them for everyone who sees the project)
  for (const h of a.domains || []) if (web && h !== host && !rows.some((r) => r.host === h)) rows.push({ host: h, kind: own[h] ? "O'z domeni" : "Qo'shimcha domen", primary: main === h });
  const canMain = (c.isOwner || c.canDeploy) && rows.length > 1;
  // an own domain becomes the main one only once it works (otherwise visitors would land on an error page)
  const mainable = (h: string) => h !== host && (!own[h] || own[h].status === 'active');

  const dns = (h: string): { tone: 'ok' | 'warn' | 'bad' | 'mute'; label: string } => {
    if (own[h]) return own[h].status === 'active' ? { tone: 'ok', label: "CNAME sizning DNS'ingizda" } : { tone: 'warn', label: 'DNS kutilmoqda' };
    if (t?.configured) return t.hosts?.includes(h) ? { tone: 'ok', label: 'Cloudflare\'da yozilgan' } : { tone: 'warn', label: 'Keyingi sinxronda' };
    if (sync === undefined) return { tone: 'mute', label: 'Tekshirilmoqda…' };
    if (sync === 'ok') return { tone: 'ok', label: 'Cloudflare\'da yozilgan' };
    if (sync?.startsWith('xato')) return { tone: 'bad', label: 'Sinxronda xato' };
    return { tone: 'mute', label: 'Faqat ichki tarmoq' };
  };

  return (
    <>
      <Block title="Loyiha manzillari" flush
        sub="Har bir sayt avtomatik ravishda bepul ITC-HOST manzilini (subdomen) oladi — buning uchun hech narsa qilish shart emas. O'z domeningizni (masalan www.mijoz.uz) quyida ulaysiz.">
        {c.admin && !t && !tunnel.error ? <SkelRows n={2} /> : !web ? (
          <Empty icon={Globe} title="Bu loyiha sayt sifatida ochilmagan">
            <span>{a.current?.container ? 'Ichki servis (bot / worker) sifatida ishlayapti — tashqi manzil berilmaydi.' : 'Muvaffaqiyatli deploydan keyin manzil paydo bo\'ladi.'}
              {c.isOwner && a.current?.container && <> Sayt bo'lishi kerak bo'lsa: <button className="linkish" onClick={() => c.go('settings')}>Sozlamalar → Tarmoq</button>.</>}</span>
          </Empty>
        ) : (
          <div className="dtable">
            <div className="dom dom-head"><span>Manzil</span><span>DNS holati</span><span>HTTPS (SSL)</span><span /></div>
            {rows.map((r) => {
              const d = dns(r.host);
              return (
                <div key={r.host} className="dom">
                  <span className="dom-host">
                    <a href={`${https ? 'https' : 'http'}://${r.host}`} target="_blank" rel="noopener noreferrer" className="mono">{r.host}<ExternalLink size={13} /></a>
                    <span className="drow-tags"><span className="tag">{r.kind}</span>{r.primary && <span className="tag tag-ok">Asosiy</span>}</span>
                  </span>
                  <span><Status tone={d.tone} label={d.label} /></span>
                  <span>{https ? <Status tone="ok" label="Cloudflare (avtomatik)" /> : <Status tone="mute" label="Yo'q — faqat HTTP" />}</span>
                  <span className="dom-act">
                    {canMain && main !== undefined && !r.primary && (r.host === host || mainable(r.host)) && (
                      <button className="btn btn-sm" disabled={!!mainBusy} title="Brauzerda boshqa manzillar ochilsa shu manzilga o'tadi"
                        onClick={() => choose(r.host === host ? null : r.host)}>{mainBusy === (r.host === host ? '-' : r.host) ? '…' : 'Asosiy qilish'}</button>
                    )}
                    <button className="icon-btn sm" aria-label="Manzilni nusxalash" title="Nusxalash" onClick={() => copy(`${https ? 'https' : 'http'}://${r.host}`)}><Copy size={14} /></button>{copied.endsWith(r.host) && <span className="hint">nusxalandi</span>}
                  </span>
                </div>
              );
            })}
            {main && <p className="hint" style={{ margin: '8px 12px' }}>Brauzerda boshqa manzillar ochilsa <b className="mono">{main}</b> ga o'tadi (301). Webhook, to'lov va API so'rovlari hamma manzilda avvalgidek ishlaydi.</p>}
            {mainErr && <div className="notice notice-bad">{mainErr}</div>}
          </div>
        )}
      </Block>

      <div className="pgrid">
        <div className="pmain">
          {web && <CustomDomains c={c} onList={setOwn} />}
          <Block title="ITC-HOST subdomeni uchun DNS" sub="Bu yozuvlarni panel o'zi boshqaradi — siz hech narsa qo'shmaysiz. Bu jadval faqat ma'lumot uchun.">
            {(t?.configured || sync === 'ok') ? (
              <div className="dns-guide">
                <p className="muted" style={{ margin: 0 }}>Har deploydan keyin ITC-HOST Cloudflare'da shu yozuvni o'zi yaratadi yoki yangilaydi.</p>
                <div className="scroll-x">
                  <table className="tbl" style={{ minWidth: 460 }}>
                    <thead><tr><th>Tur</th><th>Nom</th><th>Qiymat</th><th>Proxy</th></tr></thead>
                    <tbody>{(rows.length ? rows.map((r) => r.host).filter((h) => !own[h]) : [host || `${c.name}.…`]).map((h) => (
                      <tr key={h}><td className="mono">CNAME</td><td className="mono">{h}</td><td className="mono">{t?.target || '<tunnel-id>.cfargotunnel.com'}</td><td>Yoqilgan</td></tr>
                    ))}</tbody>
                  </table>
                </div>
                {sync?.startsWith('xato') && <div className="notice notice-bad">Oxirgi deploydagi sinxron natijasi: {sync}</div>}
              </div>
            ) : (
              <Unsupported title="Cloudflare ulanmagan">
                Loyiha hozircha faqat server ichki tarmog'ida (Tailscale) ochiladi va SSL'siz. Internetga chiqarish uchun server egasi Cloudflare'ni ulaydi
                {c.admin ? <> — <Link to="/domains">Domenlar sahifasi</Link></> : ''}; shundan keyin DNS va SSL avtomatik sozlanadi.
              </Unsupported>
            )}
          </Block>
        </div>
        <aside className="pside">
          <Block title="SSL">
            <p className="muted" style={{ margin: 0, display: 'flex', gap: 10 }}>
              <LockKeyhole size={18} style={{ flex: 'none', marginTop: 3, color: https ? 'var(--ok-text)' : 'var(--dim)' }} />
              <span>{https ? 'Sertifikatni Cloudflare chiqaradi va yangilaydi; server bilan aloqa shifrlangan tunnel orqali.' : 'Tunnel ulanmaguncha sayt HTTP orqali ochiladi.'}</span>
            </p>
          </Block>
        </aside>
      </div>
    </>
  );
}
