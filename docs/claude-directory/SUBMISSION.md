# Claude katalogiga yuborish: tayyor javoblar

Bu fayl ITC-HOST'ni Anthropic'ning Claude katalogiga (Connectors Directory va plugin katalogi) yuborish uchun.
Ikkita ariza bor, ikkalasi ham bitta portalda: <https://claude.ai/directory/manage> → **Submit new**.

1. **MCP connector**: `https://itc-host.uz/mcp` serverining o'zi.
2. **Plugin bundle**: shu repodagi `plugins/itc-host` papkasi (server + skill).

Talablar va jarayon Anthropic sahifalaridan olingan:
[Submit a connector](https://claude.com/docs/connectors/building/submission),
[Connector review criteria](https://claude.com/docs/connectors/building/review-criteria),
[Submit a plugin](https://claude.com/docs/plugins/submit),
[Plugin pre-submission checklist](https://claude.com/docs/plugins/pre-submission-checklist).

## Yuborishdan oldin (siz qilasiz)

- [ ] Shu PR'ni ko'rib chiqib `main`ga merge qiling va serverni yangilang (`itc-host update`), shunda yangi
      tool tavsiflari va annotatsiyalar `https://itc-host.uz/mcp` da ishlaydi.
- [x] Manzil `https://itc-host.uz/mcp` (siz tasdiqladingiz).
- [x] Plugin litsenziyasi MIT: `plugins/itc-host/LICENSE` va `plugin.json` dagi `license` (siz tasdiqladingiz).
- [x] Pullik Claude rejasi: Claude Pro bor, yuborish uchun yetadi.
- [ ] Sharhlovchi uchun test hisob: alohida GitHub hisobi oching (masalan `itc-host-review`), uni panelda
      **dasturchi** qilib qo'shing va unga 1–2 ta ishlab turgan demo servis bering (masalan statik sayt va
      kichik bot, bir nechta deploy tarixi bilan). Bu hisobga haqiqiy mijoz servislarini bermang.
- [ ] Claude'da custom connector sifatida ulang (Settings → Connectors → Add custom connector) va 13 ta
      toolning har birini bir marta chaqirib ko'ring. Portal buni so'raydi.
- [x] Ikon: `plugins/itc-host/.claude-plugin/icon.png` (1024×1024 PNG, panel logotipidan). Plugin ikoni faqat
      birinchi marta saqlanganda yoki yuborilganda olinadi, keyin almashtirib bo'lmaydi, shuning uchun boshqa
      logotip xohlasangiz yuborishdan oldin almashtiring. Connector arizasida ham shu faylni yuklang.
- [ ] Ixtiyoriy tekshiruv: Claude Code'da `claude plugin validate ./plugins/itc-host` (bu PR'da o'tdi).

## 1-ariza: MCP connector

**Connection**: `https://itc-host.uz/mcp` (bitta manzil; "Users connect to different URLs" ni belgilamang).

**Listing**

- Server name: `ITC-HOST`
- One-liner (≤200): `Deploy, monitor and fix the apps, sites and bots you host on ITC-HOST: status, logs, build logs, deploys, rollbacks, settings and variables.`
- Description (≤2000):

  > ITC-HOST is a self-hosted hosting panel that deploys apps, websites, Telegram bots and databases from
  > GitHub, each in its own container. This connector lets Claude look after the services you created or were
  > added to on the ITC-HOST server at itc-host.uz.
  >
  > Read-only tools list your services and show their status, recent deploys, runtime logs, build logs and
  > code files, so Claude can tell you why a deploy failed or why a site is down. With your approval Claude can
  > deploy, cancel a running build, start, stop or restart a service, roll back to an earlier deploy, edit a
  > code file, set environment variables and change settings such as auto-deploy, branch, health path or a
  > persistent disk.
  >
  > You choose the access level when you connect: Read, Deploy or Full. Environment variable values are
  > write-only and never returned; logs mask them. Every change is written to the panel's audit log, and you can
  > remove the connection at any time in Profile → API & MCP.

- Categories: Developer tools (va mavjud bo'lsa: DevOps / Infrastructure)
- Documentation URL: `https://github.com/mirkomilcoder/itc-host/blob/main/docs/MCP.md`
- Privacy policy URL: `https://github.com/mirkomilcoder/itc-host/blob/main/PRIVACY.md`
- Support contact: `https://github.com/mirkomilcoder/itc-host/issues` (yoki o'zingiz tanlagan email)
- Slug: `itc-host` (keyin o'zgarmaydi)

**Use cases**

- Primary use cases: find why a deploy or service failed (status, build log, runtime logs); deploy, restart or
  roll back a service; change a service's settings and environment variables.
- What users need before connecting: an account on the ITC-HOST server at itc-host.uz (the server's admin adds
  users as developers; sign-in is with GitHub).
- Reads or writes: both.

**Company**: kompaniya nomi va sayti (masalan `ITC-HOST`, `https://itc-host.uz`), asosiy kontakt: o'zingiz.

**Authentication**: Authentication requirement → **Required**. Method → **OAuth**. Client ID/secret kiritmang:
server Client ID Metadata Document va dynamic client registration'ni qo'llaydi.

**Data handling**

- Underlying API: our own (first-party).
- Personal health data: No. Sponsored content: No.

**Test & launch** (sharhlovchi uchun ko'rsatma, inglizcha):

> 1. Add `https://itc-host.uz/mcp` as a connector and press Connect.
> 2. On the ITC-HOST page, sign in with GitHub as `<review GitHub login>` (password and 2FA codes: `<...>`),
>    choose **Full** and press **Allow**.
> 3. The account owns two demo services, `<demo-site>` and `<demo-bot>`, with several past deploys.
>    Every tool works on them: e.g. "Why did the last deploy of demo-site fail?", "Show 200 log lines of
>    demo-bot", "Roll demo-site back to the previous deploy", "Set variable GREETING=hello on demo-bot and redeploy".
> 4. The account cannot see any other service on the server.

Parol va 2FA ma'lumotlarini faqat portalga yozing, bu faylga emas.

**Compliance**: 7 ta tasdiq. Ular shartlarni qabul qilish: o'qib, o'zingiz belgilaysiz.

## 2-ariza: Plugin bundle

- Repository: `mirkomilcoder/itc-host`
- Plugin path: `plugins/itc-host`
- Branch: `main`
- **Validate** → topilmalarni tuzating → **Submit for review**.
- Data handling: personal data o'qiydi (servis loglari, kod) faqat ITC-HOST serveridan; boshqa joyga
  yubormaydi; o'zi saqlamaydi; 18 yoshdan kichiklar uchun emas.
- Compliance: 4 ta tasdiq (o'zingiz).
- Connector va plugin bitta hisobdan yuborilsa, portalda ularni bog'lash (pair) mumkin.

## Narx va muddat (Anthropic sahifalari bo'yicha)

- Yuborish uchun pullik Claude rejasi kerak (Pro, Max, Team yoki Enterprise). Katalogga qo'shilish uchun
  alohida to'lov haqida sahifalarda hech narsa yozilmagan.
- Ko'rib chiqish muddati belgilanmagan ("Review time isn't fixed"). Connector avtomatik tekshiriladi va odatda
  Community connector sifatida chiqadi; pluginning birinchi versiyasini odam ko'rib chiqadi.
- Holat portalda ko'rinadi. Muammo bo'lsa: `mcp-review@anthropic.com` (connector), `directory@anthropic.com` (plugin).
