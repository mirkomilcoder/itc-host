"""Per-project traffic from Cloudflare's GraphQL Analytics API (runs as root in the helper, which holds the token).

Every number is filtered by the project's own hostnames (its subdomain, aliases and custom domains), so a
developer only ever sees the traffic of the projects they can open. The dataset is httpRequestsAdaptiveGroups:
it exists on every plan (Free keeps about a month and answers windows of up to 30 days) and its counts are
sampled estimates, which the panel says.

Token permission needed on top of the ones in cloudflare.py:  Zone · Analytics · Read  (all zones).
"""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from typing import Any, Callable

from . import cloudflare
from .cloudflare import CFError

GRAPHQL = "https://api.cloudflare.com/client/v4/graphql"
GQLRequester = Callable[[str, dict[str, Any]], dict[str, Any]]

# range → (seconds, GraphQL time dimension, bucket seconds)
RANGES: dict[str, tuple[int, str, int]] = {
    "6h": (6 * 3600, "datetimeFiveMinutes", 300),
    "24h": (24 * 3600, "datetimeFifteenMinutes", 900),
    "7d": (7 * 86400, "datetimeHour", 3600),
    "30d": (30 * 86400, "date", 86400),
}
RETENTION_S = 30 * 86400  # the Free plan answers windows inside the last month only: no "previous 30 days"
STATUS_CLASSES = ("1xx", "2xx", "3xx", "4xx", "5xx")
CACHE_KINDS = ("hit", "miss", "dynamic", "none", "expired", "other")
CACHED = {"hit", "stale", "revalidated", "updating"}
TOP_N = 12
NO_PERMISSION = ("Cloudflare token'ida «Zone · Analytics · Read» ruxsati yo'q — administrator token'ga shu "
                 "ruxsatni qo'shsin (dash.cloudflare.com → API Tokens → tokenni tahrirlash).")


def _urllib_graphql(token: str) -> GQLRequester:
    def req(query: str, variables: dict[str, Any]) -> dict[str, Any]:
        data = json.dumps({"query": query, "variables": variables}).encode()
        r = urllib.request.Request(GRAPHQL, data=data, method="POST",
                                   headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(r, timeout=30) as resp:
                return json.loads(resp.read() or b"{}")
        except urllib.error.HTTPError as e:
            if e.code in (401, 403):
                raise CFError(NO_PERMISSION)
            try:
                return json.loads(e.read() or b"{}")
            except ValueError:
                raise CFError(f"Cloudflare {e.code}")
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            raise CFError(f"Cloudflare'ga ulanib bo'lmadi: {type(e).__name__}")
    return req


def _run(req: GQLRequester, query: str, variables: dict[str, Any]) -> list[dict[str, Any]]:
    """The zones list of a viewer query; a GraphQL error becomes a CFError in plain words."""
    payload = req(query, variables) or {}
    errs = payload.get("errors") or []
    if errs:
        text = "; ".join(str(e.get("message", "")) for e in errs if isinstance(e, dict))[:300]
        low = text.lower()
        if any(w in low for w in ("authz", "not authorized", "permission", "access to", "unauthorized")):
            raise CFError(NO_PERMISSION)
        raise CFError("Cloudflare analitikasi: " + (text or "noma'lum xato"))
    viewer = ((payload.get("data") or {}).get("viewer") or {})
    return [z for z in viewer.get("zones") or [] if isinstance(z, dict)]


def _iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _epoch(v: str) -> int | None:
    try:
        if len(v) == 10:  # "2026-12-12" (the date dimension)
            return int(datetime.strptime(v, "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp())
        return int(datetime.strptime(v, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc).timestamp())
    except (ValueError, TypeError):
        return None


def project_hosts(app: str, st: dict[str, Any]) -> list[str]:
    return cloudflare.app_hosts(app, cloudflare.apps_domain(st), st)


def project_zones(hosts: list[str], st: dict[str, Any]) -> list[str]:
    """The zones the hostnames' traffic is counted in. A customer's own domain (Cloudflare for SaaS) is
    counted in the projects' zone, not in a zone of ours."""
    saas = cloudflare._zone_of(st, cloudflare.apps_domain(st))
    custom = set(st.get("custom") or {})
    out: list[str] = []
    for h in hosts:
        z = saas if h in custom else cloudflare._zone_of(st, h)
        if z and z not in out:
            out.append(z)
    return out[:10]  # GraphQL takes at most 10 zones in one query


FIELDS = "count sum { edgeResponseBytes visits }"

CORE = """query ($zones: [string!], $f: ZoneHttpRequestsAdaptiveGroupsFilter_InputObject!,
                 $p: ZoneHttpRequestsAdaptiveGroupsFilter_InputObject!) {
  viewer { zones(filter: { zoneTag_in: $zones }) {
    total: httpRequestsAdaptiveGroups(limit: 1, filter: $f) { %(F)s }
    prev: httpRequestsAdaptiveGroups(limit: 1, filter: $p) { %(F)s }
    series: httpRequestsAdaptiveGroups(limit: 2000, filter: $f) { %(F)s dimensions { t: %(T)s } }
    status: httpRequestsAdaptiveGroups(limit: 5000, filter: $f) { count dimensions { t: %(T)s s: edgeResponseStatus } }
    cache: httpRequestsAdaptiveGroups(limit: 5000, filter: $f) { count dimensions { t: %(T)s c: cacheStatus } }
  } }
}"""

TOPS = """query ($zones: [string!], $f: ZoneHttpRequestsAdaptiveGroupsFilter_InputObject!) {
  viewer { zones(filter: { zoneTag_in: $zones }) {
    paths: httpRequestsAdaptiveGroups(limit: %(N)d, filter: $f, orderBy: [count_DESC]) { count dimensions { k: clientRequestPath } }
    countries: httpRequestsAdaptiveGroups(limit: %(N)d, filter: $f, orderBy: [count_DESC]) { count dimensions { k: clientCountryName } }
    referrers: httpRequestsAdaptiveGroups(limit: %(N)d, filter: $f, orderBy: [count_DESC]) { count dimensions { k: clientRefererHost } }
    browsers: httpRequestsAdaptiveGroups(limit: %(N)d, filter: $f, orderBy: [count_DESC]) { count dimensions { k: userAgentBrowser } }
    devices: httpRequestsAdaptiveGroups(limit: %(N)d, filter: $f, orderBy: [count_DESC]) { count dimensions { k: clientDeviceType } }
    hosts: httpRequestsAdaptiveGroups(limit: %(N)d, filter: $f, orderBy: [count_DESC]) { count dimensions { k: clientRequestHTTPHost } }
    codes: httpRequestsAdaptiveGroups(limit: %(N)d, filter: $f, orderBy: [count_DESC]) { count dimensions { k: edgeResponseStatus } }
  } }
}"""

SEO = """query ($zones: [string!], $g: ZoneHttpRequestsAdaptiveGroupsFilter_InputObject!,
                $r: ZoneHttpRequestsAdaptiveGroupsFilter_InputObject!) {
  viewer { zones(filter: { zoneTag_in: $zones }) {
    bot: httpRequestsAdaptiveGroups(limit: 1, filter: $g) { count }
    botPaths: httpRequestsAdaptiveGroups(limit: 8, filter: $g, orderBy: [count_DESC]) { count dimensions { k: clientRequestPath } }
    google: httpRequestsAdaptiveGroups(limit: 1, filter: $r) { count sum { visits } }
  } }
}"""


def _sum(rows: list[dict[str, Any]]) -> dict[str, int]:
    out = {"requests": 0, "bytes": 0, "visits": 0}
    for r in rows:
        out["requests"] += int(r.get("count") or 0)
        s = r.get("sum") or {}
        out["bytes"] += int(s.get("edgeResponseBytes") or 0)
        out["visits"] += int(s.get("visits") or 0)
    return out


def _merge_top(zones: list[dict[str, Any]], key: str, n: int = TOP_N) -> list[dict[str, Any]]:
    acc: dict[str, int] = {}
    for z in zones:
        for r in z.get(key) or []:
            k = str((r.get("dimensions") or {}).get("k") or "")
            acc[k] = acc.get(k, 0) + int(r.get("count") or 0)
    return [{"k": k, "n": v} for k, v in sorted(acc.items(), key=lambda kv: -kv[1])[:n]]


def _status_class(code: Any) -> str:
    try:
        c = int(code)
    except (TypeError, ValueError):
        return ""
    return f"{c // 100}xx" if 100 <= c < 600 else ""


def _cache_kind(v: Any) -> str:
    v = str(v or "").lower()
    if v in CACHED:
        return "hit"
    return v if v in CACHE_KINDS else "other"


def _bucket_start(ts: int, step: int) -> int:
    return ts - ts % step


def _rate(part: int, whole: int) -> float:
    return round(part / whole, 4) if whole else 0.0


def analytics(app: str, rng: str = "24h", requester: GQLRequester | None = None,
              now: float | None = None) -> dict[str, Any]:
    if rng not in RANGES:
        raise CFError("vaqt oralig'i noto'g'ri")
    if not cloudflare.APP_NAME_RE.match(app or ""):
        raise CFError("loyiha nomi noto'g'ri")
    st = cloudflare.load_state()
    if not st.get("tunnel_id"):
        raise CFError("server hali Cloudflare'ga ulanmagan — administrator Domenlar sahifasida ulaydi")
    hosts = project_hosts(app, st)
    zones = project_zones(hosts, st)
    if not zones:
        raise CFError("loyiha domenlarining Cloudflare zonasi topilmadi")
    req = requester or _urllib_graphql(cloudflare._read_secret("api_token"))
    span, dim, step = RANGES[rng]
    now_i = int(time.time() if now is None else now)
    until = _bucket_start(now_i, step) + step
    since = until - span
    base = {"requestSource": "eyeball", "clientRequestHTTPHost_in": hosts}
    f = {**base, "datetime_geq": _iso(since), "datetime_lt": _iso(until)}
    has_prev = span < RETENTION_S
    p = {**base, "datetime_geq": _iso(since - span), "datetime_lt": _iso(since)} if has_prev else \
        {**base, "datetime_geq": _iso(since), "datetime_lt": _iso(since)}  # an empty window: nothing to compare with

    core = _run(req, CORE % {"F": FIELDS, "T": dim}, {"zones": zones, "f": f, "p": p})
    tops = _run(req, TOPS % {"N": TOP_N}, {"zones": zones, "f": f})

    # time buckets, filled with zeros so a quiet hour shows as a dip, not a gap
    buckets: dict[int, dict[str, Any]] = {}
    for t in range(since, until, step):
        buckets[t] = {"t": t, "requests": 0, "bytes": 0, "visits": 0,
                      **{k: 0 for k in STATUS_CLASSES}, **{f"c_{k}": 0 for k in CACHE_KINDS}}

    def slot(v: Any) -> dict[str, Any] | None:
        ts = _epoch(str(v or ""))
        if ts is None:
            return None
        return buckets.get(_bucket_start(ts, step))

    total_rows: list[dict[str, Any]] = []
    prev_rows: list[dict[str, Any]] = []
    s5 = cached = 0
    for z in core:
        total_rows += z.get("total") or []
        prev_rows += z.get("prev") or []
        for r in z.get("series") or []:
            b = slot((r.get("dimensions") or {}).get("t"))
            if b is not None:
                s = _sum([r])
                b["requests"] += s["requests"]
                b["bytes"] += s["bytes"]
                b["visits"] += s["visits"]
        for r in z.get("status") or []:
            d = r.get("dimensions") or {}
            b, cls = slot(d.get("t")), _status_class(d.get("s"))
            if b is not None and cls:
                b[cls] += int(r.get("count") or 0)
        for r in z.get("cache") or []:
            d = r.get("dimensions") or {}
            b = slot(d.get("t"))
            if b is not None:
                b[f"c_{_cache_kind(d.get('c'))}"] += int(r.get("count") or 0)
    series = [buckets[t] for t in sorted(buckets)]
    for b in series:
        s5 += b["5xx"]
        cached += b["c_hit"]

    totals = _sum(total_rows)
    totals["cache_hit_rate"] = _rate(cached, totals["requests"])
    totals["error_rate"] = _rate(s5, totals["requests"])
    totals["errors_5xx"] = s5
    totals["cached"] = cached
    prev = _sum(prev_rows) if has_prev else None

    out: dict[str, Any] = {
        "app": app, "range": rng, "hosts": hosts, "since": since, "until": until, "step": step,
        "totals": totals, "prev": prev, "series": series,
        "top": {k: _merge_top(tops, k) for k in ("paths", "countries", "referrers", "browsers", "devices", "hosts", "codes")},
        "seo": None, "sampled": True, "at": now_i,
    }
    # Google signals: a lighter query of its own, so a field Cloudflare renames never breaks the main view
    try:
        g = {**f, "userAgent_like": "%Googlebot%"}
        r = {**f, "clientRefererHost_like": "%google.%"}
        seo = _run(req, SEO, {"zones": zones, "g": g, "r": r})
        out["seo"] = {
            "googlebot": sum(int(x.get("count") or 0) for z in seo for x in z.get("bot") or []),
            "googlebot_paths": _merge_top(seo, "botPaths", 8),
            "from_google": sum(int((x.get("sum") or {}).get("visits") or x.get("count") or 0)
                               for z in seo for x in z.get("google") or []),
        }
    except CFError:
        pass
    return out
