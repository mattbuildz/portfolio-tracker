"""Checks for app/sec.py on a hand-built company-facts file. No network.
Run: python3 scripts/test_sec.py"""
import copy
import json
import os
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "companyfacts_acme.json"
FACTS = json.loads(FIXTURE.read_text("utf-8"))
RAW = FIXTURE.read_bytes()

with tempfile.TemporaryDirectory() as tmp:
    os.environ["PORTFOLIO_DATA_DIR"] = tmp
    os.environ.pop("PORTFOLIO_LOCAL_DIR", None)
    import sec

    # ---------------------------------------------------------------- normalize
    out = sec.normalize(FACTS, "ACME", 999001)
    assert out["available"] and out["entity"] == "Acme Test Corp" and out["cik"] == 999001
    q = out["quarterly"]
    S = q["series"]
    labels = [p["label"] for p in q["periods"]]
    assert labels == ["Q1 24", "Q2 24", "Q3 24", "Q4 24", "Q1 25", "Q2 25", "Q3 25", "Q4 25", "Q1 26", "Q2 26"], labels
    assert out["as_of"] == "2026-06-30" and out["latest_filed"] == "2026-08-05"
    value = lambda name, i: S[name][i] and S[name][i]["v"]
    chips = lambda name: "".join({"sec": "S", "calculated": "c"}[p["chip"]] if p else "-" for p in S[name])

    # Revenue: the tag changed in 2025 (per-period fallback), Q4 = year minus nine months.
    assert [value("revenue", i) for i in range(10)] == [100, 110, 120, 130, 130, 142, 150, 160, 160, 170]
    assert chips("revenue") == "SSScSSScSS"
    q4 = S["revenue"][3]
    assert q4["chip"] == "calculated" and {s["role"] for s in q4["src"]} == {"FY", "9M"}
    assert [s["val"] for s in q4["src"]] == [460, 330] and q4["src"][0]["tag"] == "SalesRevenueNet"
    assert S["revenue"][4]["src"][0]["tag"] == "RevenueFromContractWithCustomerExcludingAssessedTax"
    # The 8-K fact (999) is not a quarterly or annual report and must not be read.
    assert 999 not in [value("revenue", i) for i in range(10)]

    # The newest filing's word on a period wins (restated Q2 2025: 140 -> 142), with its own accession number,
    # whatever fy / fp the later filing stamped on it.
    restated = S["revenue"][5]
    assert restated["v"] == 142 and restated["chip"] == "sec"
    assert restated["src"][0]["accn"] == "0000999001-26-000040" and restated["src"][0]["form"] == "10-Q"
    assert restated["src"][0]["url"] == "https://www.sec.gov/Archives/edgar/data/999001/000099900126000040/"

    # Operating margin: 2024 operating income comes only year-to-date, so Q2/Q3 are differences, Q4 = year - 9M.
    om = [round(p["v"], 3) if p else None for p in S["operating_margin"]]
    assert om[:4] == [10.0, round(15 / 110 * 100, 3), round(20 / 120 * 100, 3), round(25 / 130 * 100, 3)], om
    # 2025 has no nine-month fact: Q4 = year minus the three quarters already found.
    assert om[7] == 20.0                                    # (80 - 14 - 16 - 18) / 160
    assert {s["role"] for s in S["operating_margin"][1]["src"]} >= {"6M", "3M"}

    # Gross margin: GrossProfit when there is one, revenue minus cost of revenue otherwise.
    assert S["gross_margin"][0]["v"] == 60.0 and S["gross_margin"][4]["v"] == 50.0
    assert S["gross_margin"][1] is None

    # EPS: Q4 is the year minus nine months (2025), or minus the quarters (2024); both "calculated".
    assert [value("eps", i) for i in range(8)] == [0.4, 0.42, 0.44, 0.44, 0.5, 0.55, 0.6, 0.65]
    assert chips("eps")[:8] == "SSScSSSc" and "per-share" in S["eps"][7]["note"]

    # Free cash flow: operating cash flow minus capex, both cumulative -> quarter = difference of YTD.
    assert [value("fcf", i) for i in range(4, 10)] == [25, 33, 42, 60, 29, 37]
    assert S["fcf"][5]["chip"] == "calculated" and S["fcf"][3] is None     # no cash flow facts for 2024
    assert {s["tag"] for s in S["fcf"][5]["src"]} == {"NetCashProvidedByUsedInOperatingActivities",
                                                      "PaymentsToAcquirePropertyPlantAndEquipment"}

    # Net debt, four ways of stating debt and cash.
    assert [value("net_debt", i) for i in range(4, 8)] == [110, 100, 85, 50]
    tags = lambda i: {s["tag"] for s in S["net_debt"][i]["src"]}
    assert tags(4) == {"LongTermDebtNoncurrent", "DebtCurrent", "CashAndCashEquivalentsAtCarryingValue", "MarketableSecuritiesCurrent"}
    assert tags(5) == {"LongTermDebt", "ShortTermBorrowings", "CashCashEquivalentsAndShortTermInvestments"}
    assert tags(6) == {"LongTermDebtNoncurrent", "LongTermDebtCurrent", "ShortTermBorrowings",
                       "CashAndCashEquivalentsAtCarryingValue", "ShortTermInvestments"}    # overlapping investments counted once
    assert all(s["role"] == "balance sheet" for s in S["net_debt"][4]["src"])

    # Diluted shares are not additive: Q4 is the year's average, and says so.
    assert [value("shares", i) for i in range(4, 8)] == [100e6, 100.5e6, 101.5e6, 101e6]
    assert S["shares"][7]["chip"] == "sec" and "Full-year average" in S["shares"][7]["note"]
    assert S["shares"][6]["note"] == ""

    # Whole years straight from the 10-K.
    A = out["annual"]
    assert [p["label"] for p in A["periods"]] == ["FY23", "FY24", "FY25"]
    assert [p["v"] for p in A["series"]["revenue"]] == [400, 460, 580]
    assert all(p["chip"] == "sec" for p in A["series"]["revenue"])
    assert A["series"]["fcf"][2]["v"] == 160 and A["series"]["eps"][2]["v"] == 2.30
    assert A["series"]["net_debt"][2]["v"] == 50

    # A company that never filed a debt figure has no debt: net cash, and the page is told why.
    nodebt = copy.deepcopy(FACTS)
    for t in list(nodebt["facts"]["us-gaap"]):
        if "Debt" in t or "Borrowings" in t:
            del nodebt["facts"]["us-gaap"][t]
    nd = sec.normalize(nodebt, "ACME", 999001)["quarterly"]["series"]["net_debt"]
    assert nd[7]["v"] == -150 and "No debt reported" in nd[7]["note"]
    # ...but missing debt in one period of a company that has debt elsewhere is unknown, not zero.
    partial = copy.deepcopy(FACTS)
    partial["facts"]["us-gaap"]["LongTermDebt"]["units"]["USD"] = [
        f for f in partial["facts"]["us-gaap"]["LongTermDebt"]["units"]["USD"] if f["end"] != "2025-12-31"]
    assert sec.normalize(partial, "ACME", 999001)["quarterly"]["series"]["net_debt"][7] is None

    # Stock split: share count jumps tenfold, per-share figures before it are marked.
    split = {"eps": [{"v": 15.0, "chip": "sec", "note": "", "src": []}, {"v": 1.5, "chip": "sec", "note": "", "src": []}],
             "shares": [{"v": 0.4e9, "chip": "sec", "note": "", "src": []}, {"v": 4.2e9, "chip": "sec", "note": "", "src": []}]}
    sec._flag_splits(split)
    assert "stock split" in split["eps"][0]["note"] and split["eps"][1]["note"] == ""

    # Nothing to show: not an error, a sentence.
    empty = sec.normalize({"cik": 1, "entityName": "Foreign Co", "facts": {"ifrs-full": {}}}, "FRGN", 1)
    assert empty["available"] is False and "no_data" == empty["reason"] and empty["message"]

    # ------------------------------------------------- network, cache, and the lack of it
    calls = []
    tickers_doc = json.dumps({"0": {"cik_str": 999001, "ticker": "ACME", "title": "Acme Test Corp"}}).encode()
    network = {"up": True}

    def fake_get(url):
        calls.append(url)
        if not network["up"]:
            raise sec.SecError("offline")
        if url == sec.TICKERS_URL:
            return tickers_doc
        if url == sec.FACTS_URL.format(cik=999001):
            return RAW
        raise sec.SecError("404")
    sec._http_get = fake_get

    r = sec.financials("acme")
    assert r["available"] and r["ticker"] == "ACME" and r["stale"] is False
    assert r["fetched_at"].endswith("+00:00")
    assert [u.rsplit("/", 1)[-1] for u in calls] == ["company_tickers.json", "CIK0000999001.json"]
    assert (Path(tmp) / "sec" / "CIK0000999001.json").is_file()

    # Fresh cache: no second request.
    sec.financials("ACME")
    assert len(calls) == 2

    # A day later with no network: the old copy, marked stale, with its date.
    old = time.time() - 3 * 86400
    os.utime(Path(tmp) / "sec" / "CIK0000999001.json", (old, old))
    network["up"] = False
    r = sec.financials("ACME")
    assert r["available"] and r["stale"] is True and r["error"] == "offline"
    assert r["fetched_at"][:10] == time.strftime("%Y-%m-%d", time.gmtime(old))
    # ...and when the network is back it refreshes.
    network["up"] = True
    n = len(calls)
    assert sec.financials("ACME")["stale"] is False and len(calls) == n + 1

    # "Refresh now": a copy under a minute old is kept (no hammering), an older one is downloaded again.
    n = len(calls)
    sec.financials("ACME", force=True)
    assert len(calls) == n
    older = time.time() - 120
    os.utime(Path(tmp) / "sec" / "CIK0000999001.json", (older, older))
    sec.financials("ACME", force=True)
    assert len(calls) == n + 1

    # No cache, no network: a sentence, not an exception.
    (Path(tmp) / "sec" / "CIK0000999001.json").unlink()
    network["up"] = False
    r = sec.financials("ACME")
    assert r["available"] is False and r["reason"] == "offline" and "cached" in r["message"]

    # A ticker the SEC does not list (a savings bond, a fund): says so, asks nothing from the SEC.
    network["up"] = True
    n = len(calls)
    r = sec.financials("TOS0329")
    assert r["available"] is False and r["reason"] == "no_cik" and "No SEC filings" in r["message"]
    assert all("CIK" not in u for u in calls[n:])
    assert sec.cik_for("../etc") is None

    # A block page from the ticker list is not data: the built-in list covers the portfolio.
    (Path(tmp) / "sec" / "company_tickers.json").unlink()
    sec._tickers_failed_at[0] = 0
    sec._http_get = lambda url: b"<html>Request Rate Threshold Exceeded</html>"
    assert sec.cik_for("AVGO")[0] == 1730168
    assert not (Path(tmp) / "sec" / "company_tickers.json").exists()

    # ---------------------------------------------------- politeness: user agent, request pace
    seen = []

    class FakeResp:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def read(self): return b"{}"

    def fake_urlopen(req, timeout=0):
        seen.append((req.get_header("User-agent"), time.monotonic()))
        return FakeResp()
    sec.urllib.request.urlopen = fake_urlopen
    del sec._http_get
    import importlib
    importlib.reload(sec)
    sec.urllib.request.urlopen = fake_urlopen
    for _ in range(4):
        sec._http_get("https://data.sec.gov/x")
    assert all(ua == "research-tool/1.0 (personal, non-commercial)" for ua, _ in seen)
    assert not any("@" in ua for ua, _ in seen)
    gaps = [b - a for (_, a), (_, b) in zip(seen, seen[1:])]
    assert min(gaps) >= sec.MIN_GAP - 0.02 and sec.MIN_GAP >= 0.2      # at most ~5 a second

print("test_sec: ok")
