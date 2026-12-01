#!/usr/bin/python3
# Managed by mirkomil-server — edits are overwritten by install.sh
"""itc — manage your ITC-HOST services from your own terminal.

Talks to the panel gateway over its local socket. The gateway knows who you are from the
kernel (your Linux user dev<N>), so there is no token to leak, and every action goes through
the same checks as the panel: only your services, only your CPU/RAM share.
"""
import http.client
import json
import os
import socket
import sys
from urllib.parse import quote

SOCK = os.environ.get("ITC_SOCKET", "/run/itc-host/dev.sock")
PLANS = {"mikro": (128, 0.1), "kichik": (256, 0.25), "standart": (512, 0.5), "orta": (1024, 1.0), "katta": (2048, 2.0)}
B, D, G, R, Y, M, X = "\033[1m", "\033[2m", "\033[32m", "\033[31m", "\033[33m", "\033[35m", "\033[0m"
if not sys.stdout.isatty():
    B = D = G = R = Y = M = X = ""

HELP = f"""{B}itc{X} — servislaringizni terminaldan boshqarish

  {B}itc ls{X}                         servislar: holati, rejasi, manzili
  {B}itc info{X} <servis>              batafsil: repo, branch, reja, oxirgi deploy
  {B}itc logs{X} <servis> [-n 200]     ishlayotgan konteyner loglari
  {B}itc deploys{X} <servis>           deploy tarixi
  {B}itc deploy{X} <servis>            oxirgi commitni deploy qilish
  {B}itc restart|stop|start{X} <servis>
  {B}itc rollback{X} <servis> <id>     muvaffaqiyatli eski deployga qaytish
  {B}itc env{X} <servis>               o'zgaruvchilar (faqat kalitlar)
  {B}itc env set{X} <servis> K=V ...   qo'shish / o'zgartirish (keyin deploy qiling)
  {B}itc env rm{X} <servis> K ...      o'chirish
  {B}itc plan{X} <servis> [reja]       resurs rejasi: {", ".join(PLANS)}
  {B}itc files{X} <servis> [papka]     kod fayllari
  {B}itc cat{X} <servis> <fayl>        faylni o'qish
  {B}itc put{X} <servis> <fayl> [mahalliy-fayl]   faylni yozish (avto-deploy o'chiq bo'lsa)
  {B}itc usage{X}                      ulushingiz va band qilingani
  {B}itc server{X}                     servislaringiz ishlayotgan server

Konteyner ichiga kirish: panelda servis → Shell.
"""


class UnixHTTP(http.client.HTTPConnection):
    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(SOCK)


def die(msg, code=1):
    print(f"{R}xato:{X} {msg}", file=sys.stderr)
    sys.exit(code)


ERR = {
    "not_developer": "bu buyruq faqat dasturchi terminalida ishlaydi",
    "project": "bu servisga huquqingiz yo'q (yoki bu amal uchun egasi bo'lish kerak)",
    "plan": f"faqat standart rejalar: {', '.join(PLANS)}",
    "over_quota_mem": "RAM ulushingiz yetmaydi — boshqa servislaringiz bilan birga ulushdan oshadi",
    "over_quota_cpu": "CPU ulushingiz yetmaydi — boshqa servislaringiz bilan birga ulushdan oshadi",
}


def call(method, path, body=None, timeout=60):
    c = UnixHTTP("itc", timeout=timeout)
    try:
        c.request(method, path, body=json.dumps(body) if body is not None else None,
                  headers={"Content-Type": "application/json"} if body is not None else {})
        r = c.getresponse()
        raw = r.read()
    except (FileNotFoundError, ConnectionRefusedError):
        die("panel bilan aloqa yo'q (gateway ishlamayapti yoki eski versiya)")
    except socket.timeout:
        die("javob kelmadi (vaqt tugadi)")
    try:
        data = json.loads(raw or b"{}")
    except ValueError:
        data = {"error": raw.decode(errors="replace")[:200]}
    if r.status >= 400:
        e = str(data.get("error") or data.get("detail") or f"HTTP {r.status}") if isinstance(data, dict) else f"HTTP {r.status}"
        die(ERR.get(e, e))
    return data


def need(args, n, usage):
    if len(args) < n:
        die(f"foydalanish: itc {usage}", 2)


def app_path(name, sub=""):
    if not name.replace("-", "").isalnum():
        die("servis nomi noto'g'ri", 2)
    return f"/api/v1/apps/{name}" + (f"/{sub}" if sub else "")


def plan_of(a):
    for k, (m, c) in PLANS.items():
        if a.get("mem_mb") == m and float(a.get("cpus") or 0) == c:
            return k
    return f"maxsus ({a.get('mem_mb')} MB · {a.get('cpus')} CPU)"


def state(a):
    d = a.get("last_deploy") or {}
    if d.get("state") == "running":
        return f"{Y}build{X}"
    if a.get("stats"):
        return f"{G}ishlayapti{X}"
    if d.get("state") == "failed":
        return f"{R}xato{X}"
    return f"{D}to'xtagan{X}"


def cmd_ls(_):
    apps = call("GET", "/api/v1/apps").get("apps", [])
    if not apps:
        print("Hali servis yo'q. Panelda «Yangi loyiha» bilan yarating.")
        return
    w = max(len(a["name"]) for a in apps)
    for a in apps:
        role = "" if a.get("my_role") in (None, "owner") else f" {D}[{a['my_role']}]{X}"
        print(f"  {B}{a['name']:<{w}}{X}  {state(a):<20}  {plan_of(a):<10}  {D}{a.get('url') or '—'}{X}{role}")


def cmd_info(args):
    need(args, 1, "info <servis>")
    a = call("GET", app_path(args[0]))
    d = (a.get("deploys") or [{}])[0] if a.get("deploys") else {}
    rows = [("Holat", state(a)), ("Reja", plan_of(a)), ("Repo", a.get("repo")), ("Branch", a.get("branch")),
            ("Manzil", a.get("url") or "—"), ("Avto-deploy", "yoqilgan" if a.get("autodeploy") else "o'chiq"),
            ("Huquqingiz", a.get("my_role") or "owner"), ("O'zgaruvchilar", str(len(a.get("env") or []))),
            ("Oxirgi deploy", f"{d.get('id', '—')} · {d.get('state', '')} {d.get('error') or ''}".strip())]
    for k, v in rows:
        print(f"  {D}{k:<15}{X} {v}")


def cmd_logs(args):
    need(args, 1, "logs <servis> [-n 200]")
    n = int(args[args.index("-n") + 1]) if "-n" in args else 200
    print(call("GET", app_path(args[0], f"logs?lines={max(10, min(n, 2000))}")).get("text", ""), end="")


def cmd_deploys(args):
    need(args, 1, "deploys <servis>")
    a = call("GET", app_path(args[0]))
    live = (a.get("current") or {}).get("deploy_id")
    for d in a.get("deploys", [])[:15]:
        mark = f"{G}● faol{X}" if d["id"] == live else d.get("state", "")
        print(f"  {d['id']}  {mark:<18} {D}{(d.get('commit') or '')[:7]}{X}  {d.get('message') or d.get('error') or ''}")


def cmd_deploy(args):
    need(args, 1, "deploy <servis>")
    r = call("POST", app_path(args[0], "deploy"), {}, timeout=120)
    print(f"{G}Deploy boshlandi{X} {r.get('deploy_id', '')} — kuzatish: itc deploys {args[0]}")


def control(op):
    def run(args):
        need(args, 1, f"{op} <servis>")
        call("POST", app_path(args[0], "control"), {"op": op}, timeout=120)
        print(f"{G}OK{X} {args[0]}: {op}")
    return run


def cmd_rollback(args):
    need(args, 2, "rollback <servis> <deploy-id>")
    call("POST", app_path(args[0], "rollback"), {"deploy_id": args[1]}, timeout=120)
    print(f"{G}Qaytarish boshlandi{X} → {args[1]}")


def cmd_env(args):
    if args and args[0] in ("set", "rm"):
        verb, rest = args[0], args[1:]
        need(rest, 2, f"env {verb} <servis> " + ("KEY=VALUE ..." if verb == "set" else "KEY ..."))
        name, items = rest[0], rest[1:]
        keys = [e["key"] for e in call("GET", app_path(name)).get("env", [])]
        if verb == "set":
            new = {}
            for it in items:
                k, eq, v = it.partition("=")
                if not eq:
                    die(f"'{it}' — KEY=VALUE ko'rinishida yozing", 2)
                new[k] = v
            body = {"env": new, "keep": [k for k in keys if k not in new]}
        else:
            missing = [k for k in items if k not in keys]
            if missing:
                die(f"bunday kalit yo'q: {', '.join(missing)}", 2)
            body = {"env": {}, "keep": [k for k in keys if k not in items]}
        out = call("POST", app_path(name, "env"), body)
        print(f"{G}Saqlandi{X} ({len(out.get('env', []))} ta kalit). Kuchga kirishi uchun: itc deploy {name}")
        return
    need(args, 1, "env <servis>")
    for e in call("GET", app_path(args[0])).get("env", []):
        print(f"  {e['key']}  {D}{'•' * min(12, e.get('length') or 8)}{X}")


def cmd_plan(args):
    need(args, 1, "plan <servis> [reja]")
    if len(args) == 1:
        a = call("GET", app_path(args[0]))
        print(f"  Hozir: {B}{plan_of(a)}{X}")
        for k, (m, c) in PLANS.items():
            print(f"  {k:<9} {m:>5} MB · {c} CPU")
        return
    p = args[1].lower().replace("'", "")
    if p not in PLANS:
        die(f"reja: {', '.join(PLANS)}", 2)
    m, c = PLANS[p]
    call("POST", app_path(args[0], "settings"), {"mem_mb": m, "cpus": c})
    print(f"{G}Reja: {p}{X} ({m} MB · {c} CPU). Kuchga kirishi uchun: itc deploy {args[0]}")


def cmd_files(args):
    need(args, 1, "files <servis> [papka]")
    q = f"?path={quote(args[1])}" if len(args) > 1 else ""
    r = call("GET", app_path(args[0], "files") + q)
    for it in r.get("items") or []:
        print(f"  {B + it['name'] + '/' + X if it.get('dir') else it['name']}")
    if not r.get("editable"):
        print(f"{D}  (avto-deploy yoqilgan: kod GitHub'dan olinadi, bu yerda tahrirlab bo'lmaydi){X}")


def cmd_cat(args):
    need(args, 2, "cat <servis> <fayl>")
    print(call("GET", app_path(args[0], f"file?path={quote(args[1])}")).get("content", ""), end="")


def cmd_put(args):
    need(args, 2, "put <servis> <fayl> [mahalliy-fayl]")
    content = open(args[2], encoding="utf-8").read() if len(args) > 2 else sys.stdin.read()
    call("POST", app_path(args[0], "files"), {"path": args[1], "content": content})
    print(f"{G}Yozildi{X} {args[1]}. Kuchga kirishi uchun: itc deploy {args[0]}")


def cmd_usage(_):
    u = call("GET", "/api/me/usage")
    apps = [a for a in call("GET", "/api/v1/apps").get("apps", []) if a.get("my_role") in (None, "owner")]
    mem, cpu = sum(a.get("mem_mb") or 0 for a in apps), sum(float(a.get("cpus") or 0) for a in apps)
    print(f"  Servislar   {u.get('projects_owned')} / {u.get('projects_max')}")
    print(f"  RAM         {mem} MB ajratilgan")
    print(f"  CPU         {cpu:g} yadro ajratilgan")
    if u.get("limit"):
        print(f"  Disk        {(u.get('used') or 0) / 1024**3:.1f} / {u['limit'] / 1024**3:.0f} GB")


def cmd_server(_):
    s = call("GET", "/api/me/server")
    m = s.get("metrics") or {}
    print(f"  {B}{s.get('hostname')}{X} · {s.get('os')} · holat: {s.get('health')}")
    print(f"  CPU {m.get('cores')} yadro, yuklama {m.get('cpu') or 0:.0f}% · RAM band {m.get('mem') or 0:.0f}% · disk band {m.get('disk') or 0:.0f}%")


CMDS = {"ls": cmd_ls, "info": cmd_info, "logs": cmd_logs, "deploys": cmd_deploys, "deploy": cmd_deploy,
        "restart": control("restart"), "stop": control("stop"), "start": control("start"), "rollback": cmd_rollback,
        "env": cmd_env, "plan": cmd_plan, "files": cmd_files, "cat": cmd_cat, "put": cmd_put,
        "usage": cmd_usage, "server": cmd_server}


def main():
    argv = sys.argv[1:]
    if not argv or argv[0] in ("-h", "--help", "help"):
        print(HELP, end="")
        return
    fn = CMDS.get(argv[0])
    if not fn:
        die(f"noma'lum buyruq: {argv[0]} (yordam: itc help)", 2)
    try:
        fn(argv[1:])
    except KeyboardInterrupt:
        sys.exit(130)


if __name__ == "__main__":
    main()
