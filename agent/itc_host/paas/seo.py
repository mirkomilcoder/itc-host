"""A project's readiness for Google, checked from the server itself (through the local Caddy router, so the
answer does not depend on Cloudflare's cache), and the verification code a user pastes from Search Console.

Nothing here talks to Google: whether a page is already indexed is only known inside Search Console. The
panel shows the signals it can see instead (Googlebot visits and visitors from Google, in analytics.py).
"""

from __future__ import annotations

import re
import urllib.error
import urllib.request
from html.parser import HTMLParser
from typing import Any, Callable

from .engine import GOOGLE_FILE_RE

ROUTER = "http://127.0.0.1:8088"
MAX_BODY = 512 * 1024
FILE_IN_TEXT = re.compile(r"google[0-9a-f]{16}\.html")
META_TOKEN = re.compile(r"google-site-verification\"?\s+content=\"([A-Za-z0-9_-]{20,})\"|^[A-Za-z0-9_-]{40,46}$")

Fetcher = Callable[[str, str], tuple[int, dict[str, str], str]]


class CodeError(ValueError):
    pass


def parse_code(raw: Any) -> str:
    """The file name from whatever the user pasted: the name itself, the file's text, or its address.
    A meta-tag code gets a plain answer on which method to pick instead."""
    text = str(raw or "").strip()[:2000]
    m = FILE_IN_TEXT.search(text)
    if m and GOOGLE_FILE_RE.match(m.group(0)):
        return m.group(0)
    if "meta" in text.lower() or META_TOKEN.search(text):
        raise CodeError("bu «HTML teg» usulining kodi. Search Console'da «HTML fayl» (HTML file) usulini tanlang "
                        "va fayl nomini nusxalang — masalan google1234567890abcdef.html")
    raise CodeError("kod topilmadi: Search Console bergan fayl nomini qo'ying (google + 16 belgi + .html)")


def _urllib_fetch(path: str, host: str) -> tuple[int, dict[str, str], str]:
    r = urllib.request.Request(ROUTER + path, headers={"Host": host, "User-Agent": "ITC-HOST SEO check (Googlebot-like)"})
    try:
        with urllib.request.urlopen(r, timeout=10) as resp:
            body = resp.read(MAX_BODY).decode("utf-8", "replace")
            return resp.status, {k.lower(): v for k, v in resp.headers.items()}, body
    except urllib.error.HTTPError as e:
        try:
            body = e.read(MAX_BODY).decode("utf-8", "replace")
        except OSError:
            body = ""
        return e.code, {k.lower(): v for k, v in (e.headers or {}).items()}, body
    except (urllib.error.URLError, TimeoutError, OSError):
        return 0, {}, ""


class _Head(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title = ""
        self.meta: dict[str, str] = {}
        self.canonical = ""
        self.lang = ""
        self.h1 = 0
        self.imgs = 0
        self.imgs_no_alt = 0
        self._in_title = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = {k.lower(): (v or "") for k, v in attrs}
        if tag == "html":
            self.lang = a.get("lang", "")
        elif tag == "title":
            self._in_title = True
        elif tag == "meta":
            key = (a.get("name") or a.get("property") or "").lower()
            if key and key not in self.meta:
                self.meta[key] = a.get("content", "")
        elif tag == "link" and "canonical" in a.get("rel", "").lower():
            self.canonical = a.get("href", "")
        elif tag == "h1":
            self.h1 += 1
        elif tag == "img":
            self.imgs += 1
            if not a.get("alt", "").strip():
                self.imgs_no_alt += 1

    def handle_endtag(self, tag: str) -> None:
        if tag == "title":
            self._in_title = False

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self.title += data


def robots_blocks_all(text: str) -> bool:
    """True when the rules for every crawler (User-agent: *) or for Googlebot hold «Disallow: /»."""
    agents: list[str] = []
    in_rules = False
    for line in text.splitlines():
        line = line.split("#", 1)[0].strip()
        if ":" not in line:
            continue
        key, val = (x.strip() for x in line.split(":", 1))
        key = key.lower()
        if key == "user-agent":
            if in_rules:
                agents, in_rules = [], False
            agents.append(val.lower())
        elif key in ("allow", "disallow"):
            in_rules = True
            if key == "disallow" and val == "/" and any(a in ("*", "googlebot") for a in agents):
                return True
    return False


def _item(cid: str, level: str, title: str, hint: str = "") -> dict[str, str]:
    return {"id": cid, "level": level, "title": title, "hint": hint}


def check(host: str, files: list[str], fetch: Fetcher | None = None) -> dict[str, Any]:
    """Each item is good / warn / bad with a one-line fix in plain Uzbek. `score` is 0–100."""
    get = fetch or _urllib_fetch
    items: list[dict[str, str]] = []

    code, headers, body = get("/", host)
    if code == 0:
        items.append(_item("home", "bad", "Sayt ochilmayapti", "Loyiha ishga tushganini tekshiring (Deploy / Qayta ishga tushirish)."))
    elif code >= 400:
        items.append(_item("home", "bad", f"Bosh sahifa {code} qaytaryapti", "Google faqat 200 javob beradigan sahifani qo'shadi."))
    else:
        items.append(_item("home", "good", f"Bosh sahifa ochiladi ({code})"))

    head = _Head()
    if body:
        try:
            head.feed(body)
        except Exception:  # broken markup still tells us something
            pass
    title = " ".join(head.title.split())
    if not title:
        items.append(_item("title", "bad", "Sahifa nomi (<title>) yo'q", "Har sahifaga 30–60 belgili aniq nom yozing: u Google natijasida sarlavha bo'ladi."))
    elif not 10 <= len(title) <= 65:
        items.append(_item("title", "warn", f"Sahifa nomi {len(title)} belgi", "30–60 belgi eng yaxshi: uzun nom Google'da kesiladi."))
    else:
        items.append(_item("title", "good", f"Sahifa nomi: {title[:70]}"))

    desc = " ".join(head.meta.get("description", "").split())
    if not desc:
        items.append(_item("description", "warn", "Tavsif (meta description) yo'q", "70–160 belgili qisqa tavsif qo'shing: Google uni nom ostida ko'rsatadi."))
    elif not 50 <= len(desc) <= 170:
        items.append(_item("description", "warn", f"Tavsif {len(desc)} belgi", "70–160 belgi eng yaxshi."))
    else:
        items.append(_item("description", "good", "Tavsif bor"))

    robots_meta = (head.meta.get("robots", "") + " " + head.meta.get("googlebot", "") + " " + headers.get("x-robots-tag", "")).lower()
    if "noindex" in robots_meta:
        items.append(_item("noindex", "bad", "Sahifa Google'dan yashirilgan (noindex)", "«noindex» yozuvini olib tashlang, aks holda sayt qidiruvda chiqmaydi."))

    if "viewport" in head.meta:
        items.append(_item("viewport", "good", "Telefonga moslangan (viewport)"))
    else:
        items.append(_item("viewport", "warn", "Telefon uchun viewport yo'q", "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"> qo'shing."))

    if head.lang:
        items.append(_item("lang", "good", f"Til ko'rsatilgan ({head.lang[:10]})"))
    else:
        items.append(_item("lang", "warn", "Sahifa tili ko'rsatilmagan", "<html lang=\"uz\"> deb yozing."))

    if head.h1 == 0:
        items.append(_item("h1", "warn", "Asosiy sarlavha (<h1>) yo'q", "Har sahifada bitta <h1> bo'lsin."))
    elif head.h1 > 1:
        items.append(_item("h1", "warn", f"{head.h1} ta <h1> bor", "Bitta asosiy sarlavha yetarli."))
    else:
        items.append(_item("h1", "good", "Asosiy sarlavha bor"))

    if "og:title" in head.meta or "og:image" in head.meta:
        items.append(_item("og", "good", "Ulashish rasmi va nomi bor (Open Graph)"))
    else:
        items.append(_item("og", "warn", "Open Graph yo'q", "og:title va og:image qo'shing: Telegram va boshqa joylarda chiroyli ko'rinadi."))

    if head.imgs_no_alt:
        items.append(_item("alt", "warn", f"{head.imgs_no_alt} ta rasmda alt matn yo'q", "Rasmlarga qisqa tavsif (alt) yozing."))

    rc, _rh, rbody = get("/robots.txt", host)
    sitemap_in_robots = ""
    if rc == 200 and "user-agent" in rbody.lower():
        if robots_blocks_all(rbody):
            items.append(_item("robots", "bad", "robots.txt butun saytni yopib qo'ygan", "«Disallow: /» qatorini olib tashlang."))
        else:
            items.append(_item("robots", "good", "robots.txt bor"))
        m = re.search(r"(?im)^\s*sitemap:\s*(\S+)", rbody)
        sitemap_in_robots = m.group(1) if m else ""
    else:
        items.append(_item("robots", "warn", "robots.txt yo'q", "Loyihaga robots.txt qo'shing (namunani pastda nusxalang)."))

    sc, _sh, sbody = get("/sitemap.xml", host)
    if sc == 200 and ("<urlset" in sbody or "<sitemapindex" in sbody):
        items.append(_item("sitemap", "good", f"sitemap.xml bor ({sbody.count('<loc>')} ta manzil)"))
    elif sitemap_in_robots:
        items.append(_item("sitemap", "good", "Sitemap robots.txt'da ko'rsatilgan"))
    else:
        items.append(_item("sitemap", "warn", "sitemap.xml yo'q", "Sitemap Google'ga sahifalaringizni tez topishga yordam beradi (namunani pastda nusxalang)."))

    if files:
        vc, _vh, vbody = get("/" + files[0], host)
        if vc == 200 and files[0] in vbody:
            items.append(_item("verify", "good", "Google tasdiqlash fayli ochiladi"))
        else:
            items.append(_item("verify", "bad", "Tasdiqlash fayli ochilmayapti", "Loyiha ishlayotganini tekshiring yoki kodni qayta saqlang."))
    else:
        items.append(_item("verify", "warn", "Google Search Console ulanmagan", "Yuqoridagi 3 qadamni bajaring."))

    weight = {"good": 1.0, "warn": 0.5, "bad": 0.0}
    score = round(100 * sum(weight[i["level"]] for i in items) / len(items)) if items else 0
    return {"host": host, "items": items, "score": score, "title": title, "description": desc}
