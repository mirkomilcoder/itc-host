import { useSyncExternalStore } from 'react';

/** A 10-line observable: state outside React that several components share. */
export function tiny<T>(init: T) {
  let v = init;
  const subs = new Set<() => void>();
  const api = {
    get: () => v,
    set(n: T) { if (n === v) return; v = n; subs.forEach((f) => f()); },
    sub(f: () => void) { subs.add(f); return () => { subs.delete(f); }; },
    use: () => useSyncExternalStore(api.sub, api.get),
  };
  return api;
}
