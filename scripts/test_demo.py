"""Checks the examples the demo ships: the chain, the watchlist and the calendar dates.
Run: python3 scripts/test_demo.py"""
import json
import os
import re
import sys
import tempfile
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "app"))

with tempfile.TemporaryDirectory() as tmp:
    # A real-looking local folder with a map and research of its own: the demo must show neither.
    real = Path(tmp) / "real"
    (real / "chain").mkdir(parents=True)
    (real / "chain" / "relations.json").write_text(json.dumps({"entities": {"REAL": {"name": "Mine"}}, "relations": []}), "utf-8")
    (real / "vault" / "REAL").mkdir(parents=True)
    (real / "vault" / "REAL" / "index.html").write_text("<h1>Mine</h1>", "utf-8")
    (real / "vault-path.txt").write_text(str(real / "vault"), "utf-8")
    for var in ("PORTFOLIO_LOCAL_DIR", "PORTFOLIO_VAULT_DIR"):
        os.environ.pop(var, None)
    os.environ["PORTFOLIO_DATA_DIR"] = str(real)

    import chain
    import server
    import store
    import vault

    assert [c["ticker"] for c in vault.companies()] == ["REAL"] and "REAL" in chain.load()[0]["entities"]
    before = {p: p.read_bytes() for p in (ROOT / "demo").rglob("*") if p.is_file()}
    server.enter_demo()
    try:
        assert store.is_demo() and store.local_dir() == real

        doc, problems = chain.load()
        assert problems == [] and len(doc["relations"]) > 15 and "REAL" not in doc["entities"], problems
        held = {h["ticker"] for h in store.holdings(store.active_portfolio(store.load()))}
        linked = {t for r in doc["relations"] for t in (r["from"], r["to"])}
        assert held <= linked, held - linked                      # every company you can click has a line
        assert all(doc["entities"][t]["layer"] for t in linked)

        companies = {c["ticker"]: c for c in vault.companies()}
        assert held < set(companies) and "REAL" not in companies
        assert all(c["status"] and c["earnings"]["source"] == "made up for the demo" for c in companies.values())
        assert companies["AVGO"]["has_profile"] and store.company_profile("AVGO")["scorecard"]
        assert all(c["analysed"] for t, c in companies.items() if t not in held)

        # The dates sit around the current week, on the same weekdays as they were written.
        monday = date.today() - timedelta(days=date.today().weekday())
        ahead = sorted(date.fromisoformat(c["earnings"]["next"]) for c in companies.values())
        assert ahead[0] < monday <= ahead[1] < monday + timedelta(days=7) < ahead[2], ahead
        assert all(d.weekday() < 5 for d in ahead)
    finally:
        work = server.DEMO_WORK
        server.cleanup_demo()
    assert not work.exists()
    assert before == {p: p.read_bytes() for p in (ROOT / "demo").rglob("*") if p.is_file()}   # only the copy changed

    # Two years on the same reports are still ahead.
    import shutil
    later = Path(tmp) / "later"
    shutil.copytree(ROOT / "demo", later)
    server.move_demo_dates(later, date(2028, 12, 27))
    assert json.loads((later / "vault" / "MU" / "profil.json").read_text("utf-8"))["earnings"]["next"] == "2028-12-28"
    assert [d.name for d in (later / "vault" / "NVDA").iterdir() if d.is_dir()] == ["2028-11-28-first-look"]

# The commands in the README are pasted into a shell, so nothing in them may mean something to it.
prompts = re.findall(r'^claude "(.*)"$', (ROOT / "README.md").read_text("utf-8"), re.M)
assert len(prompts) == 4 and not any(set(p) & set('"`$\\!') for p in prompts)
print("ok")
