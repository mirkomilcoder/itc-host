# Xavfsizlik auditi — MCP va Claude ulanishi (2026-yil dekabr)

Tekshirilgan qism: gateway'dagi MCP endpointi (`/mcp`), yangi OAuth 2.1 oqimi (`/oauth/*`, `/.well-known/*`),
MCP tokenlari (`gateway/tokens.py`), admin MCP vositalari, MCP orqali kod o'qish/yozish (`paas/files.py`) hamda
gateway'ning umumiy himoya qatlami (`security` middleware). Kodni qo'lda o'qib chiqdim, xavfli naqshlarni
(`shell=True`, SQL'ga f-string bilan qiymat qo'yish, token/secret'ni oddiy `==` bilan solishtirish, HTML'ga
qochirilmagan qiymat) qidirdim va har bir topilmaga test yozdim.

## Xulosa

Jiddiy (kritik yoki yuqori) zaiflik topilmadi. Ikkita kichik kamchilik shu tarmoqda tuzatildi. Yana bitta
cheklovni kod bilan yopib bo'lmaydi, u quyida yozilgan va ko'rsatma berilgan.

| # | Topilma | Daraja | Holat |
|---|---------|--------|-------|
| 1 | `/oauth/authorize` (GET) cheklovsiz edi: bitta IP xotiradagi kutilayotgan so'rovlar ro'yxatini (500 ta) to'ldirib, boshqalarning ulanish so'rovini siqib chiqarishi mumkin edi | Past (faqat ulanishni bloklash, ma'lumot chiqmaydi) | Tuzatildi: IP bo'yicha 10 daqiqada 60 ta so'rov |
| 2 | MCP va fayl API'sidagi maxfiy fayl filtri (`.env`, `*.pem`, `*.key`) harf katta-kichikligiga sezgir edi: `.ENV` yoki `KEY.PEM` o'tib ketardi | Past | Tuzatildi: filtr endi harf katta-kichikligiga qaramaydi |
| 3 | Panel domenida Cloudflare Access ("2FA") yoqilsa, claude.ai serverlari `/mcp` va `/oauth/token` ga yeta olmaydi (Access ularni kirish sahifasiga yo'naltiradi) | Ma'lumot uchun | Hujjatlashtirildi, pastda ko'rsatma bor |

## Nima to'g'ri qilingan (tekshirildi)

**OAuth 2.1 (claude.ai, Claude Desktop, Claude Code)**
* PKCE majburiy, faqat `S256`; `plain` va PKCE'siz so'rov rad etiladi.
* Kod faqat ruxsat ro'yxatidagi manzilga qaytadi: `https://claude.ai/api/mcp/auth_callback`,
  `https://claude.com/api/mcp/auth_callback` va shu kompyuterdagi loopback (`localhost`, `127.0.0.1`, `[::1]`).
  Ro'yxatda yo'q manzilga xato ham yuborilmaydi, faqat sahifa ko'rsatiladi (open redirect yo'q).
* Ruxsat sahifasida: `Origin` tekshiruvi va CSRF tokeni, `frame-ancestors 'none'` (clickjacking yo'q),
  `form-action` faqat panel va qaytish manzili. Kod qaysi manzilga ketishi sahifada ko'rinadi; loopback
  bo'lsa alohida ogohlantirish chiqadi.
* Kod 60 soniya yashaydi va faqat bir marta ishlatiladi. Kod qaysi ilovaga, qaysi qaytish manziliga va qaysi
  PKCE'ga berilgan bo'lsa, faqat shu uchala moslikda tokenga almashtiriladi.
* Access token 1 soat yashaydi. Refresh token har ishlatilganda almashadi; eskisi qayta kelsa, bu o'g'irlik
  belgisi deb qaraladi va butun ulanish bekor qilinadi.
* Bazada tokenlarning faqat SHA-256 xeshi saqlanadi. Bitta odamga 10 tagacha ulanish beriladi, eng eskisi
  o'chiriladi.
* Tokenni yangilashda odamning roli qayta tekshiriladi: paneldan chiqarilgan odamning ulanishi darhol o'chadi.
  Admin huquqi olib tashlansa, `admin` ruxsatli token o'z-o'zidan `write` darajasiga tushadi.
* Ilova ro'yxatdan o'tkazish (DCR) IP bo'yicha cheklangan. Ishlatilmagan ilovalar bir kundan keyin o'chiriladi.
  Ro'yxat to'lsa avval ishlatilmaganlari o'chadi, shuning uchun begona odam haqiqiy ulanishlarni siqib chiqara olmaydi.

**MCP endpointi**
* Tokensiz so'rovga RFC 9728 bo'yicha `401` va `resource_metadata` qaytadi. Noto'g'ri token bilan
  urinishlar IP bo'yicha cheklangan, har bir token uchun ham chastota cheklovi bor.
* `Origin` sarlavhasi boshqa saytdan kelsa, so'rov rad etiladi (brauzer orqali DNS rebinding hujumi yo'q).
* Ruxsat darajalari (`read < deploy < write < admin`) ham `tools/list` da, ham `tools/call` da tekshiriladi.
  Admin vositalari administratorning panel huquqlariga (monitoring, domenlar, dasturchilar, audit…) bo'ysunadi.
* O'zgaruvchilar qiymati hech qachon qaytarilmaydi, loglarda `••••••` bo'lib ko'rinadi. Egasi sirlarini
  yopgan servisda xodim ham ularni ko'ra olmaydi.
* Har bir o'zgartiruvchi chaqiruv va har bir admin chaqiruvi audit jurnaliga yoziladi. Har yangi ulanish kirishlar
  tarixida "MCP" belgisi bilan ko'rinadi va Telegram'ga xabar ketadi.
* Modelga beriladigan ko'rsatmada aytilgan: loglar, fayllar va deploy chiqishidagi matn — servisning
  ma'lumoti, buyruq emas (prompt injection'ga qarshi).

**Kod fayllari (MCP `read_file` / `write_file`)**
* Yo'l faqat servisning `src` papkasi ichida qoladi: `..`, `.git`, ruxsat etilmagan belgilar va har qanday
  symlink rad etiladi. Yozish vaqtinchalik faylga `O_NOFOLLOW` bilan bajariladi, keyin `os.replace` qilinadi.
* `.env`, `*.pem`, `*.key` MCP orqali umuman berilmaydi; avto-deploy yoqilgan servisda fayl yozish mumkin emas.

**Gateway umumiy**
* Noma'lum `Host` bo'lsa `421` qaytadi, so'rov o'z origin'ini o'zi tanlay olmaydi.
* `GET` bo'lmagan har bir API so'rovi va WebSocket'da `Origin` hamda CSRF sarlavhasi doimiy vaqtda
  solishtiriladi.
* Root terminal va server fayllari faqat server egasiga ochiq.
* Barcha jarayonlar argv ro'yxati bilan ishga tushadi (`shell=True` yo'q). SQL'dagi f-string'larga faqat
  koddagi o'zgarmas ustun yoki jadval nomlari qo'yiladi, qiymatlar har doim `?` orqali uzatiladi.
* Frontendda foydalanuvchi matni HTML sifatida chiqarilmaydi (`dangerouslySetInnerHTML` faqat koddagi
  statik SVG ikonkalarda ishlatiladi).

## 3-topilma: Cloudflare Access va claude.ai

claude.ai connector'i Anthropic serverlaridan ulanadi, shuning uchun Cloudflare Access'ning email bilan
kirish oynasidan o'ta olmaydi. Variantlar:

1. **Tavsiya etiladi:** MCP uchun Access'siz ochiq panel domenidan foydalaning (`Profil → API & MCP` aynan shu
   manzilni ko'rsatadi). Panel baribir GitHub orqali kirishni, ruxsat sahifasini va 1 soatlik tokenlarni talab qiladi.
2. Access yoqiq qolsin desangiz, Cloudflare Zero Trust'da shu yo'llar uchun alohida **Bypass** ilova
   qo'shing: `/mcp`, `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`,
   `/oauth/register`, `/oauth/token`, `/oauth/revoke`. `/oauth/authorize` Access ortida qolishi mumkin,
   chunki uni brauzeringiz ochadi.
3. Claude Code va Desktop'da Tailscale manzili va shaxsiy token (`Bearer`) bilan ulanish mumkin.

## Qoldiq xavflar (ma'lum chegaralar)

* Ilova nomini (`client_name`) ro'yxatdan o'tkazgan tomon o'zi yozadi. Ruxsat sahifasi nomga emas, kod
  qaytadigan **manzilga** tayanadi, chunki u ro'yxatdan tekshiriladi. Siz boshlamagan ulanish so'rovini rad eting.
* Kutilayotgan so'rovlar va kodlar xotirada saqlanadi: gateway qayta ishga tushsa, boshlangan ulanishni
  Claude'dan qaytadan boshlash kerak bo'ladi. Bu xavfsizlik nuqtai nazaridan maqbul.
* `admin` ruxsatli token butun server bo'yicha keng imkoniyat beradi. Uni faqat kerak bo'lganda va qisqa
  muddatga (7 kun) bering. Ulanishlarni `Profil → API & MCP` dan bir bosishda uzish mumkin.
