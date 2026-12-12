/**
 * One WebSocket for the whole community (chat messages, reactions, typing, who is online, profile changes).
 * Opened when a community screen mounts, kept while any of them is open, reconnects with back-off.
 */
import { useEffect, useSyncExternalStore } from 'react';
import type { Card } from './types';

export type LiveEvent =
  | { t: 'online'; ids: number[] }
  | { t: 'msg'; m: import('./types').Msg; authors: Record<string, Card> }
  | { t: 'edit'; m: import('./types').Msg }
  | { t: 'del'; id: number; ch: string }
  | { t: 'react'; id: number; ch: string; reactions: import('./types').Reaction[] }
  | { t: 'typing'; ch: string; gh_id: number }
  | { t: 'levelup'; gh_id: number; level: number }
  | { t: 'user'; card: Card }
  | { t: 'feed'; item: import('./types').FeedItem; author: Card }
  | { t: 'feed_react'; id: number; reactions: import('./types').Reaction[] };

let ws: WebSocket | null = null;
let users = 0;
let retry = 800;
let timer: ReturnType<typeof setTimeout> | undefined;
const subs = new Set<(e: LiveEvent) => void>();
let online = new Set<number>();
let connected = false;
const stateSubs = new Set<() => void>();
const emitState = () => stateSubs.forEach((f) => f());

/** Everyone's card as last seen: chat authors, member list, profile popouts all share it. */
export const cards = new Map<number, Card>();
const cardSubs = new Set<() => void>();
let cardVer = 0;
export function putCards(list: Record<string, Card> | Card[]) {
  for (const c of Array.isArray(list) ? list : Object.values(list)) cards.set(c.gh_id, { ...cards.get(c.gh_id), ...c });
  cardVer++; cardSubs.forEach((f) => f());
}
export const useCardsVersion = () => useSyncExternalStore((f) => { cardSubs.add(f); return () => { cardSubs.delete(f); }; }, () => cardVer);

function open() {
  clearTimeout(timer);
  if (ws || users === 0) return;
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/social/ws`);
  ws.onopen = () => { retry = 800; connected = true; emitState(); };
  ws.onmessage = (e) => {
    let ev: LiveEvent;
    try { ev = JSON.parse(String(e.data)); } catch { return; }
    if (ev.t === 'online') { online = new Set(ev.ids); emitState(); }
    if (ev.t === 'msg') putCards(ev.authors);
    if (ev.t === 'user') putCards([ev.card]);
    if (ev.t === 'feed') putCards([ev.author]);
    subs.forEach((f) => f(ev));
  };
  ws.onclose = () => {
    ws = null; connected = false; emitState();
    if (users > 0) { clearTimeout(timer); timer = setTimeout(open, retry); retry = Math.min(retry * 2, 15000); }
  };
}

/** Keep the socket open while the calling component is mounted; `fn` gets every event. */
export function useLive(fn?: (e: LiveEvent) => void) {
  useEffect(() => {
    users++; open();
    if (fn) subs.add(fn);
    return () => {
      if (fn) subs.delete(fn);
      users--;
      // a short grace period: moving between community screens keeps the same socket
      if (users === 0) { clearTimeout(timer); timer = setTimeout(() => { if (users === 0) { ws?.close(); ws = null; } }, 1500); }
    };
  }, [fn]);
}
export function sendLive(doc: object) { if (ws?.readyState === 1) ws.send(JSON.stringify(doc)); }
export const useOnline = () => useSyncExternalStore((f) => { stateSubs.add(f); return () => { stateSubs.delete(f); }; }, () => online);
export const useConnected = () => useSyncExternalStore((f) => { stateSubs.add(f); return () => { stateSubs.delete(f); }; }, () => connected);
