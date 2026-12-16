# Claude Connectors Directory'ga ariza — tayyor javoblar

Portal: **https://claude.ai/directory/manage** → *Submit new* → *MCP connector*.
Quyida har qadam uchun nima tanlash va qaysi matnni nusxalash (inglizcha) yozilgan.

> **Ariza oldidan:** shu o'zgarishlar `main`'ga tushib, serverda yangilangan bo'lishi kerak
> (`sudo itc-host update`). Portal tool ro'yxatini **jonli serverdan** o'qiydi: eski versiyada
> yozuvchi tool'larda `destructiveHint` yo'q va ariza "annotations" bo'yicha qaytariladi.

## 1. Source

* *Or choose a connector you've already added* → **ITC-HOST — https://itc-host.uz/mcp**.
* URL turi: **Universal URL** (hamma bitta `https://itc-host.uz/mcp` manzilidan foydalanadi).
* Authentication requirement: **Always required** (portal o'zi aniqlaydi).
* OAuth client: **Client ID Metadata Document** (portal "Detected" deb belgilaydi; serverda DCR ham bor,
  lekin bittasini tanlash kifoya). Client ID/secret, qo'shimcha yoki static header'lar kerak emas.
* Auto-connect / Setup guide for admins: bo'sh qoldiring (faqat Verified bo'lgandan keyin).
* Callback URL'lar qo'lda ro'yxatga olinmaydi: server `https://claude.ai/api/mcp/auth_callback` va
  Claude Code'ning `http://localhost:<port>/callback` manzillarini o'zi qabul qiladi.

## 2. Content (tool'lar)

Portal 13 ta tool'ni o'zi ko'rsatadi. Hammasida `title` bor; 6 tasi `readOnlyHint: true`,
7 tasi `destructiveHint: true`. Tavsif kerak bo'lsa — [docs/MCP.md](MCP.md#tools) jadvali.

## 3. Listing

* **Name:** `ITC-HOST`
* **One-liner (≤200):**
  `Deploy, monitor and fix your apps and Telegram bots on ITC-HOST, a self-hosted platform, without leaving Claude.`
* **Description (≤2000):**

  ```
  ITC-HOST is a self-hosted platform (PaaS) that builds and runs web apps, APIs and Telegram bots straight
  from GitHub. This connector lets Claude work on your ITC-HOST services for you.

  What Claude can do:
  • See every service you own or were added to, whether it is up, and its last deploy.
  • Read runtime and build logs to find out why a service is down or a deploy failed.
  • Deploy a new version, cancel a running deploy, start / stop / restart, or roll back to an earlier good version.
  • Read and edit code files, set environment variables and change service settings (branch, port, disk, health check).

  Safe by design: you choose Read, Deploy or Full access when you connect. Claude reaches only your own
  services, with your role in each. Variable values, .env files, keys and credential files are never
  readable. Every change is written to an audit log, and you can disconnect at any time.

  Requires an ITC-HOST account (sign in with GitHub).
  ```
* **Categories:** Developer tools; DevOps / Infrastructure (portalda shunga eng yaqinlari).
* **Docs URL:** `https://github.com/mirkomilcoder/itc-host/blob/main/docs/MCP.md`
* **Privacy policy URL:** `https://github.com/mirkomilcoder/itc-host/blob/main/PRIVACY.md`
* **Support:** `https://github.com/mirkomilcoder/itc-host/issues`
* **Icon:** panel logotipi, kvadrat PNG (kamida 512×512), shaffof yoki to'q fon.
* **Use cases / example prompts:**
  1. `Which of my ITC-HOST services are down? Show me the last error in their logs.`
  2. `Deploy my-shop and tell me when the build finishes; if it fails, show the failing step.`
  3. `The last deploy of api broke the site. Roll it back to the previous good version.`
  4. `Set DEBUG=false on api and redeploy it.`
* **Screenshots:** kerak emas (bu MCP App emas, interaktiv UI yo'q).

## 4. Test & launch

Har bir tool'ni o'zingiz sinab ko'ring (Claude'da shu connector bilan): avval faqat o'qiydiganlar,
keyin **sinov servisi**da `deploy`, `control restart`, `rollback`, `write_file`, `set_variables`.
Haqiqiy loyihangizda emas — bo'sh `static` starter'dan `review-demo` servisini yarating.

**Ko'rib chiquvchi uchun hisob** (Verified bosqichida email orqali so'raladi; portalga parol yozmang):
alohida GitHub hisobi oching, uni panelda *developer* qilib qo'shing va unga faqat `review-demo`
servisini bering. Tekshiruvdan keyin o'chirasiz.

## 5. Data handling

* Collects conversation data? **No.** Only tool arguments (service name, file content it writes …).
* Data stored: account (GitHub id, login, avatar), services and their logs, audit log with IP (180 days),
  hashed tokens. Shared with: GitHub, Cloudflare, Telegram (if linked). Not sold, not used for AI training.
* Batafsil: [PRIVACY.md](../PRIVACY.md).

## 6. Compliance

Hammasini o'qib belgilang. Bizdagi holat: pul o'tkazmaydi, rasm/video/audio yaratmaydi, uchinchi
tomon API'sini proksilamaydi (faqat o'z serveri), tavsiflarda Claude'ga yashirin ko'rsatma yo'q.

## 7. Review and submit

Yuboring. Odatda avval avtomatik tekshiruvdan o'tib **Community** ro'yxatiga tushadi. Savol
bo'lsa: mcp-review@anthropic.com.
