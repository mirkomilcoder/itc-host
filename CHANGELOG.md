# O‘zgarishlar tarixi

## Keyingi versiya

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
