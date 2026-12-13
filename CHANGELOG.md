# O‘zgarishlar tarixi

## Keyingi versiya

- **Claude'ga bir bosishda ulanish (MCP OAuth)**: Claude'da Add custom connector → `https://<domen>/mcp` → Connect → panel login → «Ruxsat berish». Token nusxalash shart emas. Client ID Metadata Document va dynamic client registration qo'llanadi, kirish tokeni 1 soat, yangilash tokeni 30 kun (har safar almashadi). Ulanishlar Profil → API & MCP'da ko'rinadi va uziladi. Eski `itc_mcp_` tokenlar ham ishlayveradi.
- **O‘z domeningiz**: loyiha egasi servisning «Domenlar» bo‘limida www.mijoz.uz kabi domenni ulaydi. Bitta CNAME yozuvi yetarli, SSL avtomatik (Cloudflare for SaaS). Server egasi Cloudflare’da Custom Hostnames’ni bir marta yoqadi.
- **Chat soddalashdi**: bitta umumiy chat va ikki kishilik shaxsiy xabarlar. «Yordam» va «Loyihalar» kanallari, «Kashf etish» sahifasi, top reyting va jonli lenta olib tashlandi; eski xabarlar bazada qoladi.
- **Reaksiyalar o‘rniga yulduzcha** (GitHub kabi), Premium darajasi olib tashlandi: bezaklar endi faqat o‘z darajasiga qarab ochiladi.
- **O‘z domeni: Fallback Origin o‘zi sozlanadi**: birinchi domen ulanganda panel avval `cname.<loyihalar domeni>` yozuvini yaratadi, keyin uni Cloudflare’da Fallback Origin qiladi; Cloudflare’da bu maydonni qo‘lda to‘ldirish shart emas. U tayyor bo‘lguncha «Domenlar» bo‘limi buni ko‘rsatadi.
- **75 ta o‘z domenida ogohlantirish**: serverda o‘z domenlari 75 taga yetganda egasi va super adminlarga Telegram bot orqali bir marta xabar boradi (75 dan kamayib, yana yetsa yana). 100 tadan ortig‘i ulanmaydi (Cloudflare’ning bepul chegarasi).

## v4.0.0

Profil, global chat, darajalar va Discord kabi bezaklar; public va secret loyihalar; tezroq qayta deploy va uxlab qolgan bazani uyg‘otish. To‘liq ro‘yxat: [docs/releases/v4.0.0.md](docs/releases/v4.0.0.md).

Oldingi versiyalar GitHub’dagi Releases sahifasida.
