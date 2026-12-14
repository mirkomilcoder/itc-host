# O‘zgarishlar tarixi

## Keyingi versiya

- **Django xatolari loglarda ko‘rinadi**: `DEBUG=False` bo‘lganda Django 500 xatoning sababini hech qayerga yozmasdi, «Loglar»da faqat `500` turardi. Endi ITC-HOST yig‘adigan Django obrazida xatoning to‘liq tafsiloti (traceback) `[django] ERROR …` ko‘rinishida servis loglariga chiqadi. Loyiha o‘zi konsolga log yozsa, xato ikki marta yozilmaydi; loyihadagi `gunicorn.conf.py` ham ishlashda davom etadi. O‘zgarish keyingi deploydan kuchga kiradi.
- **Claude'ga bir bosishda ulanish (MCP + OAuth 2.1)**: claude.ai, Claude Desktop va Claude Code panelga token nusxalamasdan ulanadi. Buning uchun Settings → Connectors → Add custom connector oynasiga `https://<panel>/mcp` manzilini yozasiz, keyin panelning ruxsat sahifasida darajani va muddatni tanlaysiz. PKCE majburiy, kod faqat Claude manziliga yoki shu kompyuterga qaytadi, kirish tokeni 1 soat yashaydi, refresh token har safar almashadi. «Profil → API & MCP» sahifasida qadamma-qadam ko‘rsatma va ulangan ilovalar ro‘yxati bor.
- **Admin MCP**: adminlar uchun yangi `admin` ruxsat darajasi qo‘shildi. U server holati va tarixi, Guardian hodisalari, barcha loyihalar, bazalar, konteynerlar, domenlar va tunnel, odamlar, audit jurnali, xavfsizlik va sessiyalarni ochadi. Bazani qayta ishga tushirish, servisni ulashish, yaratish va o‘chirish ham mumkin, lekin faqat adminning o‘z huquqlari doirasida. Servis uchun yangi vositalar: metrikalar va o‘z domenlarini boshqarish.
- **Domenlar bo‘limi qayta chizildi**: subdomen, asosiy domen va o‘z domenlaringiz endi bitta ro‘yxatda, har biri bitta qatorda (holat, HTTPS, nusxalash, tekshirish, uzish). DNS kutayotgan domen o‘z qatori ostida ochiladi: unda holat bosqichlari va «Tur / Nom / Qiymat» ko‘rinishidagi yozuvlar nusxalash tugmalari bilan turadi. Ulash formasi pastda. Avvalgi takrorlanuvchi jadval va bloklar olib tashlandi.
- **Xavfsizlik auditi**: [docs/security-audit.md](docs/security-audit.md). Shu audit doirasida ruxsat so‘rovlari IP bo‘yicha cheklandi, maxfiy fayl filtri esa endi `.ENV` / `KEY.PEM` kabi nomlarni ham ushlaydi.

- **O‘z domeningiz**: loyiha egasi servisning «Domenlar» bo‘limida www.mijoz.uz kabi domenni ulaydi. Bitta CNAME yozuvi yetarli, SSL avtomatik (Cloudflare for SaaS). Server egasi Cloudflare’da Custom Hostnames’ni bir marta yoqadi.
- **Chat soddalashdi**: bitta umumiy chat va ikki kishilik shaxsiy xabarlar. «Yordam» va «Loyihalar» kanallari, «Kashf etish» sahifasi, top reyting va jonli lenta olib tashlandi; eski xabarlar bazada qoladi.
- **Reaksiyalar o‘rniga yulduzcha** (GitHub kabi), Premium darajasi olib tashlandi: bezaklar endi faqat o‘z darajasiga qarab ochiladi.
- **O‘z domeni: Fallback Origin o‘zi sozlanadi**: birinchi domen ulanganda panel avval `cname.<loyihalar domeni>` yozuvini yaratadi, keyin uni Cloudflare’da Fallback Origin qiladi; Cloudflare’da bu maydonni qo‘lda to‘ldirish shart emas. U tayyor bo‘lguncha «Domenlar» bo‘limi buni ko‘rsatadi.
- **75 ta o‘z domenida ogohlantirish**: serverda o‘z domenlari 75 taga yetganda egasi va super adminlarga Telegram bot orqali bir marta xabar boradi (75 dan kamayib, yana yetsa yana). 100 tadan ortig‘i ulanmaydi (Cloudflare’ning bepul chegarasi).

## v4.0.0

Profil, global chat, darajalar va Discord kabi bezaklar; public va secret loyihalar; tezroq qayta deploy va uxlab qolgan bazani uyg‘otish. To‘liq ro‘yxat: [docs/releases/v4.0.0.md](docs/releases/v4.0.0.md).

Oldingi versiyalar GitHub’dagi Releases sahifasida.
