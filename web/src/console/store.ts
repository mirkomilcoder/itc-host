/** Console state that lives outside React: look & feel prefs, toasts, menus, modals. */
import { useSyncExternalStore } from 'react';
import { get, post } from '../api';

export type UiKind = 'default' | 'term' | 'dock' | 'focus' | 'orbit';
export type Lang = 'en' | 'uz' | 'ru';
export interface Prefs { theme: 'dark' | 'light'; ui: UiKind; density: 'comfortable' | 'compact'; lang: Lang }

const KEY = 'itc-host-console';
const DEFAULTS: Prefs = { theme: 'dark', ui: 'default', density: 'comfortable', lang: 'en' };
const OK: { [K in keyof Prefs]: readonly string[] } = {
  theme: ['dark', 'light'], ui: ['default', 'term', 'dock', 'focus', 'orbit'], density: ['comfortable', 'compact'], lang: ['en', 'uz', 'ru'],
};

function tiny<T>(init: T) {
  let v = init;
  const subs = new Set<() => void>();
  return {
    get: () => v,
    set(n: T) { v = n; subs.forEach((f) => f()); },
    sub(f: () => void) { subs.add(f); return () => { subs.delete(f); }; },
  };
}

function readLocal(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null') as Partial<Prefs> | null;
    const out = { ...DEFAULTS };
    if (raw) for (const k of Object.keys(OK) as (keyof Prefs)[]) if (OK[k].includes(raw[k] as string)) (out as Record<string, string>)[k] = raw[k] as string;
    return out;
  } catch { return { ...DEFAULTS }; }
}

const prefsStore = tiny<Prefs>(readLocal());
/** Bumped when the *page* changes (not when a preference does) so entrance animations replay only on navigation. */
export const getPrefs = () => prefsStore.get();
export const usePrefs = () => useSyncExternalStore(prefsStore.sub, prefsStore.get);

let pushTimer: ReturnType<typeof setTimeout> | undefined;
let serverReady = false;

/** Change prefs: instant on screen, cached locally, saved to the server a moment later (rolled back never: prefs are harmless). */
export function setPrefs(patch: Partial<Prefs>, opts: { quiet?: boolean } = {}) {
  const next = { ...prefsStore.get(), ...patch };
  const same = (Object.keys(next) as (keyof Prefs)[]).every((k) => next[k] === prefsStore.get()[k]);
  if (same) return;
  if (!opts.quiet && (patch.ui || patch.theme)) {
    // colours of the main surfaces ease for ~350 ms while the look changes (CSS: .uiswap)
    document.querySelector('.cx')?.classList.add('uiswap');
    setTimeout(() => document.querySelector('.cx')?.classList.remove('uiswap'), 700);
  }
  prefsStore.set(next);
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
  if (!serverReady) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { post('/api/me/prefs', patch).catch(() => undefined); }, 400);
}

/** After sign-in: the server copy wins (it follows the person between browsers). */
export async function syncPrefsFromServer() {
  try {
    const { prefs } = await get<{ prefs: Prefs }>('/api/me/prefs');
    const local = prefsStore.get();
    const same = (Object.keys(prefs) as (keyof Prefs)[]).every((k) => prefs[k] === local[k]);
    if (!same) { prefsStore.set({ ...local, ...prefs }); try { localStorage.setItem(KEY, JSON.stringify({ ...local, ...prefs })); } catch { /* */ } }
  } catch { /* offline: keep the local copy */ }
  serverReady = true;
}

// ---------- toasts ----------
export interface ToastItem { id: number; msg: string; kind: 'ok' | 'err' | 'warn' | 'info'; action?: { l: string; fn: () => void } }
const toasts = tiny<ToastItem[]>([]);
let tid = 0;
export const useToasts = () => useSyncExternalStore(toasts.sub, toasts.get);
export function dismissToast(id: number) { toasts.set(toasts.get().filter((t) => t.id !== id)); }
/** Same verb as the action: "Deploy" -> "Deployed". */
export function toast(msg: string, kind: ToastItem['kind'] = 'info', action?: ToastItem['action']) {
  const id = ++tid;
  toasts.set([...toasts.get().slice(-3), { id, msg, kind, action }]);
  setTimeout(() => dismissToast(id), action ? 7000 : 4200);
}

// ---------- menus ----------
export type MenuItem = '-' | { h: string } | { l: string; i?: string; fn?: () => void; danger?: boolean; dis?: boolean; on?: boolean; k?: string };
export interface MenuState { items: MenuItem[]; x: number; y: number; right?: boolean; anchor?: DOMRect }
const menu = tiny<MenuState | null>(null);
export const useMenu = () => useSyncExternalStore(menu.sub, menu.get);
export const closeMenu = () => menu.set(null);
export function showMenu(at: Element | { x: number; y: number }, items: MenuItem[], opt: { right?: boolean } = {}) {
  if (at instanceof Element) { const r = at.getBoundingClientRect(); menu.set({ items, x: r.left, y: r.bottom + 6, right: opt.right, anchor: r }); } else menu.set({ items, x: at.x, y: at.y });
}

// ---------- modals (stack) + confirm ----------
import type { ReactNode } from 'react';
export interface ConfirmSpec { body: string; ok: string; danger?: boolean; type?: string; done: (v: boolean) => void }
export interface ModalState { id: number; title: string; cls?: string; render?: (close: () => void) => ReactNode; foot?: (close: () => void) => ReactNode; onClose?: () => void; confirm?: ConfirmSpec }
const modals = tiny<ModalState[]>([]);
export const useModals = () => useSyncExternalStore(modals.sub, modals.get);
let mid = 0;
export function openModal(m: Omit<ModalState, 'id'>) { const id = ++mid; modals.set([...modals.get(), { ...m, id }]); return id; }
export function closeModal(id?: number) {
  const list = modals.get();
  const m = id == null ? list[list.length - 1] : list.find((x) => x.id === id);
  if (!m) return;
  modals.set(list.filter((x) => x !== m));
  m.onClose?.();
}
/** A yes/no question. `type` asks the person to type a word first (production changes, deletes). */
export function confirmBox(o: { title: string; body: string; ok?: string; danger?: boolean; type?: string }): Promise<boolean> {
  return new Promise((res) => {
    let settled = false;
    const done = (v: boolean) => { if (settled) return; settled = true; res(v); };
    openModal({ title: o.title, onClose: () => done(false), confirm: { body: o.body, ok: o.ok || 'Confirm', danger: o.danger, type: o.type, done } });
  });
}
