# O‘zgarishlar tarixi

## Keyingi versiya

- **Claude Connectors Directory'ga tayyorgarlik**: MCP'dagi o'zgartiruvchi tool'lar `destructiveHint: true` bilan belgilandi; `list_services` va `service_status` endi servis holatini (`up`/`down`/`stopped`) to'g'ri qaytaradi (avval `null` edi); MCP va fayl ko'rinishida SSH kalitlari, `.npmrc`, `credentials.json` kabi maxfiy fayllar ham yopildi; OAuth sahifalari ikki tilda; hisobi yo'q odam Claude'dan ulanmoqchi bo'lsa tushunarli xabar oladi. MIT litsenziya, [PRIVACY.md](PRIVACY.md) va [docs/MCP.md](docs/MCP.md) qo'shildi.
- **Ilovalar HTTPS ekanini biladi**: ITC-HOST routeri (Caddy) endi Cloudflare Tunnel yuborgan `X-Forwarded-Proto` va `X-Forwarded-For` sarlavhalariga ishonadi. Ilova `https` va tashrif buyuruvchining haqiqiy IP manzilini ko‘radi. Avval u `http` ko‘rardi, shuning uchun `SECURE_SSL_REDIRECT` yoqilgan Django saytlari cheksiz qayta yo‘naltirishga tushardi. Router keyingi deploydan yangilanadi.
- **Django xatolari loglarda ko‘rinadi**: `DEBUG=False` bo‘lganda Django 500 xatoning sababini hech qayerga yozmasdi, «Loglar»da faqat `500` turardi. Endi ITC-HOST yig‘adigan Django obrazida xatoning to‘liq tafsiloti (traceback) `[django] ERROR …` ko‘rinishida servis loglariga chiqadi. Loyiha o‘zi konsolga log yozsa, xato ikki marta yozilmaydi; loyihadagi `gunicorn.conf.py` ham ishlashda davom etadi. O‘zgarish keyingi deploydan kuchga kiradi.
- **Claude'ga bir bosishda ulanish (MCP OAuth)**: Claude'da Add custom connector → `https://<domen>/mcp` → Connect → panel login → «Ruxsat berish». Token nusxalash shart emas. Client ID Metadata Document va dynamic client registration qo'llanadi, kirish tokeni 1 soat, yangilash tokeni 30 kun (har safar almashadi). Ulanishlar Profil → API & MCP'da ko'rinadi va uziladi. Eski `itc_mcp_` tokenlar ham ishlayveradi.
- **Metrika** («Odamlar» o‘rniga): loyihani tanlaysiz va Cloudflare kabi ko‘rasiz: so‘rovlar, tashriflar, uzatilgan ma’lumot, kesh ulushi, 5xx xatolar (oldingi davrga nisbatan), vaqt bo‘yicha grafik (status kodi va kesh holati bo‘yicha guruhlash), top sahifalar, davlatlar, manbalar, brauzer va qurilmalar. Faqat loyihaning o‘z manzillari hisoblanadi. Cloudflare tokeniga **Zone · Analytics · Read** ruxsati kerak.
- **Google Search’ga chiqarish**: har loyiha uchun oddiy tilda 3 qadam. Search Console bergan HTML fayl nomini qo‘ysangiz, server uni saytda o‘zi ko‘rsatadi (fayl yuklash shart emas). Sayt Google’ga tayyorligini tekshirish (sarlavha, tavsif, robots.txt, sitemap.xml va boshqalar), robots/sitemap namunalari. Google paroli hech qachon so‘ralmaydi.
- **«Qila olmayapman, admin qilsin»**: dasturchi bosadi, super adminlarga Telegram bot orqali xabar boradi; so‘rovlar admin paneldagi «So‘rovlar» bo‘limida (soatiga 5 tadan ko‘p emas).

- **O‘z domeningiz**: loyiha egasi servisning «Domenlar» bo‘limida www.mijoz.uz kabi domenni ulaydi. Bitta CNAME yozuvi yetarli, SSL avtomatik (Cloudflare for SaaS). Server egasi Cloudflare’da Custom Hostnames’ni bir marta yoqadi.
- **Chat soddalashdi**: bitta umumiy chat va ikki kishilik shaxsiy xabarlar. «Yordam» va «Loyihalar» kanallari, «Kashf etish» sahifasi, top reyting va jonli lenta olib tashlandi; eski xabarlar bazada qoladi.
- **Reaksiyalar o‘rniga yulduzcha** (GitHub kabi), Premium darajasi olib tashlandi: bezaklar endi faqat o‘z darajasiga qarab ochiladi.
- **O‘z domeni: Fallback Origin o‘zi sozlanadi**: birinchi domen ulanganda panel avval `cname.<loyihalar domeni>` yozuvini yaratadi, keyin uni Cloudflare’da Fallback Origin qiladi; Cloudflare’da bu maydonni qo‘lda to‘ldirish shart emas. U tayyor bo‘lguncha «Domenlar» bo‘limi buni ko‘rsatadi.
- **75 ta o‘z domenida ogohlantirish**: serverda o‘z domenlari 75 taga yetganda egasi va super adminlarga Telegram bot orqali bir marta xabar boradi (75 dan kamayib, yana yetsa yana). 100 tadan ortig‘i ulanmaydi (Cloudflare’ning bepul chegarasi).
- **Qidiruv paneli (Ctrl K)**: loyiha, servis, baza, loglar, o‘zgaruvchilar, sozlamalar va til almashtirish bitta joydan; o‘zbekcha so‘z bilan ham topadi, oxirgi tanlovlar yuqorida turadi.
- **Interfeys o‘zbekchada**: til standart holda o‘zbekcha; menyular, tasdiqlash oynalari, xabarlar, sozlamalar va yangi loyiha oynasi uch tilga tarjima qilindi.
- **Yangi funksiyalar**: ochiq repozitoriyni havola orqali deploy qilish, «Boshlash» ro‘yxati (GitHub, birinchi deploy, domen, Telegram), cron uchun tayyor jadvallar va jadvalni oddiy so‘z bilan tushuntirish, bildirishnomalardan «Barcha faollik»ga o‘tish, menyuda «Qo‘llanma».
- **Tuzatildi**: bildirishnoma paneli tashqariga bosilganda yopilmasdi; baza parollari har chizishda qayta so‘ralib, faollik jurnalini to‘ldirardi; loyihaning «Sozlamalar» havolasi har doim kanvasni ochardi; boshqa loyihaga o‘tilganda eski loyiha holati qolardi; «Disklar» bo‘sh holati ko‘rinmasdi; loglar servis nomi bo‘yicha katta-kichik harfni farqlab qidirardi; qurilmalar ro‘yxatida xom user-agent o‘rniga «Chrome · Windows» kabi nom.

## v4.0.0

Profil, global chat, darajalar va Discord kabi bezaklar; public va secret loyihalar; tezroq qayta deploy va uxlab qolgan bazani uyg‘otish. To‘liq ro‘yxat: [docs/releases/v4.0.0.md](docs/releases/v4.0.0.md).

Oldingi versiyalar GitHub’dagi Releases sahifasida.
