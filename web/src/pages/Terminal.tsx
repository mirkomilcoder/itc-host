import { useEffect, useRef, useState, type ReactNode } from 'react';
import { RotateCcw, SquareTerminal } from 'lucide-react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { useSession } from '../App';
import { PageHead } from '../ui';

type Conn = 'connecting' | 'open' | 'closed';

/** One xterm bound to a terminal WebSocket (/api/terminal or a project's /api/apps/<name>/terminal). */
export function TerminalView({ path, toolbar }: { path: string; toolbar?: (conn: Conn, restart: () => void) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [conn, setConn] = useState<Conn>('connecting');
  const [gen, setGen] = useState(0);

  useEffect(() => {
    if (!box.current) return;
    const mobile = window.innerWidth < 600;
    const term = new XTerm({
      cursorBlink: true, fontFamily: "'JetBrains Mono Variable', 'JetBrains Mono', monospace", fontSize: mobile ? 13 : 15, lineHeight: 1.25,
      theme: { background: '#08070F', foreground: '#E6E1FA', cursor: '#A78BFA', selectionBackground: '#3A2F6699', black: '#1B1636', brightBlack: '#5C5480', magenta: '#A78BFA', brightMagenta: '#C4B1FF', blue: '#7AA2F7', green: '#4ADE80', red: '#F87171', yellow: '#FBBF24', cyan: '#67E8F9', white: '#E6E1FA' },
      allowProposedApi: false, scrollback: 5000,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(box.current);
    fit.fit();
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`);
    ws.binaryType = 'arraybuffer';
    const send = (m: object) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
    ws.onopen = () => { setConn('open'); send({ t: 'r', c: term.cols, r: term.rows }); term.focus(); };
    ws.onmessage = (e) => term.write(new Uint8Array(e.data as ArrayBuffer));
    ws.onclose = (e) => {
      setConn('closed');
      term.write(`\r\n\x1b[38;2;167;139;250m— ulanish yopildi${e.code === 4429 ? ' (juda ko\'p terminal ochiq)' : ''} —\x1b[0m\r\n`);
    };
    const dIn = term.onData((d) => send({ t: 'i', d }));
    const dRs = term.onResize(({ cols, rows }) => send({ t: 'r', c: cols, r: rows }));
    const ro = new ResizeObserver(() => { try { fit.fit(); } catch { /* hidden */ } });
    ro.observe(box.current);
    return () => { ro.disconnect(); dIn.dispose(); dRs.dispose(); ws.close(); term.dispose(); };
  }, [gen, path]);

  const restart = () => { setConn('connecting'); setGen((g) => g + 1); };
  return (
    <>
      {toolbar?.(conn, restart)}
      <div className="term-wrap"><div ref={box} style={{ height: '100%' }} /></div>
    </>
  );
}

export function ConnChip({ conn }: { conn: Conn }) {
  return (
    <span className={`chip ${conn === 'open' ? 'chip-ok' : conn === 'connecting' ? 'chip-warn' : 'chip-mute'}`}>
      <span className="dot" style={{ background: conn === 'open' ? 'var(--ok)' : conn === 'connecting' ? 'var(--warn)' : 'var(--dim)' }} />
      {conn === 'open' ? 'Ulangan' : conn === 'connecting' ? 'Ulanmoqda…' : 'Uzilgan'}
    </span>
  );
}

export default function Terminal() {
  const admin = useSession().user.role === 'admin';
  return (
    <TerminalView path="/api/terminal" toolbar={(conn, restart) => (
      <>
        <PageHead icon={SquareTerminal} title="Terminal" sub={admin ? "Serverdagi o'z foydalanuvchingiz nomidan shell. sudo Linux parolini so'raydi."
          : "Shaxsiy muhitingiz: alohida Linux foydalanuvchi, o'z papkangiz, CPU/RAM ulushingiz ichida."}>
          <ConnChip conn={conn} />
          <button className="btn" onClick={restart}><RotateCcw size={17} />Yangi sessiya</button>
        </PageHead>
        {admin && <div className="notice notice-warn" style={{ fontSize: 14 }}>
          Ehtiyot bo'ling: tailscaled, ssh va ufw sozlamalarini o'zgartirish serverga kirish yo'lini yopishi mumkin. 30 daqiqa harakatsiz qolsa sessiya yopiladi.
        </div>}
      </>
    )} />
  );
}
