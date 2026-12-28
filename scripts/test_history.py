"""Checks for app/history.py. Run: python3 scripts/test_history.py"""
import os
import sys
import tempfile
import time
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))
import history


def tx(kind, shares, price, day, ticker="AAA", **extra):
    return {"date": day, "kind": kind, "ticker": ticker, "shares": shares, "price": price, "fee": 0, **extra}


days = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08"]
flat = {"AAA": dict(zip(days, [10.0, 11.0, 11.0, 12.1]))}
bench = {"IDX": dict(zip(days, [100.0, 110.0, 110.0, 121.0]))}

# Held without trading, the portfolio moves exactly like the index.
ledger = [tx("buy", 10, 10.0, "2026-01-05"), tx("buy", 50, 11.0, "2026-01-06")]
r = history.series(ledger[:1], flat, bench)
assert r["dates"] == days
assert [round(x, 3) for x in r["portfolio"]] == [0.0, 10.0, 10.0, 21.0], r["portfolio"]
# Money paid in on day two counts from the start of that day: 10 of profit over
# 100 held plus 550 paid in. The buy itself is not a gain.
r = history.series(ledger, flat, bench)
assert [round(x, 3) for x in r["portfolio"]] == [0.0, 1.538, 1.538, 11.692], r["portfolio"]
assert r["benchmarks"]["IDX"] == [0.0, 10.0, 10.0, 21.0]

# Value is what is held at the close; invested is net money paid in, so a sale
# lowers it and value - invested is the overall profit.
assert r["value"] == [100.0, 660.0, 660.0, 726.0] and r["invested"] == [100.0, 650.0, 650.0, 650.0], r
sold = history.series(ledger + [tx("sell", 10, 12.1, "2026-01-08")], flat, {})
assert sold["invested"][-1] == 650.0 - 121.0
assert abs((sold["value"][-1] - sold["invested"][-1]) - (60 * 12.1 - 650.0)) < 1e-6, sold

# A trade on a weekend lands on the next trading day; the index carries over it.
r = history.series([tx("buy", 10, 10.0, "2026-01-03")], flat, bench)
assert r["dates"][0] == days[0] and r["portfolio"][-1] == 21.0, r

# A split after the buy: bars are split-adjusted (price already halved back in
# time), so the 2:1 split must not double the history.
adj = {"AAA": dict(zip(days, [5.0, 5.5, 5.5, 6.05]))}
r = history.series([tx("buy", 10, 10.0, "2026-01-05"), tx("split", 0, 0, "2026-01-07", ratio=2)], adj, {})
assert [round(x, 3) for x in r["portfolio"]] == [0.0, 10.0, 10.0, 21.0], r["portfolio"]

# A ticker with no bars is reported and does not count as a loss.
r = history.series([tx("buy", 10, 10.0, "2026-01-05"), tx("buy", 5, 7.0, "2026-01-05", ticker="ZZZ")], flat, {})
assert r["left_out"] == ["ZZZ"] and r["portfolio"][-1] == 21.0

# Bars that reach back past the first purchase: the first day counts too — the
# portfolio from price paid to close, the index from the close before.
early = {"AAA": {"2026-01-02": 9.0, **flat["AAA"]}}
r = history.series([tx("buy", 10, 9.5, "2026-01-05")], early, {"IDX": {"2026-01-02": 90.0, **bench["IDX"]}})
assert abs(r["portfolio"][0] - 5.263) < 0.01 and abs(r["benchmarks"]["IDX"][0] - 11.111) < 0.01, r

# Income lowers the money paid in (so it is profit there) and is part of the
# return on the day it was paid: (110 + 5) / 100. Interest has no ticker.
inc = {"date": "2026-01-06", "kind": "income", "ticker": "", "amount": 5.0, "note": ""}
r = history.series([tx("buy", 10, 10.0, "2026-01-05"), inc], flat, {})
assert [round(x, 3) for x in r["portfolio"]] == [0.0, 15.0, 15.0, 26.5], r["portfolio"]
assert r["invested"] == [100.0, 95.0, 95.0, 95.0] and r["left_out"] == [], r

# What a sale took out was at risk until the end of the day: selling everything
# 1% under the last close is -1%, not -100%.
drop = {"AAA": dict(zip(days, [10.0, 10.0, 9.9, 9.9]))}
r = history.series([tx("buy", 10, 10.0, "2026-01-05"), tx("sell", 10, 9.9, "2026-01-07")], drop, {})
assert [round(x, 3) for x in r["portfolio"]] == [0.0, 0.0, -1.0, -1.0], r["portfolio"]

# One picture per company still held: closes, shares and average price by day, trades.
r = history.series([tx("buy", 10, 10.0, "2026-01-05"), tx("buy", 10, 12.0, "2026-01-07"), tx("sell", 5, 13.0, "2026-01-08")], flat, {})
h = r["holdings"]["AAA"]
assert h["close"] == [10.0, 11.0, 11.0, 12.1] and h["shares"] == [10, 10, 20, 15], h
assert h["avg"] == [10.0, 10.0, 11.0, 11.0] and h["realised"] == 10.0, h
assert [(m["i"], m["kind"], m["shares"], m["price"]) for m in h["marks"]] == [(0, "buy", 10, 10.0), (2, "buy", 10, 12.0), (3, "sell", 5, 13.0)], h
# Before a split both the average and the trade price are shown in today's shares,
# so they sit on the same line as the split-adjusted closes; a split is not a trade.
r = history.series([tx("buy", 10, 10.0, "2026-01-05"), tx("split", 0, 0, "2026-01-07", ratio=2)], adj, {})
h = r["holdings"]["AAA"]
assert h["shares"] == [20, 20, 20, 20] and h["avg"] == [5.0] * 4, h
assert [(m["i"], m["shares"], m["price"]) for m in h["marks"]] == [(0, 20, 5.0)], h
# A company sold out of entirely has no picture; the average is blank before the first buy.
r = history.series([tx("buy", 1, 10.0, "2026-01-05"), tx("sell", 1, 11.0, "2026-01-06"),
                    tx("buy", 2, 11.0, "2026-01-07", ticker="BBB")], {**flat, "BBB": flat["AAA"]}, {})
assert list(r["holdings"]) == ["BBB"] and r["holdings"]["BBB"]["avg"] == [None, None, 11.0, 11.0], r["holdings"]

# A company's beta comes from the days it shares with the index, at most two years back.
days = [(date(2024, 1, 1) + timedelta(days=i)).isoformat() for i in range(1000)]
index, twice = {days[0]: 100.0}, {days[0]: 50.0}
for i, (a, b) in enumerate(zip(days, days[1:])):
    move = 0.01 if i % 3 else -0.015
    index[b] = index[a] * (1 + move)
    twice[b] = twice[a] * (1 + (2 if b > days[-740] else -5) * move)      # another company, long ago
got = history.betas({"TWO": twice, "NEW": {d: twice[d] for d in days[-20:]}}, {"IDX": index}, ["NEW", "TWO"])
two = got["IDX"]["TWO"]
assert (two["beta"], two["days"]) == (2.0, history.BETA_DAYS) and abs(two["cov"] / two["var"] - 2) < 1e-9, got
assert got["IDX"]["NEW"] == {"beta": None, "days": 19, "cov": None, "var": None}, got

# An empty ledger draws nothing.
assert history.series([], {}, {})["dates"] == []

# Closes are downloaded once an hour: the file on disk is the timer, so a price
# fetch or a restart does not start it over. A download without the newest days
# is used but not kept.
with tempfile.TemporaryDirectory() as tmp:
    os.environ["PORTFOLIO_LOCAL_DIR"] = tmp
    asked, recent_down = [], [False]

    def fake_bars(url):
        asked.append(url)
        if url.startswith(history.RECENT_URL):
            if recent_down[0]:
                raise OSError("down")
            return [{"tradeTime": "20260106160000", "close": "11"}]
        return [{"tradeTime": "20260105000000", "close": "10"}]

    history._bars = fake_bars
    both = {"2026-01-05": 10.0, "2026-01-06": 11.0}
    assert history.fetch_bars("AAA") == both and len(asked) == 2
    assert history.fetch_bars("AAA") == both and len(asked) == 2, asked
    kept = Path(tmp) / "closes" / "AAA.json"
    old = time.time() - history.CACHE_SECONDS - 1
    os.utime(kept, (old, old))
    assert history.fetch_bars("AAA") == both and len(asked) == 4, asked
    recent_down[0] = True
    assert history.fetch_bars("BBB") == {"2026-01-05": 10.0}
    assert not (Path(tmp) / "closes" / "BBB.json").exists()

    # The file is a record, not a cache: days the source no longer serves stay,
    # and stand alone when the source is gone.
    recent_down[0] = False
    kept.write_text('{"2020-01-02": 5.0, "2026-01-05": 10.0}')
    os.utime(kept, (old, old))
    assert history.fetch_bars("AAA") == {"2020-01-02": 5.0, **both}
    assert history.json.loads(kept.read_text()) == {"2020-01-02": 5.0, **both}

    def gone(url):
        raise OSError("gone")

    history._bars = gone
    os.utime(kept, (old, old))
    assert history.fetch_bars("AAA") == {"2020-01-02": 5.0, **both}
    assert history.fetch_bars("CCC") is None
    # An unreadable file is set aside, never written over.
    kept.write_text("{half a fi")
    history._bars = fake_bars
    assert history.fetch_bars("AAA") == both
    aside = list(kept.parent.glob("AAA.*.corrupt.json"))
    assert len(aside) == 1 and aside[0].read_text() == "{half a fi"

# After a 2:1 split the source halves its history; the days it no longer serves
# follow. One odd close among the shared days does not rescale the rest.
assert history.merge({"d1": 100.0, "d2": 110.0, "d3": 120.0}, {"d2": 55.0, "d3": 60.0, "d4": 61.0}) \
    == {"d1": 50.0, "d2": 55.0, "d3": 60.0, "d4": 61.0}
assert history.merge({"d1": 100.0, "d2": 110.0, "d3": 120.0, "d4": 130.0},
                     {"d2": 110.0, "d3": 120.0, "d4": 131.0})["d1"] == 100.0
print("ok")
