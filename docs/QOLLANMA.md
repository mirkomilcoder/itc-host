# ITC-HOST qo'llanmasi

Bu qo'llanma ITC-HOST panelidan foydalanadigan **dasturchilar** va serverni boshqaradigan **adminlar** uchun.
Boshidan oxirigacha o'qish shart emas: kerakli bo'limni mundarijadan toping.

**Mundarija**

1. [Birinchi loyihani 5 daqiqada ishga tushirish](#1-birinchi-loyihani-5-daqiqada-ishga-tushirish)
2. [Loyiha va servislar](#2-loyiha-va-servislar)
3. [Deploy: qanday ishlaydi](#3-deploy-qanday-ishlaydi)
4. [Deployni to'xtatish, qaytarish (rollback)](#4-deployni-toxtatish-va-qaytarish-rollback)
5. [O'zgaruvchilar (env)](#5-ozgaruvchilar-env)
6. [Sozlamalar: tur, port, disk, health, watch paths](#6-servis-sozlamalari)
7. [Domenlar](#7-domenlar)
8. [Ma'lumotlar bazalari](#8-malumotlar-bazalari)
9. [Loglar, Shell, fayllar](#9-loglar-shell-va-fayllar)
10. [Jamoa va huquqlar](#10-jamoa-va-huquqlar)
11. [Bildirishnomalar (Telegram)](#11-bildirishnomalar-telegram)
12. [Terminaldan boshqarish: `itc` buyrug'i](#12-terminaldan-boshqarish-itc-buyrugi)
13. [AI agentlar uchun MCP](#13-ai-agentlar-uchun-mcp)
14. [Xatolar va ularning yechimi](#14-xatolar-va-ularning-yechimi)
15. [Adminlar uchun](#15-adminlar-uchun)

---

## 1. Birinchi loyihani 5 daqiqada ishga tushirish

1. Panelga kiring va **Yangi loyiha** tugmasini bosing.
2. GitHub repo havolasini kiriting, masalan `https://github.com/ali/my-shop`, va branchni tanlang (`main`).
3. Resurs rejasini tanlang (pastdagi jadval). Kichik sayt yoki bot uchun **Kichik** yetarli.
4. **Yaratish** — birinchi deploy o'zi boshlanadi. Jarayonni **Deploylar** bo'limida jonli kuzatasiz.
5. Deploy **Tayyor** bo'lgach, sayt `https://<loyiha-nomi>.<domen>` manzilida ochiladi.

| Reja | RAM | CPU | Kimga |
|---|---|---|---|
| Mikro | 128 MB | 0.1 | statik sayt, landing |
| Kichik | 256 MB | 0.25 | Telegram bot, kichik API |
| Standart | 512 MB | 0.5 | ko'pchilik veb-ilovalar |
| O'rta | 1 GB | 1 | Django/Node + ko'p foydalanuvchi |
| Katta | 2 GB | 2 | og'ir ilovalar |

> **Muhim:** ilovangiz `PORT` muhit o'zgaruvchisidagi portni va `0.0.0.0` manzilni tinglashi kerak.
> Masalan Django: `gunicorn config.wsgi --bind 0.0.0.0:$PORT`. ITC-HOST o'z shablonlarida buni o'zi qiladi.

**Private repo bo'lsa:** manzilni `git@github.com:ali/my-shop.git` ko'rinishida kiriting. Panel **Deploy kaliti**ni
ko'rsatadi — uni GitHub → repo → *Settings → Deploy keys* ga qo'shing (yozish huquqisiz), keyin Deploy bosing.

## 2. Loyiha va servislar

* **Loyiha** — bir nechta servisni bitta joyga yig'adigan "doska" (masalan: sayt + bot + Postgres).
* **Servis** — bitta repo (yoki repo ichidagi bitta papka) dan yig'iladigan ishlab turgan ilova.

Servis turlari:

| Tur | Nima | Internetdan ochiladimi |
|---|---|---|
| Veb servis | Django, FastAPI, Flask, Node | ha, `https://<nom>.<domen>` |
| Statik sayt | HTML, React/Vue build | ha |
| Ichki servis | API faqat boshqa servislar uchun | yo'q |
| Fon ishchisi | Telegram bot (polling), navbat ishlovchisi | yo'q |

Tur avtomatik aniqlanadi: `requirements.txt`/`pyproject.toml` (Python), `package.json` (Node), `index.html`
(statik) yoki o'zingizning `Dockerfile`ingiz. Ishga tushirish buyrug'i `Procfile` (`web:` / `worker:`) yoki
`start.sh` dan olinadi.

## 3. Deploy: qanday ishlaydi

Har deploy quyidagi bosqichlardan o'tadi (Deploylar → deployni oching → **Bosqichlar**):

1. **Kod yuklanmoqda** — repodan oxirgi commit olinadi.
2. **Loyiha turi aniqlanmoqda**.
3. **Docker obraz yig'ilmoqda** — kutubxonalar keshlanadi, keyingi buildlar tez.
4. **Yangi versiya ishga tushirilmoqda**.
5. **Sog'liq tekshiruvi** — sayt HTTP javob berishi (yoki bot 15 soniya barqaror ishlashi) kerak.
6. **Trafik yangi versiyaga o'tkaziladi** va eski versiya o'chiriladi.

**Xavfsizlik kafolati:** 1–5-bosqichlarning istalganida xato bo'lsa, eski versiya **ishlashda davom etadi** —
foydalanuvchilaringiz hech narsani sezmaydi.

Deploy holatlari:

| Holat | Ma'nosi |
|---|---|
| **Yig'ilmoqda / BUILD** | deploy hozir ketmoqda |
| **Tayyor** | muvaffaqiyatli tugadi |
| **FAOL** | hozir shu versiya ishlayapti |
| **Xato** | tugamadi — sababi xato matnida va build logida |
| **To'xtatildi** | kimdir yoki tizim deployni to'xtatdi |

Bitta servisda bir vaqtda faqat **bitta** deploy ketadi. Deploy jarayoni kutilmaganda o'lib qolsa (server qayta
yonishi, xotira tugashi), panel uni bir daqiqa ichida o'zi **Xato** deb yopadi — "BUILD" abadiy osilib qolmaydi.
Har deploy uchun umumiy vaqt chegarasi — **1 soat**.

**Avto-deploy:** yangi loyihalarda yoqilgan. Branchga push qilsangiz, server o'zi yangi commitni deploy qiladi
(GitHub webhook ulangan bo'lsa — darhol, aks holda bir necha daqiqada). Xato bilan tugagan yoki to'xtatilgan
commit qayta-qayta urinilmaydi — keyingi push yangi deploy boshlaydi.

## 4. Deployni to'xtatish va qaytarish (rollback)

**To'xtatish.** Deploy ketayotganda servis sarlavhasida, deploy ro'yxatida va deploy sahifasida
**Deployni to'xtatish** tugmasi chiqadi.

* Build, kod yuklash va boshqa jarayonlar darhol tugatiladi.
* Hozir ishlab turgan versiya o'zgarmaydi. Diskli yoki bot servisi uchun eski versiya vaqtincha to'xtagan bo'lsa,
  u qayta ishga tushiriladi.
* Oxirgi bosqichda (trafik yangi versiyaga o'tayotganda) to'xtatib bo'lmaydi — bu bir necha soniya davom etadi.
* Avto-deploy to'xtatilgan commitni qayta boshlamaydi.

> Diqqat: **Deployni to'xtatish** va **Servisni to'xtatish** — har xil narsa. Birinchisi faqat yangi versiyani
> yig'ishni bekor qiladi; ikkinchisi ishlab turgan saytingiz yoki botingizni o'chiradi.

**Rollback.** Deploylar → eski **Tayyor** deploy → **Shu versiyaga qaytish**. Kod qayta yig'ilmaydi, o'sha obraz
hozirgi o'zgaruvchilar bilan ishga tushadi. Server har servis uchun oxirgi 3 ta obrazni saqlaydi.

## 5. O'zgaruvchilar (env)

Servis → **O'zgaruvchilar**: kalitlarni bittalab qo'shing yoki butun `.env` faylni joylang.

* Qiymatlar faqat serverda, faqat root o'qiy oladigan faylda saqlanadi; loglarda `••••••` bilan yashiriladi.
* O'zgarish **keyingi deploydan** kuchga kiradi — saqlagach "hozir qayta deploy" ni bosing.
* `PORT` avtomatik beriladi, uni o'zingiz qo'ymang.
* `VITE_*`, `NEXT_PUBLIC_*` kabi frontend o'zgaruvchilari build paytida obrazga yoziladi (ular baribir ochiq).
* Konteyner ichida versiya ma'lumoti bor: `GIT_COMMIT`, `GIT_BRANCH`, `ITC_DEPLOY_ID`.

## 6. Servis sozlamalari

| Sozlama | Nima uchun |
|---|---|
| **Branch** | qaysi branchdan deploy qilinadi |
| **Papka** | monorepo: loyiha repo ichidagi papkada bo'lsa (`backend`, `apps/web`) |
| **Sayt sifatida ochish** | Avto / Ha / Yo'q — polling bot uchun "Yo'q" |
| **Port** | bo'sh qoldiring — o'zi aniqlanadi |
| **Node versiyasi** | bo'sh = `.nvmrc` / `engines.node` dan |
| **Disk** | masalan `/data` — fayllar (SQLite, yuklamalar, Telegram sessiyalari) har deploydan keyin saqlanadi |
| **Health yo'li** | masalan `/health` — yangi versiya 2xx/3xx bermaguncha trafik o'tmaydi |
| **Watch paths** | push faqat shu yo'llarga tegsa deploy bo'ladi (`backend/`, `!docs/**`) |
| **Avto-deploy / Webhook** | push bo'lganda avtomatik deploy |
| **Reja** | RAM va CPU |

Diskli servis bir vaqtda ikki nusxada ishlamaydi: yangilanishda eski versiya qisqa muddat to'xtaydi.

## 7. Domenlar

Har veb servis avtomatik `https://<nom>.<domen>` manzil oladi. DNS yozuvini qo'lda qo'shish shart emas — har
deploydan keyin ITC-HOST Cloudflare'da uni o'zi yaratadi; SSL sertifikatini Cloudflare chiqaradi va yangilaydi.
Routerda port ochilmaydi, server IP manzili yashirin qoladi.

**O'z domeningiz** (`www.mijoz.uz`): domen server ulangan Cloudflare akkauntida bo'lishi kerak. Uni server egasi
yoki super admin **Domenlar** sahifasida servisga ulaydi — DNS va SSL avtomatik sozlanadi. Servis → **Domenlar**
bo'limida har domen holati (DNS, SSL) ko'rinadi.

## 8. Ma'lumotlar bazalari

* Loyiha doskasida **+ → Postgres** yoki **Key Value (Redis)**.
* **Servisga ulash** tugmasi `DATABASE_URL` / `REDIS_URL` ni servis o'zgaruvchilariga o'zi qo'shadi.
* Servis → **Ma'lumotlar**: jadvallarni ko'rish va SQL so'rovlar. Servis ichidagi SQLite fayllar ham shu yerda.

## 9. Loglar, Shell va fayllar

* **Loglar** — ishlab turgan konteyner chiqishi (jonli).
* **Build loglari** — har deploy ichida; xato qatorlari qizil bilan belgilanadi, yuklab olish mumkin.
* **Shell / Konsol** — ishlab turgan konteyner ichida terminal: `python manage.py migrate`, `npm run seed`.
* **Fayllar** — kodni panelda ko'rish/tahrirlash (faqat avto-deploy o'chiq bo'lsa; keyingi oddiy deploy
  tahrirlarni GitHub'dagi kod bilan almashtiradi — "Saqlash va deploy" tahrirlarni saqlaydi).
* **Rejali ishlar (cron)** — belgilangan vaqtda buyruq ishga tushirish.

## 10. Jamoa va huquqlar

Servisga boshqa dasturchilarni qo'shishingiz mumkin:

| Rol | Nima qila oladi |
|---|---|
| Ko'ruvchi | holat, deploylar, loglar |
| Deploy | + deploy, deployni to'xtatish, restart, rollback, fayllar, Shell |
| Ega | + o'zgaruvchilar, sozlamalar, webhook, o'chirish |

Ega o'zgaruvchilarni yashirsa, boshqalar Shell va fayllar orqali ham ularni ko'ra olmaydi.

## 11. Bildirishnomalar (Telegram)

**Sozlamalar → Telegramni ulash**. Keyin quyidagilar haqida xabar keladi: deploy tugadi / xato / to'xtatildi,
servis o'zi to'xtadi yoki qayta-qayta yiqilmoqda, xotira yetmadi. Botda loyihalar va loglarni ham ko'rish mumkin.

## 12. Terminaldan boshqarish: `itc` buyrug'i

Panelning **Terminal** bo'limida (shaxsiy Linux muhitingiz) `itc` buyrug'i bor:

```bash
itc ls                          # servislar
itc deploy my-shop              # oxirgi commitni deploy qilish
itc deploys my-shop             # deploy tarixi
itc cancel my-shop              # ketayotgan deployni to'xtatish
itc rollback my-shop <id>       # eski versiyaga qaytish
itc logs my-shop -n 200
itc env set my-shop DEBUG=0     # keyin: itc deploy my-shop
itc restart|stop|start my-shop
itc db new shop-db postgres     # yangi baza
itc db attach shop-db my-shop   # servisga ulash
```

To'liq ro'yxat: `itc help`.

## 13. AI agentlar uchun MCP

Claude servislaringizni ko'radi, loglarni o'qiydi, deploy qiladi va sozlaydi. O'zgaruvchilar qiymati MCP orqali
hech qachon o'qilmaydi. Kerakli manzil va qadamlar **Profil → API & MCP** sahifasida tayyor turadi.

**claude.ai (veb) va Claude Desktop** — eng oson va xavfsiz yo'l, token nusxalash shart emas:

1. claude.ai → **Settings → Connectors → Add custom connector**.
2. Nom: `ITC-HOST`, manzil: profilingizda ko'rsatilgan `https://<panel-domeni>/mcp`. **Add** tugmasini bosing.
3. **Connect** tugmasini bosing — panelning ruxsat sahifasi ochiladi. GitHub orqali kirasiz, ruxsat darajasini
   (ko'rish / deploy / to'liq; adminlarda «Administrator — butun server») va muddatni (7, 30 yoki 90 kun) tanlaysiz.

Ulanish shu zahoti **Profil → API & MCP → Ulangan ilovalar** ro'yxatida paydo bo'ladi. Uni bir bosishda uzish
mumkin. Kirish tokeni 1 soat yashaydi va Claude uni o'zi yangilab turadi.

**Claude Code** (terminal):

```bash
claude mcp add --transport http itc-host https://<panel-domeni>/mcp
```

So'ng Claude Code ichida `/mcp` → `itc-host` → **Authenticate** ni tanlang: brauzerda xuddi shu ruxsat sahifasi ochiladi.

**Boshqa MCP mijozlari** (Cursor va h.k.) uchun **Profil → API & MCP → Shaxsiy tokenlar** bo'limida
`itc_mcp_…` token yarating va uni `Authorization: Bearer <token>` sarlavhasi bilan yuboring.

Ruxsat darajalari: **read** — faqat ko'rish; **deploy** — qo'shimcha ravishda deploy, to'xtatish, rollback;
**write** — qo'shimcha ravishda kod, o'zgaruvchilar (faqat yozish), sozlamalar va domenlar; **admin** (faqat
adminlar uchun) — butun server: monitoring, barcha loyihalar, bazalar, konteynerlar, domenlar, odamlar, audit
va sessiyalar, servis yaratish va o'chirish. Bunda ham faqat sizning admin huquqlaringiz doirasida ishlaydi.

> claude.ai Anthropic serverlaridan ulanadi, shuning uchun MCP manzili ochiq domen bo'lishi kerak. Tailscale
> manzili yoki Cloudflare Access ortidagi domen ishlamaydi. Batafsil: [docs/security-audit.md](security-audit.md).

## 14. Xatolar va ularning yechimi

| Xabar | Sabab va yechim |
|---|---|
| *sog'liq tekshiruvidan o'tmadi* / *ilova ishga tushmadi* | ilova `0.0.0.0:$PORT` ni tinglamayapti, yoki o'zgaruvchi yetishmaydi. Build logining "Sog'liq tekshiruvi" qismidagi konteyner loglarini o'qing. Polling bot bo'lsa: Sozlamalar → Sayt sifatida ochish → **Yo'q**. |
| *docker build xato bilan tugadi* | build logida qizil qatorni toping: yetishmayotgan paket, noto'g'ri Python/Node versiyasi, `npm run build` xatosi. |
| *repo topilmadi yoki yopiq* | manzilni tekshiring (katta-kichik harf). Private bo'lsa — deploy kalitini qo'shing (1-bo'lim). |
| *branch repoda yo'q* | Sozlamalarda to'g'ri branch (`main` / `master`). |
| *xotira (RAM) yetmadi* | rejani oshiring yoki ilovaning xotira sarfini kamaytiring. |
| *deploy jarayoni kutilmaganda to'xtadi* | server qayta yongan yoki build xotirani tugatgan. Qayta Deploy bosing; takrorlansa rejani oshiring. |
| *bu ilova uchun deploy allaqachon davom etmoqda* | avvalgisi tugashini kuting yoki uni to'xtating. |
| Sayt ochilmayapti, deploy esa Tayyor | servis to'xtatilgan bo'lishi mumkin — **Servisni ishga tushirish**; domen yangi bo'lsa DNS tarqalishini kuting. |

## 15. Adminlar uchun

* **Boshqaruv** — server holati, oxirgi hodisalar. **Monitoring** — CPU, RAM, disk, tarmoq grafiklari va
  ogohlantirishlar (qo'ng'iroqcha belgisi yangi ogohlantirish borligini ko'rsatadi).
* **Dasturchilar** — foydalanuvchilarni qo'shish, ulush (RAM/CPU/disk) berish, bloklash.
* **Barcha loyihalar** — har qanday servisni ochish, deployni to'xtatish, o'chirish.
* **Domenlar va SSL** — Cloudflare Tunnel: asosiy domen, servislarning qo'shimcha domenlari.
* **Server loglari, Fayllar, Terminal** — xavfsizlik uchun faqat Tailscale orqali ochiladi.
* **Faoliyat jurnali** — kim, qachon, nima qildi (deploy, to'xtatish, o'zgaruvchilar o'qilishi).
* **Bildirishnomalar** — Telegram bot sozlamalari.

Server darajasidagi buyruqlar (SSH):

```bash
itc-host status          # qisqa holat
itc-host doctor          # tekshiruvlar + tuzatish bo'yicha maslahat
sudo itc-host repair     # sozlamalarni qayta tekshirish va tuzatish
sudo itc-host update     # yangi versiyani o'rnatish
```

O'rnatish, domen ulash va Guardian (avtomatik tuzatish) haqida — [README](../README.md),
xavfsizlik modeli — [SECURITY.md](../SECURITY.md).
