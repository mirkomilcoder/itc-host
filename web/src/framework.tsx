import type { ReactNode } from 'react';

/** A service's framework as a small coloured mark (like Render/Railway show next to a service name). */
const MARKS: Record<string, [string, ReactNode]> = {
  node: ['Node.js', (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.8 21 7v10l-9 5.2L3 17V7z" fill="#539E43" /><path d="M12 6.2v11.6M8.4 9.6c0 2.6 7.2 1.4 7.2 4.3 0 2.4-5.9 2.5-7.2.5M15.4 9.3c-.9-1.6-6.3-1.7-7 .3" fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" /></svg>
  )],
  django: ['Django', (
    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="1" y="1" width="22" height="22" rx="5" fill="#0C4B33" /><path d="M10.6 5v12.4c-.9.2-1.6.2-2.3.2-2.4 0-3.6-1.1-3.6-3.2 0-2 1.3-3.3 3.4-3.3.4 0 .8 0 1.2.1V5zm-1.3 7.3c-.3-.1-.5-.1-.8-.1-1 0-1.7.6-1.7 1.9 0 1.2.6 1.8 1.7 1.8l.8-.1zM15.7 9.1v6.4c0 2.2-.2 3.2-.7 4.1-.4.8-1 1.3-2.2 1.9l-1.6-.8c1.2-.6 1.7-1 2.1-1.7.3-.8.5-1.6.5-3.8V9.1zM15.7 5v1.7h-2V5z" fill="#fff" /></svg>
  )],
  fastapi: ['FastAPI', (
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#009688" /><path d="M12.9 4.5 7.2 13.2h4.3l-1 6.3 6.3-9.3h-4.4z" fill="#fff" /></svg>
  )],
  flask: ['Flask', (
    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="1" y="1" width="22" height="22" rx="5" fill="#F2F2F5" /><path d="M9.5 4.5h5M10.3 4.5v5.2L6 17.6c-.6 1.1.2 2.4 1.4 2.4h9.2c1.2 0 2-1.3 1.4-2.4l-4.3-7.9V4.5" fill="none" stroke="#121217" strokeWidth="1.6" strokeLinejoin="round" /><path d="M8.2 15h7.6l1.4 2.7c.3.5-.1 1.1-.7 1.1H7.5c-.6 0-1-.6-.7-1.1z" fill="#121217" /></svg>
  )],
  static: ['Statik sayt', (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 2h17l-1.6 17.6L12 22l-6.9-2.4z" fill="#E44D26" /><path d="M12 3.6v16.7l5.6-1.6L19 3.6z" fill="#F16529" /><path d="M8 7h8l-.2 2.2H10.4l.2 2.2h5l-.4 4.6L12 17.1 8.9 16l-.2-2.4h2.1l.1 1.1 1.1.3 1.2-.3.1-1.7H8.6z" fill="#fff" /></svg>
  )],
  bot: ['Bot', (
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#29A9EB" /><path d="m5.4 11.7 11.7-4.5c.6-.2 1 .1.8.9l-2 9.4c-.1.7-.6.8-1.1.5l-3-2.2-1.5 1.4c-.2.2-.3.3-.6.3l.2-3.1 5.6-5c.2-.2 0-.3-.4-.1l-6.9 4.3-3-.9c-.6-.2-.6-.7.2-1z" fill="#fff" /></svg>
  )],
  dockerfile: ['Dockerfile', (
    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="1" y="1" width="22" height="22" rx="5" fill="#1D63ED" /><path d="M4.5 12.3h13.6c.6-1 1.6-1.3 2.4-1.1-.2.9-.8 1.6-1.6 1.9-1.1 3.4-4 5.4-8 5.4-3.6 0-5.8-2.2-6.4-6.2z" fill="#fff" /><path d="M6.3 9.8h2v2h-2zM8.8 9.8h2v2h-2zM11.3 9.8h2v2h-2zM13.8 9.8h2v2h-2zM8.8 7.3h2v2h-2zM11.3 7.3h2v2h-2zM11.3 4.8h2v2h-2z" fill="#fff" /></svg>
  )],
};

export const frameworkName = (t?: string | null) => (t && MARKS[t] ? MARKS[t][0] : null);

/** The framework's mark, or the fallback (a generic icon) when the type isn't known yet. */
export function FrameworkLogo({ type, size = 20, fallback }: { type?: string | null; size?: number; fallback: ReactNode }) {
  const m = type ? MARKS[type] : undefined;
  if (!m) return <>{fallback}</>;
  return <span className="fw-logo" title={m[0]} style={{ width: size, height: size }}>{m[1]}</span>;
}
