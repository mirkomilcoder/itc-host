import { Send } from 'lucide-react';
import { Logo } from './ui';

/** Telegram Mini App: the panel opened from the bot. Telegram puts its signed launch data in the
 *  URL fragment (#tgWebAppData=…); the gateway checks the signature and signs in the linked account. */

type Proxy = { postEvent?: (type: string, data: string) => void };
const tgEvent = (type: string, data: object = {}) => {
  try { (window as unknown as { TelegramWebviewProxy?: Proxy }).TelegramWebviewProxy?.postEvent?.(type, JSON.stringify(data)); } catch { /* not in Telegram */ }
};

export const inMiniApp = () => location.pathname === '/tg';

/** Inside Telegram: open full height and paint Telegram's header and background in the panel's colours. */
export function miniAppInit(): void {
  let tg = inMiniApp();
  try { tg = tg || sessionStorage.getItem('itc_miniapp') === '1'; if (tg) sessionStorage.setItem('itc_miniapp', '1'); } catch { /* private mode */ }
  if (!tg) return;
  document.documentElement.classList.add('tg');
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#0A0A0D';
  tgEvent('web_app_ready');
  tgEvent('web_app_expand');
  tgEvent('web_app_set_header_color', { color: bg });
  tgEvent('web_app_set_background_color', { color: bg });
  tgEvent('web_app_set_bottom_bar_color', { color: bg });
}

/** Sign in from the launch data; resolves to an error code, or null when signed in (or nothing to do). */
export async function miniAppSignIn(): Promise<string | null> {
  const data = new URLSearchParams(location.hash.slice(1)).get('tgWebAppData');
  if (!data) { history.replaceState(null, '', '/'); return null; } // opened outside Telegram: the normal login
  // the fragment holds the signed data: drop it from the address bar right away
  history.replaceState(null, '', '/tg');
  try {
    const r = await fetch('/auth/telegram/webapp', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ init_data: data }),
    });
    if (r.ok) { history.replaceState(null, '', '/'); return null; }
    const body = await r.json().catch(() => ({}));
    return String(body.error || 'tg_bad');
  } catch {
    return 'network';
  }
}

const TEXT: Record<string, [string, string]> = {
  tg_not_linked: ["Telegram hali ulanmagan", "Bu Telegram akkaunti panelga ulanmagan. Brauzerda panelga GitHub bilan kiring → Profil → «Telegramni ulash». Keyin Mini App'ni qayta oching."],
  tg_expired: ['Sessiya eskirgan', "Mini App'ni yoping va bot menyusidagi «Panel» tugmasi orqali qayta oching."],
  tg_used: ['Sessiya eskirgan', "Mini App'ni yoping va bot menyusidagi «Panel» tugmasi orqali qayta oching."],
  tg_wrong_portal: ['Boshqa panel', "Akkauntingiz boshqa domendagi panelda ishlaydi — uni brauzerda oching."],
  rate: ["Juda ko'p urinish", "Bir daqiqadan keyin qayta urinib ko'ring."],
  network: ["Aloqa yo'q", "Server bilan bog'lanib bo'lmadi. Internetni tekshirib, qayta oching."],
};

export function MiniAppError({ code }: { code: string }) {
  const [title, text] = TEXT[code] || ['Kirib bo\'lmadi', "Telegram ma'lumoti tasdiqlanmadi. Mini App'ni bot orqali qayta oching."];
  return (
    <div className="tg-err">
      <div className="tg-err-card">
        <Logo />
        <span className="tg-err-ico"><Send size={26} /></span>
        <h1>{title}</h1>
        <p>{text}</p>
        <button className="btn" onClick={() => tgEvent('web_app_close')}>Yopish</button>
      </div>
    </div>
  );
}
