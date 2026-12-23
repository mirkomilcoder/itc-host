"""Cloudflare Tunnel + Access + DNS, driven by a scoped API token (runs as root in the helper).

Public access model:
    sites (super admin's list) → https://localhost:8443 (ITC-HOST gateway): panel / admin / developer pages
    <app>.<apps_domain>  → http://localhost:8088 (Caddy router) → app container
    aliases[app]         → the same app under any other domain of the account (www.shop.uz, shop.uz…)
    <apps_domain>        → optional "root app" (landing page)
    hooks_host           → GitHub webhooks (hooks.<apps_domain> by default)
    legacy (no sites):   panel.<domain> → Cockpit behind Cloudflare Access (cloudflared checks the JWT too)
apps_domain may be any zone of the Cloudflare account (or a subdomain of one); it defaults to the tunnel domain.
No inbound ports are opened: cloudflared only makes outbound connections.

Token permissions needed. Either kind of token works:
    Account API token ("cfat_…", dash.cloudflare.com → Manage Account → Account API Tokens) — recommended
    User API token (dash.cloudflare.com → My Profile → API Tokens)
    Account · Cloudflare Tunnel · Edit
    Account · Access: Apps and Policies · Edit
    Account · Access: Organizations, Identity Providers, and Groups · Read
    Zone · DNS · Edit   and   Zone · Zone · Read   (for the hosting domain)
    Optional, for Metrika (each project's traffic, read with the GraphQL Analytics API):
    Zone · Analytics · Read   (all zones, or the projects' domain and the SaaS zone)
    Optional, for the outage alert (a Worker that watches the panel from outside):
    Account · Workers Scripts · Edit   and   Account · Workers KV Storage · Edit

Layout:
    /var/lib/itc-host/tunnel/state.json          root:itc-host 0640 — ids, hosts, emails (no secrets)
    /var/lib/itc-host/tunnel/private/            root 0700 — api_token, tunnel.env (TUNNEL_TOKEN)

Only DNS records this module created (comment "itc-host", or "mirkomil" before v3) are ever changed or deleted.
"""

from __future__ import annotations

import json
import os
import re
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable

API = "https://api.cloudflare.com/client/v4"
TUNNEL_DIR = Path(os.environ.get("MK_TUNNEL_DIR", "/var/lib/itc-host/tunnel"))
ROUTES = Path(os.environ.get("MK_PROXY_DIR", "/var/lib/itc-host/proxy")) / "routes.json"
MARK = "itc-host"  # comment on records we own
OURS = (MARK, "mirkomil")  # records made before the rename are ours too; rewritten with MARK on the next sync
EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,63}$")
TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{30,200}$")
SESSION = "168h"  # 7 days between Access logins

Requester = Callable[[str, str, Any], Any]
Uploader = Callable[..., Any]  # (account, script, metadata[, code]) -> upload a Worker (the watch one by default)


class CFError(Exception):
    pass


def _urllib_request(token: str) -> Requester:
    def req(method: str, path: str, body: Any = None) -> Any:
        data = json.dumps(body).encode() if body is not None else None
        r = urllib.request.Request(API + path, data=data, method=method,
                                   headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(r, timeout=30) as resp:
                payload = json.loads(resp.read() or b"{}")
        except urllib.error.HTTPError as e:
            try:
                payload = json.loads(e.read() or b"{}")
            except ValueError:
                raise CFError(f"Cloudflare {e.code}")
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            raise CFError(f"Cloudflare'ga ulanib bo'lmadi: {type(e).__name__}")
        if not payload.get("success", False):
            msgs = "; ".join(f"{m.get('code')}: {m.get('message')}" for m in payload.get("errors", [])) or "noma'lum xato"
            raise CFError(f"Cloudflare: {msgs}")
        return payload.get("result")
    return req


def _urllib_upload(token: str) -> Uploader:
    """Workers script upload is multipart (metadata + module), not JSON."""
    def up(acc: str, script: str, metadata: dict[str, Any], code: str | None = None) -> Any:
        b = "itc" + os.urandom(12).hex()
        body = (f"--{b}\r\nContent-Disposition: form-data; name=\"metadata\"\r\nContent-Type: application/json\r\n\r\n"
                + json.dumps(metadata)
                + f"\r\n--{b}\r\nContent-Disposition: form-data; name=\"worker.js\"; filename=\"worker.js\"\r\n"
                  "Content-Type: application/javascript+module\r\n\r\n"
                + (code or WATCH_JS) + f"\r\n--{b}--\r\n").encode()
        r = urllib.request.Request(f"{API}/accounts/{acc}/workers/scripts/{script}", data=body, method="PUT",
                                   headers={"Authorization": f"Bearer {token}", "Content-Type": f"multipart/form-data; boundary={b}"})
        try:
            with urllib.request.urlopen(r, timeout=60) as resp:
                payload = json.loads(resp.read() or b"{}")
        except urllib.error.HTTPError as e:
            try:
                payload = json.loads(e.read() or b"{}")
            except ValueError:
                raise CFError(f"Cloudflare {e.code}")
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            raise CFError(f"Cloudflare'ga ulanib bo'lmadi: {type(e).__name__}")
        if not payload.get("success", False):
            msgs = "; ".join(f"{m.get('code')}: {m.get('message')}" for m in payload.get("errors", [])) or "noma'lum xato"
            raise CFError(f"Cloudflare: {msgs}")
        return payload.get("result")
    return up


class CF:
    def __init__(self, token: str, requester: Requester | None = None, uploader: Uploader | None = None):
        if not TOKEN_RE.match(token or ""):
            raise CFError("API token formati noto'g'ri")
        self.req = requester or _urllib_request(token)
        self.upload = uploader or _urllib_upload(token)

    # ---- discovery ----
    def verify(self, acc: str) -> None:
        """Account API tokens ("cfat_…") are checked under the account, user tokens under /user."""
        try:
            r = self.req("GET", f"/accounts/{acc}/tokens/verify", None)
        except CFError:
            r = self.req("GET", "/user/tokens/verify", None)
        if (r or {}).get("status") != "active":
            raise CFError("API token faol emas (muddati o'tgan yoki o'chirilgan)")

    def zone(self, domain: str) -> tuple[str, str]:
        try:
            r = self.req("GET", f"/zones?name={domain}", None) or []
        except CFError as e:
            if "1000" in str(e) or "Invalid API Token" in str(e):
                raise CFError("Cloudflare tokenni qabul qilmadi: to'liq nusxalanganini tekshiring (bo'sh joysiz)")
            if "9109" in str(e) or "Unauthorized" in str(e) or "10000" in str(e):
                raise CFError("Tokenda «Zone · Zone · Read» ruxsati yo'q yoki u bu domenga berilmagan")
            raise
        if not r:
            raise CFError(f"{domain} domeni bu Cloudflare akkauntida topilmadi (avval domenni Cloudflare'ga qo'shing)")
        return r[0]["id"], r[0]["account"]["id"]

    def zone_for(self, host: str) -> tuple[str, str]:
        """The Cloudflare zone a hostname lives in (panel.misol.uz -> misol.uz)."""
        labels = host.split(".")
        for i in range(len(labels) - 1):
            name = ".".join(labels[i:])
            r = self.req("GET", f"/zones?name={name}", None) or []
            if r:
                return name, r[0]["id"]
        raise CFError(f"{host}: bu domen Cloudflare akkauntingizda topilmadi (avval domenni Cloudflare'ga qo'shing)")

    def zone_names(self, acc: str) -> list[str]:
        """Domains of this account: the choices for panel and project domains."""
        r = self.req("GET", f"/zones?account.id={acc}&per_page=50", None) or []
        return sorted(z["name"] for z in r if z.get("name"))

    def team_domain(self, acc: str) -> str:
        r = self.req("GET", f"/accounts/{acc}/access/organizations", None) or {}
        team = r.get("auth_domain", "")
        if not team:
            raise CFError("Zero Trust (Access) yoqilmagan: dash.cloudflare.com → Zero Trust'ni bir marta oching (bepul reja)")
        return team

    # ---- tunnel ----
    def ensure_tunnel(self, acc: str, name: str) -> tuple[str, str]:
        existing = self.req("GET", f"/accounts/{acc}/cfd_tunnel?name={name}&is_deleted=false", None) or []
        if existing:
            tid = existing[0]["id"]
        else:
            tid = self.req("POST", f"/accounts/{acc}/cfd_tunnel", {"name": name, "config_src": "cloudflare"})["id"]
        token = self.req("GET", f"/accounts/{acc}/cfd_tunnel/{tid}/token", None)
        if not isinstance(token, str) or not token:
            raise CFError("tunnel token olinmadi")
        return tid, token

    def rename_tunnel(self, acc: str, tid: str, name: str) -> None:
        self.req("PATCH", f"/accounts/{acc}/cfd_tunnel/{tid}", {"name": name})

    def put_ingress(self, acc: str, tid: str, ingress: list[dict[str, Any]]) -> None:
        self.req("PUT", f"/accounts/{acc}/cfd_tunnel/{tid}/configurations", {"config": {"ingress": ingress}})

    def tunnel_status(self, acc: str, tid: str) -> dict[str, Any]:
        r = self.req("GET", f"/accounts/{acc}/cfd_tunnel/{tid}", None) or {}
        return {"status": r.get("status", "unknown"), "connections": len(r.get("connections") or [])}

    # ---- DNS (only our own records) ----
    def dns_records(self, zone: str) -> list[dict[str, Any]]:
        # every type: an A/AAAA record (a registrar's parking page on the bare domain) blocks a CNAME too
        return self.req("GET", f"/zones/{zone}/dns_records?per_page=500", None) or []

    def sync_dns(self, zone: str, tid: str, hosts: list[str], domain: str) -> dict[str, list[str]]:
        target = f"{tid}.cfargotunnel.com"
        # custom domains outside this zone are pointed by their owner (CNAME to <app>.<domain>)
        hosts = [h for h in hosts if h == domain or h.endswith("." + domain)]
        all_records = self.dns_records(zone)
        records = {r["name"]: r for r in all_records if r.get("comment") in OURS}
        # only an address record blocks a CNAME; MX/TXT (mail, SPF) on the bare domain live beside it
        foreign = {r["name"] for r in all_records if r.get("comment") not in OURS and r.get("type", "A") in ("A", "AAAA", "CNAME")}
        created, skipped, removed = [], [], []
        for h in hosts:
            r = records.get(h)
            if h in foreign:
                skipped.append(h)  # someone else's record: never overwrite
            elif r is None:
                self.req("POST", f"/zones/{zone}/dns_records",
                         {"type": "CNAME", "name": h, "content": target, "proxied": True, "comment": MARK})
                created.append(h)
            elif r.get("content") != target or r.get("comment") != MARK:
                self.req("PUT", f"/zones/{zone}/dns_records/{r['id']}",
                         {"type": "CNAME", "name": h, "content": target, "proxied": True, "comment": MARK})
                created.append(h)
        for name, r in records.items():
            if name not in hosts:
                self.req("DELETE", f"/zones/{zone}/dns_records/{r['id']}", None)
                removed.append(name)
        return {"created": created, "skipped": skipped, "removed": removed}

    # ---- Access (panel protection) ----
    def ensure_access_app(self, acc: str, host: str, emails: list[str]) -> str:
        apps = self.req("GET", f"/accounts/{acc}/access/apps", None) or []
        app = next((a for a in apps if a.get("domain") == host), None)
        body = {"name": f"ITC-HOST panel ({host})", "domain": host, "type": "self_hosted",
                "session_duration": SESSION, "app_launcher_visible": False, "auto_redirect_to_identity": False}
        if app is None:
            app = self.req("POST", f"/accounts/{acc}/access/apps", body)
        else:
            app = self.req("PUT", f"/accounts/{acc}/access/apps/{app['id']}", body)
        include = [{"email": {"email": e}} for e in emails]
        policy = {"name": "ITC-HOST admins", "decision": "allow", "include": include, "precedence": 1}
        pols = self.req("GET", f"/accounts/{acc}/access/apps/{app['id']}/policies", None) or []
        mine = next((p for p in pols if p.get("name") in ("ITC-HOST admins", "Mirkomil admins")), None)
        if mine:
            self.req("PUT", f"/accounts/{acc}/access/apps/{app['id']}/policies/{mine['id']}", policy)
        else:
            self.req("POST", f"/accounts/{acc}/access/apps/{app['id']}/policies", policy)
        return app["aud"]


# ---------------------------------------------------------------- desired state

# panel = admins and developers (each sees their own menu), admin = super admins only, developer = developers only
SITE_PAGES = ("panel", "admin", "developer")
LOGIN_PAGES = ("panel", "admin")  # the GitHub login domain must let admins in
GATEWAY = "https://localhost:8443"
HOST_RE = re.compile(r"^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")
APP_NAME_RE = re.compile(r"^[a-z][a-z0-9-]{2,31}$")
MAX_ALIASES = 10


def _host(v: Any) -> str:
    return str(v or "").strip().lower().removeprefix("https://").removeprefix("http://").split("/")[0].rstrip(".")


def apps_domain(st: dict[str, Any] | None = None) -> str:
    """Projects live at <name>.<apps_domain>: the super admin's choice, the tunnel domain until then."""
    st = load_state() if st is None else st
    return st.get("apps_domain") or st.get("domain", "")


def hooks_host(st: dict[str, Any]) -> str:
    return st.get("hooks_host") or (f"hooks.{apps_domain(st)}" if apps_domain(st) else "")


def app_hosts(app: str, domain: str, st: dict[str, Any] | None = None) -> list[str]:
    """Every hostname a project answers to: its own subdomain first, then the extra domains it was given."""
    st = load_state() if st is None else st
    extra = [*(st.get("aliases") or {}).get(app, []), *custom_of(app, st)]
    return [f"{app}.{domain}"] + [h for h in dict.fromkeys(extra) if h != f"{app}.{domain}"]


def clean_sites(raw: Any) -> list[dict[str, str]]:
    """[{host, page}] chosen by the super admin: which domain opens which ITC-HOST page."""
    if not isinstance(raw, list) or len(raw) > 20:
        raise CFError("domenlar ro'yxati noto'g'ri (ko'pi bilan 20 ta)")
    out, seen = [], set()
    for item in raw:
        item = item if isinstance(item, dict) else {}
        host = str(item.get("host", "")).strip().lower().rstrip(".")
        page = str(item.get("page", ""))
        if not HOST_RE.match(host):
            raise CFError(f"noto'g'ri domen: {host or '-'}")
        if page not in SITE_PAGES:
            raise CFError(f"{host}: sahifa turi noto'g'ri")
        if host in seen:
            raise CFError(f"{host} ikki marta yozilgan")
        seen.add(host)
        out.append({"host": host, "page": page})
    return out


def build_ingress(domain: str, routes: dict[str, Any], team: str, aud: str, root_app: str | None,
                  protect: bool = True, sites: list[dict[str, str]] | None = None,
                  apps: str | None = None, hooks: str | None = None, custom_target: str = "") -> list[dict[str, Any]]:
    """Ordered tunnel rules; the catch-all 404 must be last (Cloudflare requirement).
    sites: ITC-HOST panel hosts (-> the gateway, which has its own GitHub login). A list — even an empty
    one — means ITC-HOST mode: Cockpit is never published. sites=None is the legacy setup that publishes
    Cockpit as panel.<domain>; protect=False drops its Cloudflare Access step.
    apps / hooks: the projects' domain and the webhook host (default: the tunnel domain, hooks.<domain>).
    custom_target: cname.<apps_domain> — owners' own domains CNAME to it; it only needs a DNS record here
    (their traffic arrives with its own Host and matches that project's rule)."""
    rules: list[dict[str, Any]] = []
    if sites is not None:
        for site in sites:  # the gateway sees the real Host and serves the page chosen for it
            rules.append({"hostname": site["host"], "service": GATEWAY,
                          "originRequest": {"noTLSVerify": True, "httpHostHeader": site["host"]}})
    else:
        origin: dict[str, Any] = {"noTLSVerify": True}  # Cockpit's self-signed cert, over localhost only
        if protect:
            origin["access"] = {"required": True, "teamName": team.split(".")[0], "audTag": [aud]}
        rules.append({"hostname": f"panel.{domain}", "service": "https://localhost:9090", "originRequest": origin})
    # GitHub webhooks: only POST /github/<app> with a valid per-app HMAC is accepted there
    hooks = hooks or f"hooks.{domain}"
    if hooks not in {r["hostname"] for r in rules}:
        rules.append({"hostname": hooks, "service": "http://localhost:8099"})
    taken = {r["hostname"] for r in rules}
    for app, r in sorted(routes.items()):
        for h in r.get("hosts", []):
            if h in taken:
                continue
            taken.add(h)
            rules.append({"hostname": h, "service": "http://localhost:8088", "originRequest": {"httpHostHeader": h}})
    apex = apps or domain
    if root_app and root_app in routes and apex not in taken:
        host = routes[root_app]["hosts"][0]
        rules.append({"hostname": apex, "service": "http://localhost:8088", "originRequest": {"httpHostHeader": host}})
        taken.add(apex)
    if custom_target and custom_target not in taken:
        rules.append({"hostname": custom_target, "service": "http_status:404"})
    rules.append({"service": "http_status:404"})
    return rules


def hosts_of(ingress: list[dict[str, Any]]) -> list[str]:
    return [r["hostname"] for r in ingress if "hostname" in r]


# ---------------------------------------------------------------- persistence

def _private() -> Path:
    p = TUNNEL_DIR / "private"
    p.mkdir(parents=True, exist_ok=True)
    os.chmod(p, 0o700)
    return p


def load_state() -> dict[str, Any]:
    try:
        return json.loads((TUNNEL_DIR / "state.json").read_text())
    except (OSError, ValueError):
        return {}


def save_state(state: dict[str, Any]) -> None:
    from .paas.engine import write_shared, ensure_dir
    ensure_dir(TUNNEL_DIR)
    write_shared(TUNNEL_DIR / "state.json", json.dumps(state, indent=2))


def _write_secret(name: str, text: str) -> None:
    p = _private() / name
    fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(text)


def _read_secret(name: str) -> str:
    return (_private() / name).read_text().strip()


def load_routes() -> dict[str, Any]:
    try:
        return json.loads(ROUTES.read_text())
    except (OSError, ValueError):
        return {}


# ---------------------------------------------------------------- operations (helper verbs)

def setup(token: str, domain: str, emails: list[str], root_app: str | None = None,
          requester: Requester | None = None, sites: list[dict[str, str]] | None = None,
          tunnel_name: str = "", carry: dict[str, Any] | None = None,
          rehost: Callable[[Callable[[str], list[str]]], None] | None = None) -> dict[str, Any]:
    """emails empty + sites given: no Cloudflare Access step (the ITC-HOST panel has its own GitHub login).
    carry: login_host / apps_domain / hooks_host / aliases to use instead of the saved ones (moving domains).
    All or nothing: if any step fails, the previous token, tunnel credentials and state are put back."""
    emails = sorted({e.strip().lower() for e in emails if e.strip()})
    if sites is None and not emails:
        raise CFError("kamida bitta to'g'ri email kerak (panelga kira oladiganlar)")
    if not all(EMAIL_RE.match(e) for e in emails):
        raise CFError("kamida bitta to'g'ri email kerak (panelga kira oladiganlar)")
    prev = load_state()
    sites = clean_sites(sites) if sites is not None else prev.get("sites")
    cf = CF(token, requester)
    zone, acc = cf.zone(domain)  # first call: works for account and user tokens alike
    cf.verify(acc)
    protect = bool(emails) and prev.get("panel_access", True)
    team = cf.team_domain(acc) if protect else prev.get("team", "")
    same = prev.get("account_id") in (None, acc)
    tunnel_name = tunnel_name or (prev.get("tunnel_name") if same else "") or f"itc-host-{domain}"
    tid, tunnel_token = cf.ensure_tunnel(acc, tunnel_name)
    if tunnel_name != f"itc-host-{domain}":  # the tunnel follows the main domain: no old name left behind
        try:
            cf.rename_tunnel(acc, tid, f"itc-host-{domain}")
            tunnel_name = f"itc-host-{domain}"
        except CFError:
            pass  # the name is taken by another tunnel: keep working under the old one
    aud = cf.ensure_access_app(acc, f"panel.{domain}", emails) if protect else prev.get("aud", "")
    # another Cloudflare account: its zone ids and the outage Worker stay behind in the old one
    kept = {k: prev[k] for k in ("login_host", "apps_domain", "hooks_host", "aliases") if k in prev}
    kept.update(carry or {})
    state = {"domain": domain, "zone_id": zone, "account_id": acc, "tunnel_id": tid, "tunnel_name": tunnel_name, "team": team,
             "aud": aud, "emails": emails, "root_app": root_app, "panel_host": f"panel.{domain}",
             "panel_access": protect, "sites": sites, "zones": prev.get("zones", {}) if same else {},
             "login_host": "", "token_at": int(time.time()), **kept}
    if same and "watch" in prev:
        state["watch"] = prev["watch"]
    elif (prev.get("watch") or {}).get("enabled"):
        state["watch"] = {"enabled": False, "moved": True}
    old = {}
    for name in ("api_token", "tunnel.env"):
        try:
            old[name] = (_private() / name).read_text()
        except OSError:
            pass
    _write_secret("api_token", token)
    _write_secret("tunnel.env", f"TUNNEL_TOKEN={tunnel_token}\n")
    save_state(state)
    try:
        if rehost:
            rehost(lambda app: app_hosts(app, apps_domain(state), state))
        out = sync(requester=requester)
    except Exception:
        for name, text in old.items():
            _write_secret(name, text)
        save_state(prev)
        if rehost and prev.get("tunnel_id"):
            try:
                rehost(lambda app: app_hosts(app, apps_domain(prev), prev))
            except Exception:  # noqa: BLE001 — the original error is the one to report
                pass
        raise
    return {**out, "account_changed": not same}


def _move_host(h: str, old: str, new: str) -> str:
    if h == old:
        return new
    return h[: -len(old)] + new if h.endswith("." + old) else h


def moved_settings(st: dict[str, Any], old: str, new: str) -> dict[str, Any]:
    """Every host on <old> (panel.old.uz, admin.old.uz, the projects' domain, webhooks, extra domains)
    rewritten onto <new>; hosts on other domains stay as they are."""
    mv = lambda h: _move_host(h, old, new)  # noqa: E731
    out: dict[str, Any] = {"sites": [{**x, "host": mv(x["host"])} for x in st.get("sites") or []],
                           "login_host": mv(st.get("login_host") or "")}
    if st.get("apps_domain"):
        out["apps_domain"] = mv(st["apps_domain"])
    if st.get("hooks_host"):
        out["hooks_host"] = mv(st["hooks_host"])
    if st.get("aliases"):
        out["aliases"] = {a: [mv(h) for h in hs] for a, hs in st["aliases"].items()}
    return out


def replace_token(token: str, domain: str = "", move_from: str = "", requester: Requester | None = None,
                  rehost: Callable[[Callable[[str], list[str]]], None] | None = None,
                  login_to: str = "") -> dict[str, Any]:
    """New API token (rotated, or another Cloudflare account) with everything else kept: panel domains,
    login domain, projects' domain, extra domains, root project. move_from: also move every host on that
    domain onto the new main domain (panel.old.uz -> panel.new.uz). Every host must be visible to the new
    token before anything is written, and a failure later puts the old token and settings back.
    login_to: the panel's new address after the move (e.g. the main domain itself instead of panel.<domain>)."""
    prev = load_state()
    if not prev.get("tunnel_id"):
        raise CFError("avval Cloudflare'ni ulang")
    domain = _host(domain) or prev["domain"]
    if not HOST_RE.match(domain):
        raise CFError(f"asosiy domen noto'g'ri: {domain}")
    st = dict(prev)
    move_from = _host(move_from)
    if move_from:
        if not HOST_RE.match(move_from):
            raise CFError(f"eski domen noto'g'ri: {move_from}")
        st.update(moved_settings(st, move_from, domain))
    login_to = _host(login_to)
    if login_to and st.get("login_host") and login_to != st["login_host"]:
        if not HOST_RE.match(login_to):
            raise CFError(f"panel manzili noto'g'ri: {login_to}")
        old_login = st["login_host"]
        taken = {st.get("hooks_host") or ""} | {h for hs in (st.get("aliases") or {}).values() for h in hs}
        if login_to in taken or (st.get("root_app") and login_to == apps_domain({**st, "domain": domain})):
            raise CFError(f"{login_to} loyiha yoki webhook uchun band — panel uchun boshqa manzil tanlang")
        st["sites"] = [{**x, "host": login_to} if x["host"] == old_login else x
                       for x in st.get("sites") or [] if x["host"] != login_to]
        st["login_host"] = login_to
    sites = clean_sites(st.get("sites")) if st.get("sites") is not None else None
    hosts = {x["host"] for x in sites or []} | {st.get("login_host") or "", apps_domain({**st, "domain": domain})}
    hosts |= {st.get("hooks_host") or ""} | {h for hs in (st.get("aliases") or {}).values() for h in hs}
    cf = CF(token, requester)
    seen: set[str] = set()
    missing = []
    for h in sorted(x for x in hosts if x):
        if any(h == a or h.endswith("." + a) for a in seen):
            continue
        try:
            seen.add(cf.zone_for(h)[0])
        except CFError:
            missing.append(h)
    if missing:
        raise CFError("yangi token bu domenlarni ko'rmaydi: " + ", ".join(missing)
                      + " — ularni yangi domenga ko'chiring yoki avval shu Cloudflare akkauntiga qo'shing")
    carry = {k: st[k] for k in ("login_host", "apps_domain", "hooks_host", "aliases") if k in st}
    # the same tunnel (by its original name) even when the main domain changes: no orphan left behind
    out = setup(token, domain, prev.get("emails") or [], prev.get("root_app"), requester, sites=sites,
                tunnel_name=prev.get("tunnel_name") or f"itc-host-{prev['domain']}", carry=carry, rehost=rehost)
    return {**out, "login_host": carry.get("login_host", ""), "sites": sites or []}


def sync(requester: Requester | None = None) -> dict[str, Any]:
    """Make tunnel routes + DNS match the current apps. No-op when the tunnel isn't configured."""
    st = load_state()
    if not st.get("tunnel_id"):
        return {"configured": False}
    cf = CF(_read_secret("api_token"), requester)
    sites = st.get("sites")  # None: legacy Cockpit setup
    ingress = build_ingress(st["domain"], load_routes(), st["team"], st["aud"], st.get("root_app"),
                            protect=st.get("panel_access", True), sites=sites,
                            apps=apps_domain(st), hooks=hooks_host(st),
                            custom_target=custom_target(st) if st.get("custom") or st.get("custom_fallback") else "")
    cf.put_ingress(st["account_id"], st["tunnel_id"], ingress)
    hosts = hosts_of(ingress)
    dns = cf.sync_dns(st["zone_id"], st["tunnel_id"], hosts, st["domain"])
    dns["unmanaged"] = []
    # hosts in other zones of the same account (panel.misol.uz, dev.jelair.uz, shop.uz, ...)
    zones: dict[str, str] = dict(st.get("zones") or {})
    site_hosts = {x["host"] for x in sites or []}
    custom = set(st.get("custom") or {})  # owners' own domains: their DNS, never ours to touch
    for h in hosts:
        if h in custom:
            continue
        if any(h == a or h.endswith("." + a) for a in (st["domain"], *zones)):
            continue
        try:
            apex, zid = cf.zone_for(h)
        except CFError:
            if h in site_hosts:
                raise
            dns["unmanaged"].append(h)  # e.g. an old project address on a domain this account doesn't have
            continue
        zones[apex] = zid
    # a zone no longer used is synced once more, so our records there are cleaned up
    for apex, zid in sorted(zones.items()):
        if zid == st["zone_id"]:
            continue
        r = cf.sync_dns(zid, st["tunnel_id"], hosts, apex)
        for k in ("created", "skipped", "removed"):
            dns[k] += r.get(k, [])
    st["zones"] = {a: z for a, z in zones.items() if any(h == a or h.endswith("." + a) for h in hosts)}
    st["hosts"] = hosts
    save_state(st)
    out = {"configured": True, "hosts": st["hosts"], "dns": dns}
    if (st.get("outage") or {}).get("enabled"):
        try:  # a new project's address gets the outage page too
            out["outage"] = _outage_routes(cf, st, True)
        except CFError as e:
            out["outage_error"] = str(_workers_error(e))[:200]
    return out


def set_sites(sites: Any, login_host: str = "", requester: Requester | None = None) -> dict[str, Any]:
    """Super admin: which domain opens which page, and which one hosts the GitHub login."""
    st = load_state()
    if not st.get("tunnel_id"):
        raise CFError("avval Cloudflare tunnelni ulang (API token)")
    clean = clean_sites(sites)
    login_host = str(login_host or "").strip().lower()
    if login_host and login_host not in {x["host"] for x in clean if x["page"] in LOGIN_PAGES}:
        raise CFError("kirish domeni umumiy panel yoki admin panel domenlaridan biri bo'lishi kerak")
    taken = {hooks_host(st), apps_domain(st) if st.get("root_app") else ""}
    taken |= {h for hs in (st.get("aliases") or {}).values() for h in hs}
    for x in clean:
        if x["host"] in taken:
            raise CFError(f"{x['host']} loyihalar yoki webhook uchun band — boshqa domen tanlang")
    st["sites"], st["login_host"] = clean, login_host
    save_state(st)
    return {**sync(requester=requester), "sites": clean, "login_host": login_host}


def clean_hosting(raw: Any, st: dict[str, Any], routes: dict[str, Any]) -> dict[str, Any]:
    """Super admin's hosting settings: projects' domain, webhook host, root project, extra domains per project."""
    raw = raw if isinstance(raw, dict) else {}
    apps = _host(raw.get("apps_domain")) or st.get("domain", "")
    if not HOST_RE.match(apps):
        raise CFError(f"loyihalar domeni noto'g'ri: {apps or '-'}")
    hooks = _host(raw.get("hooks_host")) or f"hooks.{apps}"
    if not HOST_RE.match(hooks):
        raise CFError(f"webhook domeni noto'g'ri: {hooks}")
    root = raw.get("root_app") or None
    if root is not None and not APP_NAME_RE.match(str(root)):
        raise CFError("asosiy domendagi loyiha nomi noto'g'ri")
    aliases_raw = raw.get("aliases") or {}
    if not isinstance(aliases_raw, dict) or len(aliases_raw) > 200:
        raise CFError("qo'shimcha domenlar ro'yxati noto'g'ri")
    site_hosts = {x["host"] for x in st.get("sites") or []}
    if hooks in site_hosts:
        raise CFError(f"{hooks} panel domeni sifatida band")
    if root and apps in site_hosts:
        raise CFError(f"{apps} panel domeni sifatida band — asosiy domenda loyiha ochib bo'lmaydi")
    own = {f"{a}.{apps}" for a in routes}
    seen: set[str] = set()
    aliases: dict[str, list[str]] = {}
    for app, hs in sorted(aliases_raw.items()):
        if not APP_NAME_RE.match(str(app)) or not isinstance(hs, list) or len(hs) > MAX_ALIASES:
            raise CFError(f"{app}: ko'pi bilan {MAX_ALIASES} ta qo'shimcha domen")
        out = []
        for h in map(_host, hs):
            if not HOST_RE.match(h):
                raise CFError(f"{app}: noto'g'ri domen: {h or '-'}")
            if h == f"{app}.{apps}":
                continue  # its own address anyway
            if h in seen or h in site_hosts or h == hooks or (root and h == apps) or h in own or h in (st.get("custom") or {}):
                raise CFError(f"{h} boshqa joyda band (panel, webhook yoki boshqa loyiha)")
            seen.add(h)
            out.append(h)
        if out:
            aliases[str(app)] = out
    return {"apps_domain": apps, "hooks_host": hooks, "root_app": root, "aliases": aliases}


def set_hosting(raw: Any, rehost: Callable[[Callable[[str], list[str]]], None] | None = None,
                requester: Requester | None = None) -> dict[str, Any]:
    """Save hosting settings, move every project to its new addresses (rehost rewrites the Caddy routes),
    then tunnel routes + DNS. Every new domain must be a zone of this Cloudflare account."""
    st = load_state()
    if not st.get("tunnel_id"):
        raise CFError("avval Cloudflare tunnelni ulang (API token)")
    h = clean_hosting(raw, st, load_routes())
    cf = CF(_read_secret("api_token"), requester)
    known = (st["domain"], *(st.get("zones") or {}))
    for host in [h["apps_domain"], h["hooks_host"], *(x for xs in h["aliases"].values() for x in xs)]:
        if not any(host == a or host.endswith("." + a) for a in known):
            cf.zone_for(host)  # clear error when the domain is not in this Cloudflare account
    prev = dict(st)
    st.update(h)
    save_state(st)
    try:
        if rehost:
            rehost(lambda app: app_hosts(app, h["apps_domain"], st))
    except Exception:
        save_state(prev)
        raise
    return {**sync(requester=requester), **h}


def is_alias(app: str, raw_host: Any) -> bool:
    return _host(raw_host) in ((load_state().get("aliases") or {}).get(app) or [])


def alias_remove(app: str, raw_host: Any, requester: Requester | None = None,
                 rehost: Callable[[Callable[[str], list[str]]], None] | None = None) -> dict[str, Any]:
    """Take one extra domain (attached on the Domains page) off a project: its route goes first, then the
    tunnel rule and the DNS record this panel made for it. The domain itself stays in the Cloudflare account."""
    st = load_state()
    if not st.get("tunnel_id"):
        raise CFError("avval Cloudflare tunnelni ulang (API token)")
    host = _host(raw_host)
    aliases = {a: list(hs) for a, hs in (st.get("aliases") or {}).items()}
    if host not in aliases.get(app, []):
        raise CFError("bu domen loyihaga ulanmagan")
    prev = dict(st)
    aliases[app].remove(host)
    st["aliases"] = {a: hs for a, hs in aliases.items() if hs}
    save_state(st)
    try:
        if rehost:
            rehost(lambda a: app_hosts(a, apps_domain(st), st))
    except Exception:
        save_state(prev)
        raise
    sync(requester=requester)
    return {"removed": host}


def forget_app(app: str, requester: Requester | None = None) -> None:
    """A deleted project frees its extra domains (and the root domain); the next sync removes their DNS."""
    st = load_state()
    mine = custom_of(app, st)
    if app not in (st.get("aliases") or {}) and st.get("root_app") != app and not mine:
        return
    if mine:  # its own domains are released at Cloudflare too (best effort: a failed call must not block the delete)
        try:
            cf, _st, zid = _saas(requester)
            for h in mine:
                _delete_ch(cf, zid, (st["custom"][h] or {}).get("id"))
        except (CFError, OSError):
            pass
        st["custom"] = {h: c for h, c in st["custom"].items() if h not in mine}
        _crossed(st)
    st["aliases"] = {k: v for k, v in (st.get("aliases") or {}).items() if k != app}
    if st.get("root_app") == app:
        st["root_app"] = None
    save_state(st)


def public_sites() -> dict[str, Any]:
    """No Cloudflare call, no secrets: what the panel gateway needs to know about its public hosts."""
    st = load_state()
    return {"configured": bool(st.get("tunnel_id")), "domain": st.get("domain", ""),
            "sites": st.get("sites") or [], "login_host": st.get("login_host", "")}


def set_panel_access(enabled: bool, requester: Requester | None = None) -> dict[str, Any]:
    """Cloudflare Access in front of the panel on/off ("2FA" in the panel's settings).
    The order never leaves a gap that blocks everyone: on → create the Access app first, then make
    cloudflared require its token; off → stop requiring the token first, then delete the app."""
    st = load_state()
    if not st.get("tunnel_id"):
        raise CFError("avval domenni ulang (Domenlar & SSL)")
    cf = CF(_read_secret("api_token"), requester)
    acc, host = st["account_id"], st["panel_host"]
    if enabled:
        if not st.get("emails"):
            raise CFError("ruxsat etilgan email yo'q — Domenlar & SSL'da emailingizni kiriting")
        st["aud"] = cf.ensure_access_app(acc, host, st["emails"])
        st["panel_access"] = True
        save_state(st)
        out = sync(requester=requester)
    else:
        st["panel_access"] = False
        save_state(st)
        out = sync(requester=requester)
        for app in cf.req("GET", f"/accounts/{acc}/access/apps", None) or []:
            if app.get("domain") == host:
                cf.req("DELETE", f"/accounts/{acc}/access/apps/{app['id']}", None)
    return {**out, "panel_access": enabled}


# ---------------------------------------------------------------- outage alert (Cloudflare Worker)
#
# A dead server cannot say it is dead. This Worker runs on Cloudflare's side: every minute it asks the
# panel's /healthz through the tunnel; two misses in a row → "aloqa uzildi" to the admins' Telegram
# chats via the panel's own bot, and "aloqa tiklandi" with the outage length when it answers again.
# KV is written only on state changes (free plan: 1000 writes/day).

WATCH_SCRIPT = "itc-host-watch"
BOT_TOKEN_RE = re.compile(r"^\d{5,15}:[A-Za-z0-9_-]{30,60}$")
WATCH_JS = r"""
const hm = (ms) => new Date(ms).toLocaleTimeString("en-GB", { timeZone: "Asia/Tashkent", hour: "2-digit", minute: "2-digit" });
const dur = (ms) => { const m = Math.max(1, Math.round(ms / 60000)); return m < 60 ? `${m} daqiqa` : `${Math.floor(m / 60)} soat ${m % 60} daqiqa`; };

async function tg(env, text) {
  const chats = String(env.CHATS || "").split(",").filter(Boolean);
  await Promise.all(chats.map((c) => fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: Number(c), text, parse_mode: "HTML", disable_web_page_preview: true }),
  }).catch(() => null)));
}

async function up(url) {
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(`${url}?t=${Date.now()}`, { redirect: "manual", signal: AbortSignal.timeout(10000) });
      if (r.status === 200) return true;
    } catch (e) { /* timeout / network */ }
  }
  return false;
}

async function check(env) {
  const st = JSON.parse((await env.KV.get("s")) || '{"f":0,"down":false,"since":0}');
  const now = Date.now();
  if (await up(env.URL)) {
    if (st.down) await tg(env, `🟢 <b>${env.NAME}</b> bilan aloqa tiklandi (${hm(now)}).\nUzilish davomiyligi: <b>${dur(now - st.since)}</b>`);
    if (st.f || st.down) await env.KV.put("s", JSON.stringify({ f: 0, down: false, since: 0 }));
    return;
  }
  if (st.down) return;
  if (!st.f) { await env.KV.put("s", JSON.stringify({ f: 1, down: false, since: now })); return; }
  await tg(env, `🔴 <b>${env.NAME}</b> bilan aloqa uzildi!\n${hm(st.since)} dan beri server javob bermayapti.\n\n` +
    `Sabab: elektr o'chgan, internet uzilgan yoki server qotib qolgan bo'lishi mumkin. Aloqa tiklanganda yana xabar beraman.`);
  await env.KV.put("s", JSON.stringify({ f: 2, down: true, since: st.since }));
}

export default {
  async scheduled(_event, env, ctx) { ctx.waitUntil(check(env)); },
  async fetch() { return new Response("ITC-HOST watch", { status: 200 }); },
};
"""


def _workers_error(e: CFError) -> CFError:
    t = str(e)
    if any(c in t for c in ("10000", "9109", "Authentication error", "Unauthorized", "10042")):
        return CFError("Tokenda Workers ruxsati yo'q: Cloudflare → API tokens → tokenni tahrirlang va "
                       "«Account · Workers Scripts · Edit», «Account · Workers KV Storage · Edit» hamda "
                       "«Zone · Workers Routes · Edit» qo'shing")
    return e


def watch_url(st: dict[str, Any]) -> str:
    """The panel's public /healthz the Worker probes: the login domain, else the first panel domain."""
    hosts = [x["host"] for x in st.get("sites") or [] if x.get("page") in LOGIN_PAGES]
    host = st.get("login_host") or (hosts[0] if hosts else "") or (st.get("sites") or [{}])[0].get("host", "")
    if not host:
        raise CFError("avval Domenlar sahifasida kamida bitta domen qo'shing — kuzatuvchi shu domen orqali tekshiradi")
    return f"https://{host}/healthz"


def set_watch(enabled: bool, bot_token: str = "", chats: Any = None, name: str = "ITC-HOST",
              requester: Requester | None = None, uploader: Uploader | None = None) -> dict[str, Any]:
    """Outage alert on/off. The bot token goes to Cloudflare as an encrypted Worker secret, never to state.json."""
    st = load_state()
    if not st.get("tunnel_id"):
        raise CFError("avval Cloudflare'ni ulang (Domenlar sahifasi)")
    cf = CF(_read_secret("api_token"), requester, uploader)
    acc = st["account_id"]
    if not enabled:
        try:
            cf.req("DELETE", f"/accounts/{acc}/workers/scripts/{WATCH_SCRIPT}?force=true", None)
        except CFError as e:
            if "10007" not in str(e) and "not found" not in str(e).lower():  # already gone is fine
                raise _workers_error(e)
        st["watch"] = {"enabled": False}
        save_state(st)
        return st["watch"]
    if not BOT_TOKEN_RE.match(bot_token or ""):
        raise CFError("Telegram bot ulanmagan — avval bot tokenini kiriting")
    ids = sorted({int(c) for c in (chats or []) if isinstance(c, int) or str(c).lstrip("-").isdigit()})
    if not ids:
        raise CFError("hech bir super admin Telegramni ulamagan — Profil → Telegramni ulash")
    url = watch_url(st)
    name = re.sub(r"[<>&\"]", "", str(name or "ITC-HOST"))[:40] or "ITC-HOST"
    try:
        spaces = cf.req("GET", f"/accounts/{acc}/storage/kv/namespaces?per_page=100", None) or []
        ns = next((x["id"] for x in spaces if x.get("title") == WATCH_SCRIPT), None)
        if ns is None:
            ns = cf.req("POST", f"/accounts/{acc}/storage/kv/namespaces", {"title": WATCH_SCRIPT})["id"]
        cf.upload(acc, WATCH_SCRIPT, {
            "main_module": "worker.js", "compatibility_date": "2024-09-23",
            "bindings": [
                {"type": "kv_namespace", "name": "KV", "namespace_id": ns},
                {"type": "secret_text", "name": "BOT_TOKEN", "text": bot_token},
                {"type": "plain_text", "name": "CHATS", "text": ",".join(map(str, ids))},
                {"type": "plain_text", "name": "URL", "text": url},
                {"type": "plain_text", "name": "NAME", "text": name},
            ]})
        cf.req("PUT", f"/accounts/{acc}/workers/scripts/{WATCH_SCRIPT}/schedules", [{"cron": "* * * * *"}])
    except CFError as e:
        raise _workers_error(e)
    try:  # no public workers.dev URL needed: it only runs on its schedule
        cf.req("POST", f"/accounts/{acc}/workers/scripts/{WATCH_SCRIPT}/subdomain", {"enabled": False})
    except CFError:
        pass
    st["watch"] = {"enabled": True, "url": url, "chats": len(ids), "at": int(time.time())}
    save_state(st)
    return st["watch"]


# ---------------------------------------------------------------- outage page
#
# When the server has no internet (power cut, ISP down) Cloudflare can't reach the tunnel and shows its
# own "Error 1033" page. This Worker sits in front of every project address: it passes each request
# through untouched, and only when Cloudflare itself can't reach the server (530 / no connection) it
# answers instead — a short page for people, JSON for APIs and webhooks (503 + Retry-After, so
# Telegram and other senders retry). A project's own errors (its 500s, 502s) are never hidden.
# Panel domains are left out, so the panel's own traffic never counts toward the free 100k/day,
# and each route is set to "fail open": past that limit requests go straight through as before.

OUTAGE_SCRIPT = "itc-host-outage"
OUTAGE_TITLE = "Vaqtinchalik server muammosi"
OUTAGE_TEXT = ("Diqqat: bu muammo loyihangizga emas, hostingga tegishli. Qisqa fursatda tuzatamiz. "
               "Kutganingiz uchun rahmat, kamchilik uchun uzr.")
OUTAGE_HTML = """<!doctype html>
<html lang="uz"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Vaqtinchalik server muammosi</title>
<style>
:root{color-scheme:dark light;--bg:#0b0b10;--card:#14141c;--line:#262633;--text:#f2f2f7;--muted:#a1a1b5;--accent:#8b5cf6;--warn:#f59e0b}
@media (prefers-color-scheme:light){:root{--bg:#f6f6fa;--card:#fff;--line:#e4e4ee;--text:#121217;--muted:#5b5b70}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px 16px;background:var(--bg);color:var(--text);
font:16px/1.6 Inter,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
.c{width:100%;max-width:520px;padding:36px 32px;border:1px solid var(--line);border-radius:20px;background:var(--card);text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.25)}
.i{width:64px;height:64px;margin:0 auto 20px;display:grid;place-items:center;border-radius:18px;background:rgba(245,158,11,.12);color:var(--warn)}
.i svg{width:32px;height:32px;animation:p 2.4s ease-in-out infinite}@keyframes p{50%{opacity:.45}}
h1{margin:0 0 12px;font-size:24px;line-height:1.25}p{margin:0 0 10px;color:var(--muted)}
.n{margin:18px 0;padding:12px 14px;border-radius:12px;background:rgba(139,92,246,.1);color:var(--text);font-size:14.5px}
.o{margin-top:18px;padding-top:16px;border-top:1px solid var(--line);font-size:13px;color:var(--muted)}
.b{display:inline-flex;align-items:center;gap:8px;margin-top:16px;font-size:13px;color:var(--muted)}
.d{width:8px;height:8px;border-radius:50%;background:var(--warn);animation:p 1.2s infinite}
.l{margin-top:22px;font-weight:800;letter-spacing:.06em;font-size:13px;color:var(--accent)}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}
</style></head><body><main class="c" role="alert">
<div class="i"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
<path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg></div>
<h1>Vaqtinchalik server muammosi</h1>
<div class="n"><b>Diqqat:</b> bu muammo loyihangizga emas, hostingga tegishli.</div>
<p>Qisqa fursatda tuzatamiz.</p>
<p>Kutganingiz uchun rahmat, kamchilik uchun uzr.</p>
<div class="o">Временная проблема с сервером хостинга — скоро исправим.<br>Temporary hosting server issue — we will fix it shortly.</div>
<div class="b"><span class="d"></span><span id="t">Sahifa 30 soniyada o'zi yangilanadi</span></div>
<div class="l">ITC-HOST</div>
</main><script>let s=30;const t=document.getElementById("t");setInterval(()=>{s--;if(s<=0)location.reload();else t.textContent="Sahifa "+s+" soniyada o'zi yangilanadi"},1000)</script>
</body></html>"""
OUTAGE_JS = (
    "const HTML = " + json.dumps(OUTAGE_HTML) + ";\n"
    "const MSG = " + json.dumps(f"{OUTAGE_TITLE}. {OUTAGE_TEXT}") + ";\n" + r"""
function down(req) {
  const url = new URL(req.url);
  const accept = req.headers.get("accept") || "";
  const api = !["GET", "HEAD"].includes(req.method) || url.pathname.startsWith("/api")
    || (accept.includes("json") && !accept.includes("text/html"));
  const headers = { "retry-after": "60", "cache-control": "no-store", "x-itc-host": "outage" };
  if (api) {
    return new Response(JSON.stringify({ error: "server_unavailable", message: MSG }), {
      status: 503, headers: { ...headers, "content-type": "application/json; charset=utf-8" } });
  }
  return new Response(req.method === "HEAD" ? null : HTML, {
    status: 503, headers: { ...headers, "content-type": "text/html; charset=utf-8" } });
}

export default {
  async fetch(req) {
    let r;
    try {
      r = await fetch(req);
    } catch (e) {
      return down(req);  // Cloudflare could not reach the server at all
    }
    // 530 = Cloudflare's own "origin unreachable" (tunnel 1033): the hosting is down, not the project
    if (r.status === 530) return down(req);
    return r;
  },
};
""")


def _outage_hosts(st: dict[str, Any]) -> list[str]:
    """Project addresses only: never the panel's own domains or the GitHub webhook host."""
    skip = {x["host"] for x in st.get("sites") or []} | {hooks_host(st), st.get("login_host") or ""}
    skip |= set(st.get("custom") or {}) | {custom_target(st)}  # not in our zones: no Worker route there
    return sorted(h for h in st.get("hosts") or [] if h not in skip)


def _zone_of(st: dict[str, Any], host: str) -> str | None:
    zones = {st.get("domain", ""): st.get("zone_id", ""), **(st.get("zones") or {})}
    best = max((a for a in zones if a and (host == a or host.endswith("." + a))), key=len, default=None)
    return zones[best] if best else None


def _outage_routes(cf: CF, st: dict[str, Any], enabled: bool) -> dict[str, Any]:
    """Make the Worker's routes match the project hosts (or remove them all). Never touches routes
    that belong to another Worker."""
    want: dict[str, set[str]] = {}
    if enabled:
        for h in _outage_hosts(st):
            zid = _zone_of(st, h)
            if zid:
                want.setdefault(zid, set()).add(f"{h}/*")
    zids = {z for z in [st.get("zone_id"), *(st.get("zones") or {}).values()] if z} | set(want)
    made, removed, busy = [], [], []
    for zid in sorted(zids):
        have = cf.req("GET", f"/zones/{zid}/workers/routes", None) or []
        ours = {r["pattern"]: r["id"] for r in have if r.get("script") == OUTAGE_SCRIPT}
        others = {r["pattern"] for r in have if r.get("script") != OUTAGE_SCRIPT}
        for pat, rid in ours.items():
            if pat not in want.get(zid, set()):
                cf.req("DELETE", f"/zones/{zid}/workers/routes/{rid}", None)
                removed.append(pat)
        for pat in sorted(want.get(zid, set())):
            if pat in ours:
                continue
            if pat in others:
                busy.append(pat)  # the user's own Worker already serves it
                continue
            cf.req("POST", f"/zones/{zid}/workers/routes",
                   {"pattern": pat, "script": OUTAGE_SCRIPT, "request_limit_fail_open": True})
            made.append(pat)
    return {"routes": sum(len(v) for v in want.values()) - len(busy), "created": made, "removed": removed, "skipped": busy}


def set_outage(enabled: bool, requester: Requester | None = None, uploader: Uploader | None = None) -> dict[str, Any]:
    """Outage page on/off for every project address."""
    st = load_state()
    if not st.get("tunnel_id"):
        raise CFError("avval Cloudflare'ni ulang (Domenlar sahifasi)")
    cf = CF(_read_secret("api_token"), requester, uploader)
    acc = st["account_id"]
    try:
        if enabled:
            cf.upload(acc, OUTAGE_SCRIPT, {"main_module": "worker.js", "compatibility_date": "2024-09-23", "bindings": []}, OUTAGE_JS)
            res = _outage_routes(cf, st, True)
        else:
            res = _outage_routes(cf, st, False)
            try:
                cf.req("DELETE", f"/accounts/{acc}/workers/scripts/{OUTAGE_SCRIPT}?force=true", None)
            except CFError as e:
                if "10007" not in str(e) and "not found" not in str(e).lower():
                    raise
    except CFError as e:
        raise _workers_error(e)
    if enabled:
        try:  # the Worker only runs on our routes, never on a public workers.dev address
            cf.req("POST", f"/accounts/{acc}/workers/scripts/{OUTAGE_SCRIPT}/subdomain", {"enabled": False})
        except CFError:
            pass
    st["outage"] = {"enabled": bool(enabled), "at": int(time.time()), "routes": res["routes"]}
    save_state(st)
    return {**outage_status(), **res}


def outage_status() -> dict[str, Any]:
    st = load_state()
    o = dict(st.get("outage") or {"enabled": False})
    o.update(configured=bool(st.get("tunnel_id")), hosts=_outage_hosts(st), title=OUTAGE_TITLE, text=OUTAGE_TEXT, html=OUTAGE_HTML)
    return o


def watch_status() -> dict[str, Any]:
    st = load_state()
    w = dict(st.get("watch") or {"enabled": False})
    w["configured"] = bool(st.get("tunnel_id"))
    try:
        w["target"] = watch_url(st) if w["configured"] else ""
    except CFError:
        w["target"] = ""
    return w


def status(requester: Requester | None = None) -> dict[str, Any]:
    st = load_state()
    if not st.get("tunnel_id"):
        return {"configured": False}
    out = {k: st.get(k) for k in ("domain", "panel_host", "hosts", "emails", "root_app", "team", "sites", "login_host")}
    if st.get("sites") is not None:  # ITC-HOST panel: where people sign in, not the legacy panel.<domain>
        out["panel_host"] = st.get("login_host") or next((x["host"] for x in st["sites"] if x.get("page") in LOGIN_PAGES), "")
    out.update(configured=True, panel_access=st.get("panel_access", True), apps_domain=apps_domain(st),
               hooks_host=hooks_host(st), aliases=st.get("aliases") or {},
               custom={h: {"app": c.get("app"), "status": c.get("status")} for h, c in (st.get("custom") or {}).items()},
               custom_target=custom_target(st), target=f"{st['tunnel_id']}.cfargotunnel.com",
               token_at=st.get("token_at"))
    try:
        cf = CF(_read_secret("api_token"), requester)
        out.update(cf.tunnel_status(st["account_id"], st["tunnel_id"]))
        out["zones"] = cf.zone_names(st["account_id"])
    except (CFError, OSError) as e:
        out.update(status="unknown", error=str(e)[:200])
    return out


# ---------------------------------------------------------------- zones: domains in the Cloudflare account

ZONE_ID_RE = re.compile(r"^[0-9a-f]{32}$")
ZONE_KEYS = ("id", "name", "status", "name_servers", "original_name_servers", "original_registrar", "created_on", "activated_on")


def _zone_view(z: dict[str, Any]) -> dict[str, Any]:
    out = {k: z.get(k) for k in ZONE_KEYS}
    out["plan"] = (z.get("plan") or {}).get("name", "")
    out["paused"] = bool(z.get("paused"))
    return out


def _zone_error(e: CFError) -> CFError:
    s = str(e)
    if "1061" in s or "already exists" in s:
        return CFError("Bu domen Cloudflare'da allaqachon bor (shu yoki boshqa akkauntda)")
    if "1049" in s or "not a registered domain" in s:
        return CFError("Bu domen ro'yxatdan o'tmagan yoki noto'g'ri yozilgan — avval registratordan sotib oling")
    if "1099" in s or "subdomain" in s.lower():
        return CFError("Faqat asosiy domen qo'shiladi (masalan misol.uz, panel.misol.uz emas)")
    if "9109" in s or "10000" in s or "Unauthorized" in s:
        return CFError("Tokenda «Zone · Zone · Edit» ruxsati yo'q: dash.cloudflare.com → API Tokens → tokenni tahrirlab qo'shing")
    return e


def _account(requester: Requester | None) -> tuple[CF, str]:
    st = load_state()
    if not st.get("account_id"):
        raise CFError("avval Cloudflare'ni ulang (API token)")
    return CF(_read_secret("api_token"), requester), st["account_id"]


def zones(requester: Requester | None = None) -> dict[str, Any]:
    """Every domain (zone) in the connected Cloudflare account, with its activation state."""
    cf, acc = _account(requester)
    r = cf.req("GET", f"/zones?account.id={acc}&per_page=50&order=name", None) or []
    return {"zones": [_zone_view(z) for z in r], "main": load_state().get("domain", "")}


def add_zone(name: str, scan: bool = True, requester: Requester | None = None) -> dict[str, Any]:
    """Cloudflare's "Add a domain": the zone starts as pending until the registrar points it at
    the two Cloudflare nameservers returned here. scan = import the domain's existing DNS records."""
    name = str(name or "").strip().lower().rstrip(".")
    name = re.sub(r"^https?://", "", name).split("/")[0]
    if name.startswith("www."):
        name = name[4:]
    if not HOST_RE.match(name):
        raise CFError("Domen noto'g'ri: masalan misol.uz")
    cf, acc = _account(requester)
    try:
        z = cf.req("POST", "/zones", {"name": name, "account": {"id": acc}, "type": "full", "jump_start": bool(scan)})
    except CFError as e:
        raise _zone_error(e)
    return _zone_view(z or {})


def check_zone(zid: str, requester: Requester | None = None) -> dict[str, Any]:
    """Ask Cloudflare to look at the nameservers again now (instead of waiting for its own schedule)."""
    if not ZONE_ID_RE.match(str(zid or "")):
        raise CFError("zona id noto'g'ri")
    cf, acc = _account(requester)
    z = cf.req("GET", f"/zones/{zid}", None) or {}
    if (z.get("account") or {}).get("id") != acc:
        raise CFError("bu domen ulangan Cloudflare akkauntida emas")
    if z.get("status") == "pending":
        try:
            cf.req("PUT", f"/zones/{zid}/activation_check", None)
        except CFError as e:
            if "1224" not in str(e):  # "checked recently": not an error for us, the state below says enough
                raise
        z = cf.req("GET", f"/zones/{zid}", None) or z
    return _zone_view(z)


# ---------------------------------------------------------------- custom domains (Cloudflare for SaaS)
#
# A project owner connects a domain that is NOT in this Cloudflare account (shop.uz at any registrar):
#   1. the panel creates a Cloudflare for SaaS "custom hostname" for it on the projects' zone;
#   2. the owner adds  CNAME  shop.uz → cname.<apps_domain>  at their DNS provider;
#   3. Cloudflare checks the CNAME (that is the proof of ownership: only the domain's owner can add it),
#      issues the HTTPS certificate and starts sending the traffic through our tunnel.
# cname.<apps_domain> is a proxied record → the tunnel, and also the zone's SaaS fallback origin: the panel
# publishes the record first and then sets it as the fallback origin, with the first domain (nothing to fill in
# by hand). At CUSTOM_WARN_AT domains the super admins hear once; past CUSTOM_MAX the panel adds none.
# Until both checks pass nothing reaches the project; a claim nobody completes is dropped after a week,
# so nobody can hold a domain they do not own. Token permission: Zone · SSL and Certificates · Edit.

CUSTOM_LABEL = "cname"          # cname.<apps_domain>: the CNAME target and the SaaS fallback origin
CUSTOM_PER_APP = 5
CUSTOM_MAX = 100                # Cloudflare for SaaS includes 100 custom hostnames for free: never go past it
CUSTOM_WARN_AT = 75             # the super admins hear once when the server's own domains reach this many
CUSTOM_PENDING_TTL = 7 * 86400  # an unfinished claim is released after a week
SSL_FAILED = {"validation_timed_out", "issuance_timed_out", "deleted", "expired", "deactivated"}
CH_ID_RE = re.compile(r"^[0-9a-f-]{20,64}$")


def custom_target(st: dict[str, Any]) -> str:
    return f"{CUSTOM_LABEL}.{apps_domain(st)}" if apps_domain(st) else ""


def custom_of(app: str, st: dict[str, Any] | None = None) -> list[str]:
    """Every custom domain claimed for a project (pending too: Cloudflare sends nothing before it is verified)."""
    st = load_state() if st is None else st
    return sorted(h for h, c in (st.get("custom") or {}).items() if c.get("app") == app)


def _custom_view(host: str, c: dict[str, Any], st: dict[str, Any]) -> dict[str, Any]:
    return {"host": host, "app": c.get("app"), "status": c.get("status", "pending"), "ssl": c.get("ssl", ""),
            "target": custom_target(st), "txt": c.get("txt"), "error": c.get("error", ""),
            "added": c.get("added"), "checked": c.get("checked"), "apex": host.count(".") == 1}


def _status_of(r: dict[str, Any]) -> tuple[str, str, str]:
    """(our status, ssl status, the first error Cloudflare reported) for a custom hostname object."""
    ssl = r.get("ssl") or {}
    ssl_st = str(ssl.get("status") or "")
    errs = [*(r.get("verification_errors") or []), *(e.get("message", "") for e in ssl.get("validation_errors") or [])]
    err = str(next((e for e in errs if e), ""))[:200]
    if r.get("status") == "active" and ssl_st == "active":
        return "active", ssl_st, ""
    if r.get("status") in ("moved", "deleted", "blocked") or ssl_st in SSL_FAILED:
        return "failed", ssl_st, err or str(r.get("status") or ssl_st)
    return "pending", ssl_st, err


def _apply_cf(c: dict[str, Any], r: dict[str, Any]) -> None:
    c["status"], c["ssl"], c["error"] = _status_of(r)
    c["id"] = r.get("id") or c.get("id")
    ov = r.get("ownership_verification") or {}
    c["txt"] = {"name": ov["name"], "value": ov["value"]} if ov.get("name") and ov.get("value") else c.get("txt")
    c["checked"] = int(time.time())


def _saas_error(e: CFError) -> CFError:
    s = str(e)
    if "10000" in s or "9109" in s or "Unauthorized" in s or "permission" in s.lower():
        return CFError("Cloudflare tokenida «Zone · SSL and Certificates · Edit» ruxsati yo'q — tokenni yangilang")
    if "1407" in s or "1450" in s or "not enabled" in s.lower() or "saas" in s.lower() and "enable" in s.lower():
        return CFError("Cloudflare for SaaS yoqilmagan: dash.cloudflare.com → domen → SSL/TLS → Custom Hostnames → Enable")
    return e


def clean_custom_host(raw: Any, app: str, st: dict[str, Any], account_zones: list[str] | None = None) -> str:
    """A domain a project owner may connect: valid, not ours, not taken by anyone (raises CFError otherwise)."""
    host = _host(raw)
    if host.startswith("*."):
        raise CFError("wildcard (*.) domenlar qo'llab-quvvatlanmaydi")
    if not HOST_RE.match(host):
        raise CFError(f"domen noto'g'ri: {host or '-'} (masalan shop.uz yoki www.shop.uz)")
    ours = {st.get("domain", ""), apps_domain(st), *(st.get("zones") or {}), *(account_zones or [])}
    if any(z and (host == z or host.endswith("." + z)) for z in ours):
        raise CFError(f"{host} ITC-HOST domeni — bunday manzilni administrator «qo'shimcha domen» sifatida beradi")
    taken = {x["host"] for x in st.get("sites") or []} | {hooks_host(st), st.get("login_host") or ""}
    taken |= {h for hs in (st.get("aliases") or {}).values() for h in hs}
    if host in taken:
        raise CFError(f"{host} band")
    other = (st.get("custom") or {}).get(host)
    if other and other.get("app") != app:
        raise CFError(f"{host} boshqa loyihaga ulangan")
    return host


def _saas(requester: Requester | None) -> tuple[CF, dict[str, Any], str]:
    st = load_state()
    if not st.get("tunnel_id"):
        raise CFError("server hali Cloudflare'ga ulanmagan — administrator Domenlar sahifasida ulaydi")
    zid = _zone_of(st, apps_domain(st))
    if not zid:
        raise CFError("loyihalar domeni zonasi topilmadi — administrator Domenlar sahifasini bir marta saqlasin")
    return CF(_read_secret("api_token"), requester), st, zid


def _ensure_fallback(cf: CF, st: dict[str, Any], zid: str, requester: Requester | None = None) -> dict[str, Any]:
    """cname.<apps_domain> becomes the zone's fallback origin (once; again if the projects' domain moved).
    Cloudflare takes only a proxied record of the zone, so the record → tunnel is published first (sync reads
    custom_fallback), then the origin is set. It may stay pending for a few minutes: hostnames can still be
    added meanwhile, they only finish verifying once it is active. Returns the state as saved."""
    target = custom_target(st)
    if st.get("custom_fallback") == target:
        return st
    prev = st.get("custom_fallback")
    save_state({**st, "custom_fallback": target})
    try:
        sync(requester=requester)
        try:
            r = cf.req("PUT", f"/zones/{zid}/custom_hostnames/fallback_origin", {"origin": target}) or {}
        except CFError as e:
            raise _saas_error(e)
    except Exception:
        back = load_state()
        if prev:
            back["custom_fallback"] = prev
        else:
            back.pop("custom_fallback", None)
        save_state(back)
        try:  # the record goes again if nothing else needs it
            sync(requester=requester)
        except Exception:  # noqa: BLE001
            pass
        raise
    st = load_state()
    st["custom_fallback_status"] = str((r if isinstance(r, dict) else {}).get("status") or "")
    save_state(st)
    return st


def _fallback_status(cf: CF, st: dict[str, Any], zid: str) -> None:
    """Cloudflare's word on the fallback origin (pending_deployment / active / error …), kept for the panel."""
    if not st.get("custom_fallback") or st.get("custom_fallback_status") == "active":
        return
    try:
        r = cf.req("GET", f"/zones/{zid}/custom_hostnames/fallback_origin", None) or {}
    except CFError:
        return
    if isinstance(r, dict):
        st["custom_fallback_status"] = str(r.get("status") or "")
        errs = [str(x) for x in r.get("errors") or [] if x]
        st["custom_fallback_error"] = errs[0][:200] if errs else ""


def _usage(st: dict[str, Any]) -> dict[str, Any]:
    n = len(st.get("custom") or {})
    return {"total": n, "max": CUSTOM_MAX, "warn_at": CUSTOM_WARN_AT,
            "fallback": st.get("custom_fallback_status", "") if st.get("custom_fallback") else "",
            "fallback_error": st.get("custom_fallback_error", "")}


def _crossed(st: dict[str, Any]) -> bool:
    """True once when the domains reach CUSTOM_WARN_AT; armed again only after they drop below it."""
    n = len(st.get("custom") or {})
    if n < CUSTOM_WARN_AT:
        st.pop("custom_warned", None)
        return False
    if st.get("custom_warned"):
        return False
    st["custom_warned"] = int(time.time())
    return True


def custom_list(app: str | None = None, refresh: bool = False, requester: Requester | None = None) -> dict[str, Any]:
    """The custom domains (of one project, or all). refresh: ask Cloudflare about every one not yet live,
    and release claims nobody finished in a week. Returns released hosts so the caller can re-route."""
    st = load_state()
    custom: dict[str, dict[str, Any]] = dict(st.get("custom") or {})
    released: list[str] = []
    if refresh and st.get("tunnel_id") and any(c.get("status") != "active" for c in custom.values()):
        cf, st, zid = _saas(requester)
        _fallback_status(cf, st, zid)
        custom = dict(st.get("custom") or {})
        now = time.time()
        for host, c in sorted(custom.items()):
            if app is not None and c.get("app") != app or c.get("status") == "active":
                continue
            if now - (c.get("added") or now) > CUSTOM_PENDING_TTL:
                _delete_ch(cf, zid, c.get("id"))
                del custom[host]
                released.append(host)
                continue
            if c.get("id"):
                try:
                    _apply_cf(c, cf.req("GET", f"/zones/{zid}/custom_hostnames/{c['id']}", None) or {})
                except CFError as e:
                    c["error"] = str(_saas_error(e))[:200]
        st["custom"] = custom
        _crossed(st)
        save_state(st)
    items = [_custom_view(h, c, st) for h, c in sorted(custom.items()) if app is None or c.get("app") == app]
    return {"domains": items, "target": custom_target(st), "configured": bool(st.get("tunnel_id")),
            "per_app": CUSTOM_PER_APP, "released": released, **_usage(st)}


def _delete_ch(cf: CF, zid: str, cid: Any) -> None:
    if not cid or not CH_ID_RE.match(str(cid)):
        return
    try:
        cf.req("DELETE", f"/zones/{zid}/custom_hostnames/{cid}", None)
    except CFError as e:
        if "1436" not in str(e) and "not found" not in str(e).lower() and "404" not in str(e):
            raise _saas_error(e)


def custom_add(app: str, raw_host: Any, by: str = "", requester: Requester | None = None,
               rehost: Callable[[Callable[[str], list[str]]], None] | None = None) -> dict[str, Any]:
    """Claim a domain for a project: Cloudflare custom hostname (HTTP validation through the CNAME),
    then the project's routes and the tunnel learn the new host."""
    if not APP_NAME_RE.match(app or ""):
        raise CFError("loyiha nomi noto'g'ri")
    cf, st, zid = _saas(requester)
    host = clean_custom_host(raw_host, app, st, cf.zone_names(st["account_id"]))
    custom: dict[str, dict[str, Any]] = dict(st.get("custom") or {})
    if host in custom:
        return {"domain": _custom_view(host, custom[host], st), "existing": True}
    if len(custom_of(app, st)) >= CUSTOM_PER_APP:
        raise CFError(f"bitta loyihaga ko'pi bilan {CUSTOM_PER_APP} ta domen ulanadi")
    if len(custom) >= CUSTOM_MAX:
        raise CFError(f"serverdagi o'z domenlari chegarasiga ({CUSTOM_MAX} ta) yetildi — administratorga yozing")
    st = _ensure_fallback(cf, st, zid, requester)
    custom = dict(st.get("custom") or {})
    body = {"hostname": host, "ssl": {"method": "http", "type": "dv", "settings": {"min_tls_version": "1.2"}}}
    try:
        r = cf.req("POST", f"/zones/{zid}/custom_hostnames", body) or {}
    except CFError as e:
        if "1406" not in str(e) and "already exists" not in str(e).lower():
            raise _saas_error(e)
        # left over from an earlier claim of ours that was not saved: take it over
        found = cf.req("GET", f"/zones/{zid}/custom_hostnames?hostname={host}", None) or []
        if not found:
            raise _saas_error(e)
        r = found[0]
    c: dict[str, Any] = {"app": app, "added": int(time.time()), "by": str(by)[:64]}
    _apply_cf(c, r)
    custom[host] = c
    st["custom"] = custom
    prev = load_state()
    warn = _crossed(st)
    save_state(st)
    try:
        if rehost:
            rehost(lambda a: app_hosts(a, apps_domain(st), st))
        sync(requester=requester)
    except Exception:
        save_state({**prev, "custom_fallback": st.get("custom_fallback")})
        _delete_ch(cf, zid, c.get("id"))
        raise
    return {"domain": _custom_view(host, c, st), "existing": False, "warn": warn, **_usage(st)}


def custom_check(app: str, raw_host: Any, requester: Requester | None = None) -> dict[str, Any]:
    """Ask Cloudflare now (the owner just added the CNAME); a timed-out certificate is retried."""
    cf, st, zid = _saas(requester)
    host = _host(raw_host)
    c = (st.get("custom") or {}).get(host)
    if not c or c.get("app") != app:
        raise CFError("bu domen loyihaga ulanmagan")
    try:
        r = cf.req("GET", f"/zones/{zid}/custom_hostnames/{c['id']}", None) or {}
        if (r.get("ssl") or {}).get("status") in ("validation_timed_out", "issuance_timed_out"):
            r = cf.req("PATCH", f"/zones/{zid}/custom_hostnames/{c['id']}",
                       {"ssl": {"method": "http", "type": "dv", "settings": {"min_tls_version": "1.2"}}}) or r
    except CFError as e:
        raise _saas_error(e)
    _apply_cf(c, r)
    st["custom"] = {**(st.get("custom") or {}), host: c}
    save_state(st)
    return {"domain": _custom_view(host, c, st)}


def custom_remove(app: str, raw_host: Any, requester: Requester | None = None,
                  rehost: Callable[[Callable[[str], list[str]]], None] | None = None) -> dict[str, Any]:
    cf, st, zid = _saas(requester)
    host = _host(raw_host)
    custom: dict[str, dict[str, Any]] = dict(st.get("custom") or {})
    c = custom.get(host)
    if not c or c.get("app") != app:
        raise CFError("bu domen loyihaga ulanmagan")
    _delete_ch(cf, zid, c.get("id"))
    del custom[host]
    st["custom"] = custom
    _crossed(st)
    save_state(st)
    if rehost:
        rehost(lambda a: app_hosts(a, apps_domain(st), st))
    sync(requester=requester)
    return {"removed": host}
