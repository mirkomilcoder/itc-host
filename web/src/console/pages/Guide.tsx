import { Ic } from '../kit';

const SECTIONS = [
  {
    icon: 'rocket',
    title: '1. Loyiha yaratish',
    body: <> <b>Yangi loyiha</b> orqali GitHub repository manzili va branchni kiriting. ITC-HOST Django, FastAPI, Flask, Node.js, bot, statik sayt yoki o‘zingizning <span className="mono">Dockerfile</span> faylingizni aniqlaydi. Monorepo bo‘lsa, kerakli papkani ko‘rsating. Private repository uchun SSH manzil va Deploy key ishlatiladi.</>,
  },
  {
    icon: 'git-branch',
    title: '2. Deploy va avto-deploy',
    body: <>GitHub’ga yangi commit yuborilganda avto-deploy yoqilgan servis yangilanadi. Jarayon: kodni olish → build → ishga tushirish → health-check. Yangi versiya tekshiruvdan o‘tmasa, oldingi ishlayotgan versiya saqlanadi.</>,
  },
  {
    icon: 'pause',
    title: '3. To‘xtatish va qaytarish',
    body: <>Ketayotgan deployni bekor qilishingiz mumkin. Tayyor deploylardan avvalgi versiyani tanlab rollback qiling. Deploy bekor qilinishi ishlab turgan versiyani o‘z-o‘zidan o‘zgartirmaydi.</>,
  },
  {
    icon: 'key',
    title: '4. O‘zgaruvchilar',
    body: <>Servis ichidagi <b>O‘zgaruvchilar</b> bo‘limida environment qiymatlarini kiriting. Ilova <span className="mono">PORT</span> o‘zgaruvchisidagi portni va <span className="mono">0.0.0.0</span> manzilini tinglashi kerak. Muhim o‘zgaruvchilarni Git repository’ga joylamang.</>,
  },
  {
    icon: 'terminal',
    title: '5. Terminal va itc',
    body: <>Chap menyudagi Terminal — shaxsiy Linux muhitingiz. Unda <span className="mono">itc deploy</span>, <span className="mono">itc cancel</span> va <span className="mono">itc logs</span> buyruqlaridan foydalaning. Servis ichidagi Shell esa konteynerda ishlaydi; masalan, Django migratsiyasi uchun <span className="mono">python manage.py migrate</span>.</>,
  },
  {
    icon: 'cpu',
    title: '6. Resurslar va doimiy disk',
    body: <>Har bir servis uchun mavjud limit doirasida RAM va CPU ajratiladi. Deploydan keyin ham saqlanishi kerak bo‘lgan fayllar uchun servis sozlamalarida doimiy disk ulang, masalan <span className="mono">/data</span>.</>,
  },
  {
    icon: 'send',
    title: '7. Telegram bildirishnomalari',
    body: <>Sozlamalardan Telegram’ni ulang. Deploy muvaffaqiyatli tugaganda, xato berganda yoki servis to‘xtaganda bildirishnoma olishni sozlashingiz mumkin.</>,
  },
];

export default function Guide() {
  return (
    <div className="dwrap">
      <div className="row w" style={{ gap: 14, alignItems: 'flex-end' }}>
        <div style={{ flex: 1 }}>
          <h1>Qo‘llanma</h1>
          <p className="mut" style={{ marginTop: 7, fontSize: 15 }}>ITC-HOST’da loyiha yaratish, deploy qilish va boshqarish.</p>
        </div>
        <a className="btn" href="https://github.com/mirkomilcoder/itc-host/blob/main/docs/QOLLANMA.md" target="_blank" rel="noopener noreferrer">
          <Ic n="book" s={15} /> To‘liq qo‘llanma
        </a>
      </div>

      <div className="grid g3" style={{ marginTop: 22 }}>
        {SECTIONS.map((item) => (
          <section key={item.title} className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="row" style={{ gap: 11, alignItems: 'center' }}>
              <span className="stat-icon" style={{ width: 42, height: 42, flex: '0 0 42px' }}><Ic n={item.icon} s={21} /></span>
              <b style={{ fontSize: 16 }}>{item.title}</b>
            </div>
            <div className="muted" style={{ lineHeight: 1.65 }}>{item.body}</div>
          </section>
        ))}
      </div>

      <section className="card card-pad" style={{ marginTop: 20 }}>
        <div className="row" style={{ gap: 10, alignItems: 'center', marginBottom: 12 }}>
          <Ic n="alert-circle" s={19} />
          <h2 style={{ fontSize: 18, margin: 0 }}>Tez-tez uchraydigan xatolar</h2>
        </div>
        <ul className="checks">
          <li><b>Ilova ishga tushmadi:</b> ilova <span className="mono">PORT</span> portini va <span className="mono">0.0.0.0</span> manzilini tinglayotganini tekshiring.</li>
          <li><b>Build xatosi:</b> Deploylar bo‘limidagi loglarni ko‘ring; yetishmayotgan paket yoki noto‘g‘ri runtime versiyasini tekshiring.</li>
          <li><b>Xotira tugadi (OOM):</b> servis loglarini ko‘rib, resurs limitlarini tekshiring.</li>
          <li><b>Repository topilmadi:</b> GitHub manzilini tekshiring. Private repository uchun deploy key GitHub’da qo‘shilgan bo‘lishi kerak.</li>
          <li><b>Polling bot health-check’dan o‘tmadi:</b> bot uchun “Sayt sifatida ochish” sozlamasini o‘chiring.</li>
        </ul>
        <p className="hint" style={{ margin: '14px 0 0' }}>
          Batafsil hujjatlar: <a href="https://github.com/mirkomilcoder/itc-host/blob/main/docs/QOLLANMA.md" target="_blank" rel="noopener noreferrer">docs/QOLLANMA.md</a>
        </p>
      </section>
    </div>
  );
}
