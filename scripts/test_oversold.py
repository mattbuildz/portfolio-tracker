"""A sale of more shares than were held must be reported, not hidden.

Run: python3 scripts/test_oversold.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))
import positions


def tx(tx_id, kind, shares, price, day, ticker="AAA"):
    return {"id": tx_id, "date": day, "kind": kind, "ticker": ticker, "shares": shares, "price": price, "fee": 0.0}


buy = tx("b1", "buy", 7, 10.0, "2026-01-05")
sell = tx("s1", "sell", 3, 15.0, "2026-02-05")

# A clean ledger says nothing.
assert positions.oversold([buy, sell]) == []
assert "short" not in positions.running([buy, sell])["s1"]

# The buy struck out: the ledger still loads, the sale is still clamped, and it is named.
assert positions.fold([sell]) == ({}, 0.0)
assert positions.oversold([sell]) == [{"id": "s1", "ticker": "AAA", "date": "2026-02-05",
                                       "shares": 3.0, "held": 0.0, "short": 3.0}]
assert positions.running([sell])["s1"]["short"] == 3.0

# Partly covered: only the missing shares are short.
assert positions.oversold([tx("b2", "buy", 1, 10.0, "2026-01-05"), sell])[0] == {
    "id": "s1", "ticker": "AAA", "date": "2026-02-05", "shares": 3.0, "held": 1.0, "short": 2.0}

# Dated before its own purchase counts too: the fold walks by date.
assert positions.oversold([sell, tx("b3", "buy", 7, 10.0, "2026-03-01")])[0]["short"] == 3.0

# Rounding crumbs of fractional shares are not a shortfall, also after a split.
crumbs = [tx(f"c{i}", "buy", 0.3, 10.0, "2026-01-05") for i in range(3)] + [tx("s2", "sell", 0.9, 15.0, "2026-02-05")]
assert positions.oversold(crumbs) == []
split = {"id": "x1", "date": "2026-01-10", "kind": "split", "ticker": "AAA", "ratio": 3.0}
assert positions.oversold([buy, split, tx("s3", "sell", 21, 5.0, "2026-02-05")]) == []

# What removing one row would newly break, and nothing that was broken already.
other = tx("s4", "sell", 1, 15.0, "2026-02-06", ticker="BBB")
ledger = [buy, sell, other]
assert [s["id"] for s in positions.broken_by_removing(ledger, "b1")] == ["s1"]
assert positions.broken_by_removing(ledger, "s1") == []
assert positions.broken_by_removing([sell, buy | {"ticker": "BBB"}, other], "s4") == []

print("ok")
