#!/usr/bin/env python3
"""Pull this week's medium/high-impact news from Forex Factory and Myfxbook,
merge them, and write data/calendar.json for the app.

Forex Factory: the public weekly JSON feed (whole week, Eastern-time offsets).
Myfxbook: the public calendar RSS feed (only ~today and tomorrow), so events are
kept in data/mfb_store.json and accumulate as the week goes on.
"""
import html
import json
import re
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

FF_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json"
MFB_RSS = "https://www.myfxbook.com/rss/forex-economic-calendar-events"
UA = "Mozilla/5.0 (forex-windows personal calendar)"
ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
STORE = DATA / "mfb_store.json"
WEEK = DATA / "mfb_week.json"  # full week sent by the Sync week bookmark
OUT = DATA / "calendar.json"

KEEP = {"Medium": "medium", "High": "high"}
MFB_CURRENCY = {
    "United States": "USD", "Euro Area": "EUR", "Germany": "EUR", "France": "EUR",
    "Italy": "EUR", "Spain": "EUR", "United Kingdom": "GBP", "Japan": "JPY",
    "Canada": "CAD", "Australia": "AUD", "New Zealand": "NZD", "Switzerland": "CHF",
    "China": "CNY",
}
# Words that mean the same thing on the two sites, so titles can be matched.
SYNONYMS = [
    (r"\bcpi\b", "inflation"), (r"consumer price index", "inflation"), (r"inflation rate", "inflation"),
    (r"\bppi\b", "producer prices"), (r"producer price index", "producer prices"),
    (r"\bm/m\b", "mom"), (r"\bq/q\b", "qoq"), (r"\by/y\b", "yoy"),
    (r"unemployment claims", "jobless claims"), (r"initial jobless claims", "jobless claims"),
    (r"non-farm employment change", "nonfarm payrolls"), (r"non farm payrolls", "nonfarm payrolls"),
    (r"official bank rate", "interest rate decision"), (r"federal funds rate", "interest rate decision"),
    (r"main refinancing rate", "interest rate decision"), (r"cash rate", "interest rate decision"),
    (r"overnight rate", "interest rate decision"), (r"policy rate", "interest rate decision"),
    (r"\bgdp\b", "gdp"), (r"gdp growth rate", "gdp"), (r"\bpmi\b", "pmi"),
    (r"core retail sales", "retail sales ex autos"), (r"core cpi", "core inflation"),
    (r"claimant count change", "claimant count"), (r"retail sales", "retail sales"),
    (r"german ", ""), (r"prelim ", "preliminary "), (r"flash ", "flash "),
]
STOP = {"the", "of", "and", "rate", "index", "change", "s", "a"}


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8", "replace")


def tokens(title):
    t = title.lower()
    for pat, rep in SYNONYMS:
        t = re.sub(pat, rep, t)
    return {w for w in re.findall(r"[a-z0-9]+", t) if w not in STOP}


def similar(a, b):
    ta, tb = tokens(a), tokens(b)
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / len(ta | tb)


def fetch_ff():
    items = json.loads(get(FF_URL))
    out = []
    for it in items:
        imp = KEEP.get(it.get("impact"))
        if not imp:
            continue
        dt = datetime.fromisoformat(it["date"])
        out.append({
            "title": it["title"], "currency": it["country"], "impact": imp,
            "time": dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
            "forecast": it.get("forecast", ""), "previous": it.get("previous", ""),
            "url": "https://www.forexfactory.com/calendar?day="
                   + dt.strftime("%b").lower() + str(dt.day) + "." + str(dt.year),
        })
    return out


def fetch_mfb():
    xml = get(MFB_RSS)
    out = []
    for raw in re.findall(r"<item>(.*?)</item>", xml, re.S):
        title = html.unescape(re.search(r"<title>(.*?)</title>", raw, re.S).group(1)).strip()
        link = re.search(r"<link>(.*?)</link>", raw, re.S).group(1).strip()
        when = parsedate_to_datetime(re.search(r"<pubDate>(.*?)</pubDate>", raw).group(1).replace(" GMT", " +0000"))
        desc = html.unescape(re.search(r"<description>(.*?)</description>", raw, re.S).group(1))
        m = re.search(r"sprite-(high|medium|low|no)-impact", desc)
        imp = m.group(1) if m else ""
        if imp not in ("high", "medium"):
            continue
        cur, name = None, title
        for country, code in MFB_CURRENCY.items():
            if title.startswith(country + " "):
                cur, name = code, title[len(country) + 1:]
                if country in ("Germany", "France", "Italy", "Spain"):
                    name = country.replace("Germany", "German").replace("France", "French") \
                        .replace("Italy", "Italian").replace("Spain", "Spanish") + " " + name
                break
        if not cur:
            continue
        cells = [re.sub(r"<[^>]+>", "", c).strip() for c in re.findall(r"<td>(.*?)</td>", desc, re.S)]
        out.append({
            "title": name, "currency": cur, "impact": imp,
            "time": when.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
            "previous": cells[2] if len(cells) > 2 else "",
            "forecast": cells[3] if len(cells) > 3 else "",
            "url": link,
        })
    return out


def week_bounds(ff):
    # FF feed is the week (Sun-Sat, Eastern). Use its earliest/latest dates.
    times = sorted(datetime.fromisoformat(e["time"].replace("Z", "+00:00")) for e in ff)
    return times[0] - timedelta(days=1), times[-1] + timedelta(days=1)


def merge(ff, mfb):
    # Score every FF/MFB pair (same currency, within 90 min), then pair the best first.
    pairs = []
    for fi, f in enumerate(ff):
        ft = datetime.fromisoformat(f["time"].replace("Z", "+00:00"))
        for mi, m in enumerate(mfb):
            if m["currency"] != f["currency"]:
                continue
            mt = datetime.fromisoformat(m["time"].replace("Z", "+00:00"))
            gap = abs((mt - ft).total_seconds())
            if gap > 90 * 60:
                continue
            s = similar(f["title"], m["title"])
            if s >= 0.34:
                pairs.append((s, -gap, fi, mi))
    pairs.sort(reverse=True)
    match, used = {}, set()
    for s, _, fi, mi in pairs:
        if fi in match or mi in used:
            continue
        match[fi] = mi
        used.add(mi)
    events = []
    for fi, f in enumerate(ff):
        m = mfb[match[fi]] if fi in match else None
        events.append({"title": f["title"], "currency": f["currency"], "ff": f, "mfb": m,
                       "timeConflict": bool(m) and f["time"] != m["time"],
                       "impactConflict": bool(m) and f["impact"] != m["impact"]})
    for i, m in enumerate(mfb):
        if i not in used:
            events.append({"title": m["title"], "currency": m["currency"], "ff": None, "mfb": m,
                           "timeConflict": False, "impactConflict": False})
    def first_time(e):
        return min(x["time"] for x in (e["ff"], e["mfb"]) if x)
    events.sort(key=lambda e: (first_time(e), e["currency"], e["title"]))
    return events


def main():
    DATA.mkdir(exist_ok=True)
    errors = []
    try:
        ff = fetch_ff()
    except Exception as exc:  # keep last good data if a source fails
        errors.append(f"Forex Factory: {exc}")
        ff = None
    try:
        mfb_new = fetch_mfb()
    except Exception as exc:
        errors.append(f"Myfxbook: {exc}")
        mfb_new = []

    prev = json.loads(OUT.read_text()) if OUT.exists() else None
    if ff is None:
        if not prev:
            print("No Forex Factory data and no previous file", file=sys.stderr)
            return 1
        ff = [e["ff"] for e in prev["events"] if e["ff"]]

    start, end = week_bounds(ff)
    store = json.loads(STORE.read_text()) if STORE.exists() else []
    week = []
    if WEEK.exists():
        try:
            week = json.loads(WEEK.read_text()).get("events", [])
        except ValueError as exc:
            errors.append(f"Synced Myfxbook week unreadable: {exc}")
    key = lambda m: (m["url"], m["time"][:10])
    by_key = {}
    for m in store:
        by_key[key(m)] = m
    for m in week:      # full week from the Sync week bookmark
        by_key[key(m)] = m
    for m in mfb_new:   # the RSS feed is newest for today/tomorrow (time changes)
        old = by_key.get(key(m))
        by_key[key(m)] = {**m, "title": old["title"]} if old else m
    # Myfxbook lists its own sentiment snapshots as "events"; they aren't news.
    mfb = [m for m in by_key.values() if not m["title"].lower().startswith("myfxbook ")
           and start <= datetime.fromisoformat(m["time"].replace("Z", "+00:00")) <= end]
    STORE.write_text(json.dumps(sorted(mfb, key=lambda m: m["time"]), indent=1))

    mfb_dates = sorted({m["time"][:10] for m in mfb})
    synced = json.loads(WEEK.read_text()).get("synced") if WEEK.exists() and week else None
    data = {
        "updated": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "weekStart": start.isoformat(), "weekEnd": end.isoformat(),
        "mfbCoverage": {"from": mfb_dates[0] if mfb_dates else None, "to": mfb_dates[-1] if mfb_dates else None},
        "mfbSynced": synced,
        "errors": errors,
        "events": merge(ff, mfb),
    }
    OUT.write_text(json.dumps(data, indent=1))
    print(f"{len(data['events'])} events, {sum(e['timeConflict'] for e in data['events'])} time conflicts, errors: {errors}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
