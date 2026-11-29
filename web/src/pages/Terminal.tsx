import { useEffect, useRef, useState } from 'react';
import { RotateCcw, SquareTerminal } from 'lucide-react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { PageHead } from '../ui';

type Conn = 'connecting' | 'open' | 'closed';

export default function Terminal() {
  const box = useRef<HTMLDivElement>(null);
  const [conn, setConn] = useState<Conn>('connecting');
  const [gen, setGen] = useState(0);

  useEffect(() => {
    if (!box.current) return;
    const term = new XTerm({
      cursorBlink: true, fontFamily: "'JetBrains Mono Variable', 'JetBrains Mono', monospace", fontSize: 13.5, lineHeight: 1.25,
      theme: { background: '#08070F', foreground: '#E6E1FA', cursor: '#A78BFA', selectionBackground: '#3A2F6699', black: '#1B1636', brightBlack: '#5C5480', magenta: '#A78BFA', brightMagenta: '#C4B1FF', blue: '#7AA2F7', green: '#4ADE80', red: '#F87171', yellow: '#FBBF24', cyan: '#67E8F9', white: '#E6E1FA' },
      allowProposedApi: false, scrollback: 5000,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(box.current);
    fit.fit();
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/terminal`);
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
  }, [gen]);

  return (
    <>
      <PageHead icon={SquareTerminal} title="Terminal" sub="Serverdagi o'z foydalanuvchingiz nomidan shell. sudo Linux parolini so'raydi.">
        <span className={`chip ${conn === 'open' ? 'chip-ok' : conn === 'connecting' ? 'chip-warn' : 'chip-mute'}`}>
          <span className="dot" style={{ background: conn === 'open' ? 'var(--ok)' : conn === 'connecting' ? 'var(--warn)' : 'var(--dim)' }} />
          {conn === 'open' ? 'Ulangan' : conn === 'connecting' ? 'Ulanmoqda…' : 'Uzilgan'}
        </span>
        <button className="btn" onClick={() => { setConn('connecting'); setGen((g) => g + 1); }}><RotateCcw size={17} />Yangi sessiya</button>
      </PageHead>
      <div className="notice notice-warn" style={{ fontSize: 13.5 }}>
        Ehtiyot bo'ling: tailscaled, ssh va ufw sozlamalarini o'zgartirish serverga kirish yo'lini yopishi mumkin. 30 daqiqa harakatsiz qolsa sessiya yopiladi.
      </div>
      <div className="term-wrap"><div ref={box} style={{ height: '100%' }} /></div>
    </>
  );
}
