"""Checks for app/valuation.py: figures as known on the day of a trade. Made-up filings, no network.
Run: python3 scripts/test_valuation.py"""
import json
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))
import valuation as V

ENDS = {1: ("01-01", "03-31", "05-05"), 2: ("04-01", "06-30", "08-05"), 3: ("07-01", "09-30", "11-05")}


def company(split=None, cover=True, loss=False):
    """2024 and 2025 in quarters. Revenue 100, 110, 120, then the year; +50% a year. Shares 1000,
    and 10 times that from the filing of `split` on, when a filing also restates the year before."""
    facts, covers = {}, []

    def put(tag, unit, start, end, val, form, filed):
        facts.setdefault(tag, {"units": {unit: []}})["units"][unit].append(
            {"start": start, "end": end, "val": val, "form": form, "filed": filed, "accn": f"{form}-{filed}"})

    def quarter(y, k, form, filed):
        start, end, _ = ENDS[k]
        rev = (90 + 10 * k) * 1.5 ** (y - 2023)
        put("Revenues", "USD", f"{y}-{start}", f"{y}-{end}", rev, form, filed)
        put("GrossProfit", "USD", f"{y}-{start}", f"{y}-{end}", rev * .6, form, filed)
        put("NetIncomeLoss", "USD", f"{y}-{start}", f"{y}-{end}", rev * (-.1 if loss else .2), form, filed)
        put("WeightedAverageNumberOfDilutedSharesOutstanding", "shares", f"{y}-{start}", f"{y}-{end}",
            1000 * (10 if split and filed >= split else 1), form, filed)

    def cover_page(day, form, filed):
        if cover:
            covers.append({"end": day, "val": 1000 * (10 if split and filed >= split else 1), "form": form, "filed": filed, "accn": f"{form}-{filed}"})

    for y in (2023, 2024, 2025):
        for k in (1, 2, 3):
            filed = f"{y}-{ENDS[k][2]}"
            quarter(y, k, "10-Q", filed)
            quarter(y - 1, k, "10-Q", filed)            # the comparative column
            cover_page(filed[:8] + "01", "10-Q", filed)
        filed = f"{y + 1}-02-20"
        for year in (y, y - 1):
            rev = 460 * 1.5 ** (year - 2023)
            for tag, val in (("Revenues", rev), ("GrossProfit", rev * .6), ("NetIncomeLoss", rev * (-.1 if loss else .2))):
                put(tag, "USD", f"{year}-01-01", f"{year}-12-31", val, "10-K", filed)
            put("WeightedAverageNumberOfDilutedSharesOutstanding", "shares", f"{year}-01-01", f"{year}-12-31",
                1000 * (10 if split and filed >= split else 1), "10-K", filed)
        cover_page(filed[:8] + "10", "10-K", filed)
    return V.slim({"entityName": "Acme", "facts": {"us-gaap": facts, "dei": {V.COVER: {"units": {"shares": covers}}}}})


def trade(price, day, tx_id="t", **more):
    return {"id": tx_id, "date": day, "kind": "buy", "ticker": "ACME", "shares": 1, "price": price, "fee": 0, **more}


def at(tx, facts, last=20.0, closes=None, ledger=None, today="2026-03-10"):
    return V.compare(tx, ledger or [tx], facts, 1, last and {"price": last, "as_of": today, "as_of_kind": "close", "source": "cnbc"}, closes, today)


near = lambda a, b: abs(a - b) < 1e-6 * max(1, abs(b))
plain = company()

# The day after the third report: four quarters, the last of them Q3 2025.
out = at(trade(10.0, "2025-11-06", target=15), plain, closes={"2025-11-06": 10.0})
day = out["day"]
revenue = 690 - 100 * 1.5 - 110 * 1.5 - 120 * 1.5 + (100 + 110 + 120) * 2.25        # Q4 2024 + three of 2025
assert near(day["cap"]["v"], 10000) and near(day["revenue"]["v"], revenue) and day["revenue"]["how"] == "four quarters"
assert near(day["ps"]["v"], 10000 / revenue) and near(day["pe"]["v"], 10000 / (revenue * .2))
assert near(day["growth"]["v"], 50) and near(day["margin"]["v"], 60) and day["growth"]["end"] == "2025-09-30"
assert near(out["upside"]["day"], 50) and near(out["upside"]["now"], -25) and near(out["change"], 100)
assert all(s["filed"] <= "2025-11-06" and s["url"] for k in ("cap", "ps", "pe", "growth", "margin") for s in day[k]["src"])
# Now: the 10-K was the last word, so the fiscal year itself is the last four quarters.
assert out["now"]["revenue"]["how"] == "fiscal year" and near(out["now"]["revenue"]["v"], 460 * 2.25)
assert near(out["now"]["cap"]["v"], 20000) and not out["warn"]

# The day before that report nobody knew the quarter; on the day of filing it counts.
assert at(trade(10.0, "2025-11-04"), plain)["day"]["growth"]["end"] == "2025-06-30"
assert at(trade(10.0, "2025-11-05"), plain)["day"]["growth"]["end"] == "2025-09-30"

# A figure restated later does not reach back.
restated = company()
rows = restated["us-gaap"]["Revenues"]["units"]["USD"]
rows.append({**next(f for f in rows if f["end"] == "2025-09-30"), "val": 1.0, "filed": "2026-02-25", "accn": "10-K/A"})
assert near(at(trade(10.0, "2025-11-06"), restated)["day"]["revenue"]["v"], revenue)

# A loss is a loss, not a negative ratio. Before the first filing there is nothing, long after the last one too.
lost = at(trade(10.0, "2025-11-06"), company(loss=True))["day"]
assert lost["pe"]["v"] is None and lost["net"]["v"] < 0 and lost["ps"]["v"] > 0
assert at(trade(10.0, "2022-01-03"), plain)["day"] is None
late = at(trade(10.0, "2025-11-06"), plain, today="2027-06-01")["now"]
assert late["cap"] is None and late["revenue"] is None and late["growth"] is None

# No date (an opening balance), no price now, no filings: what is left still answers.
assert at(trade(10.0, ""), plain)["day"] is None
gone = at(trade(10.0, "2025-11-06", target=12), plain, last=None)
assert gone["now"]["cap"] is None and gone["upside"]["now"] is None and near(gone["upside"]["day"], 20)
assert at(trade(10.0, "2025-11-06", target=12), None)["day"] is None

# Several share classes: no count on the cover, the quarter's average stands in and says so.
classes = at(trade(10.0, "2025-11-06"), company(cover=False))["day"]
assert classes["shares"]["how"] == "average" and near(classes["cap"]["v"], 10000)
one_class = company()
for f in one_class["cover"]:
    f["val"] = 80                                       # only class B on the cover
assert at(trade(10.0, "2025-11-06"), one_class)["day"]["shares"]["how"] == "average"

# ---- a 10-for-1 split on 2025-07-10, first seen in the report of 2025-08-05
halved = company(split="2025-08-05")
found = V.restated_splits(halved)
assert found == [{"after": "2025-02-20", "by": "2025-08-05", "ratio": 10.0}], found
split = {"id": "x", "date": "2025-07-10", "kind": "split", "ticker": "ACME", "ratio": 10}
closes = {"2025-06-02": 10.0, "2025-07-14": 10.0}       # the source restates its history

# In the ledger, trade typed on the old scale: the day is old price x old count.
old = trade(100.0, "2025-06-02", target=150)
out = at(old, halved, closes=closes, ledger=[old, split])
assert out["scale"] == 10 and not out["warn"] and near(out["day"]["cap"]["v"], 100000)
assert near(out["now"]["cap"]["v"], 200000) and near(out["change"], 100)
assert near(out["upside"]["day"], 50) and near(out["upside"]["now"], -25)
# The same without any closing price to check against.
assert near(at(old, halved, ledger=[old, split])["day"]["cap"]["v"], 100000)

# After the split but before the next report: the last filed count is still the old one.
new = trade(10.0, "2025-07-14", "n")
out = at(new, halved, closes=closes, ledger=[old, split, new])
assert out["scale"] == 1 and near(out["day"]["cap"]["v"], 100000) and out["day"]["shares"]["split"] == 10

# Not in the ledger. A broker's price already converted, or the old one: both come out right, both are told.
converted = trade(10.0, "2025-06-02")
out = at(converted, halved, closes=closes)
assert near(out["day"]["cap"]["v"], 100000) and "already on the scale after it" in out["warn"]
out = at(old, halved, closes=closes)
assert out["scale"] == 10 and near(out["day"]["cap"]["v"], 100000) and "record the split" in out["warn"]
# Without a close there is no telling: nothing is computed.
out = at(old, halved)
assert out["scale"] is None and out["day"]["cap"] is None and out["change"] is None and out["warn"]
assert out["now"]["cap"] and out["day"]["growth"]

# A split so fresh that no report shows it, known only to the ledger: today's count is converted.
fresh = {**split, "date": "2026-03-01"}
out = at(trade(100.0, "2025-11-06"), plain, last=10.0, closes={"2025-11-06": 10.0}, ledger=[trade(100.0, "2025-11-06"), fresh])
assert near(out["now"]["cap"]["v"], 100000) and near(out["day"]["cap"]["v"], 100000) and near(out["change"], 0)

# A price no split explains.
out = at(trade(37.0, "2025-11-06"), plain, closes={"2025-11-06": 10.0})
assert out["scale"] is None and out["day"]["cap"] is None and "far from the market" in out["warn"]
assert "1.6 times off" in at(trade(16.0, "2025-11-06"), plain, closes={"2025-11-06": 10.0})["warn"]

# Twice the shares after a merger is not a split: no older period is restated.
merged = company()
for f in merged["cover"]:
    f["val"] *= 2 if f["filed"] >= "2025-08-05" else 1
assert V.restated_splits(merged) == []

# From disk: the sentences for what has no US filings, and one reading of the file for two clicks.
with tempfile.TemporaryDirectory() as tmp:
    os.environ["PORTFOLIO_DATA_DIR"] = tmp
    os.environ.pop("PORTFOLIO_LOCAL_DIR", None)
    V.history.fetch_bars = lambda symbol, regular_hours: {"2025-11-06": 10.0, "2026-03-09": 21.0}
    V.sec.cik_for = lambda t: {"ACME": (1, ""), "FRGN": (2, "")}.get(t)
    (Path(tmp) / "sec").mkdir()
    raw = {"entityName": "Acme", "facts": {"us-gaap": plain["us-gaap"], "dei": {V.COVER: {"units": {"shares": plain["cover"]}}}}}
    (Path(tmp) / "sec" / "CIK0000000001.json").write_text(json.dumps(raw))
    (Path(tmp) / "sec" / "CIK0000000002.json").write_text(json.dumps({"entityName": "Foreign", "facts": {"ifrs-full": {}}}))
    reads = []
    load = V.sec.load_facts
    V.sec.load_facts = lambda cik, force=False: reads.append(cik) or load(cik, force)
    tx = trade(10.0, "2025-11-06")
    for _ in range(2):
        out = V.of(tx, [tx], None)
        assert out["last"]["price"] == 21.0 and near(out["day"]["cap"]["v"], 10000) and not out["reason"]
    assert reads == [1], reads
    assert "No US filings" in V.of({**tx, "ticker": "ETF"}, [tx], None)["reason"]
    assert "Foreign issuers" in V.of({**tx, "ticker": "FRGN"}, [tx], None)["reason"]
    assert "share classes" in V.of({**tx, "ticker": "BRK-B"}, [tx], None)["reason"]
    assert "bond" in V.of(tx, [tx], {"price": 1.0, "currency": "USD"}, bond=True)["reason"]
    assert "EUR" in V.of(tx, [tx], {"price": 1.0, "currency": "EUR"})["reason"]
    assert "yet by that day" in V.of(trade(10.0, "2022-01-03"), [tx], None)["reason_day"]

print("ok")
