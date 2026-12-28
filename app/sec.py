"""Hard numbers from SEC EDGAR: quarterly and yearly financials with their sources.

Source: the XBRL "company facts" file of one company,
https://data.sec.gov/api/xbrl/companyfacts/CIK##########.json. Free, no key,
and it is the company's own filing data — every fact in it carries the form
(10-Q / 10-K), the filing date and the accession number it came from. That is
the point of this module: no number leaves it without that trail.

What the raw file does not give you, and what this module does about it:

* Tags differ between companies, and between years of one company
  (Revenues, RevenueFromContractWithCustomer…, SalesRevenueNet). Each series has
  a list of tags tried in order, **per period**, so a company that switched tag
  in 2019 still gets a continuous series. The tag used is kept with the number.
* Income-statement items come as 3-month, 6-month and 9-month figures; cash flow
  items only as year-to-date. A quarter is the 3-month fact when there is one
  (chip "sec") and a difference of year-to-date facts otherwise ("calculated").
* The fourth quarter is never reported on its own in a 10-K: Q4 = year minus
  nine months ("calculated"). Diluted shares are not additive; their Q4 is the
  full-year average and says so.
* `fy` / `fp` in the file are unreliable (a comparative inside a later filing
  carries the later filing's fy). A quarter is recognised by its start and end
  dates alone, and when one period appears in several filings the most recently
  filed fact wins (restatements).

A ticker the SEC does not know (a bond, a foreign issuer filing 20-F) is not an
error: the result says so in words.

Network etiquette: the SEC allows 10 requests a second; this module makes at
most 4. The User-Agent is generic on purpose — it names the tool, not a person.
Responses are cached on disk for 24 hours (`sec/` under store.local_dir(), public
data, so demo mode shares it); with no network the last cached copy is shown,
marked stale, with its date.
"""

from __future__ import annotations

import json
import os
import re
import tempfile
import threading
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import store

UA = "research-tool/1.0 (personal, non-commercial)"
FACTS_URL = "https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json"
TICKERS_URL = "https://www.sec.gov/files/company_tickers.json"
FILING_URL = "https://www.sec.gov/Archives/edgar/data/{cik}/{acc}/"

CACHE_TTL = 24 * 3600            # a company's facts
TICKERS_TTL = 7 * 24 * 3600      # the ticker -> CIK list
TICKERS_RETRY = 600              # after a failed download, leave it alone this long
MIN_GAP = 0.25                   # seconds between requests: 4 a second at most
QUARTERS_SHOWN = 12
YEARS_SHOWN = 8

# Tickers of the portfolio and the demo, checked against the SEC's own
# submissions file. Used when the ticker list cannot be downloaded (it lives on
# www.sec.gov, which throttles generic clients harder than data.sec.gov does).
KNOWN_CIKS = {          # only the demo portfolio's companies; a fallback for when the SEC's ticker list is unreachable
    "AVGO": 1730168, "CRDO": 1807794, "MU": 723125, "SNOW": 1640147, "AMD": 2488,
}

TICKER = re.compile(r"[A-Z0-9][A-Z0-9.\-]{0,9}")


class SecError(Exception):
    """The SEC could not be reached (and there is nothing cached)."""


# --------------------------------------------------------------------------
# Network and cache
# --------------------------------------------------------------------------

_gate = threading.Lock()
_last_request = [0.0]


def _http_get(url: str) -> bytes:
    """One polite GET: serialised, at most 4 a second. Tests replace this."""
    with _gate:
        wait = _last_request[0] + MIN_GAP - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=25) as resp:
                return resp.read()
        except (urllib.error.URLError, OSError, TimeoutError) as err:
            raise SecError(str(err)) from err
        finally:
            _last_request[0] = time.monotonic()


def cache_dir() -> Path:
    return store.local_dir() / "sec"


def _write_atomic(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".")
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
        store.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


_tickers_failed_at = [float("-inf")]      # never; 0 would mean "just now" on a computer that has just started
_ticker_map_memo: dict = {}


def _ticker_map() -> dict[str, tuple[int, str]]:
    """{TICKER: (cik, company title)} from the SEC's list: cached a week, and the
    stale copy (or nothing) when the download fails."""
    path = cache_dir() / "company_tickers.json"
    fresh = path.is_file() and time.time() - path.stat().st_mtime < TICKERS_TTL
    if not fresh and time.monotonic() - _tickers_failed_at[0] > TICKERS_RETRY:
        try:
            raw = _http_get(TICKERS_URL)
            json.loads(raw)                      # a block page is HTML, not data
            _write_atomic(path, raw)
        except (SecError, ValueError, OSError):
            _tickers_failed_at[0] = time.monotonic()
    try:
        stamp = path.stat().st_mtime
        if _ticker_map_memo.get("path") == str(path) and _ticker_map_memo.get("stamp") == stamp:
            return _ticker_map_memo["map"]
        rows = json.loads(path.read_text("utf-8")).values()
        out = {str(r["ticker"]).upper(): (int(r["cik_str"]), str(r.get("title", ""))) for r in rows}
        _ticker_map_memo.update(path=str(path), stamp=stamp, map=out)
        return out
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return {}


def cik_for(ticker: str) -> tuple[int, str] | None:
    t = ticker.strip().upper()
    if not TICKER.fullmatch(t):
        return None
    hit = _ticker_map().get(t)
    if hit:
        return hit
    try:                                          # your own fallback: {"TICKER": cik}, kept in the private cache folder
        mine = json.loads((cache_dir() / "cik-overrides.json").read_text("utf-8"))
        if isinstance(mine.get(t), int):
            return (mine[t], "")
    except (OSError, ValueError, AttributeError):
        pass
    return (KNOWN_CIKS[t], "") if t in KNOWN_CIKS else None


FORCE_MIN_AGE = 60               # "refresh now" is ignored for a copy younger than this

def load_facts(cik: int, force: bool = False) -> tuple[dict, float, str]:
    """(facts, fetched_at as epoch seconds, error). `error` is non-empty when the
    copy is older than a day because the refresh failed. `force` skips the
    24-hour wait (the "refresh now" button) but never hammers the SEC."""
    path = cache_dir() / f"CIK{cik:010d}.json"
    have = path.is_file()
    ttl = FORCE_MIN_AGE if force else CACHE_TTL
    if have and time.time() - path.stat().st_mtime < ttl:
        return json.loads(path.read_text("utf-8")), path.stat().st_mtime, ""
    try:
        raw = _http_get(FACTS_URL.format(cik=cik))
        facts = json.loads(raw)
        if not isinstance(facts, dict) or "facts" not in facts:
            raise SecError("unexpected response")
    except (SecError, ValueError) as err:
        if not have:
            raise SecError(str(err)) from err
        return json.loads(path.read_text("utf-8")), path.stat().st_mtime, str(err)
    _write_atomic(path, raw)
    return facts, time.time(), ""


# --------------------------------------------------------------------------
# What to read from the file
# --------------------------------------------------------------------------

REVENUE = ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet",
           "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueGoodsNet"]
COST_OF_REVENUE = ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold"]
GROSS_PROFIT = ["GrossProfit"]
OPERATING_INCOME = ["OperatingIncomeLoss"]
EPS = ["EarningsPerShareDiluted"]
OCF = ["NetCashProvidedByUsedInOperatingActivities",
       "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"]
CAPEX = ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets",
         "PaymentsForCapitalImprovements", "PaymentsToAcquireOtherPropertyPlantAndEquipment"]
SHARES = ["WeightedAverageNumberOfDilutedSharesOutstanding"]

# (tags in order, unit, how the figure behaves)
#   additive: flows that add up over a year; avg: weighted averages, which do not
FLOWS = {
    "revenue": (REVENUE, "USD", "additive"),
    "cost": (COST_OF_REVENUE, "USD", "additive"),
    "gross": (GROSS_PROFIT, "USD", "additive"),
    "operating": (OPERATING_INCOME, "USD", "additive"),
    "eps": (EPS, "USD/shares", "additive"),
    "ocf": (OCF, "USD", "additive"),
    "capex": (CAPEX, "USD", "additive"),
    "shares": (SHARES, "shares", "avg"),
}

# Debt, the three ways a balance sheet states it. The first that exists at a date wins.
DEBT_TOTAL = "LongTermDebt"                   # includes the part due within a year
DEBT_TOTAL_EXTRAS = ["ShortTermBorrowings", "CommercialPaper"]
DEBT_LONG = "LongTermDebtNoncurrent"
DEBT_CURRENT_ALL = "DebtCurrent"
DEBT_CURRENT_PARTS = ["LongTermDebtCurrent", "ShortTermBorrowings", "CommercialPaper"]
DEBT_OTHER = ["DebtLongtermAndShorttermCombinedAmount", "DebtInstrumentCarryingAmount",
              "DebtAndCapitalLeaseObligations"]
DEBT_ANY = ([DEBT_TOTAL, DEBT_LONG, DEBT_CURRENT_ALL] + DEBT_CURRENT_PARTS + DEBT_OTHER)

CASH_TOTAL = "CashCashEquivalentsAndShortTermInvestments"
CASH_ONLY = ["CashAndCashEquivalentsAtCarryingValue",
             "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"]
INVESTMENTS = ["ShortTermInvestments", "MarketableSecuritiesCurrent",
               "AvailableForSaleSecuritiesDebtSecuritiesCurrent"]

FORMS = ("10-K", "10-Q")                       # and their /A, /T, 405 variants

# Period lengths, in days, including both end dates (52/53-week years drift a bit).
LENGTHS = (("Q", 80, 105), ("H", 160, 200), ("N", 250, 290), ("Y", 340, 380))
YTD_ROLE = {1: "3M", 2: "6M", 3: "9M", 4: "FY"}
QUARTER_SPAN = 91.3


def _d(text: str) -> date:
    return date.fromisoformat(text)


def _kind_of(start: date, end: date) -> str | None:
    days = (end - start).days + 1
    for name, lo, hi in LENGTHS:
        if lo <= days <= hi:
            return name
    return None


def _form_ok(form: str) -> bool:
    return str(form).startswith(FORMS)


class _Index:
    """The facts of one tag, one fact per period, by how long the period is."""

    def __init__(self, node: dict | None, unit: str):
        self.by_kind: dict[str, list[tuple[date, date, dict]]] = {k: [] for k, _, _ in LENGTHS}
        self.instants: dict[date, dict] = {}
        facts = ((node or {}).get("units") or {}).get(unit) or []
        best: dict[tuple, dict] = {}
        for f in facts:
            if not _form_ok(f.get("form", "")) or "end" not in f or not isinstance(f.get("val"), (int, float)):
                continue
            key = (f.get("start"), f["end"])
            if key not in best or (f.get("filed", ""), f.get("accn", "")) > (best[key].get("filed", ""), best[key].get("accn", "")):
                best[key] = f                        # the most recently filed word on this period
        for (start, end), f in best.items():
            try:
                e = _d(end)
                if start is None:
                    self.instants[e] = f
                    continue
                s = _d(start)
            except ValueError:
                continue
            kind = _kind_of(s, e)
            if kind:
                self.by_kind[kind].append((s, e, f))

    def find(self, kind: str, start: date, tol: int, end: date | None = None):
        hit = None
        for s, e, f in self.by_kind[kind]:
            if abs((s - start).days) <= tol and (end is None or abs((e - end).days) <= 4):
                if hit is None or abs((s - start).days) < abs((hit[0] - start).days):
                    hit = (s, e, f)
        return hit

    def at(self, end: date, tol: int = 3):
        hit = None
        for e, f in self.instants.items():
            if abs((e - end).days) <= tol and (hit is None or abs((e - end).days) < abs((hit[0] - end).days)):
                hit = (e, f)
        return hit[1] if hit else None


def _source(role: str, tag: str, f: dict, cik: int) -> dict:
    acc = str(f.get("accn", ""))
    return {
        "role": role, "tag": tag, "start": f.get("start"), "end": f["end"], "val": f["val"],
        "form": f.get("form"), "filed": f.get("filed"), "accn": acc,
        "url": FILING_URL.format(cik=cik, acc=acc.replace("-", "")) if acc else None,
    }


def _point(value, chip: str, src: list[dict], note: str = "") -> dict:
    return {"v": value, "chip": chip, "src": src, "note": note}


def _fy_label(end: date) -> int:
    """The fiscal year's name: the year it ends in, except a 52/53-week year that
    closes in the first days of January, which belongs to the year before."""
    return (end - timedelta(days=15)).year


def _fiscal_years(us_gaap: dict) -> list[tuple[date, date]]:
    """Fiscal years (start, end) from every 12-month fact in a 10-K, newest last."""
    found: dict[date, date] = {}
    for tags, unit, _ in FLOWS.values():
        for tag in tags:
            node = us_gaap.get(tag)
            for f in (((node or {}).get("units") or {}).get(unit) or []):
                if not str(f.get("form", "")).startswith("10-K") or not f.get("start") or "end" not in f:
                    continue
                try:
                    s, e = _d(f["start"]), _d(f["end"])
                except ValueError:
                    continue
                if _kind_of(s, e) == "Y":
                    found.setdefault(e, s)
    years = [(s, e) for e, s in sorted(found.items())]
    # A year wrongly cut by a change of year end would overlap its neighbour.
    clean: list[tuple[date, date]] = []
    for s, e in years:
        if clean and s <= clean[-1][1]:
            continue
        clean.append((s, e))
    return clean


# --------------------------------------------------------------------------
# One series, quarter by quarter
# --------------------------------------------------------------------------

def _quarters(idx: _Index, tag: str, kind: str, start: date, end: date | None, cik: int) -> dict[date, dict]:
    """The quarters of one fiscal year from the facts of one tag: {quarter end: point + meta}."""
    ytd = {1: idx.find("Q", start, 3), 2: idx.find("H", start, 3), 3: idx.find("N", start, 3),
           4: idx.find("Y", start, 3, end)}
    out: dict[int, dict] = {}
    fy_end = end if end else start + timedelta(days=364)
    for k in range(1, 5):
        expected = start + timedelta(days=round(QUARTER_SPAN * (k - 1)))
        direct = ytd[1] if k == 1 else idx.find("Q", expected, 14)
        if direct:
            s, e, f = direct
            out[k] = {"end": e, "v": f["val"], "chip": "sec", "note": "",
                      "src": [_source("3M", tag, f, cik)]}
            continue
        if kind == "avg":
            if k == 4 and ytd[4]:                  # no quarter of its own: the year's average
                s, e, f = ytd[4]
                out[k] = {"end": e, "v": f["val"], "chip": "sec", "note": "Full-year average, not Q4 alone",
                          "src": [_source("FY", tag, f, cik)]}
            continue
        if k == 1 or not ytd[k]:
            continue
        s, e, f = ytd[k]
        prev = ytd[k - 1]
        if prev:                                    # year-to-date minus the year-to-date before it
            value = f["val"] - prev[2]["val"]
            src = [_source(YTD_ROLE[k], tag, f, cik), _source(YTD_ROLE[k - 1], tag, prev[2], cik)]
        elif all(j in out for j in range(1, k)):    # or minus the quarters already found
            value = f["val"] - sum(out[j]["v"] for j in range(1, k))
            src = [_source(YTD_ROLE[k], tag, f, cik)] + [x for j in range(1, k) for x in out[j]["src"]]
        else:
            continue
        note = "Year minus nine months" if k == 4 else "Difference of year-to-date figures"
        if tag in EPS:
            note += " (per-share figures are not exactly additive)"
        out[k] = {"end": e, "v": round(value, 6) if isinstance(value, float) else value,
                  "chip": "calculated", "note": note, "src": src}
    label = _fy_label(fy_end)
    return {p["end"]: {**p, "q": k, "fy": label} for k, p in out.items()}


def _flow_quarters(us_gaap: dict, name: str, years: list[tuple[date, date | None]], cik: int) -> dict[date, dict]:
    tags, unit, kind = FLOWS[name]
    merged: dict[date, dict] = {}
    for tag in tags:
        if tag not in us_gaap:
            continue
        idx = _Index(us_gaap[tag], unit)
        for s, e in years:
            for end, pt in _quarters(idx, tag, kind, s, e, cik).items():
                merged.setdefault(end, pt)
    return merged


def _near(points: dict[date, dict], end: date, tol: int = 5) -> dict | None:
    if end in points:
        return points[end]
    best = None
    for e, p in points.items():
        if abs((e - end).days) <= tol and (best is None or abs((e - end).days) < abs((best[0] - end).days)):
            best = (e, p)
    return best[1] if best else None


def _flow_years(us_gaap: dict, name: str, years: list[tuple[date, date]], cik: int) -> dict[date, dict]:
    """The same series for whole fiscal years: the 12-month fact, straight from the 10-K."""
    tags, unit, _ = FLOWS[name]
    out: dict[date, dict] = {}
    for tag in tags:
        if tag not in us_gaap:
            continue
        idx = _Index(us_gaap[tag], unit)
        for s, e in years:
            if e in out:
                continue
            hit = idx.find("Y", s, 3, e)
            if hit:
                out[e] = {"end": e, "v": hit[2]["val"], "chip": "sec", "note": "", "src": [_source("FY", tag, hit[2], cik)]}
    return out


# --------------------------------------------------------------------------
# Derived series
# --------------------------------------------------------------------------

def _ratio(num: dict | None, den: dict | None) -> dict | None:
    if not num or not den or not den["v"]:
        return None
    return _point(round(num["v"] / den["v"] * 100, 4), "calculated", num["src"] + den["src"])


def _gross(gross: dict | None, cost: dict | None, revenue: dict | None) -> dict | None:
    if gross:
        return gross
    if cost and revenue:
        return _point(revenue["v"] - cost["v"], "calculated", revenue["src"] + cost["src"], "Revenue minus cost of revenue")
    return None


def _fcf(ocf: dict | None, capex: dict | None) -> dict | None:
    if not ocf or not capex:
        return None
    return _point(ocf["v"] - abs(capex["v"]), "calculated", ocf["src"] + capex["src"], "Operating cash flow minus capex")


class _Balance:
    """Balance-sheet lookups for one company-facts document."""

    def __init__(self, us_gaap: dict, cik: int):
        self.us_gaap, self.cik = us_gaap, cik
        self._idx: dict[str, _Index] = {}
        # A company that has never filed a debt figure has no debt, not unknown debt.
        self.no_debt_ever = not _has_any(us_gaap, DEBT_ANY)

    def fact(self, tag: str, end: date):
        if tag not in self._idx:
            self._idx[tag] = _Index(self.us_gaap.get(tag), "USD")
        return self._idx[tag].at(end)

    def src(self, tag: str, f: dict) -> dict:
        return _source("balance sheet", tag, f, self.cik)

    def _debt(self, end: date):
        f = self.fact(DEBT_TOTAL, end)
        if f:
            debt, src = f["val"], [self.src(DEBT_TOTAL, f)]
            for tag in DEBT_TOTAL_EXTRAS:
                g = self.fact(tag, end)
                if g:
                    debt += g["val"]
                    src.append(self.src(tag, g))
            return debt, src
        f = self.fact(DEBT_LONG, end)
        if f:
            debt, src = f["val"], [self.src(DEBT_LONG, f)]
            g = self.fact(DEBT_CURRENT_ALL, end)
            for tag, h in ([(DEBT_CURRENT_ALL, g)] if g else [(t, self.fact(t, end)) for t in DEBT_CURRENT_PARTS]):
                if h:
                    debt += h["val"]
                    src.append(self.src(tag, h))
            return debt, src
        for tag in DEBT_OTHER:
            f = self.fact(tag, end)
            if f:
                return f["val"], [self.src(tag, f)]
        return None

    def _cash(self, end: date):
        f = self.fact(CASH_TOTAL, end)
        if f:
            return f["val"], [self.src(CASH_TOTAL, f)]
        for tag in CASH_ONLY:
            f = self.fact(tag, end)
            if f:
                cash, src = f["val"], [self.src(tag, f)]
                for inv in INVESTMENTS:          # the first that exists: they overlap
                    g = self.fact(inv, end)
                    if g:
                        cash += g["val"]
                        src.append(self.src(inv, g))
                        break
                return cash, src
        return None

    def net_debt(self, end: date) -> dict | None:
        """Debt on the balance sheet minus cash and short-term investments, at one date."""
        cash = self._cash(end)
        if cash is None:
            return None
        debt = self._debt(end)
        note = "Debt minus cash and short-term investments"
        if debt is None:
            if not self.no_debt_ever:
                return None
            debt, note = (0, []), "No debt reported in any filing; cash and short-term investments only"
        return _point(debt[0] - cash[0], "calculated", debt[1] + cash[1], note)


SPLIT_NOTE = "Before a stock split: as originally reported, not adjusted for it"


def _flag_splits(series: dict[str, list]) -> None:
    """Per-share figures are filed as they were at the time. After a split the
    share count jumps by a clear factor; every EPS and share figure older than
    the jump is marked, so nobody compares 15.00 with 1.23 without being told."""
    shares = series["shares"]
    cut = None
    for i in range(len(shares) - 1, 0, -1):
        a, b = shares[i - 1], shares[i]
        if a and b and a["v"] and not 0.55 < b["v"] / a["v"] < 1.8:
            cut = i
            break
    if cut is None:
        return
    for name in ("eps", "shares"):
        for p in series[name][:cut]:
            if p:
                p["note"] = (p["note"] + "; " if p["note"] else "") + SPLIT_NOTE


def _has_any(us_gaap: dict, tags: list[str]) -> bool:
    return any(t in us_gaap for t in tags)


# --------------------------------------------------------------------------
# Putting it together
# --------------------------------------------------------------------------

def _out(p: dict | None) -> dict | None:
    return None if p is None else {"v": p["v"], "chip": p["chip"], "note": p.get("note", ""), "src": p["src"]}


def normalize(facts: dict, ticker: str, cik: int) -> dict:
    """The page's payload from one company-facts document. Pure: no network, no clock."""
    us_gaap = ((facts or {}).get("facts") or {}).get("us-gaap") or {}
    entity = (facts or {}).get("entityName", "")
    base = {"ticker": ticker, "cik": cik, "entity": entity}
    years = _fiscal_years(us_gaap)
    if not years:
        return {**base, "available": False, "reason": "no_data",
                "message": "The SEC has no quarterly or annual financials in US-GAAP form for this company."}

    # Quarters: the last five fiscal years plus the one in progress.
    recent = years[-5:]
    open_year = (recent[-1][1] + timedelta(days=1), None)
    spans: list[tuple[date, date | None]] = list(recent) + [open_year]
    q = {name: _flow_quarters(us_gaap, name, spans, cik) for name in FLOWS}

    # The timeline is the first series that has quarters at all; the rest line up to it.
    anchor = next((q[n] for n in ("revenue", "eps", "operating", "ocf", "shares") if q[n]), {})
    ends = sorted(anchor)[-QUARTERS_SHOWN:]
    balance = _Balance(us_gaap, cik)
    series: dict[str, list] = {k: [] for k in ("revenue", "gross_margin", "operating_margin", "eps", "fcf", "net_debt", "shares")}
    periods = []
    for end in ends:
        fy, k = anchor[end]["fy"], anchor[end]["q"]
        periods.append({"end": end.isoformat(), "label": f"Q{k} {fy % 100:02d}", "fy": fy, "q": k})
        rev = _near(q["revenue"], end)
        gross = _gross(_near(q["gross"], end), _near(q["cost"], end), rev)
        series["revenue"].append(_out(rev))
        series["gross_margin"].append(_out(_ratio(gross, rev)))
        series["operating_margin"].append(_out(_ratio(_near(q["operating"], end), rev)))
        series["eps"].append(_out(_near(q["eps"], end)))
        series["fcf"].append(_out(_fcf(_near(q["ocf"], end), _near(q["capex"], end))))
        series["net_debt"].append(_out(balance.net_debt(end)))
        series["shares"].append(_out(_near(q["shares"], end)))

    _flag_splits(series)

    # Whole fiscal years.
    shown = years[-YEARS_SHOWN:]
    y = {name: _flow_years(us_gaap, name, shown, cik) for name in FLOWS}
    a_series: dict[str, list] = {k: [] for k in series}
    a_periods = []
    for s, e in shown:
        if e not in y["revenue"] and e not in y["eps"] and e not in y["operating"]:
            continue
        a_periods.append({"end": e.isoformat(), "label": f"FY{_fy_label(e) % 100:02d}", "fy": _fy_label(e)})
        rev = y["revenue"].get(e)
        gross = _gross(y["gross"].get(e), y["cost"].get(e), rev)
        a_series["revenue"].append(_out(rev))
        a_series["gross_margin"].append(_out(_ratio(gross, rev)))
        a_series["operating_margin"].append(_out(_ratio(y["operating"].get(e), rev)))
        a_series["eps"].append(_out(y["eps"].get(e)))
        a_series["fcf"].append(_out(_fcf(y["ocf"].get(e), y["capex"].get(e))))
        a_series["net_debt"].append(_out(balance.net_debt(e)))
        a_series["shares"].append(_out(y["shares"].get(e)))

    _flag_splits(a_series)

    filed = [s["filed"] for col in series.values() for p in col if p for s in p["src"] if s.get("filed")]
    return {
        **base, "available": True,
        "as_of": periods[-1]["end"] if periods else None,
        "latest_filed": max(filed) if filed else None,
        "quarterly": {"periods": periods, "series": series},
        "annual": {"periods": a_periods, "series": a_series},
    }


def financials(ticker: str, force: bool = False) -> dict:
    """What GET /api/financials returns for one ticker."""
    t = ticker.strip().upper()
    hit = cik_for(t)
    if not hit:
        return {"ticker": t, "available": False, "reason": "no_cik",
                "message": "No SEC filings found for this ticker (a bond, a fund or a non-US issuer)."}
    cik, title = hit
    try:
        facts, fetched, error = load_facts(cik, force)
    except SecError as err:
        return {"ticker": t, "cik": cik, "entity": title, "available": False, "reason": "offline",
                "message": "The SEC could not be reached and nothing is cached yet: " + str(err)}
    except (OSError, ValueError) as err:
        return {"ticker": t, "cik": cik, "entity": title, "available": False, "reason": "unreadable",
                "message": "The cached SEC file could not be read: " + str(err)}
    out = normalize(facts, t, cik)
    out["fetched_at"] = datetime.fromtimestamp(fetched, timezone.utc).isoformat(timespec="seconds")
    out["stale"] = bool(error)
    if error:
        out["error"] = error
    return out
