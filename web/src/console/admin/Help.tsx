/** Help requests: developers press «Qila olmayapman, admin qilsin» (Google Search, Metrika) and super admins finish the job here. */
import { useState } from 'react';
import { post } from '../../api';
import { useData } from '../../data';
import { ago } from '../fmt';
import { Av, Ic, Seg } from '../kit';
import { toast } from '../store';
import { Blank, Card, Err, errText, Head, Pill, Skel } from './ui';
import '../css/metrics.css';

interface Req { id: number; ts: number; gh_id: number; login: string; name: string; app: string; topic: string; topic_title: string; text: string; status: 'open' | 'done'; done_by: string; done_at: number }
interface Resp { requests: Req[]; open: number }
type F = '' | 'open' | 'done';
const ICON: Record<string, string> = { google: 'search', metrics: 'chart', domain: 'globe', other: 'info' };

export default function Help() {
  const [f, setF] = useState<F>('open');
  const d = useData<Resp>(`/api/admin/help${f ? `?status=${f}` : ''}`, undefined, 30000);
  const [busy, setBusy] = useState(0);
  const set = async (r: Req, status: 'open' | 'done') => {
    setBusy(r.id);
    try { await post('/api/admin/help', { id: r.id, status }); toast(status === 'done' ? 'Bajarildi deb belgilandi' : 'Qayta ochildi', 'ok'); d.reload(); }
    catch (e) { toast(errText(e), 'err'); } finally { setBusy(0); }
  };
  const list = d.data?.requests ?? [];
  return (
    <div className="wrap">
      <Head title="So'rovlar" sub="Dasturchilar o'zi qila olmagan ishlar: Google Search'ga chiqarish, metrika, domen. Har yangi so'rov super adminlarga Telegram orqali ham keladi." />
      <Err e={d.error} retry={d.reload} />
      <Card title={`Ochiq: ${d.data?.open ?? '…'}`} i="mail" pad action={<Seg<F> label="Holat" val={f} onChange={setF} opts={[['open', 'Ochiq'], ['done', 'Bajarilgan'], ['', 'Hammasi']]} />}>
        {!d.data ? <Skel n={3} h={70} /> : !list.length ? <Blank i="check" t={f === 'open' ? "Ochiq so'rov yo'q" : "So'rov topilmadi"} />
          : <div className="hq-list" style={{ marginTop: 0 }}>{list.map((r) => (
            <div key={r.id} className={`hq ${r.status === 'done' ? 'done' : ''}`}>
              <span className="mx-help-i"><Ic n={ICON[r.topic] || 'info'} s={17} /></span>
              <div className="hq-b">
                <div className="hq-t"><b>{r.topic_title}</b><span className="tag mono">{r.app}</span>
                  {r.status === 'open' ? <Pill tone="warn">Ochiq</Pill> : <Pill tone="ok">Bajarildi</Pill>}</div>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><Av u={r.login} sz={18} /><span>{r.name || r.login}</span><span className="dim sm">@{r.login} · {ago(r.ts)}</span></div>
                {r.text && <p style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{r.text}</p>}
                {r.status === 'done' && <span className="dim sm">{r.done_by} bajardi · {ago(r.done_at)}</span>}
              </div>
              {r.status === 'open'
                ? <button className="btn pri sm" disabled={busy === r.id} onClick={() => { void set(r, 'done'); }}><Ic n="check" s={14} /> Bajarildi</button>
                : <button className="btn ghost sm" disabled={busy === r.id} onClick={() => { void set(r, 'open'); }}><Ic n="undo" s={14} /> Qayta ochish</button>}
            </div>))}</div>}
      </Card>
      <p className="dim sm" style={{ marginTop: 12 }}>Google Search uchun: loyiha egasi bilan birga Search Console'ga kiring yoki u bergan HTML fayl nomini loyihaning «Metrika → Google Search» bo'limida qo'shing. Google parolini hech kimdan so'ramang.</p>
    </div>
  );
}
