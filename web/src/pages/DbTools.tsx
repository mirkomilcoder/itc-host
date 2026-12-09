import Select from '../Select';
import { useState } from 'react';
import { Check, Copy, Database as DbIcon, Eye, EyeOff, FileText, Link2, Lock, Play, Table2, Trash2 } from 'lucide-react';
import { get, post, type App, type Database } from '../api';
import { bytes, useData } from '../data';
import { SkelRows, useCopy } from '../ui';

export interface DbCredentials { kind: string; host: string; port: number; user: string; password: string; database: string; url: string; var: string }
export interface SqliteFile { path: string; size: number; tables: { name: string; rows: number | null }[] | null }

const DB_ERR: Record<string, string> = {
  over_quota_mem: "RAM ulushingiz yetmaydi — servislaringiz va bazalaringiz birga ulushdan oshib ketadi. Kichikroq reja tanlang yoki keraksiz servisni to'xtating.",
  plan: "Faqat standart rejalardan biri: 128 MB, 256 MB, 512 MB, 1 GB yoki 2 GB",
  name: "Nom: 3–32 belgi, kichik lotin harflari, raqam va '-'. Harf bilan boshlanib, harf yoki raqam bilan tugasin.",
  project: "Bu loyiha yoki servis sizniki emas",
  db: "Bu bazaga huquqingiz yo'q",
  confirm: 'Tasdiqlash uchun baza nomini aynan yozing',
  kind: 'Tur: PostgreSQL yoki Redis',
  env: 'Loyiha muhiti topilmadi',
  projects: "Bazalarni boshqarishga ruxsatingiz yo'q",
};
export const dbErr = (e: unknown) => { const m = e instanceof Error ? e.message : String(e); return DB_ERR[m] || m; };
export const DB_NAME_PATTERN = '[a-z][a-z0-9\\-]{1,30}[a-z0-9]';
export const dbVar = (k: string) => (k === 'redis' ? 'REDIS_URL' : k === 'mongodb' ? 'MONGODB_URI' : 'DATABASE_URL');
export const kindLabel = (k: string) => (k === 'redis' ? 'Redis' : k === 'postgres' ? 'PostgreSQL' : k === 'mongodb' ? 'MongoDB' : k);

function CopyBtn({ text }: { text: string }) {
  const [ok, copy] = useCopy();
  return (
    <button type="button" className="btn btn-sm tb-ico" aria-label="Nusxa olish" title="Nusxa olish" onClick={() => copy(text)}>
      {ok ? <Check size={14} /> : <Copy size={14} />}
    </button>
  );
}

function Field({ label, value, secret = false }: { label: string; value: string; secret?: boolean }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="db-field">
      <span>{label}</span>
      <code className="mono">{secret && !shown ? '•'.repeat(18) : value}</code>
      {secret && (
        <button type="button" className="btn btn-sm tb-ico" aria-label={shown ? 'Yashirish' : "Ko'rsatish"} title={shown ? 'Yashirish' : "Ko'rsatish"} onClick={() => setShown(!shown)}>
          {shown ? <EyeOff size={14} /> : <Eye size={14} />}
        </button>
      )}
      <CopyBtn text={value} />
    </div>
  );
}

/** How to connect: host, port, user, password, URL — fetched only on request, and the request is logged. */
export function DbConnect({ db }: { db: Database }) {
  const [cred, setCred] = useState<DbCredentials | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function load() {
    setBusy(true); setErr(null);
    try { setCred(await get<DbCredentials>(`/api/me/databases/${db.name}/credentials`)); }
    catch (x) { setErr(dbErr(x)); }
    finally { setBusy(false); }
  }
  const pg = db.kind !== 'redis';
  return (
    <div className="svp-card">
      <div className="svp-card-h">Ulanish ma'lumotlari</div>
      {!cred ? (
        <div className="db-reveal">
          <p>Host, port, foydalanuvchi, parol va to'liq ulash satri. Parolni ko'rish jurnalga yoziladi.</p>
          {err && <div className="notice notice-bad" role="alert">{err}</div>}
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={load}><Eye size={15} />{busy ? 'Yuklanmoqda…' : "Ko'rsatish"}</button>
        </div>
      ) : (
        <div className="db-fields">
          <Field label="Host" value={cred.host} />
          <Field label="Port" value={String(cred.port)} />
          <Field label="Foydalanuvchi" value={cred.user} />
          <Field label="Parol" value={cred.password} secret />
          <Field label={pg ? 'Baza nomi' : 'Baza raqami'} value={cred.database} />
          <Field label="Ulash satri" value={cred.url} secret />
          <Field label="O'zgaruvchi" value={cred.var} />
        </div>
      )}
      <div className="db-note">
        Baza faqat server ichidan ochiq: servislaringiz <span className="mono">{db.host}:{db.port}</span> orqali ulanadi, internetdan esa ulanib bo'lmaydi.
        Servisga ulasangiz, <span className="mono">{dbVar(db.kind)}</span> o'zi qo'shiladi. Kodda: <span className="mono">{`os.environ["${dbVar(db.kind)}"]`}</span> yoki <span className="mono">{`process.env.${dbVar(db.kind)}`}</span>.
      </div>
    </div>
  );
}

const SAMPLES: Record<string, [string, string][]> = {
  postgres: [['Jadvallar', '\\dt+'], ['Hajmi', "SELECT pg_size_pretty(pg_database_size(current_database()));"], ['Ulanishlar', 'SELECT pid, state, query_start, left(query, 60) FROM pg_stat_activity WHERE datname = current_database();'], ['Versiya', 'SELECT version();']],
  mongodb: [['Kolleksiyalar', 'db.getCollectionNames()'], ['Hajmi', 'db.stats()'], ['Birinchi 20 ta', 'db.getCollection(db.getCollectionNames()[0] || "test").find().limit(20).toArray()'], ['Versiya', 'db.version()']],
  redis: [['Kalitlar soni', 'DBSIZE'], ['Kalitlar (100)', 'SCAN 0 COUNT 100'], ['Xotira', 'INFO memory'], ['Ma\'lumot', 'INFO keyspace']],
};

/** SQL (Postgres) or commands (Redis), run inside the database's own container as its own user. */
export function DbConsole({ db }: { db: Database }) {
  const [text, setText] = useState('');
  const [res, setRes] = useState<{ ok: boolean; output: string; truncated: boolean; ms: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function run(q = text) {
    if (!q.trim()) return;
    setBusy(true); setErr(null);
    try { setRes(await post(`/api/me/databases/${db.name}/query`, { text: q })); }
    catch (x) { setErr(dbErr(x)); }
    finally { setBusy(false); }
  }
  const pg = db.kind !== 'redis';
  return (
    <div className="svp-card db-console">
      <div className="svp-card-h">{db.kind === 'mongodb' ? 'MongoDB konsol (mongosh)' : pg ? 'SQL konsol' : 'Redis konsol'}</div>
      <div className="db-console-body">
        <div className="chips">{(SAMPLES[db.kind] || SAMPLES.postgres).map(([l, q]) => <button key={l} type="button" onClick={() => { setText(q); run(q); }}>{l}</button>)}</div>
        <textarea className="input mono" rows={4} spellCheck={false} value={text} placeholder={db.kind === 'mongodb' ? 'db.users.find().limit(20).toArray()' : pg ? 'SELECT * FROM users LIMIT 20;' : 'GET mykey'}
          aria-label="So'rov" onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); } }} />
        <div className="db-console-bar">
          <span className="hint">Ctrl + Enter — ishga tushirish · 30 soniya chegarasi</span>
          <button className="btn btn-primary btn-sm" disabled={busy || !text.trim()} onClick={() => run()}><Play size={14} />{busy ? 'Bajarilmoqda…' : 'Bajarish'}</button>
        </div>
        {err && <div className="notice notice-bad" role="alert">{err}</div>}
        {res && (
          <pre className={`db-out${res.ok ? '' : ' bad'}`}>{res.output || (res.ok ? '(natija yo\'q — buyruq bajarildi)' : '')}{res.truncated ? '\n… (natija qisqartirildi)' : ''}
            <span className="db-ms">{res.ms} ms</span></pre>
        )}
      </div>
    </div>
  );
}

/** Wire the database into one of the caller's services: the URL goes into its env. */
export function DbAttach({ db, onDone }: { db: Database; onDone: () => void }) {
  const apps = useData<{ apps: App[] }>('/api/v1/apps');
  const mine = (apps.data?.apps || []).filter((a) => (a.my_role ?? 'owner') === 'owner' && a.mine !== false && !db.attached.includes(a.name));
  const [app, setApp] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<[boolean, string] | null>(null);
  async function go() {
    if (!app) return;
    setBusy(true); setMsg(null);
    try {
      const r = await post<{ var: string }>(`/api/me/databases/${db.name}/attach`, { app });
      setMsg([true, `Ulandi: ${app} servisiga ${r.var} qo'shildi. Kuchga kirishi uchun servisni qayta deploy qiling.`]);
      setApp(''); onDone();
    } catch (x) { setMsg([false, dbErr(x)]); }
    finally { setBusy(false); }
  }
  return (
    <div className="svp-card">
      <div className="svp-card-h">Servisga ulash</div>
      <div className="db-console-body">
        <div className="db-attach">
          <Select className="input" aria-label="Servis" value={app} onChange={(e) => setApp(e.target.value)}>
            <option value="">{apps.data ? (mine.length ? '— servisni tanlang —' : "ulanmagan servis yo'q") : 'yuklanmoqda…'}</option>
            {mine.map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}
          </Select>
          <button className="btn btn-sm" disabled={busy || !app} onClick={go}><Link2 size={14} />{busy ? 'Ulanmoqda…' : 'Ulash'}</button>
        </div>
        {msg && <div className={`notice ${msg[0] ? 'notice-ok' : 'notice-bad'}`} role="status">{msg[1]}</div>}
      </div>
    </div>
  );
}

export function DbDelete({ db, onDone }: { db: Database; onDone: () => void }) {
  const [confirm, setConfirm] = useState('');
  const [drop, setDrop] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function go() {
    setBusy(true); setErr(null);
    try { await post(`/api/me/databases/${db.name}/delete`, { confirm, drop_data: drop }); onDone(); }
    catch (x) { setErr(dbErr(x)); setBusy(false); }
  }
  return (
    <div className="svp-card db-danger">
      <div className="svp-card-h">Bazani o'chirish</div>
      <div className="db-console-body">
        <p className="hint" style={{ margin: 0 }}>Konteyner o'chiriladi. Ma'lumotlar diskda qoladi — agar pastdagi belgini qo'ymasangiz.</p>
        <label className="db-check"><input type="checkbox" checked={drop} onChange={(e) => setDrop(e.target.checked)} />Ma'lumotlarni ham butunlay o'chirish (qaytarib bo'lmaydi)</label>
        <div className="db-attach">
          <input className="input mono" aria-label="Tasdiqlash" placeholder={db.name} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          <button className="btn btn-sm btn-danger" disabled={busy || confirm !== db.name} onClick={go}><Trash2 size={14} />{busy ? "O'chirilmoqda…" : "O'chirish"}</button>
        </div>
        {err && <div className="notice notice-bad" role="alert">{err}</div>}
      </div>
    </div>
  );
}

/** A managed database's own screen (side panel or modal): connect, console, settings. */
export function DbDetail({ db, onChanged, onDeleted }: { db: Database; onChanged: () => void; onDeleted: () => void }) {
  const owner = (db.my_role ?? 'owner') === 'owner';
  const [tab, setTab] = useState<'connect' | 'console' | 'settings'>('connect');
  if (!owner) return <p className="hint">Bu baza sizga ulangan servis orqali ko'rinadi. Parol va konsol faqat egasiga ochiq.</p>;
  return (
    <>
      <div className="seg" role="tablist" aria-label="Baza bo'limlari">
        {([['connect', 'Ulanish'], ['console', 'Konsol'], ['settings', 'Sozlamalar']] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      <div className="svp-pane" key={tab}>
        {db.locked && tab !== 'settings' ? (
          <div className="empty env-private">
            <Lock size={22} />
            <b>Baza paroli yashirin</b>
            <span>Bu baza ulangan servis egasi o'zgaruvchilarni sizga ochmagan. Parol, ulash satri va konsol faqat loyiha egasiga ko'rinadi.</span>
          </div>
        ) : <>
          {tab === 'connect' && <DbConnect db={db} />}
          {tab === 'console' && <DbConsole db={db} />}
        </>}
        {tab === 'settings' && <>{!db.locked && <DbAttach db={db} onDone={onChanged} />}<DbDelete db={db} onDone={onDeleted} /></>}
      </div>
    </>
  );
}

/** SQLite files the service's own code made, with their tables; read-only SQL on a private copy. */
export function SqliteView({ app, focus, canQuery = true }: { app: string; focus?: string; canQuery?: boolean }) {
  const data = useData<{ running: boolean; files: SqliteFile[] }>(`/api/v1/apps/${app}/sqlite`);
  const [file, setFile] = useState<string | null>(focus || null);
  const [sql, setSql] = useState('');
  const [res, setRes] = useState<{ columns: string[]; rows: unknown[][]; truncated: boolean; ms: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const files = data.data?.files || [];
  const cur = files.find((f) => f.path === file) || files[0];

  async function run(q = sql) {
    if (!cur || !q.trim()) return;
    setBusy(true); setErr(null);
    try { setRes(await post(`/api/v1/apps/${app}/sqlite/query`, { path: cur.path, sql: q })); }
    catch (x) { setErr(dbErr(x)); setRes(null); }
    finally { setBusy(false); }
  }
  const open = (t: string) => { const q = `SELECT * FROM "${t.replace(/"/g, '""')}" LIMIT 100;`; setSql(q); run(q); };

  if (data.error) return <div className="notice notice-bad" role="alert">{dbErr(data.error)}</div>;
  if (!data.data) return <SkelRows n={3} h={52} />;
  if (!data.data.running) return <div className="svp-card"><div className="svp-card-empty">Servis ishlamayapti — SQLite fayllarini ko'rish uchun avval uni ishga tushiring.</div></div>;
  if (!files.length) {
    return (
      <div className="svp-card"><div className="svp-card-empty">
        Bu servisda SQLite fayl topilmadi. Kodingiz <span className="mono">*.db</span>, <span className="mono">*.sqlite</span> yoki <span className="mono">*.sqlite3</span> fayl yaratsa, u shu yerda chiqadi.
      </div></div>
    );
  }
  return (
    <>
      <div className="svp-card">
        <div className="svp-card-h">SQLite fayllar</div>
        {files.map((f) => (
          <button key={f.path} className="svp-link-row" aria-pressed={f.path === cur?.path} onClick={() => { setFile(f.path); setRes(null); setErr(null); }}>
            <FileText size={15} /><span className="grow truncate mono">{f.path}</span><span className="dim">{bytes(f.size)}</span>
          </button>
        ))}
      </div>
      {cur && (
        <div className="svp-card">
          <div className="svp-card-h">Jadvallar · <span className="mono">{cur.path.split('/').pop()}</span></div>
          {cur.tables === null ? <div className="svp-card-empty">Fayl juda katta yoki o'qib bo'lmadi.</div>
            : cur.tables.length === 0 ? <div className="svp-card-empty">Hali jadval yo'q.</div>
              : cur.tables.map((t) => (
                <button key={t.name} className="svp-link-row" disabled={!canQuery} onClick={() => open(t.name)}>
                  <Table2 size={15} /><span className="grow truncate">{t.name}</span><span className="dim">{t.rows ?? '?'} qator</span>
                </button>
              ))}
        </div>
      )}
      {cur && canQuery && (
        <div className="svp-card db-console">
          <div className="svp-card-h">SQL (faqat o'qish)</div>
          <div className="db-console-body">
            <textarea className="input mono" rows={3} spellCheck={false} value={sql} placeholder="SELECT * FROM users LIMIT 20;" aria-label="SQL"
              onChange={(e) => setSql(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); } }} />
            <div className="db-console-bar">
              <span className="hint">Nusxada bajariladi — asl faylga tegmaydi. 500 qatorgacha.</span>
              <button className="btn btn-primary btn-sm" disabled={busy || !sql.trim()} onClick={() => run()}><Play size={14} />{busy ? 'Bajarilmoqda…' : 'Bajarish'}</button>
            </div>
            {err && <div className="notice notice-bad" role="alert">{err}</div>}
            {res && (
              <div className="db-grid">
                {res.columns.length === 0 ? <div className="svp-card-empty">Natija yo'q ({res.ms} ms)</div> : (
                  <table className="tbl">
                    <thead><tr>{res.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                    <tbody>{res.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className="mono">{v === null ? <span className="dim">NULL</span> : String(v)}</td>)}</tr>)}</tbody>
                  </table>
                )}
                <div className="db-ms">{res.rows.length} qator{res.truncated ? ' (ko\'proq bor)' : ''} · {res.ms} ms</div>
              </div>
            )}
          </div>
        </div>
      )}
      <p className="hint" style={{ margin: 0 }}>
        <DbIcon size={13} style={{ verticalAlign: -2 }} /> ITC-HOST har deployda SQLite fayllarni yangi versiyaga ko'chiradi, ma'lumot yo'qolmaydi. Katta loyihalar uchun PostgreSQL tavsiya qilinadi.
      </p>
    </>
  );
}
