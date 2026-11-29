import { useState } from 'react';
import { Settings as SettingsIcon } from 'lucide-react';
import type { Status } from '../api';
import { useSession } from '../App';
import { useData } from '../data';
import { PageHead, Skel } from '../ui';

type Row = [string, string, string, 'ok' | 'warn' | 'mute'];

export default function Settings() {
  const s = useSession();
  const st = useData<Status>('/api/v1/status', undefined, 30000);
  const [tab, setTab] = useState('security');
  const d = st.data;
  const ts = d?.checks.find((c) => c.id === 'tailscale');

  const tabs: [string, string, Row[]][] = [
    ['profile', 'Profil', [
      ['GitHub akkaunt', `@${s.user.login} (id ${s.user.id})`, s.user.name, 'ok'],
      ['Sessiya', 'Har bir muhim amal CSRF va Origin bilan tekshiriladi', `Tugaydi: ${new Date(s.expires * 1000).toLocaleTimeString('uz-UZ', { hour12: false })}`, 'mute'],
      ['Til', "O'zbekcha", "O'zbek", 'mute'],
    ]],
    ['security', 'Xavfsizlik', [
      ['Panelga kirish', 'Faqat GitHub OAuth, ruxsat ro\'yxati GitHub ID bo\'yicha · parol saqlanmaydi', 'Faqat GitHub', 'ok'],
      ['Sessiya muddati', '2 soat harakatsizlik yoki 12 soat — qaysi biri oldin bo\'lsa', '2 / 12 soat', 'ok'],
      ['SSH', 'Faqat kalit bilan · root kira olmaydi · fail2ban', 'Himoyalangan', 'ok'],
      ['Firewall (ufw)', "Kiruvchi taqiqlangan; ruxsat: SSH, tailscale0, 41641/udp", 'Faol', 'ok'],
      ['Zaxira kirish', "Cockpit (:9090) — faqat Tailscale/lokal tarmoqda, Linux paroli bilan", 'Faqat Tailscale', 'ok'],
    ]],
    ['notify', 'Bildirishnomalar', [
      ['Telegram', 'Guardian ogohlantirishlari (server, disk, servislar)', d?.telegram ? 'Ulangan' : "Sozlanmagan", d?.telegram ? 'ok' : 'warn'],
      ['Ro\'yxatdan o\'tish so\'rovlari', s.telegram_url || '—', 'Telegram', 'mute'],
    ]],
    ['tailscale', 'Tailscale', [
      ['Holat', ts?.title || '…', ts?.severity === 'ok' ? 'Ulangan' : 'Tekshiring', ts?.severity === 'ok' ? 'ok' : 'warn'],
      ['Tailscale IP', d?.tailscale_ip || '—', 'Faqat ko\'rish', 'mute'],
      ['Qo\'riqchi', 'Har 2 daqiqada tekshiradi; 30 daqiqa uzilsa qayta yuklaydi (6 soatda ko\'pi bilan 1 marta)', 'Faol', 'ok'],
      ['Kalit muddati', 'login.tailscale.com → Machines → server → Disable key expiry', 'Tekshiring', 'warn'],
    ]],
    ['system', 'Tizim', [
      ['Server', d ? `${d.hostname} · ${d.os}` : '…', d ? `${d.score}/100` : '…', 'ok'],
      ['Guardian rejimi', 'Avtomatik tuzatish', d?.mode === 'dryrun' ? 'Faqat kuzatish' : d?.mode || '…', d?.mode === 'dryrun' ? 'warn' : 'ok'],
      ['Xavfsizlik yangilanishlari', 'unattended-upgrades', 'Avtomatik', 'ok'],
      ['Tok o\'chganda', 'BIOS: Restore on AC power loss = On', 'Qo\'lda tekshiring', 'warn'],
    ]],
  ];
  const cur = tabs.find((t) => t[0] === tab)!;

  return (
    <>
      <PageHead icon={SettingsIcon} title="Sozlamalar" sub="Hisob, xavfsizlik, bildirishnomalar va tizim" />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-start' }}>
        <nav aria-label="Sozlamalar bo'limlari" style={{ flex: '1 1 200px', maxWidth: 250, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {tabs.map(([k, l]) => <button key={k} className="nav-item" aria-current={tab === k ? 'page' : undefined} onClick={() => setTab(k)}>{l}</button>)}
        </nav>
        <section className="card card-pad" style={{ flex: '999 1 480px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <h2 style={{ fontSize: 19, paddingTop: 4, paddingBottom: 10 }}>{cur[1]}</h2>
          {tab === 'tailscale' && <div className="notice notice-warn" style={{ marginBottom: 10 }}>Tailscale — serverga yagona kirish yo'lingiz. Uzilib qolmasligi uchun bu sozlamalarni panel orqali o'zgartirib bo'lmaydi.</div>}
          {cur[2].map(([t, sub, v, tone]) => (
            <div key={t} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, padding: '14px 0', borderTop: '1px solid #1D1835' }}>
              <span className="grow" style={{ flex: '1 1 260px' }}><b style={{ display: 'block' }}>{t}</b><span className="muted" style={{ fontSize: 13 }}>{sub}</span></span>
              {d || tab === 'profile' || tab === 'security' ? <span className={`chip chip-${tone === 'ok' ? 'ok' : tone === 'warn' ? 'warn' : 'mute'}`}>{v}</span> : <Skel w={90} h={26} />}
            </div>
          ))}
        </section>
      </div>
    </>
  );
}
