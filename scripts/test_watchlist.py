"""Checks for the watchlist through the server: /api/state, /vault/, /api/company,
/api/watch/hide and what a price fetch asks for. Run: python3 scripts/test_watchlist.py

The server runs in-process on a free port against a throwaway data folder and a
throwaway research folder. Nothing reaches the network (the price fetch is
replaced) and nothing is written outside the temp folder (no status export)."""
import contextlib
import http.client
import io
import json
import os
import sys
import tempfile
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))

tmp_root = tempfile.TemporaryDirectory()
tmp = Path(tmp_root.name)
data, research = tmp / "data", tmp / "research"
(data / "companies").mkdir(parents=True)
os.environ.update({
    "PORTFOLIO_DATA_DIR": str(data),
    "PORTFOLIO_LOCAL_DIR": str(data),
    "PORTFOLIO_VAULT_DIR": str(research),
    "PORTFOLIO_NO_SNAPSHOT": "1",       # a POST would otherwise write the status export
})

import server   # noqa: E402  (needs the environment above)
import store    # noqa: E402


def buy(ticker, shares, kind="buy"):
    return {"date": "2026-01-05", "kind": kind, "ticker": ticker, "shares": shares, "price": 10.0}


# ---- the portfolio: one held, one sold out of, one with a target but no shares
store.save({"version": store.SCHEMA, "active": "p1", "watch_hidden": ["hid"], "portfolios": [{
    "id": "p1", "name": "Main", "realised_opening": 0,
    "meta": {"TGT": {"name": "Target Co", "target": 5.0}},
    "transactions": [buy("HELD", 3), buy("SOLD", 2), buy("SOLD", 2, "sell")],
}]})

# ---- the research folder: one analysis per company, two of them with a profile
def analysis(ticker, name, profile=None, events=()):
    folder = research / ticker
    folder.mkdir(parents=True)
    (folder / "index.html").write_text(f"<html><body><h1>{name} — {ticker}</h1></body></html>", "utf-8")
    (folder / "finanse").mkdir()
    (folder / "finanse" / "index.html").write_text("<p>finanse</p>", "utf-8")
    for e in events:
        (folder / e).mkdir()
    if profile is not None:
        (folder / "profil.json").write_text(json.dumps(profile), "utf-8")


analysis("HELD", "Held Corp.")
analysis("WAT", "Watched Inc.", {"name": "Watched Inc.", "headline": "from the vault",
                                 "status": {"value": "confirmed", "label": "Confirmed", "next_review": "2027-02-01"}},
         events=("2026-09-01-start", "2026-10-30-q3"))
analysis("SOLD", "Sold Ltd.")
analysis("TGT", "Target Co")
analysis("HID", "Hidden plc")
(research / "nauka-kurs").mkdir()                       # a course: not a company
(research / "nauka-kurs" / "index.html").write_text("x", "utf-8")
(tmp / "private.md").write_text("not for the page", "utf-8")

# A company profile in the data folder too: the vault's one must win for WAT,
# and the data folder's must still serve a company the vault has no profile for.
(data / "companies" / "WAT.json").write_text(json.dumps({"name": "stale copy"}), "utf-8")
(data / "companies" / "HELD.json").write_text(json.dumps({"name": "Held from data"}), "utf-8")

server.CACHE.quotes["WAT"] = {"price": 12.5, "as_of": "2026-11-12T20:00:00+00:00", "as_of_kind": "trade", "source": "test"}

httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
threading.Thread(target=httpd.serve_forever, daemon=True).start()
PORT = httpd.server_address[1]
server.Handler.log_message = lambda *a: None     # keep the test output to its verdict


def request(method, path, body=None, headers=None):
    conn = http.client.HTTPConnection("127.0.0.1", PORT, timeout=10)
    payload = json.dumps(body).encode() if body is not None else None
    hdrs = {"Content-Type": "application/json"} if body is not None else {}
    conn.request(method, path, body=payload, headers=hdrs | (headers or {}))
    res = conn.getresponse()
    raw = res.read()
    conn.close()
    return res.status, dict(res.getheaders()), raw


def state():
    status, _, raw = request("GET", "/api/state")
    assert status == 200, status
    return json.loads(raw)


def by_ticker(payload):
    return {c["ticker"]: c for c in payload["research"]["companies"]}


try:
    # ---- the watchlist is derived: researched and not held -------------------
    s = state()
    assert s["research"]["enabled"] is True
    got = by_ticker(s)
    assert sorted(got) == ["HELD", "HID", "SOLD", "TGT", "WAT"], sorted(got)
    assert got["HELD"]["held"] and not got["HELD"]["hidden"]
    # Sold out of: back on the watchlist. A target with no shares is not "held".
    assert not got["SOLD"]["held"] and not got["TGT"]["held"]
    # watch_hidden was stored lower-case; it still matches.
    assert got["HID"]["hidden"] and not got["HID"]["held"]
    watched = sorted(t for t, c in got.items() if not c["held"] and not c["hidden"])
    assert watched == ["SOLD", "TGT", "WAT"], watched

    w = got["WAT"]
    assert w["name"] == "Watched Inc." and w["has_profile"] and w["status"] == "confirmed"
    assert w["next_review"] == "2027-02-01" and w["analysed"] == "2026-10-30" and w["events"] == 2
    assert w["price"] == 12.5 and w["as_of_kind"] == "trade" and w["source"] == "test"
    assert got["SOLD"]["name"] == "Sold Ltd." and got["SOLD"]["price"] is None and got["SOLD"]["analysed"] is None
    # "profiles" marks which rows get the Profile button: vault and data folder both count.
    assert "WAT" in s["profiles"] and "HELD" in s["profiles"], s["profiles"]
    # The watchlist is not the portfolio: no watched company becomes a holding row.
    assert {h["ticker"] for h in s["holdings"]} == {"HELD", "TGT"}, s["holdings"]

    # ---- the company profile: the vault first, the data folder second ---------
    _, _, raw = request("GET", "/api/company?ticker=WAT")
    assert json.loads(raw)["profile"]["headline"] == "from the vault"
    _, _, raw = request("GET", "/api/company?ticker=HELD")
    assert json.loads(raw)["profile"]["name"] == "Held from data"
    _, _, raw = request("GET", "/api/company?ticker=SOLD")
    assert json.loads(raw)["profile"] is None

    # ---- full analysis pages ----------------------------------------------------
    status, headers, _ = request("GET", "/vault/WAT")
    assert status == 301 and headers["Location"] == "/vault/WAT/", (status, headers)
    status, headers, raw = request("GET", "/vault/WAT/")
    assert status == 200 and headers["Content-Type"].startswith("text/html") and b"Watched Inc." in raw
    status, _, raw = request("GET", "/vault/WAT/finanse/")
    assert status == 200 and raw == b"<p>finanse</p>"
    for bad in ("/vault/WAT/%2e%2e/HELD/index.html",      # another company
                "/vault/WAT/%2e%2e/%2e%2e/private.md",    # outside the folder
                "/vault/WAT/profil.json/x",               # not a file
                "/vault/WAT/missing.html",
                "/vault/nauka-kurs/",                     # not a ticker
                "/vault/NOPE/"):
        status, _, _ = request("GET", bad)
        assert status == 404, (bad, status)

    # ---- the Report and Sources tabs ship their script, and the vault's report arrives untouched
    status, headers, raw = request("GET", "/report.js")
    assert status == 200 and headers["Content-Type"].startswith("text/javascript") and b"numberCitations" in raw
    (research / "WAT" / "profil.json").write_text(json.dumps({
        "name": "Watched Inc.", "report": {"sections": [{"id": "a", "title": "T", "blocks": [{"text": "x [c1]"}]}]},
        "citations": {"c1": {"source": "s1", "quote": "q"}}, "sources": [{"key": "s1", "doc": "d", "trust": "A"}]}), "utf-8")
    _, _, raw = request("GET", "/api/company?ticker=WAT")
    profile = json.loads(raw)["profile"]
    assert profile["citations"]["c1"]["quote"] == "q" and profile["report"]["sections"][0]["id"] == "a"
    assert profile["sources"][0]["key"] == "s1"

    # ---- hide and put back --------------------------------------------------------
    status, _, raw = request("POST", "/api/watch/hide", {"ticker": "wat", "hidden": True})
    assert status == 200 and by_ticker(json.loads(raw))["WAT"]["hidden"]
    assert store.watch_hidden(store.load()) == ["HID", "WAT"], store.load().get("watch_hidden")
    status, _, raw = request("POST", "/api/watch/hide", {"ticker": "WAT", "hidden": False})
    assert status == 200 and not by_ticker(json.loads(raw))["WAT"]["hidden"]
    assert store.watch_hidden(store.load()) == ["HID"]
    # Hiding touches nothing else in the file.
    assert [t["ticker"] for t in store.active_portfolio(store.load())["transactions"]] == ["HELD", "SOLD", "SOLD"]

    status, _, _ = request("POST", "/api/watch/hide", {"ticker": "../x", "hidden": True})
    assert status == 400, status
    status, _, _ = request("POST", "/api/watch/hide", {"ticker": "WAT", "hidden": True},
                           {"Origin": "http://evil.example"})
    assert status == 403, status
    assert store.watch_hidden(store.load()) == ["HID"]

    # ---- a price fetch asks for the watched companies too, never the hidden ones -----
    asked = []
    real_refresh = server.CACHE.refresh
    server.CACHE.refresh = lambda tickers: asked.append(list(tickers)) or server.CACHE.snapshot()
    try:
        status, _, _ = request("POST", "/api/prices/refresh", {})
        assert status == 200, status
        with contextlib.redirect_stdout(io.StringIO()):
            server.startup_fetch()
    finally:
        server.CACHE.refresh = real_refresh
    button, startup = asked
    for tickers in (button, startup):
        assert len(tickers) == len(set(tickers)), tickers          # nothing priced twice
        assert {"HELD", "TGT", "WAT", "SOLD"} <= set(tickers), tickers
        assert "HID" not in tickers, tickers

    # ---- no research folder: no tab, and the app is what it was -------------------
    os.environ["PORTFOLIO_VAULT_DIR"] = str(tmp / "nowhere")
    s = state()
    assert s["research"] == {"enabled": False, "companies": []}, s["research"]
    # The data folder's profile is back in charge.
    assert s["profiles"] == ["HELD", "WAT"], s["profiles"]
    _, _, raw = request("GET", "/api/company?ticker=WAT")
    assert json.loads(raw)["profile"]["name"] == "stale copy"
    status, _, _ = request("GET", "/vault/WAT/")
    assert status == 404
finally:
    httpd.shutdown()
    httpd.server_close()
    tmp_root.cleanup()

print("ok")
