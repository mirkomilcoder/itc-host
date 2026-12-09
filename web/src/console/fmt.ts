import { getPrefs } from './store';

const U: Record<string, [string, string, string, string]> = {
  en: ['just now', '{n}m ago', '{n}h ago', '{n}d ago'],
  uz: ['hozirgina', '{n} daqiqa oldin', '{n} soat oldin', '{n} kun oldin'],
  ru: ['только что', '{n} мин назад', '{n} ч назад', '{n} дн назад'],
};
/** Relative time from a unix timestamp in SECONDS (what the gateway uses). */
export function ago(ts: number | null | undefined): string {
  if (!ts) return '—';
  const u = U[getPrefs().lang];
  const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  if (s < 45) return u[0];
  if (s < 3600) return u[1].replace('{n}', String(Math.round(s / 60)));
  if (s < 86400) return u[2].replace('{n}', String(Math.round(s / 3600)));
  if (s < 86400 * 30) return u[3].replace('{n}', String(Math.round(s / 86400)));
  return new Date(ts * 1000).toLocaleDateString(getPrefs().lang === 'en' ? 'en-GB' : getPrefs().lang, { day: 'numeric', month: 'short' });
}
export const greeting = () => { const h = new Date().getHours(); return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };
export const fmtMb = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`);
