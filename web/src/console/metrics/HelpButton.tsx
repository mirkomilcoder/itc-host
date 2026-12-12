/** «Qila olmayapman — admin qilsin»: the user asks the server's admins to do a step for this project.
 *  The request reaches the super admins on Telegram and waits in the admin panel until one marks it done. */
import { useState } from 'react';
import { post } from '../../api';
import { useData } from '../../data';
import { Ic } from '../kit';
import { ago } from '../fmt';
import { useT } from '../i18n';
import { toast } from '../store';

export type HelpTopic = 'google' | 'metrics' | 'domain' | 'other';
interface Req { id: number; ts: number; app: string; topic: HelpTopic; status: 'open' | 'done'; done_by: string; done_at: number }

export function HelpButton({ app, topic, hint }: { app: string; topic: HelpTopic; hint: string }) {
  const t = useT();
  const mine = useData<{ requests: Req[] }>(`/api/me/help`, { app });
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const last = mine.data?.requests.find((r) => r.topic === topic);
  const pending = last?.status === 'open';

  const send = async () => {
    setBusy(true);
    try {
      const r = await post<{ created: boolean; sent: number }>('/api/me/help', { app, topic, text });
      toast(r.created ? t('Sent to the admins. They will do it and you will see it here.') : t('Your request is already with the admins.'), 'ok');
      setOpen(false); setText(''); mine.reload();
    } catch (e) {
      toast(e instanceof Error && e.message === 'slow' ? t('Too many requests. Try again in an hour.') : e instanceof Error ? e.message : String(e), 'err');
    } finally { setBusy(false); }
  };

  return (
    <div className="mx-help">
      <div className="mx-help-i"><Ic n="users" s={18} /></div>
      <div className="mx-help-b">
        <b>{t('Can’t do it yourself?')}</b>
        <p className="mut sm">{hint}</p>
        {pending && <p className="sm mx-help-st"><Ic n="clock" s={13} /> {t('Request sent')} {ago(last!.ts)} · {t('waiting for an admin')}</p>}
        {last?.status === 'done' && <p className="sm mx-help-st ok"><Ic n="check" s={13} /> {t('Done by')} @{last.done_by} {ago(last.done_at)}</p>}
        {open && (
          <div className="mx-help-f">
            <textarea className="inp" rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)}
              placeholder={t('What should the admin do? (optional)')} aria-label={t('What should the admin do? (optional)')} />
            <div className="row" style={{ gap: 8 }}>
              <button className="btn pri" disabled={busy} onClick={send}><Ic n="send" s={14} /> {t('Send to admins')}</button>
              <button className="btn ghost" onClick={() => setOpen(false)}>{t('Cancel')}</button>
            </div>
          </div>
        )}
      </div>
      {!open && !pending && <button className="btn" onClick={() => setOpen(true)}>{t('I can’t, let an admin do it')}</button>}
    </div>
  );
}
