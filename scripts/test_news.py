"""Checks for app/news.py and its routes. Run: python3 scripts/test_news.py

No network and no real `claude`: every response below is a fixture written in
this file (shaped like the real Finnhub, Google News RSS and SEC answers seen on
2026-12-20), http_get is replaced, and CLAUDE_BIN points at a stand-in script.
"""
import base64
import http.client
import json
import os
import shutil
import stat
import sys
import tempfile
import threading
from datetime import datetime, timezone
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "app"))

tmp = Path(tempfile.mkdtemp(prefix="news-test-"))
data = tmp / "data"
shutil.copytree(ROOT / "demo", data)                       # carries the DEMO marker
real_local = tmp / "local"                                 # what store.local_dir() returns: "the real data"
real_local.mkdir()
os.environ["PORTFOLIO_DATA_DIR"] = str(data)
os.environ["PORTFOLIO_LOCAL_DIR"] = str(real_local)
os.environ["PORTFOLIO_NO_SNAPSHOT"] = "1"
os.environ["PORTFOLIO_NEWS_VENV"] = str(tmp / "no-such-venv")
os.environ.pop("PORTFOLIO_VAULT_DIR", None)
os.environ["FINNHUB_API_KEY"] = "test-key-123"
os.environ["ANTHROPIC_API_KEY"] = "not-a-real-key-for-tests"

import news
import server
import store

NOW = datetime(2026, 12, 20, 12, 0, tzinfo=timezone.utc)

# ---- fixtures ---------------------------------------------------------------------
FINNHUB = json.dumps([
    {"category": "company", "datetime": 1797732180, "headline": "Broadcom partners with SpaceX on a custom AI chip",
     "id": 1, "image": "", "related": "AVGO", "source": "Yahoo", "summary": "Broadcom will design a chip.",
     "url": "https://finnhub.io/api/news?id=aaa"},
    {"category": "company", "datetime": 1797700000, "headline": "Broadcom Stock May Be 28% Below Fair Value",
     "id": 2, "image": "", "related": "AVGO", "source": "Benzinga", "summary": "",
     "url": "https://finnhub.io/api/news?id=bbb"},
    {"category": "company", "datetime": 1797600000, "headline": "  Broadcom   partners with SpaceX on a custom AI chip! ",
     "id": 3, "image": "", "related": "AVGO", "source": "Yahoo", "summary": "a second copy",
     "url": "https://finnhub.io/api/news?id=ccc"},
    {"headline": "no timestamp, dropped", "source": "Yahoo", "url": "https://finnhub.io/api/news?id=ddd"},
])
GOOGLE = """<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>x</title>
<item><title>Broadcom partners with SpaceX on a custom AI chip - Yahoo Finance</title>
<link>https://news.google.com/rss/articles/CBMiXXXX?oc=5</link><pubDate>Fri, 18 Dec 2026 10:00:00 GMT</pubDate>
<description>&lt;a href="x"&gt;t&lt;/a&gt;</description><source url="https://finance.yahoo.com">Yahoo Finance</source></item>
<item><title>Broadcom raises fiscal 2027 AI revenue forecast - Reuters</title>
<link>https://news.google.com/rss/articles/CBMiYYYY?oc=5</link><pubDate>Thu, 17 Dec 2026 08:00:00 GMT</pubDate>
<source url="https://www.reuters.com">Reuters</source></item>
<item><title>bad date</title><link>https://x</link><pubDate>not a date</pubDate></item>
</channel></rss>"""
SEC_TICKERS = json.dumps({"0": {"cik_str": 1730168, "ticker": "AVGO", "title": "Broadcom Inc."},
                          "1": {"cik_str": 2488, "ticker": "AMD", "title": "AMD"}})
SEC_SUBS = json.dumps({"filings": {"recent": {
    "form": ["4", "8-K", "10-K", "8-K"], "filingDate": ["2026-12-17", "2026-12-16", "2026-12-16", "2026-10-01"],
    "acceptanceDateTime": ["2026-12-17T23:30:27.000Z", "2026-12-16T21:55:54.000Z", "2026-12-16T21:50:00.000Z", "2026-10-01T10:00:00.000Z"],
    "accessionNumber": ["0001-26-000098", "0001730168-26-000095", "0001730168-26-000094", "0001730168-26-000001"],
    "primaryDocument": ["f4.xml", "avgo-8k.htm", "avgo-10k.htm", "old.htm"],
    "primaryDocDescription": ["FORM 4", "8-K", "10-K", "8-K"],
    "items": ["", "2.02,9.01", "", "7.01"]}}})
LONG = " ".join(["Broadcom said on Friday that it will design a custom accelerator for SpaceX, a deal that analysts say"
                 " could add several billion dollars of revenue over the next three years."] * 6)
ARTICLE = f"""<html><head><title>Broadcom partners with SpaceX</title></head><body>
<nav>Home Markets Tech Opinion Sign in to your account today please</nav>
<article><h1>Broadcom partners with SpaceX on a custom chip</h1><p>{LONG}</p><p>{LONG}</p></article>
<footer>Copyright someone and all rights are reserved for this site always</footer>
<script>var x = "tracking tracking tracking tracking tracking tracking tracking";</script></body></html>"""


class Fake:
    """Replaces news.http_get. Answers by URL fragment, records every call."""

    def __init__(self):
        self.routes, self.calls = [], []

    def add(self, fragment, status=200, body="", url=None, headers=None, error=None):
        self.routes.append((fragment, status, body, url, headers or {"content-type": "text/html; charset=utf-8"}, error))

    def __call__(self, url, headers=None, timeout=15, max_bytes=news.MAX_BYTES, max_redirects=5):
        self.calls.append((url, dict(headers or {})))
        for fragment, status, body, final, hdrs, error in self.routes:
            if fragment in url:
                if error:
                    raise news.FetchError(error)
                return news.Response(status, final or url, hdrs, body.encode() if isinstance(body, str) else body, False)
        raise news.FetchError("no route in the test for " + url)


fake = Fake()
REAL_GET = news.http_get
news.http_get = fake

# ---- demo keeps its files in the demo's own folder, a real folder in the real one ----
assert store.is_demo() and news.news_dir() == data / "news"
os.environ["PORTFOLIO_DATA_DIR"] = str(tmp / "real")
(tmp / "real").mkdir()
assert not store.is_demo() and news.news_dir() == real_local / "news"
os.environ["PORTFOLIO_DATA_DIR"] = str(data)

# ---- normalising and merging ----------------------------------------------------------
assert news.norm_title("  Broadcom   partners with SpaceX on a custom AI chip! ") == news.norm_title("Broadcom partners with SpaceX on a custom AI chip")
assert news.short_name("Broadcom Inc.", "AVGO") == "Broadcom" and news.short_name("Micron Technology, Inc.", "MU") == "Micron"
assert news.short_name("AVGO", "AVGO") == "" and news.google_query("AVGO", "Broadcom Inc.") == "Broadcom AVGO stock when:7d"
assert news.host_of("https://www.Reuters.com/a") == "reuters.com" and news.host_of("nonsense") is None

fh = news.parse_finnhub("AVGO", json.loads(FINNHUB))
assert len(fh) == 3 and fh[0]["origin"] == "finnhub" and fh[0]["host"] is None      # the host is not guessed from `source`
assert fh[0]["id"] == fh[2]["id"] != fh[1]["id"]                                    # one story, two copies
assert fh[0]["published"] == datetime.fromtimestamp(1797732180, timezone.utc).isoformat(timespec="seconds")
try:
    news.parse_finnhub("AVGO", {"error": "API limit reached"})
    raise AssertionError
except news.FetchError:
    pass

gn = news.parse_google("AVGO", GOOGLE)
assert len(gn) == 2 and gn[0]["headline"] == "Broadcom partners with SpaceX on a custom AI chip" and gn[0]["host"] == "finance.yahoo.com"
assert gn[1]["host"] == "reuters.com" and gn[1]["source"] == "Reuters" and gn[0]["origin"] == "google"
assert gn[0]["id"] == fh[0]["id"]                                                   # the same story across sources
try:
    news.parse_google("AVGO", "<html><not xml")
    raise AssertionError
except news.FetchError:
    pass

store_items = {}
assert news.merge(store_items, fh) == 2 and news.merge(store_items, gn) == 1        # the Google copy adds only the Reuters story
assert store_items[fh[0]["id"]]["host"] == "finance.yahoo.com"                      # and fills the host the first copy lacked

sec = news.parse_sec("AVGO", 1730168, json.loads(SEC_SUBS), now=NOW)
assert [s["headline"] for s in sec] == ["8-K: Results of operations", "10-K: Annual report"]
assert len(sec) == 2 and sec[0]["host"] == "sec.gov" and sec[0]["origin"] == "sec"      # Form 4 and the old 8-K are left out
assert sec[0]["url"] == "https://www.sec.gov/Archives/edgar/data/1730168/000173016826000095/avgo-8k.htm"
assert news.sec_headline("6-K", "", "") == "6-K: Foreign issuer report"

# ---- the fetchers ---------------------------------------------------------------------
class Pace:
    def wait(self):
        pass


fake.add("finnhub.io/api/v1/company-news?symbol=AVGO", body=FINNHUB, headers={"content-type": "application/json"})
fake.add("finnhub.io/api/v1/company-news?symbol=AMD", status=403, body='{"error":"no access"}')
fake.add("finnhub.io/api/v1/company-news?symbol=MU", error="request to finnhub.io failed: timed out token=test-key-123")
r = news.fetch_finnhub(["AVGO", "AMD", "MU"], NOW, Pace())
assert r["count"] == 3 and r["failed"] == ["AMD", "MU"] and r["ok"] is True          # partial: AVGO arrived
assert "test-key-123" not in r["error"] and "token=" in fake.calls[0][0]             # the key goes out, never into a message
assert fake.calls[0][1]["User-Agent"] == news.BROWSER_UA and "Accept-Encoding" not in fake.calls[0][1]
assert "from=2026-12-13" in fake.calls[0][0] and "to=2026-12-20" in fake.calls[0][0]

fake.routes.clear()
fake.add("symbol=AVGO", status=401, body="{}")
n_calls = len(fake.calls)
r = news.fetch_finnhub(["AVGO", "AMD"], NOW, Pace())
assert r["ok"] is False and "key" in r["error"] and r["failed"] == ["AMD", "AVGO"] and len(fake.calls) == n_calls + 1   # stopped at the first
fake.routes.clear()
fake.add("symbol=AVGO", status=429, body="{}")
r = news.fetch_finnhub(["AVGO", "AMD"], NOW, Pace())
assert r["ok"] is False and "rate limit" in r["error"]
saved = os.environ.pop("FINNHUB_API_KEY")
n_calls = len(fake.calls)
r = news.fetch_finnhub(["AVGO"], NOW, Pace())
assert r["ok"] is False and "FINNHUB_API_KEY" in r["error"] and len(fake.calls) == n_calls   # no key, no request
os.environ["FINNHUB_API_KEY"] = saved

clock = [0.0]
slept = []
pace = news._Pace(3, sleep=lambda s: (slept.append(s), clock.__setitem__(0, clock[0] + s)), clock=lambda: clock[0])
for _ in range(4):
    pace.wait()
assert len(slept) == 1 and 59 < slept[0] < 61                                         # the fourth waits for the minute to pass

fake.routes.clear()
fake.add("news.google.com/rss/search?q=Broadcom", body=GOOGLE, headers={"content-type": "text/xml"})
fake.add("news.google.com/rss/search?q=AMD", status=503, body="")
r = news.fetch_google({"AVGO": "Broadcom Inc.", "AMD": "AMD"}, sleep=lambda s: None)
assert r["count"] == 2 and r["failed"] == ["AMD"] and r["ok"] is True

fake.routes.clear()
fake.add("sec.gov/files/company_tickers.json", body=SEC_TICKERS, headers={"content-type": "application/json"})
fake.add("data.sec.gov/submissions/CIK0001730168.json", body=SEC_SUBS, headers={"content-type": "application/json"})
fake.add("data.sec.gov/submissions/CIK0000002488.json", status=500, body="")
r = news.fetch_sec(["AVGO", "AMD", "TOS0329"], sleep=lambda s: None)
assert r["failed"] == ["AMD"] and r["count"] == 2 and fake.calls[-1][1]["User-Agent"] == news.SEC_UA
assert (news.news_dir() / "cik.json").is_file()
n_calls = len(fake.calls)
news.fetch_sec(["AVGO"], sleep=lambda s: None)                                        # the ticker list is cached
assert not any("company_tickers" in c[0] for c in fake.calls[n_calls:])
fake.routes.clear()
fake.add("sec.gov/files/company_tickers.json", status=403, body="<html>Request Rate Threshold Exceeded</html>")
(news.news_dir() / "cik.json").unlink()
r = news.fetch_sec(["AVGO"], sleep=lambda s: None)
assert r["ok"] is False and "403" in r["error"]

# ---- refresh: one source failing does not hide the others, and the store is read back ----
fake.routes.clear()
fake.add("finnhub.io/api/v1/company-news", body=FINNHUB, headers={"content-type": "application/json"})
assert "google" not in news.REFRESH_SOURCES                # off by default, still supported
news.REFRESH_SOURCES = news.SOURCES
fake.add("news.google.com/rss/search", error="request to news.google.com failed: boom")
fake.add("sec.gov/files/company_tickers.json", body=SEC_TICKERS)
fake.add("data.sec.gov/submissions/", body=SEC_SUBS)
out = news.refresh({"AVGO": "Broadcom Inc."})
assert out["sources"]["google"]["ok"] is False and "boom" in out["sources"]["google"]["error"]
assert out["sources"]["finnhub"]["ok"] and out["sources"]["sec"]["ok"] and out["added"] == 4     # 2 Finnhub stories + 2 filings
again = news.refresh({"AVGO": "Broadcom Inc."})
assert again["added"] == 0                                                              # a second refresh adds nothing
assert (data / "news" / "items.json").is_file() and not (real_local / "news").exists()  # demo wrote to its own folder
news.fetch_sec = lambda tickers, sleep=None: (_ for _ in ()).throw(RuntimeError("source crashed"))
out = news.refresh({"AVGO": "Broadcom Inc."})
assert out["sources"]["sec"]["ok"] is False and "RuntimeError" in out["sources"]["sec"]["error"] and out["sources"]["finnhub"]["ok"]

# a decision for an item the store has forgotten goes too; one for a kept item stays
_kept_id = next(iter(news.load_store()["items"]))
news.save_decisions({_kept_id: {"decision": "KEEP"}, "gone-0000": {"decision": "REJECT"}})
news.refresh({"AVGO": "Broadcom Inc."})
assert set(news.load_decisions()) == {_kept_id}
news.save_decisions({})                                   # later checks start with nothing sorted

# ---- a company no source covers is searched for by Claude -------------------------------------
from datetime import timedelta
import chat

assert news.page_date('<meta content="2026-12-18T09:00:00Z" property="article:published_time">') == datetime(2026, 12, 18, 9, tzinfo=timezone.utc)
assert news.page_date('{"datePublished": "2026-12-18T09:00:00.1234+0900"}') == datetime(2026, 12, 18, 0, tzinfo=timezone.utc)
assert news.page_date('<meta name="date" content="2026-12-18">').day == 18
assert news.page_date('<meta property="article:modified_time" content="2026-12-18">') is None and news.page_date("<p>18 December</p>") is None

_now = datetime.now(timezone.utc)
_dated = lambda days: f'<meta property="article:published_time" content="{(_now - timedelta(days=days)).isoformat()}">'
_page = lambda days: "<html><head><title>Samsung wins a memory order</title>" + (_dated(days) if days is not None else "") + \
    "</head><body><article><p>" + "Samsung Electronics said it won a memory order from a large customer this week. " * 20 + "</p></article></body></html>"
fake.routes.clear()
fake.add("finnhub.io/api/v1/company-news?symbol=AVGO", body=FINNHUB, headers={"content-type": "application/json"})
fake.add("finnhub.io/api/v1/company-news", body="[]", headers={"content-type": "application/json"})
fake.add("sec.gov/files/company_tickers.json", body=SEC_TICKERS)
fake.add("good.example/", body=_page(2))
fake.add("old.example/", body=_page(40))
fake.add("undated.example/", body=_page(None))
fake.add("paywall.example/", status=403)
asked = []


def search(message, stage):
    asked.append((message, stage))
    row = lambda host, headline="Samsung wins a memory order": {"headline": headline, "publisher": "Example Wire", "url": f"https://{host}/a"}
    return "Here: " + json.dumps({"articles": [row("good.example"), row("good.example"), row("old.example"), row("undated.example"), row("paywall.example"),
                                               row("news.google.com"), {"headline": "x", "url": "file:///etc/passwd"}, "not an article"]})


both = {"AVGO": "Broadcom Inc.", "AMD": "AMD", "SAMSUNG": "Samsung Electronics Co., Ltd."}
out = news.refresh(both, None, search)
assert [s for _, s in asked] == ["search"] and "Samsung Electronics" in asked[0][0]          # AMD is quiet but files with the SEC: not searched
assert asked[0][0].splitlines()[1:2] == ["Ticker: SAMSUNG"] and len(asked[0][0].splitlines()) == 3    # the name, the ticker and the dates; nothing else
got = out["sources"]["search"]
assert got["ok"] and got["count"] == 1 and got["companies"] == ["SAMSUNG"] and got["left_out"] == 6 and "items" not in got, got
sam = [i for i in news.load_store()["items"].values() if i["ticker"] == "SAMSUNG"]
assert len(sam) == 1 and sam[0]["origin"] == "search" and sam[0]["host"] == "good.example" and sam[0]["summary"].startswith("Samsung Electronics said")
assert sam[0]["published"][:10] == (_now - timedelta(days=2)).date().isoformat()            # the page's own date
n_calls = len(fake.calls)
assert news.read_article(sam[0]["id"])["ok"] and len(fake.calls) == n_calls                  # the text is there already
assert out["added"] >= 1 and news.refresh(both, None, search)["added"] == 0 and len(asked) == 1    # searched a moment ago: not again

later = _now + timedelta(hours=news.SEARCH_AGAIN_HOURS + 1)
res = {"finnhub": {"items": []}}
assert news.search_uncovered(both, {"finnhub": {"items": [{"ticker": "SAMSUNG"}]}}, search, later) is None    # Finnhub knows it after all
assert news.search_uncovered(both, res, search, later)["count"] == 0 and len(asked) == 2     # searched again; the known address is not taken twice
r = news.search_uncovered(both, res, lambda *a: "no json here", later)
assert r["ok"] is False and r["failed"] == ["SAMSUNG"] and r["companies"] == [] and "could not be read" in r["error"]
many = {f"X{i}": f"Company {i}" for i in range(news.SEARCH_COMPANIES + 2)}
r = news.search_uncovered(many, res, lambda *a: '{"articles": []}', later)
assert len(r["companies"]) == news.SEARCH_COMPANIES and len(r["waiting"]) == 2 and r["ok"] and r["count"] == 0
_status, chat.status = chat.status, lambda: {"ready": False, "installed": True, "message": "Not signed in."}
r = news.search_uncovered(both, res, None, later)
assert r["ok"] is False and r["error"] == "Not signed in." and r["failed"] == ["SAMSUNG"]
chat.status = _status
_map, news.cik_map = news.cik_map, lambda: (_ for _ in ()).throw(news.FetchError("SEC is down"))
assert news.search_uncovered(both, res, search, later) is None                               # who files is unknown: nobody is searched for
news.cik_map = _map
cmd = news.stage_command("search")("/bin/claude")
assert cmd[cmd.index("--tools") + 1] == "WebSearch" and cmd[cmd.index("--allowedTools") + 1] == "WebSearch"
_st = news.load_store()
_st["items"] = {k: v for k, v in _st["items"].items() if v["ticker"] != "SAMSUNG"}
news.save_store(_st)                                      # later checks count what is stored

# a second refresh while one runs is refused, and the lock is released afterwards
assert news._REFRESH_LOCK.acquire(blocking=False)
try:
    news.refresh({"AVGO": "Broadcom Inc."})
    raise AssertionError("a refresh ran while another one held the lock")
except news.ClassifyError as exc:
    assert exc.code == "busy"
finally:
    news._REFRESH_LOCK.release()
news.refresh({"AVGO": "Broadcom Inc."})

# ---- the model's answer ----------------------------------------------------------------
items = news.pending_items(news.load_store(), {}, None)
assert len(items) == 4
text, ids = news.build_input(items[:2])
assert text.startswith("1. [AVGO] ") and "(źródło:" in text and set(ids) == {1, 2}
assert "$" not in text.replace("28%", "")                                              # titles and summaries only

ids = {1: "a", 2: "b", 3: "c", 4: "d", 5: "e"}
got = news.parse_decisions("""Here you go:
```
1|KEEP|DEAL|3|Umowa z SpaceX | na układ AI
2 | reject | no_fact | 0 | Wycena bez faktu
3|KEEP|WEIRD|9|zła kategoria i ważność
4|REJECT|DEAL|0|zła kategoria odrzucenia
99|KEEP|DEAL|2|numer spoza wejścia
1|REJECT|NO_FACT|0|drugi raz ten sam numer
5|KEEP|RATING
```
garbage line
""", ids)
assert got["a"] == {"decision": "KEEP", "category": "DEAL", "importance": 3, "reason": "Umowa z SpaceX | na układ AI"}, got["a"]
assert got["b"]["decision"] == "REJECT" and got["b"]["category"] == "NO_FACT" and got["b"]["importance"] == 0
assert got["c"]["category"] == "OTHER_FACT" and got["c"]["importance"] == 3          # clamped
assert got["d"]["category"] == "NO_FACT" and got["e"] == {"decision": "KEEP", "category": "RATING", "importance": 2, "reason": ""}
assert set(got) == {"a", "b", "c", "d", "e"}
assert news.parse_decisions("", ids) == {} and news.parse_decisions(None, ids) == {} and news.parse_decisions("{\"x\": 1}", ids) == {}

# ---- classify with a runner: batches, the cache, a model that skips numbers, an error ----
def runner_for(log, skip_last=False, fail_on_call=None):
    def run(message):
        log.append(message)
        if fail_on_call and len(log) == fail_on_call:
            raise news.ClassifyError("auth", "not signed in")
        nums = [int(l.split(".", 1)[0]) for l in message.splitlines() if l[:1].isdigit()]
        if skip_last:
            nums = nums[:-1]
        return "\n".join(f"{n}|KEEP|RESULTS|2|powód {n}" for n in nums)
    return run


log = []
r = news.classify(None, runner=runner_for(log, skip_last=True))
assert r["classified"] == 3 and r["missed"] == 1 and r["pending"] == 1 and len(log) == 1
log2 = []
r = news.classify(None, runner=runner_for(log2))                                       # only the skipped one is asked again
assert r == {"classified": 1, "missed": 0, "pending": 0} and len(log2) == 1 and log2[0].count("\n") == 0
log3 = []
assert news.classify(None, runner=runner_for(log3))["classified"] == 0 and log3 == []     # cached: no call at all

# an error halfway keeps what was done
store_ = news.load_store()
many = [news.make_item("AVGO", f"Story number {i} about Broadcom", "", "X", f"https://e.com/{i}",
                       datetime(2026, 12, 19, 12, i % 60, tzinfo=timezone.utc), "finnhub") for i in range(100)]
news.merge(store_["items"], many)
news.save_store(store_)
log4 = []
r = news.classify(None, runner=runner_for(log4, fail_on_call=2))
assert r["classified"] == news.BATCH and r["error"] == "not signed in" and r["code"] == "auth" and r["pending"] == 100 - news.BATCH
r = news.classify(["MU"], runner=runner_for([]))
assert r["classified"] == 0                                                            # scoped to a company with nothing pending

# ---- the real command, through a stand-in program ----------------------------------------
LOG = tmp / "calls.jsonl"
FAKE = tmp / "fake-claude"
FAKE.write_text(f'''#!{sys.executable}
import json, os, sys
if sys.argv[1:3] == ["auth", "status"]:
    logged = os.environ.get("FAKE_AUTH", "oauth_token")
    print(json.dumps({{"loggedIn": logged != "none", "authMethod": logged}}))
    sys.exit(0)
stdin = sys.stdin.read()
with open({str(LOG)!r}, "a") as f:
    f.write(json.dumps({{"argv": sys.argv[1:], "env": sorted(os.environ), "stdin": stdin}}) + "\\n")
mode = os.environ.get("FAKE_MODE", "ok")
if mode == "crash":
    sys.stderr.write("boom\\n"); sys.exit(2)
if mode == "error":
    print(json.dumps({{"type": "result", "is_error": True, "result": "Failed to authenticate: expired"}})); sys.exit(1)
nums = [l.split(".", 1)[0] for l in stdin.splitlines() if l[:1].isdigit()]
text = "garbage" if mode == "garbage" else "\\n".join(n + "|KEEP|DEAL|3|Fakt po polsku" for n in nums)
print(json.dumps({{"type": "result", "subtype": "success", "is_error": False, "result": text, "usage": {{}}}}))
''')
FAKE.chmod(FAKE.stat().st_mode | stat.S_IXUSR)
os.environ["CLAUDE_BIN"] = str(FAKE)
os.environ["FAKE_MODE"] = "ok"
(data / "news" / "decisions.json").unlink()                                            # start sorting from scratch


def calls():
    return [json.loads(l) for l in LOG.read_text().splitlines()] if LOG.exists() else []


cmd = news.classify_command("/bin/claude")
assert cmd[:2] == ["/bin/claude", "-p"] and cmd[cmd.index("--output-format") + 1] == "json"
assert cmd[cmd.index("--tools") + 1] == "" and "--allowedTools" not in cmd and "--safe-mode" in cmd
assert "Bash" not in " ".join(cmd) and "message" not in cmd

r = news.classify(["AVGO"], limit=70)
assert r == {"classified": 70, "missed": 0, "pending": 34}, r
first = calls()[0]
assert "ANTHROPIC_API_KEY" not in first["env"] and "PATH" in first["env"]               # subscription, never the key
assert first["stdin"].splitlines()[0].startswith("1. [AVGO] ") and len(calls()) == 2      # 70 items, batches of 40
assert not any(w in first["stdin"].lower() for w in ("shares", "portfolio", "$ ")), first["stdin"][:300]

os.environ["FAKE_MODE"] = "garbage"
LOG.unlink()
r = news.classify(None)
assert r["classified"] == 0 and r["missed"] > 0 and "error" not in r                      # garbage: nothing stored, retried later
os.environ["FAKE_MODE"] = "error"
r = news.classify(None)
assert r["code"] == "auth" and "claude auth login" in r["error"]
os.environ["FAKE_MODE"] = "crash"
r = news.classify(None)
assert r["code"] == "other" and "boom" in r["error"]
os.environ["FAKE_AUTH"] = "none"
try:
    news.classify(None)
    raise AssertionError
except news.ClassifyError as exc:
    assert exc.code == "auth" and "claude auth login" in exc.message
os.environ["FAKE_AUTH"] = "oauth_token"
os.environ["CLAUDE_BIN"] = str(tmp / "missing")
try:
    news.classify(None)
    raise AssertionError
except news.ClassifyError as exc:
    assert exc.code == "missing"
os.environ["CLAUDE_BIN"] = str(FAKE)
os.environ["FAKE_MODE"] = "ok"

# ---- the list --------------------------------------------------------------------------------
d = news.listing(["AVGO"], None, None, 500)
assert d["counts"]["important"] == 70 and d["counts"]["pending"] == 34
assert d["items"][0]["published"] >= d["items"][-1]["published"]
kept = news.listing(["AVGO"], None, "KEEP", 5)
assert len(kept["items"]) == 5 and all(i["decision"] == "KEEP" and i["importance"] == 3 and i["reason"] for i in kept["items"])
pend = news.listing(["AVGO"], None, "PENDING", 500)
assert pend["items"] and all(i["decision"] is None and i["category"] is None for i in pend["items"])
assert news.listing(["MU"], None, None)["items"] == [] and news.listing(None, "AVGO", "REJECT")["items"] == []
assert d["has_finnhub_key"] is True and "finnhub" in d["sources"]

# ---- articles ---------------------------------------------------------------------------------------
assert news.validate_article(200, "fool.com", "Title", LONG) is None
assert news.validate_article(200, "consent.yahoo.com", "Yahoo", LONG) == "consent_screen"
assert news.validate_article(200, "guce.yahoo.com", "x", LONG) == "consent_screen"
assert news.validate_article(200, "x.com", "Just a moment...", LONG) == "blocked_page"
assert news.validate_article(200, "x.com", "Your privacy choices", LONG) == "blocked_page"
assert news.validate_article(403, "x.com", "Title", LONG) == "http"
assert news.validate_article(200, "x.com", "Title", "") == "no_text"
assert news.validate_article(200, "x.com", "Title", "Subscribe to continue reading this story. " * 3) == "paywall"
assert news.validate_article(200, "x.com", "Title", "too short") == "short_text"
assert news.validate_article(200, "x.com", "Title", LONG * 2 + " subscribe to read more newsletters") is None   # long text with a footer line is fine
assert news.validate_article(200, "sec.gov", "8-K", "x" * 200) is None

title, text = news.plain_extract(ARTICLE)
assert title == "Broadcom partners with SpaceX" and "custom accelerator" in text
assert "tracking" not in text and "Sign in to your account" not in text and "Copyright" not in text
assert news.extract(ARTICLE)[2] == "plain"                                                # no venv here: the fallback works
venv = news.store.DEFAULT_DATA_DIR / "venv-news"
if (venv / "bin" / "python").is_file():
    os.environ["PORTFOLIO_NEWS_VENV"] = str(venv)
    t, body, engine = news.extract(ARTICLE)
    assert engine == "trafilatura" and "custom accelerator" in body and "tracking" not in body, (engine, body[:200])
    os.environ["PORTFOLIO_NEWS_VENV"] = str(tmp / "no-such-venv")

st = news.load_store()
news.merge(st["items"], gn)
news.save_store(st)
all_items = news.load_store()["items"]
finn = next(i for i in all_items.values() if i["origin"] == "finnhub" and i["ticker"] == "AVGO" and "Story number" not in i["headline"])
goog = next(i for i in all_items.values() if i["origin"] == "google" or i["host"] == "reuters.com")
filing = next(i for i in all_items.values() if i["origin"] == "sec")

fake.routes.clear()
fake.add("finnhub.io/api/news?id=", body=ARTICLE, url="https://www.fool.com/investing/2026/12/19/broadcom/")
art = news.read_article(finn["id"])
assert art["ok"] and art["host"] == "fool.com" and "custom accelerator" in art["text"] and "<" not in art["text"], art
assert fake.calls[-1][1]["User-Agent"] == news.BROWSER_UA and "Accept-Encoding" not in fake.calls[-1][1]
assert news.load_store()["items"][finn["id"]]["host"] == "fool.com"                      # the real host, learned from the redirect
n_calls = len(fake.calls)
assert news.read_article(finn["id"])["cached"] is True and len(fake.calls) == n_calls

fake.routes.clear()
fake.add("sec.gov/Archives", body="<html><title>8-K</title><p>" + "Item 2.02 Results of Operations and Financial Condition. " * 8 + "</p></html>")
doc = news.read_article(filing["id"])
assert doc["ok"] and fake.calls[-1][1]["User-Agent"] == news.SEC_UA                       # the SEC gets the declared agent

# a consent screen and a paywall arrive with status 200 and are refused; a failure is not cached
other = [i for i in all_items.values() if "Story number" in i["headline"]]
fake.routes.clear()
fake.add("e.com/", body="<html><title>Yahoo</title><p>" + "Please accept cookies to continue to the site. " * 30 + "</p></html>",
         url="https://consent.yahoo.com/v2/collectConsent")
doc = news.read_article(other[0]["id"])
assert doc["ok"] is False and doc["reason"] == "consent_screen" and "consent" in doc["message"]
fake.routes.clear()
fake.add("e.com/", body="<html><title>Story</title><p>Subscribe to continue reading this story from our newsroom.</p></html>")
assert news.read_article(other[0]["id"])["reason"] == "paywall"
assert not (news.news_dir() / "articles" / f"{other[0]['id']}.json").exists()
fake.routes.clear()
fake.add("e.com/", status=403, body="Forbidden")
assert news.read_article(other[0]["id"])["reason"] == "http"
fake.routes.clear()
fake.add("e.com/", body=b"%PDF-1.4", headers={"content-type": "application/pdf"})
assert news.read_article(other[0]["id"])["reason"] == "not_html"
fake.routes.clear()
fake.add("e.com/", error="request to e.com failed: timed out")
doc = news.read_article(other[0]["id"])
assert doc["ok"] is False and "timed out" in doc["message"]

n_calls = len(fake.calls)
assert news.read_article(goog["id"])["reason"] == "google_link" and len(fake.calls) == n_calls   # an opaque Google link: no request
packed = base64.urlsafe_b64encode(b"\x08\x13\"\x2ahttps://example.com/story?id=1\xd2\x01").decode().rstrip("=")
assert news.google_target("https://news.google.com/rss/articles/" + packed + "?oc=5") == "https://example.com/story?id=1"
assert news.google_target("https://news.google.com/rss/articles/CBMipwFBVV95cUxN") is None
for bad in ("", "../../etc/passwd", "zzzz", "0" * 16):
    try:
        news.read_article(bad)
        raise AssertionError(bad)
    except KeyError:
        pass

# ---- SSRF: only public http(s) on the standard ports -----------------------------------------------------------
public = lambda host, port, type=None: [(2, 1, 6, "", ("93.184.216.34", 0))]
mixed = lambda host, port, type=None: [(2, 1, 6, "", ("93.184.216.34", 0)), (2, 1, 6, "", ("10.0.0.5", 0))]
assert news.check_url("https://example.com/a?b=1", public)[:4] == ("https", "example.com", 443, "/a?b=1")
for bad in ("file:///etc/passwd", "ftp://example.com/x", "gopher://example.com", "javascript:alert(1)", "//example.com/x",
            "http://127.0.0.1/", "http://127.1/", "http://localhost/", "http://[::1]/", "http://[::ffff:127.0.0.1]/",
            "http://169.254.169.254/latest/meta-data", "http://10.0.0.1/", "http://192.168.1.1/", "http://172.16.0.1/",
            "http://100.64.0.1/", "http://0.0.0.0/", "http://2130706433/", "https://example.com:8443/", "http://example.com:22/",
            "https://user:pw@example.com/"):
    try:
        news.check_url(bad)                     # the real resolver: "127.1" and "2130706433" mean 127.0.0.1
        raise AssertionError("allowed: " + bad)
    except news.Unsafe:
        pass
    except news.FetchError:
        pass                                    # not resolvable at all is a refusal too
try:
    news.check_url("https://rebind.example/", mixed)                                    # one private answer among public ones
    raise AssertionError
except news.Unsafe:
    pass
for bad in ("http://127.0.0.1:80/", "http://169.254.169.254/", "file:///etc/hosts", "http://localhost/"):
    try:
        REAL_GET(bad)                                   # the real transport refuses before it opens a socket
        raise AssertionError("fetched " + bad)
    except news.FetchError:
        pass

# ---- over HTTP ----------------------------------------------------------------------------------------------------------
httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
port = httpd.server_address[1]
server.PORT = port
threading.Thread(target=httpd.serve_forever, daemon=True).start()


def call(method, path, body=None, headers=None):
    h = {"Content-Type": "application/json", "Host": f"127.0.0.1:{port}"} | (headers or {})
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
    c.putrequest(method, path, skip_host=True)
    for k, v in h.items():
        c.putheader(k, v)
    raw = json.dumps(body or {}).encode()
    if method == "POST":
        c.putheader("Content-Length", str(len(raw)))
    c.endheaders(raw if method == "POST" else None)
    r = c.getresponse()
    return r.status, r.read().decode()


for path in ("/news.js", "/news.css"):
    assert call("GET", path)[0] == 200
scope = server.news_scope()["companies"]
assert {"AVGO", "AMD", "MU", "SNOW", "CRDO"} <= set(scope) and scope["AVGO"] == "Broadcom"
code, body = call("GET", "/api/news?decision=important&limit=3")
payload = json.loads(body)
assert code == 200 and len(payload["items"]) == 3 and payload["counts"]["important"] > 0 and "AVGO" in payload["tickers"]
assert call("GET", "/api/news?ticker=bad%20ticker")[0] == 400
code, body = call("GET", "/api/news?ticker=MU")
assert code == 200 and json.loads(body)["items"] == []
assert call("GET", "/api/news/article?id=nothing")[0] == 404
fake.routes.clear()
fake.add("e.com/", body=ARTICLE)
code, body = call("GET", f"/api/news/article?id={other[1]['id']}")
assert code == 200 and json.loads(body)["ok"] is True

for route in ("/api/news/refresh", "/api/news/classify"):
    assert call("POST", route, {}, {"Origin": "http://evil.example"})[0] == 403
    assert call("POST", route, {}, {"Content-Type": "text/plain"})[0] == 403
    assert call("POST", route, {}, {"Host": "evil.example:80"})[0] == 403
assert call("POST", "/api/news/refresh", {"ticker": "ZZZZ"})[0] == 400
assert call("POST", "/api/news/nope", {})[0] == 404
n_calls = len(fake.calls)
fake.routes.clear()
fake.add("finnhub.io/api/v1/company-news", body=FINNHUB, headers={"content-type": "application/json"})
fake.add("news.google.com/rss/search", body=GOOGLE)
fake.add("sec.gov/files/company_tickers.json", body=SEC_TICKERS)
fake.add("data.sec.gov/submissions/", body=SEC_SUBS)
code, body = call("POST", "/api/news/refresh", {"ticker": "AVGO"}, {"Origin": f"http://127.0.0.1:{port}"})
res = json.loads(body)
assert code == 200 and res["sources"]["finnhub"]["ok"] and all(u.startswith(("https://finnhub.io", "https://news.google.com", "https://www.sec.gov", "https://data.sec.gov")) for u, _ in fake.calls[n_calls:])
assert len([u for u, _ in fake.calls[n_calls:] if "finnhub.io/api/v1" in u]) == 1          # one company asked for, one request
code, body = call("POST", "/api/news/classify", {"ticker": "AVGO"})
assert code == 200 and "classified" in json.loads(body)
os.environ["FAKE_AUTH"] = "none"
code, body = call("POST", "/api/news/classify", {"ticker": "AVGO"})
assert code == 503 and "claude auth login" in json.loads(body)["error"]                    # a clear message, and the list still loads
assert call("GET", "/api/news?limit=2")[0] == 200

httpd.shutdown()
shutil.rmtree(tmp, ignore_errors=True)
# ---- a text the link would not give is searched for ------------------------------------------
assert news.same_story("Broadcom raises AI revenue forecast", "Broadcom lifts forecast", "AI revenue at Broadcom")
assert not news.same_story("Broadcom raises AI revenue forecast", "Weather in Paris", "rain all week")
cmd = news.stage_command("find")("/bin/claude")
assert cmd[cmd.index("--tools") + 1] == "WebSearch" and cmd[cmd.index("--allowedTools") + 1] == "WebSearch"
cmd = news.stage_command("analyze")("/bin/claude")
assert cmd[cmd.index("--tools") + 1] == "" and "--allowedTools" not in cmd
asked = []
got = news.find_missing([("AVGO", "a" * 16)] * (2 * news.FIND_LIMIT), lambda item, ticker: asked.append(item) or {"text": "x"})
assert len(asked) == news.FIND_LIMIT and got == {"a" * 16: {"text": "x"}}
assert news.find_missing([("AVGO", "b" * 16)], lambda *a: 1 / 0) == {}
sel = {"by_ticker": {"AVGO": [({"id": "e1", "items": ["x"], "business": "high", "thesis": "low"}, ["x"])]}}
sig = news.event_sig(sel["by_ticker"]["AVGO"][0][0])
assert news.analyze_queue(sel, {"AVGO": {"basis": "headline_only", "event_sigs": [sig]}}) == ["AVGO"]
assert news.analyze_queue(sel, {"AVGO": {"basis": "headline_only", "event_sigs": [sig], "searched": True, "depth": news.ANALYSIS_DEPTH}}) == []
assert news.analyze_queue(sel, {"AVGO": {"basis": "full_text", "event_sigs": [sig], "depth": news.ANALYSIS_DEPTH}}) == []
assert news.analyze_queue(sel, {"AVGO": {"basis": "full_text", "event_sigs": [sig]}}) == ["AVGO"]          # a verdict from before the longer analysis: once more

print("test_news.py: ok")
