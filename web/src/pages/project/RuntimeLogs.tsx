import Select from '../../Select';
import { useMemo, useState } from 'react';
import { FileText } from 'lucide-react';
import { useData } from '../../data';
import { Empty } from '../../ui';
import type { ProjectCtx } from '../Project';
import { parseRuntimeLog } from './deploy';
import LogViewer from './LogViewer';

const SIZES = [300, 1000, 2000];

/** Live output of the running container (`docker logs --timestamps`, polled). */
export default function RuntimeLogs({ c, embedded }: { c: ProjectCtx; embedded?: boolean }) {
  const [paused, setPaused] = useState(false);
  const [lines, setLines] = useState(300);
  const has = !!c.app.current?.container;
  const logs = useData<{ text: string }>(has ? `/api/v1/apps/${encodeURIComponent(c.name)}/logs` : null, { lines }, paused ? 0 : 4000);
  const parsed = useMemo(() => parseRuntimeLog(logs.data?.text || ''), [logs.data?.text]);

  if (!has) {
    return (
      <Empty icon={FileText} title="Ishlab turgan konteyner yo'q">
        <span>Runtime loglari muvaffaqiyatli deploydan keyin paydo bo'ladi. Build jarayoni loglari — <button className="linkish" onClick={() => c.go('deployments')}>Deploylar</button> bo'limida.</span>
      </Empty>
    );
  }
  return (
    <>
      {!embedded && <p className="hint" style={{ margin: 0 }}>Konteynerning stdout/stderr chiqishi, vaqt bo'yicha tartiblangan. Har 4 soniyada yangilanadi; yuqoriga aylantirsangiz kuzatish to'xtaydi.</p>}
      {logs.error && <div className="notice notice-bad" role="alert">{logs.error}</div>}
      <LogViewer lines={parsed} loading={!logs.data && !logs.error} live={{ paused, toggle: () => setPaused((p) => !p) }}
        filename={`${c.name}-runtime.log`} empty="Konteyner hali hech narsa yozmagan"
        extra={(
          <Select className="input input-sm" aria-label="Qatorlar soni" value={lines} onChange={(e) => setLines(Number(e.target.value))}>
            {SIZES.map((n) => <option key={n} value={n}>Oxirgi {n}</option>)}
          </Select>
        )} />
    </>
  );
}
