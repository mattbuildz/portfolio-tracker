"""What a company was worth on the day of a trade, next to what it is worth now.

One trade, one company, computed when its window is opened (GET /api/valuation)
and never at startup. Everything rests on one filter: a filing counts for the
day only if it was filed **on or before** that day. The company-facts file
(sec.py) keeps every version of every number with its filing date, so dropping
the later ones leaves the figures exactly as a reader saw them then, before any
restatement.

* Market value = price x shares outstanding, taken from the cover of the last
  10-Q or 10-K. A company with several share classes has no single count there;
  the average diluted shares of its last quarter stand in, or else the count on
  the balance sheet, and the answer says which.
* P/S and P/E use the last four quarters known on the day: the fiscal year when
  a 10-K was the last word, the sum of four quarters otherwise.
* Growth and gross margin are those of the last quarter known on the day.
* Upside comes only from a target price typed by the owner. Nothing here
  estimates one.

Share splits are the trap. The price typed for a trade, the share count in a
filing and today's quote can each be on a different side of a split. So both
prices and both counts are first brought to today's scale:

* the ledger's own split rows say what happened after the trade;
* the filings say it too: once a company splits, the next report restates the
  average share count of older periods by the same factor (`restated_splits`).
  A merger or a share issue never does that;
* the closing price of the day (history.py, always on today's scale) tells which
  side of the split a typed price is on. A broker's statement often carries
  prices already converted.

When the three cannot be reconciled the figures that need the price are left out
and the reason is given. A P/S that is wrong by a factor of ten is worse than none.
"""

from __future__ import annotations

import math
import re
import threading
from collections import OrderedDict
from datetime import date, datetime, timedelta, timezone

import history
import positions
import prices
import sec

NET_INCOME = ["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"]
COVER = "EntityCommonStockSharesOutstanding"
SHEET = "CommonStockSharesOutstanding"
TAGS = {tag for tags, _, _ in sec.FLOWS.values() for tag in tags} | {*NET_INCOME, SHEET}

STALE_DAYS = 230        # a 10-K can come five months after the last quarter; older than this is not "the last known"
NEAR = 1.5              # a typed price this many times off the day's close is worth a word
FAR = 1.8               # and this many times off, it is not on the scale of the filings: nothing is computed from it
SPLITS = (2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 40, 50)
KEPT = 24               # companies held in memory

_lock = threading.Lock()                    # one company at a time
_memo: OrderedDict[int, tuple] = OrderedDict()      # cik -> (file time, the facts used here)


# --------------------------------------------------------------------------
# The facts
# --------------------------------------------------------------------------

def slim(facts: dict) -> dict:
    """Only what is read here: a company's file is a few megabytes, this is a few percent of it."""
    every = (facts or {}).get("facts") or {}
    return {"entity": (facts or {}).get("entityName", ""),
            "us-gaap": {t: n for t, n in (every.get("us-gaap") or {}).items() if t in TAGS},
            "cover": [f for f in (((every.get("dei") or {}).get(COVER) or {}).get("units") or {}).get("shares") or []
                      if sec._form_ok(f.get("form", "")) and f.get("filed") and f.get("end") and f.get("val")]}


def known(facts: dict, day: str) -> dict:
    """The same facts as they stood on `day`: nothing filed after it."""
    then = lambda rows: [f for f in rows if f.get("filed") and f["filed"] <= day]
    return {**facts, "cover": then(facts["cover"]),
            "us-gaap": {t: {"units": {u: then(rows) for u, rows in (n.get("units") or {}).items()}}
                        for t, n in facts["us-gaap"].items()}}


def _load(cik: int) -> tuple[dict, str]:
    """(facts, error). Read from memory while the file on disk is the same one and still fresh."""
    path = sec.cache_dir() / f"CIK{cik:010d}.json"
    try:
        stamp = path.stat().st_mtime
    except OSError:
        stamp = None
    hit = _memo.get(cik)
    if hit and hit[0] == stamp and datetime.now().timestamp() - stamp < sec.CACHE_TTL:
        _memo.move_to_end(cik)
        return hit[1], ""
    raw, fetched, error = sec.load_facts(cik)
    out = slim(raw)
    _memo[cik] = (path.stat().st_mtime if path.is_file() else fetched, out)
    _memo.move_to_end(cik)
    while len(_memo) > KEPT:
        _memo.popitem(last=False)
    return out, error


# --------------------------------------------------------------------------
# Splits
# --------------------------------------------------------------------------

def _split_ratio(factor: float) -> float | None:
    """10.02 -> 10, 0.1 -> 0.1, 1.3 -> None: the split a jump in the share count stands for."""
    for n in SPLITS:
        for ratio in (float(n), 1.0 / n):
            if abs(factor / ratio - 1) < 0.03:
                return ratio
    return None


def restated_splits(facts: dict) -> list[dict]:
    """Splits as the filings show them: [{after, by, ratio}], the split falling between two filing dates.

    The average share count of one and the same period, given again later and
    multiplied: that is a split and nothing else.
    """
    seen: dict[tuple, list[tuple[str, float]]] = {}
    for tag in sec.SHARES:
        for f in ((facts["us-gaap"].get(tag) or {}).get("units") or {}).get("shares") or []:
            if sec._form_ok(f.get("form", "")) and f.get("start") and f.get("filed") and f.get("val"):
                seen.setdefault((tag, f["start"], f["end"]), []).append((f["filed"], float(f["val"])))
    out: list[dict] = []
    changes = []
    for rows in seen.values():
        rows.sort()
        for (f0, a), (f1, b) in zip(rows, rows[1:]):
            ratio = _split_ratio(b / a)
            if ratio and f0 < f1:
                changes.append((f1, f0, ratio))
    for f1, f0, ratio in sorted(changes):       # the same split shows in several periods: keep the tightest dates
        same = next((s for s in out if s["ratio"] == ratio and f0 < s["by"]), None)
        if same:
            same["after"] = max(same["after"], f0)
        else:
            out.append({"after": f0, "by": f1, "ratio": ratio})
    return out


def _product(values) -> float:
    return math.prod(values)


class Scale:
    """Brings prices and share counts to today's scale, from the ledger's splits and the filings'."""

    def __init__(self, transactions: list[dict], ticker: str, tx_id: str, facts: dict | None):
        filed = restated_splits(facts) if facts else []
        self.after_trade: list[dict] = []       # ledger splits that came after this trade
        ledger, passed = [], False
        for _, t in positions._order(transactions):
            if t.get("id") == tx_id:
                passed = True
            if t.get("kind") != "split" or str(t.get("ticker", "")).upper() != ticker or not float(t.get("ratio") or 0) > 0:
                continue
            row = {"date": t.get("date") or "", "ratio": float(t["ratio"])}
            ledger.append(row)
            if passed:
                self.after_trade.append(row)
        self.filed = filed
        in_ledger = lambda s: any(abs(r["ratio"] / s["ratio"] - 1) < 0.03 and s["after"] <= r["date"] <= s["by"] for r in ledger)
        in_filings = lambda r: any(abs(r["ratio"] / s["ratio"] - 1) < 0.03 and s["after"] <= r["date"] <= s["by"] for s in filed)
        self.unrecorded = [s for s in filed if not in_ledger(s)]
        self.unfiled = [r for r in ledger if not in_filings(r)]

    def count(self, n: dict) -> float:
        """What a share count from a filing has to be multiplied by."""
        return (_product(s["ratio"] for s in self.filed if s["by"] > n["filed"])
                * _product(r["ratio"] for r in self.unfiled if r["date"] > n["end"]))

    def price(self, paid: float, close: float | None, day: str) -> tuple[float | None, list[dict], float]:
        """(what the typed price has to be divided by, the splits the ledger does not know,
        how many times off the day's close it still is). None when no scale fits."""
        own = _product(r["ratio"] for r in self.after_trade)
        missing = [s for s in self.unrecorded if s["by"] > day]
        if not close:
            return (None if missing else own), missing, 1.0
        fits = [1.0, own]
        for s in missing:                       # with or without each of them
            fits += [f * s["ratio"] for f in fits]
        off = lambda f: abs(math.log(paid / (close * f)))
        best = min(fits, key=lambda f: (round(off(f), 6), f != own))
        return (best if off(best) <= math.log(FAR) else None), missing, math.exp(off(best))


# --------------------------------------------------------------------------
# The figures of one day
# --------------------------------------------------------------------------

def _quarters(us_gaap: dict, tags: list[str], unit: str, kind: str, years: list, cik: int) -> dict[date, dict]:
    out: dict[date, dict] = {}
    for tag in tags:
        if tag in us_gaap:
            idx = sec._Index(us_gaap[tag], unit)
            for s, e in years:
                for end, p in sec._quarters(idx, tag, kind, s, e, cik).items():
                    out.setdefault(end, p)
    return out


def _four_quarters(us_gaap: dict, tags: list[str], years: list, cik: int, fresh: date) -> dict | None:
    """The last twelve months known: the 10-K's year if nothing came after it, else four quarters."""
    points = _quarters(us_gaap, tags, "USD", "additive", years, cik)
    last = max(points, default=None)
    for tag in tags:
        s, e = next(((s, e) for s, e in reversed(years) if e), (None, None))
        hit = s and tag in us_gaap and sec._Index(us_gaap[tag], "USD").find("Y", s, 3, e)
        if hit and (last is None or hit[1] >= last - timedelta(days=5)) and hit[1] >= fresh:
            return {"v": hit[2]["val"], "end": hit[1].isoformat(), "how": "fiscal year", "src": [sec._source("FY", tag, hit[2], cik)]}
    ends = sorted(points)[-4:]
    if len(ends) < 4 or not 255 <= (ends[3] - ends[0]).days <= 290 or ends[3] < fresh:
        return None
    return {"v": sum(points[e]["v"] for e in ends), "end": ends[3].isoformat(), "how": "four quarters",
            "src": [s for e in ends for s in points[e]["src"]]}


def share_count(facts: dict, years: list, cik: int, day: str) -> dict | None:
    """Shares outstanding as last filed: {v, end, filed, how, src}."""
    fresh = (date.fromisoformat(day) - timedelta(days=STALE_DAYS)).isoformat()
    cover = None
    if facts["cover"]:
        last = max(facts["cover"], key=lambda f: (f["filed"], f["end"]))
        same = [f for f in facts["cover"] if f.get("accn") == last.get("accn") and f["end"] == last["end"]]
        if last["filed"] >= fresh:              # several counts on one cover are several classes
            cover = {"v": sum({f["val"] for f in same}), "end": last["end"], "filed": last["filed"], "how": "cover",
                     "src": [sec._source("cover page", COVER, last, cik)]}
    points = _quarters(facts["us-gaap"], sec.SHARES, "shares", "avg", years, cik)
    avg = points.get(max(points)) if points else None
    src = avg["src"][0] if avg else None
    if avg and src["filed"] >= fresh and (cover is None or cover["v"] < 0.6 * avg["v"]):    # one class of several on the cover
        return {"v": avg["v"], "end": src["end"], "filed": src["filed"], "how": "average", "src": avg["src"]}
    if cover is None:
        sheet = sec._Index(facts["us-gaap"].get(SHEET), "shares").instants
        f = sheet[max(sheet)] if sheet else None
        if f and f["filed"] >= fresh and f["val"]:
            return {"v": f["val"], "end": f["end"], "filed": f["filed"], "how": "balance sheet",
                    "src": [sec._source("balance sheet", SHEET, f, cik)]}
    return cover


def figures(facts: dict, cik: int, day: str) -> dict | None:
    """What the filings of `day` say, before any price: shares, last four quarters, growth, margin."""
    now = known(facts, day)
    years = sec._fiscal_years(now["us-gaap"])
    if not years:
        return None
    fresh = date.fromisoformat(day) - timedelta(days=STALE_DAYS)
    spans = years[-3:] + [(years[-1][1] + timedelta(days=1), None)]
    gaap = now["us-gaap"]
    out = {"shares": share_count(now, spans, cik, day),
           "revenue": _four_quarters(gaap, sec.REVENUE, spans, cik, fresh),
           "net": _four_quarters(gaap, NET_INCOME, spans, cik, fresh), "growth": None, "margin": None}
    quarters = lambda name: _quarters(gaap, sec.FLOWS[name][0], "USD", "additive", spans, cik)
    revenue = quarters("revenue")
    last = max(revenue, default=None)
    if last and last >= fresh:
        rev, before = revenue[last], sec._near(revenue, last - timedelta(days=364), 10)
        if before and before["v"] > 0:
            out["growth"] = {"v": (rev["v"] / before["v"] - 1) * 100, "end": last.isoformat(), "src": rev["src"] + before["src"]}
        margin = sec._ratio(sec._gross(sec._near(quarters("gross"), last), sec._near(quarters("cost"), last), rev), rev)
        if margin:
            out["margin"] = {"v": margin["v"], "end": last.isoformat(), "src": margin["src"]}
    return out


def priced(fig: dict | None, price: float | None, scale: Scale) -> dict:
    """The figures with a price: market value, P/S, P/E. `price` is on today's scale, or None when it cannot be."""
    out = {"cap": None, "ps": None, "pe": None, **(fig or {})}
    n = out.get("shares")
    if not n:
        return out
    n["split"] = scale.count(n)
    if price is None:
        return out
    cap = price * n["v"] * n["split"]
    out["cap"] = {"v": cap, "src": n["src"]}
    if out["revenue"] and out["revenue"]["v"] > 0:
        out["ps"] = {"v": cap / out["revenue"]["v"], "src": n["src"] + out["revenue"]["src"]}
    if out["net"]:                              # a loss has no price-earnings ratio: the page says "loss"
        out["pe"] = {"v": cap / out["net"]["v"] if out["net"]["v"] > 0 else None, "src": n["src"] + out["net"]["src"]}
    return out


# --------------------------------------------------------------------------
# One trade
# --------------------------------------------------------------------------

def _close_on(bars: dict | None, day: str) -> float | None:
    """The close of that day, or of the last session within the five days before it."""
    if not bars or not day:
        return None
    hit = max((d for d in bars if d <= day), default=None)
    return bars[hit] if hit and (date.fromisoformat(day) - date.fromisoformat(hit)).days <= 5 else None


def _nice(ratio: float) -> str:
    return f"{ratio:g}-for-1" if ratio >= 1 else f"1-for-{1 / ratio:g}"


def compare(tx: dict, transactions: list[dict], facts: dict | None, cik: int, quote: dict | None,
            bars: dict | None, today: str) -> dict:
    """The trade's day against now. Pure: everything it needs is handed in."""
    ticker, day, paid = tx["ticker"], tx.get("date") or "", float(tx["price"])
    scale = Scale(transactions, ticker, tx["id"], facts)
    close = _close_on(bars, day)
    by, missing, off = scale.price(paid, close, day)
    last = quote["price"] if quote else None
    warn = ""
    if by is None and close:
        warn = (f"The price of this trade, ${paid:,.2f}, is far from the market's close that day, ${close:,.2f} on today's scale. "
                "A split missing from the ledger or a mistyped price looks like this, so whatever compares the two is left out.")
    elif by is None:
        warn = (f"The filings show a {_nice(missing[0]['ratio'])} split after this trade that the ledger does not have, and there is no "
                "closing price from that day to tell which side of it your price is on. Whatever depends on it is left out.")
    elif missing:
        names = " and ".join(f"{_nice(s['ratio'])} (between {s['after']} and {s['by']})" for s in missing)
        warn = (f"The filings show a split the ledger does not have: {names}. "
                + ("Your price is already on the scale after it, so the share count of the day was converted to match."
                   if by == _product(r["ratio"] for r in scale.after_trade) else
                   "Your price is from before it, so it was converted here. Shares held and the average price do not know about it: "
                   "if your broker applied it, record the split."))
    elif off > NEAR:
        warn = (f"The price of this trade, ${paid:,.2f}, is {off:.1f} times off the market's close that day (${close:,.2f} on today's scale). "
                "The figures use the price as recorded.")
    then = figures(facts, cik, day) if facts and day else None
    now = figures(facts, cik, today) if facts else None
    out = {
        "id": tx["id"], "ticker": ticker, "date": day, "entity": facts["entity"] if facts else "", "warn": warn,
        "paid": paid, "scale": by, "splits": scale.after_trade, "close": close,
        "last": {k: quote.get(k) for k in ("price", "as_of", "as_of_kind", "source")} if quote else None,
        "day": priced(then, paid / by if by else None, scale) if then else None,
        "now": priced(now, last if by or not close else None, scale) if now else None,
    }
    target = tx.get("target")
    if target:
        out["target"] = target
        out["upside"] = {"day": (target / paid - 1) * 100 if paid else None,
                         "now": (target / by / last - 1) * 100 if by and last else None}
    out["change"] = (last * by / paid - 1) * 100 if by and last and paid else None
    return out


def of(tx: dict, transactions: list[dict], quote: dict | None, bond: bool = False) -> dict:
    """What GET /api/valuation returns for one buy or sale."""
    ticker, today = tx["ticker"], datetime.now(timezone.utc).date().isoformat()
    reason, facts, cik, error = "", None, 0, ""
    with _lock:
        bars = None if bond else history.fetch_bars(prices._cnbc_symbol(ticker), regular_hours=True)
        if quote is None and bars:              # sold out long ago, so nothing prices it any more
            quote = {"price": bars[max(bars)], "as_of": max(bars), "as_of_kind": "close", "source": "cnbc", "currency": "USD"}
        if bond:
            reason = "A bond has no market value or ratios to compare."
        elif quote and (quote.get("currency") or "USD") != "USD":
            reason = f"This listing is quoted in {quote['currency']}, so it cannot be set against a price in dollars or US filings."
            quote = None
        elif re.search(r"[-.]", ticker):
            reason = "This is one of several share classes, and the filings give no single share count to multiply its price by."
        else:
            hit = sec.cik_for(ticker)
            if not hit:
                reason = "No US filings found for this symbol: a fund, a bond or a company that does not report to the SEC."
            else:
                cik = hit[0]
                try:
                    facts, error = _load(cik)
                except (sec.SecError, OSError, ValueError) as err:
                    reason = "The SEC could not be reached and nothing is saved yet: " + str(err)
                if facts is not None and not sec._fiscal_years(facts["us-gaap"]):
                    facts, reason = None, ("The SEC has no quarterly (10-Q) or yearly (10-K) figures for this company. "
                                           "Foreign issuers report on other forms.")
        out = compare(tx, transactions, facts, cik, quote, bars, today)
    out["reason"] = reason
    out["stale"] = bool(error)
    if not reason and out["date"] and not out["day"]:
        out["reason_day"] = "Nothing was filed yet by that day."
    return out
