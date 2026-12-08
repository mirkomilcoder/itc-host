import { useEffect, useState } from 'react';
import { Square } from 'lucide-react';
import type { Deploy } from '../../api';
import type { ProjectCtx } from '../Project';
import { shortId } from './deploy';
import { Confirm } from './parts';

/**
 * «To'xtatish» for a deploy that is still running. The job undoes what it started and the version that
 * was running before keeps running. In the last step (traffic moving to the new version) it can't be stopped.
 */
export default function StopDeploy({ c, d, size = 'sm', label = "To'xtatish" }: {
  c: ProjectCtx; d: Pick<Deploy, 'id' | 'state' | 'step'> | null | undefined; size?: 'md' | 'sm' | 'xs'; label?: string;
}) {
  const [ask, setAsk] = useState(false);
  const [sent, setSent] = useState(false);
  useEffect(() => { setSent(false); }, [d?.id]);
  if (!c.canDeploy || !d || d.state !== 'running') return null;
  const late = d.step === 'switch';
  const first = !c.app.current?.deploy_id;
  return (
    <>
      <button className={`btn ${size === 'md' ? '' : `btn-${size} `}btn-danger-ghost`} disabled={sent || late}
        title={late ? "Oxirgi bosqich: trafik yangi versiyaga o'tmoqda — to'xtatib bo'lmaydi" : "Deployni to'xtatish"}
        onClick={(e) => { e.stopPropagation(); setAsk(true); }}>
        <Square size={size === 'xs' ? 13 : 15} />{sent ? "To'xtatilmoqda…" : label}
      </button>
      {ask && (
        <Confirm title="Deployni to'xtatish" action="To'xtatish" danger onClose={() => setAsk(false)}
          onConfirm={async () => {
            await c.act("Deployni to'xtatish", `/api/v1/apps/${encodeURIComponent(c.name)}/deploys/${d.id}/cancel`);
            setSent(true);
          }}>
          <span><b className="mono">{shortId(d.id)}</b> deployi to'xtatiladi: build va boshqa jarayonlar darhol tugatiladi.</span>
          <span>{first
            ? "Bu birinchi deploy — servis hali ishlamagan, to'xtatilgandan keyin ham ishlamaydi."
            : "Hozir ishlab turgan versiya o'zgarmaydi va ishlashda davom etadi."}</span>
          <span className="hint">Avto-deploy shu commitni qayta boshlamaydi — keyingi push yoki «Deploy» tugmasi yangi deploy boshlaydi.</span>
        </Confirm>
      )}
    </>
  );
}
