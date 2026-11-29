import { useEffect, useState } from 'react';

/**
 * Live "who is online": every open panel tab holds one WebSocket; the gateway
 * pushes the list to admins the moment someone opens or closes the panel.
 */
export interface PresenceState { online: Set<number>; seen: Record<string, number>; live: boolean }

let state: PresenceState = { online: new Set(), seen: {}, live: false };
const listeners = new Set<(s: PresenceState) => void>();
const emit = (s: PresenceState) => { state = s; listeners.forEach((l) => l(s)); };

let ws: WebSocket | null = null;
let retry = 1000;
let stopped = false;

export function startPresence() {
  stopped = false;
  if (ws) return;
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/presence`);
  ws.onopen = () => { retry = 1000; emit({ ...state, live: true }); };
  ws.onmessage = (e) => {
    try {
      const m = JSON.parse(String(e.data));
      if (m.t === 'presence') emit({ online: new Set<number>(m.online), seen: m.seen || {}, live: true });
    } catch { /* ignore */ }
  };
  ws.onclose = () => {
    ws = null;
    emit({ ...state, live: false });
    if (!stopped) { setTimeout(startPresence, retry); retry = Math.min(retry * 2, 15000); }
  };
}

export function stopPresence() { stopped = true; ws?.close(); ws = null; }

export function usePresence(): PresenceState {
  const [s, set] = useState(state);
  useEffect(() => { listeners.add(set); set(state); return () => { listeners.delete(set); }; }, []);
  return s;
}
