import type { Status } from '../../api';
import { useData } from '../../data';
import { useSession } from '../../session';
import { Card, Head, Pill, type Tone } from './ui';

type Row = [string, string, string, Tone];
export default function System() {
  const s = useSession();
  const st = useData<Status>('/api/v1/status', undefined, 30000);
  const d = st.data;
  const ts = d?.checks.find((c) => c.id === 'tailscale');
  const groups: [string, string, Row[]][] = [
    ['Kirish va sessiyalar', 'lock', [
      ['Panelga kirish', "Faqat GitHub OAuth, ruxsat ro'yxati GitHub ID bo'yicha · parol saqlanmaydi", 'Faqat GitHub', 'ok'],
      ['Sessiya muddati', "2 soat harakatsizlik yoki 12 soat — qaysi biri oldin bo'lsa", '2 / 12 soat', 'ok'],
      ['Server terminali', "Har ochilganda Linux paroli · 15 daqiqada 5 urinish", 'Parol bilan', 'ok'],
      ['SSH', 'Faqat kalit bilan · root kira olmaydi · fail2ban', 'Himoyalangan', 'ok'],
      ['Firewall (ufw)', 'Kiruvchi taqiqlangan; ruxsat: SSH, tailscale0, 41641/udp', 'Faol', 'ok'],
      ['Zaxira kirish', 'Cockpit (:9090) — faqat Tailscale/lokal tarmoqda', 'Faqat Tailscale', 'ok'],
    ]],
    ['Tailscale', 'net', [
      ['Holat', ts?.title || '…', ts?.severity === 'ok' ? 'Ulangan' : 'Tekshiring', ts?.severity === 'ok' ? 'ok' : 'warn'],
      ['Tailscale IP', d?.tailscale_ip || '—', "Faqat ko'rish", ''],
      ["Qo'riqchi", "Har 2 daqiqada tekshiradi; uzilsa tiklaydi (6 soatda ko'pi bilan 1 qayta yuklash)", 'Faol', 'ok'],
      ['Kalit muddati', 'login.tailscale.com → Machines → server → Disable key expiry', 'Tekshiring', 'warn'],
    ]],
    ['Tizim', 'server', [
      ['Server', d ? `${d.hostname} · ${d.os}` : '…', d ? `${d.score}/100` : '…', d ? (d.score >= 85 ? 'ok' : 'warn') : ''],
      ['Guardian rejimi', 'Avtomatik tuzatish', d?.mode === 'dryrun' ? 'Faqat kuzatish' : d?.mode || '…', d?.mode === 'dryrun' ? 'warn' : 'ok'],
      ['Telegram (guardian)', 'Server, disk va servis ogohlantirishlari', d?.telegram ? 'Ulangan' : 'Sozlanmagan', d?.telegram ? 'ok' : 'warn'],
      ['Xavfsizlik yangilanishlari', 'unattended-upgrades', 'Avtomatik', 'ok'],
      ["Tok o'chganda", 'BIOS: Restore on AC power loss = On', "Qo'lda tekshiring", 'warn'],
      ["Ro'yxatdan o'tish so'rovlari", s.telegram_url || '—', 'Telegram', ''],
    ]],
  ];
  return (
    <div className="wrap">
      <Head title="Tizim" sub="Xavfsizlik, Tailscale va server sozlamalari holati." />
      <div className="notice warn">Tailscale — serverga yagona kirish yo'lingiz. Uzilib qolmasligi uchun uning sozlamalarini panel orqali o'zgartirib bo'lmaydi.</div>
      {groups.map(([t, i, rows]) => <div key={t} style={{ marginBottom: 14 }}><Card title={t} i={i}>{rows.map(([k, sub, v, tone]) => <div key={k} className="arow"><span className="m"><b>{k}</b><small style={{ whiteSpace: 'normal' }}>{sub}</small></span><Pill tone={tone}>{v}</Pill></div>)}</Card></div>)}
    </div>
  );
}
