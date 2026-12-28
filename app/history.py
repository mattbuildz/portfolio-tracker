"""Daily return of the portfolio against index benchmarks, for the Performance tab.

The one place the app looks at price *history*. Everything else values the
portfolio at today's quote; here each day's holdings, replayed from the ledger
(positions.py), are valued at that day's close.

The portfolio line is the **time-weighted total return**: each day's return is
that day's price profit plus the dividends and interest received (the ledger's
"income" rows, net of tax), over what was at risk. Money paid in or out is not
profit. That is what makes it comparable with an index, which has no deposits
either — a big buy late in the year must not look like a gain. The S&P 500 and
NASDAQ 100 lines are price indices, without their dividends. The TWR choice on
the Overview's CAGR card is this line carried to a year; the money-weighted
CAGR beside it is another measure, and the two will not match.

Daily closes come from CNBC's chart endpoint, over plain urllib like the quotes
in prices.py. Its bars are split-adjusted, so a share count taken from the
ledger before a split is scaled by the splits that came after it. Bonds have no
price history and are left out, with any ticker the source does not know.

Each series is kept on disk (`closes/` under store.local_dir(), public data, so
demo mode shares it) and downloaded again only once it is an hour old. The source
goes back about two years, so a download is merged into the file and no day is
ever dropped from it: the files are the only record of the older days. Neither
Fetch prices nor a restart shortens that hour, so the charts and the TWR can
trail the quotes by up to an hour.

Benchmarks are measured from the close *before* your first purchase, so the
first day's move counts. Checked against myfund.pl on the same ledger, the
indices match it to a few hundredths of a point.
"""

from __future__ import annotations

import json
import time
from datetime import date, timedelta
from statistics import mean, median, variance
import urllib.request
from bisect import bisect_left
from concurrent.futures import ThreadPoolExecutor

import positions
import prices
import sec
import store

CHART_URL = "https://ts-api.cnbc.com/harmony/app/charts/1Y.json?symbol="
BENCHMARKS = {"S&P 500": ".SPX", "NASDAQ 100": ".NDX", "SMH": "SMH"}
RECENT_URL = "https://ts-api.cnbc.com/harmony/app/charts/5D.json?symbol="
CACHE_SECONDS = 3600
BETA_DAYS = 730                 # how far back a company's beta looks
BETA_MIN = 60                   # fewer daily returns than this say nothing


def _bars(url: str) -> list[dict]:
    req = urllib.request.Request(url, headers={"User-Agent": prices._UA})
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.load(resp)["barData"]["priceBars"]


def _day(stamp: str) -> str:
    return f"{stamp[:4]}-{stamp[4:6]}-{stamp[6:8]}"


def merge(kept: dict[str, float], got: dict[str, float]) -> dict[str, float]:
    """Every day ever downloaded, the new download winning where both have one.

    After a split the source restates its whole history, but not the days it no
    longer serves. Those are brought to the new scale by what the two series say
    about the oldest days they share (a median, so one odd close cannot do it).
    """
    shared = sorted(kept.keys() & got.keys())[:21]
    scale = median(got[d] / kept[d] for d in shared) if shared else 1.0
    return {d: c * scale for d, c in kept.items()} | got


def fetch_bars(symbol: str, regular_hours: bool = False) -> dict[str, float] | None:
    """ISO date -> close, or None when the source does not answer for this symbol.

    `regular_hours` keeps only the US regular session (09:30-16:00 New York) from
    the intraday bars: a share is valued at its session close, as the rest of the
    app does, not at a pre- or after-market print. Indices have no such prints.

    shortcut: the "1Y" chart returns about two years of daily bars; days before the
    first download are not there, upgrade if a ledger that starts earlier needs them.
    """
    path = store.local_dir() / "closes" / (urllib.request.quote(symbol, safe="") + ".json")
    kept: dict[str, float] = {}
    try:
        kept = json.loads(path.read_text("utf-8"))
        if time.time() - path.stat().st_mtime < CACHE_SECONDS:
            return kept
    except FileNotFoundError:
        pass
    except ValueError:              # set aside, not overwritten: it may be the only copy
        path.replace(path.with_suffix(f".{int(time.time())}.corrupt.json"))
    try:
        bars = {_day(b["tradeTime"]): float(b["close"])
                for b in _bars(CHART_URL + urllib.request.quote(symbol))}
    except Exception:
        return kept or None         # what was saved outlives the source
    if not bars:
        return kept or None
    # The daily chart lags by a trading day or two. The 5-day chart is intraday:
    # its last bar of a day is that day's close, or the latest price while the
    # market is open — good enough to reach today.
    try:
        newest = max(bars)
        for b in _bars(RECENT_URL + urllib.request.quote(symbol)):
            day = _day(b["tradeTime"])
            if regular_hours and not "093000" <= b["tradeTime"][8:] <= "160100":
                continue            # bars are stamped at the end of their five minutes
            if day > newest and date.fromisoformat(day).weekday() < 5:
                bars[day] = float(b["close"])
    except Exception:
        return merge(kept, bars)    # not saved, so the missing days are asked for next time
    bars = merge(kept, bars)
    try:
        sec._write_atomic(path, json.dumps(bars, sort_keys=True).encode())
    except OSError:
        pass                        # a full disk must not take the charts down; the old file stands
    return bars


def _on(bars: dict[str, float], days: list[str]) -> list[float | None]:
    """The close on each day, carried forward over days the market was shut."""
    out, last, dates = [], None, sorted(bars)
    i = 0
    for day in days:
        while i < len(dates) and dates[i] <= day:
            last = bars[dates[i]]
            i += 1
        out.append(last)
    return out


def series(transactions: list[dict], bars: dict[str, dict[str, float]],
           benches: dict[str, dict[str, float]]) -> dict:
    """Pure: ledger and daily closes in, percent curves out, plus the value of what
    was held and the net money paid in on each day. Their difference is the overall
    profit of the Overview: income lowers the money paid in, so it counts as profit.

    A ticker without bars is left out together with its transactions — valuing
    it at zero would book its cost as a loss.
    """
    trades = [t for t in transactions if t.get("kind") != "income"]
    left_out = sorted({str(t.get("ticker", "")).strip().upper() for t in trades} - set(bars))
    ledger = [t for t in trades if str(t.get("ticker", "")).strip().upper() in bars]
    first = min((str(t.get("date") or "") for t in ledger if t.get("date")), default=None)
    if not first:
        return {"dates": [], "portfolio": [], "benchmarks": {}, "left_out": left_out}

    days = sorted({d for b in [*bars.values(), *benches.values()] for d in b if d >= first})
    if not days:
        return {"dates": [], "portfolio": [], "benchmarks": {}, "left_out": left_out}

    # Income (dividends, interest, net of tax) lowers the net money paid in, so
    # it is profit in the value and profit charts, as at myfund. The return line
    # counts it on the day it was paid.
    earned = [0.0] * len(days)
    for t in transactions:
        who, day = str(t.get("ticker", "")).strip().upper(), str(t.get("date") or "")
        if t.get("kind") == "income" and day >= first and (not who or who in bars):
            earned[min(bisect_left(days, day), len(days) - 1)] += float(t.get("amount") or 0)

    # Per ticker: what the book held after each transaction, and the split ratio
    # of that transaction (1 when it was not a split). Per day: money in or out.
    events: dict[str, list[tuple[str, float, float, float]]] = {}
    trades_of: dict[str, list[tuple[str, str, float, float]]] = {}
    realised: dict[str, float] = {}
    flow = [0.0] * len(days)
    taken = [0.0] * len(days)       # the sales in `flow`, as a positive amount
    before: dict[str, float] = {}
    for tx, book, gain in positions.replay(ledger):
        ticker = str(tx["ticker"]).strip().upper()
        ratio = float(tx.get("ratio") or 1) if str(tx.get("kind")).lower() == "split" else 1.0
        day = str(tx.get("date") or "")
        events.setdefault(ticker, []).append((day, book["shares"], ratio, book["cost"]))
        realised[ticker] = realised.get(ticker, 0.0) + gain
        moved = book["shares"] - before.get(ticker, 0.0)
        if ratio == 1.0 and abs(moved) > positions.DUST:
            trades_of.setdefault(ticker, []).append((day, "buy" if moved > 0 else "sell", abs(moved), float(tx.get("price") or 0)))
        before[ticker] = book["shares"]
        if ratio == 1.0 and day:
            i, amount = min(bisect_left(days, day), len(days) - 1), moved * float(tx.get("price") or 0)
            flow[i] += amount
            taken[i] += max(-amount, 0.0)

    def position(ticker: str, day: str) -> tuple[float, float]:
        """Shares held at the close of `day`, in today's (split-adjusted) shares, and their cost."""
        shares, cost, later = 0.0, 0.0, 1.0
        for when, after, ratio, paid in events[ticker]:
            if when <= day:
                shares, cost = after, paid
            else:
                later *= ratio
        return shares * later, cost

    def held(ticker: str, day: str) -> float:
        return position(ticker, day)[0]

    closes_src = [b for t, b in bars.items() if t in events]
    closes = {t: _on(b, days) for t, b in bars.items() if t in events}
    value = [sum(held(t, d) * c[i] for t, c in closes.items() if c[i] is not None)
             for i, d in enumerate(days)]

    # Money paid in on a day counts as invested from the start of that day, and
    # what a sale took out was at risk until the end of it, so the day's return is
    # its profit over yesterday's value plus what was paid in. Taking a sale off
    # the base instead would turn selling everything into -100%. The first day has
    # no yesterday, and is measured only when the bars reach back past the first
    # purchase; otherwise the ledger began before the data and day one's value is
    # not all new money.
    fresh = min(min(b) for b in closes_src) < first
    cum, curve, prev = 1.0, [], 0.0
    for i, v in enumerate(value):
        base = prev + flow[i] + taken[i]
        if (i or fresh) and base > 0:
            cum *= (v + taken[i] + earned[i]) / base
        curve.append(round((cum - 1) * 100, 3))
        prev = v

    # One picture per company still held: its close, the shares and the average
    # price on every day, and the trades. Bars are split-adjusted, so an average
    # or a trade price from before a split is divided by it to sit on the same line.
    holdings = {}
    for ticker, c in closes.items():
        walk = [position(ticker, d) for d in days]
        if walk[-1][0] <= positions.DUST:
            continue
        marks = []
        for day, kind, count, price in trades_of.get(ticker, []):
            later = 1.0
            for when, _, ratio, _ in events[ticker]:
                if when > day:
                    later *= ratio
            marks.append({"i": min(bisect_left(days, day), len(days) - 1), "kind": kind, "date": day,
                          "shares": round(count * later, 6), "price": round(price / later, 4)})
        holdings[ticker] = {
            "close": c,
            "shares": [round(n, 6) for n, _ in walk],
            "avg": [round(cost / n, 4) if n > positions.DUST else None for n, cost in walk],
            "marks": marks, "realised": round(realised.get(ticker, 0.0), 2)}

    invested, paid = [], 0.0
    for f, e in zip(flow, earned):
        paid += f - e
        invested.append(round(paid, 2))

    out = {}
    for name, b in benches.items():
        px = _on(b, days)
        prior = [d for d in b if d < first]
        ref = b[max(prior)] if prior else px[0]
        if ref:
            out[name] = [round((p / ref - 1) * 100, 3) if p else None for p in px]
    return {"dates": days, "portfolio": curve, "benchmarks": out, "left_out": left_out,
            "value": [round(v, 2) for v in value], "invested": invested, "holdings": holdings}


def betas(bars: dict[str, dict[str, float]], benches: dict[str, dict[str, float]],
          tickers: list[str]) -> dict[str, dict[str, dict]]:
    """Index -> ticker -> its beta to that index over the last two years, from the
    daily closes both have; None when they share too few.

    A company's own prices are enough, so one bought yesterday has a beta too.
    """
    out: dict[str, dict[str, dict]] = {}
    for name, index in benches.items():
        since = (date.fromisoformat(max(index)) - timedelta(days=BETA_DAYS)).isoformat()
        out[name] = {}
        for ticker in tickers:
            own = bars[ticker]
            days = sorted(d for d in own.keys() & index.keys() if d >= since)
            x = [index[b] / index[a] - 1 for a, b in zip(days, days[1:])]
            y = [own[b] / own[a] - 1 for a, b in zip(days, days[1:])]
            beta, cov, var = None, None, None
            if len(x) >= BETA_MIN and variance(x) > 0:
                mx, my = mean(x), mean(y)          # statistics.covariance needs Python 3.10
                cov, var = sum((a - mx) * (b - my) for a, b in zip(x, y)) / (len(x) - 1), variance(x)
                beta = round(cov / var, 4)
            out[name][ticker] = {"beta": beta, "days": len(x), "cov": cov, "var": var}
    return out


def build(transactions: list[dict], skip: set[str]) -> dict:
    """Fetch what the ledger and the benchmarks need, then draw the curves."""
    tickers = sorted({str(t.get("ticker", "")).strip().upper() for t in transactions} - skip)
    symbols = [prices._cnbc_symbol(t) for t in tickers] + list(BENCHMARKS.values())
    with ThreadPoolExecutor(8) as pool:
        got = dict(zip(symbols, pool.map(fetch_bars, symbols, [True] * len(tickers) + [not s.startswith(".") for s in BENCHMARKS.values()])))
    bars = {t: got[prices._cnbc_symbol(t)] for t in tickers if got[prices._cnbc_symbol(t)]}
    benches = {n: got[s] for n, s in BENCHMARKS.items() if got[s]}
    result = series([t for t in transactions if str(t.get("ticker", "")).strip().upper() not in skip],
                    bars, benches)
    result["parked"] = sorted(skip & {str(t.get("ticker", "")).strip().upper() for t in transactions})
    result["betas"] = betas(bars, benches, sorted(result.get("holdings", {})))
    result["missing_benchmarks"] = [n for n in BENCHMARKS if n not in benches]
    return result
