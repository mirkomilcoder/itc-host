# ITC Host

> 📘 **Foydalanuvchi qo'llanmasi:** [docs/QOLLANMA.md](docs/QOLLANMA.md) — loyihani ishga tushirish, deploy,
> to'xtatish va rollback, o'zgaruvchilar, domenlar, bazalar, jamoa, `itc` buyrug'i, xatolar yechimi.

Oddiy kompyuterni **bitta buyruq** bilan xavfsiz, o'zini o'zi kuzatadigan serverga (o'z PaaS'ingizga)
aylantiradi — GitHub orqali kiriladigan veb-konsol bilan.

> **v3** — veb-konsol (5 interfeys × 2 mavzu), alohida admin paneli, parol so'raydigan veb-terminal,
> har ilova uchun alohida Docker tarmog'i, konteyner firewall, dasturchi shell sandbox'i, kundalik
> avtomatik tozalash va testdan o'tib o'zi qaytariladigan yangilovchi (`itc-host update`).
> Hisob-kitob (billing) yo'q.

Muallif va egasi: **Mirkomil** ([@mirkomilcoder](https://github.com/mirkomilcoder)).

## Nima o'rnatiladi

| Qism | Vazifasi |
|---|---|
| Xavfsizlik | ufw (kiruvchi ulanishlar yopiq), fail2ban, SSH faqat kalit bilan (avval kalit ishlashi tekshiriladi), avtomatik xavfsizlik yangilanishlari |
| Tizim | uyqu o'chirilgan, jurnal hajmi cheklangan, yadro sozlamalari, vaqt mintaqasi |
| Docker | Ubuntu'ning rasmiy (imzolangan) paketlaridan, loglar cheklangan |
| Gateway | `itc-gateway`: veb-konsol + API, `:8443` (TLS), faqat GitHub orqali kirish |
| Izolyatsiya | har ilovaga `itc-net-<ilova>` tarmog'i, bazalar ichki tarmoqda, `itc-firewall` konteynerlarni server/LAN/Tailscale'dan ajratadi |
| Tozalash | `itc-cleanup.timer` (har kuni 04:30): eski obrazlar, build kesh (≤10 GB), jurnal (≤500 MB) |
| Guardian | har 30 soniyada tekshiradi, tarixni saqlaydi, Telegram'ga xabar beradi, muammolarni o'zi tuzatadi |
| Tailscale | serverga istalgan joydan xavfsiz kirish (port ochmasdan) |

## O'rnatish

Talab: toza **Ubuntu Server 26.04 LTS**, internet, `sudo` huquqli foydalanuvchi.

```bash
curl -fsSL https://raw.githubusercontent.com/mirkomilcoder/itc-host/main/install.sh | sudo bash
```

Dastur bir nechta savol beradi (server nomi, administrator, vaqt mintaqasi, domen, Tailscale, Telegram)
va qolganini o'zi qiladi. Oxirida panel manzili va qo'lda qilinadigan 2–3 ish ko'rsatiladi.

Savolsiz o'rnatish (masalan, bir nechta server uchun):

```bash
cp installer/config.example.env config.env   # qiymatlarni tahrirlang
sudo ./install.sh --yes --config config.env
```

Maxfiy kalitlar (Tailscale, Telegram tokenlari) faqat `/etc/itc-host/secrets.env` faylida saqlanadi
(`root`, `0600`) — hech qachon logga yoki repoga tushmaydi.

## Konsolga kirish

* Tailscale orqali: `https://<tailscale-ip>:8443`
* Kirish — faqat **GitHub** bilan. Birinchi kirgan GitHub hisobi egasi (super-admin) bo'ladi.
* Admin paneli: konsoldagi **Admin** — faqat adminlar uchun. Veb-terminal har ochilishda server parolini so'raydi.

Brauzer birinchi marta "sertifikat ishonchsiz" deydi: bu gateway'ning o'z sertifikati. Domen ulanganidan
keyin (Cloudflare Tunnel) bu ogohlantirish yo'qoladi.

## Internetdan kirish (domen)

Routerda port ochilmaydi: `cloudflared` serverdan faqat tashqariga ulanadi.

1. Domeningizni (masalan `itc-host.uz`) Cloudflare'ga qo'shing (bepul reja), NS serverlarni almashtiring.
2. dash.cloudflare.com → **Zero Trust** bo'limini bir marta oching (bepul reja, jamoa nomi).
3. API token yarating: *Manage Account → Account API Tokens → Create Token → Custom token* (yangi `cfat_…` tokenlar;
   eski *My Profile → API Tokens* ham ishlaydi): Account · Cloudflare Tunnel · Edit; Account · Access: Apps and
   Policies · Edit; Account · Access: Organizations, Identity Providers, and Groups · Read; Zone · DNS · Edit;
   Zone · Zone · Read. Metrika (loyiha trafigi) uchun qo'shimcha: Zone · Analytics · Read.
4. Panel → **Domenlar & SSL**: tokenni va panelga kira oladigan emaillarni kiriting.

Natija:

* `https://panel.<domen>` — Cloudflare Access ortida (Google, GitHub yoki emailga kod; sessiya 7 kun), keyin
  server paroli. `cloudflared` Access imzosini (JWT) o'zi ham tekshiradi.
* `https://<ilova>.<domen>` — har bir deploy qilingan veb-ilova; DNS yozuvlari avtomatik yaratiladi/o'chiriladi.
* `https://<domen>` — tanlagan ilovangiz (masalan "ITC Host" sahifasi).

Token faqat `/var/lib/itc-host/tunnel/private/` da (`root`, `0600`) saqlanadi va panelda qayta ko'rsatilmaydi.
Siz yaratmagan DNS yozuvlariga tegilmaydi.

## Loyihalarni deploy qilish

Panel → **Deploy / Loyihalar** → GitHub manzilini kiriting. Qolganini server o'zi aniqlaydi:

* **Tur:** Django, FastAPI, Flask, bot (aiogram va boshqalar), Node.js, statik sayt yoki o'z Dockerfile'ingiz.
* **Papka:** loyiha repo ichidagi papkada bo'lsa (masalan `bot/`), o'zi topadi yoki qo'lda kiritasiz.
* **Ishga tushirish:** `Procfile` (`web:` / `worker:`) yoki `start.sh`; Python versiyasi `runtime.txt` /
  `.python-version` dan olinadi.
* **Sayt yoki yo'q:** veb-frameworklar doim sayt; bot faqat webhook server bo'lsa sayt, polling bot ichkarida ishlaydi.
  Sozlamalarda «Avto / Ha / Yo'q» bilan o'zgartirish mumkin.
* **Tezlik:** kutubxonalar alohida qatlamda keshlanadi — faqat kod o'zgarsa, qayta yig'ish bir necha soniya.
* **Doimiy disk:** Sozlamalar → Disk → masalan `/data`. Fayllar (Telegram sessiyalari, yuklamalar) har deploydan
  keyin ham qoladi. Diskli servis yangilanganda eski versiya avval to'xtaydi, yangisi xato bersa eskisi qaytadi.
  Ilova ikki nusxada birga ishlay olsa, `Dockerfile`dagi `LABEL itc-host.rolling="true"` uni uzilishsiz yangilaydi.
* **Kuzatiladigan papkalar (watch paths):** bitta repodagi bir nechta servis uchun — masalan `worker/`; push faqat
  shu yo'llarga tegsa deploy bo'ladi.
* **Health yo'li:** masalan `/health` — yangi versiya 2xx/3xx javob bermaguncha trafik unga o'tmaydi.
* **Versiya:** konteynerda `GIT_COMMIT`, `GIT_BRANCH`, `ITC_DEPLOY_ID` (va Railway/Render nomlari) bor.
* **Ogohlantirishlar:** servis o'zi to'xtasa, qayta-qayta yiqilsa yoki deploy xato bilan tugasa — servisdagi
  odamlarga Telegram'da xabar (Profil → bildirishnomalar).
* **GitHub webhook:** loyiha sozlamalarida yoqing va URL + Secret'ni GitHub → Settings → Webhooks'ga qo'shing —
  har push darhol deploy qilinadi (domen ulangan bo'lishi kerak). Domensiz avto-deploy har 5 daqiqada tekshiradi.

## Kundalik buyruqlar (SSH orqali)

```bash
itc-host status          # qisqa holat
itc-host doctor          # 14 ta tekshiruv + tuzatish bo'yicha maslahat
sudo itc-host repair     # sozlamalarni qayta tekshirish va tuzatish
sudo itc-host update     # yangi versiya: testlar → zaxira → o'rnatish → tekshiruv (xato bo'lsa qaytaradi)
itc-host logs            # o'rnatuvchi logi
```

## Yangilash va olib tashlash

```bash
sudo itc-host update            # oxirgi GitHub release
sudo itc-update --check         # yangi versiya bormi (exit 10 = bor)
sudo itc-update v3.0.0          # aniq versiya
sudo /opt/itc-host/src/install.sh --uninstall
```

Yangilovchi avval testlarni ishga tushiradi; test yiqilsa **o'rnatmaydi** va "baribir o'rnataymi?" deb
so'raydi (`--force` savolsiz). O'rnatishdan oldin `/var/backups/itc-host/` ga zaxira oladi, keyin servislar
va `https://127.0.0.1:8443/healthz` ni tekshiradi — biror narsa ishlamasa eski versiya avtomatik qaytadi.
Tailscale, SSH va ufw sozlamalariga yangilovchi tegmaydi.

`--uninstall` ITC-HOST sozlamalarini olib tashlaydi, lekin **ma'lumotlarga tegmaydi**: Docker
konteynerlari/volumelari, bazalar, uy papkalari, Guardian tarixi saqlanadi; firewall yoqiq qoladi.

## Guardian: o'zini o'zi tuzatish

Guardian o'rnatilgandan keyin **sinov rejimida** ishlaydi: muammoni topsa nima qilishini faqat yozib
boradi. Panel → **Nazorat** → *Avtomatik tuzatish* bo'limida tarixni ko'rib chiqing va "Avtomatik"ni yoqing.

| Muammo | Avtomatik amal |
|---|---|
| Servis ishlamay qoldi | qayta ishga tushirish (5 daq oraliq, 3 urinish, keyin ogohlantirish) |
| Disk to'lmoqda (85%+) | apt kesh → jurnal → eski Docker obrazlari (volumelar hech qachon o'chirilmaydi) |
| Tailscale uzildi | tailscaled'ni qayta ishga tushirish |
| Internet yo'q (3 daq+) | tarmoq servisini va Tailscale'ni qayta ishga tushirish |
| Internet 15 daq+ yo'q | serverni qayta yoqish — **sukut bo'yicha o'chiq**, panelda yoqiladi |

## Claude bilan ulash (MCP)

Claude → Settings → Connectors → **Add custom connector** → URL: `https://<panel domeningiz>/mcp` → **Add** →
**Connect** → panelga kirish → **Ruxsat berish**. Token kerak emas (OAuth). Batafsil: [docs/QOLLANMA.md](docs/QOLLANMA.md#13-ai-agentlar-uchun-mcp).
Inglizcha hujjat: [docs/MCP.md](docs/MCP.md). Maxfiylik siyosati: [PRIVACY.md](PRIVACY.md).

## Dasturchilar uchun

```
install.sh            bootstrap (GitHub release'dan yuklab, installer/ ni ishga tushiradi)
installer/            modullar: 00-preflight … 99-summary (har biri qayta ishga tushirishga xavfsiz)
web/                  veb-konsol: React + TypeScript + Vite (gateway beradi)
agent/itc_host/       gateway, Guardian, root helper, PaaS dvigateli — Python
configs/              boshqariladigan konfiguratsiya, systemd unitlari, itc-update / itc-firewall / itc-devenv
tests/                bats (o'rnatuvchi), pytest (agent), Playwright (web)
```

```bash
cd web && npm ci && npm run dev   # brauzerda, soxta (mock) ma'lumotlar bilan
```

* **Root kerak bo'lgan amal:** `agent/itc_host/helper.py` dagi `VERBS` ga yangi, qat'iy tekshirilgan verb.
* **Release:** `main` ga har push patch versiya chiqaradi; katta versiya uchun `.github/next-version` ga
  `vX.0.0` yozing (bir marta ishlatiladi).

Testlar:

```bash
bats tests/bats
PYTHONPATH=agent python3 -m pytest tests/agent
cd web && npx tsc --noEmit && npx vite build
```

Xavfsizlik modeli: [SECURITY.md](SECURITY.md). v3 hisoboti: [docs/console-report.md](docs/console-report.md).

---

ITC-HOST — muallif va egasi **Mirkomil** ([@mirkomilcoder](https://github.com/mirkomilcoder)).

Litsenziya: [MIT](LICENSE).
