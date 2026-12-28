"""Checks for app/vault.py. Run: python3 scripts/test_vault.py"""
import json
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))

with tempfile.TemporaryDirectory() as tmp:
    tmp = Path(tmp)
    data, research = tmp / "data", tmp / "research"
    data.mkdir()
    os.environ["PORTFOLIO_DATA_DIR"] = str(data)
    os.environ.pop("PORTFOLIO_LOCAL_DIR", None)
    os.environ.pop("PORTFOLIO_VAULT_DIR", None)
    import store
    import vault

    # No folder configured: no research, no watchlist, nothing served.
    assert vault.root() is None and vault.companies() == [] and vault.file("AAA", "") is None

    page = "<html><head><style>h1{}</style></head><body><h1>Alpha Corp. — AAA</h1></body></html>"
    (research / "AAA" / "2026-09-01-start").mkdir(parents=True)
    (research / "AAA" / "2026-10-28-wyniki-q3").mkdir()
    (research / "AAA" / "biznes").mkdir()
    (research / "AAA" / "index.html").write_text(page, "utf-8")
    (research / "AAA" / "biznes" / "index.html").write_text("biz", "utf-8")
    (research / "AAA" / "zbuduj.py").write_text("print()", "utf-8")
    (research / "BBB").mkdir()
    (research / "BBB" / "index.html").write_text("<h1>BBB</h1>", "utf-8")
    (research / "BBB" / "profil.json").write_text(json.dumps(
        {"name": "Beta Inc.", "status": {"value": "weakened", "label": "Weakened", "next_review": "2027-01-10"},
         "earnings": {"next": "2027-01-10", "confirmed": False, "period": "Q4"}}), "utf-8")
    (research / "nauka-x").mkdir()                       # a course, not a company
    (research / "nauka-x" / "index.html").write_text("x", "utf-8")
    (research / "NOPAGE").mkdir()                        # notes without an analysis
    (tmp / "secret.md").write_text("private", "utf-8")
    try:
        (research / "AAA" / "leak").symlink_to(tmp / "secret.md")
    except OSError:                                      # Windows lets only some accounts make one
        pass

    # The path file in the local folder is enough.
    (data / "vault-path.txt").write_text(str(research) + "\n", "utf-8")
    assert vault.root() == research

    got = {c["ticker"]: c for c in vault.companies()}
    assert sorted(got) == ["AAA", "BBB"], got
    assert got["AAA"]["name"] == "Alpha Corp." and got["AAA"]["analysed"] == "2026-10-28" and got["AAA"]["events"] == 2
    assert not got["AAA"]["has_profile"] and got["AAA"]["status"] is None and got["AAA"]["earnings"] is None
    assert got["BBB"]["earnings"] == {"next": "2027-01-10", "confirmed": False, "period": "Q4"}
    assert got["BBB"]["name"] == "Beta Inc." and got["BBB"]["status"] == "weakened" and got["BBB"]["next_review"] == "2027-01-10"
    assert vault.profile("bbb")["name"] == "Beta Inc." and vault.profile("AAA") is None

    # A listing note at the end of a name is dropped; other brackets stay.
    assert vault._plain_name("Samsung Electronics Co., Ltd. (KRX: 005930; notowanie lokalne 005930.KS)") == "Samsung Electronics Co., Ltd."
    assert vault._plain_name("Alphabet Inc. (Google)") == "Alphabet Inc. (Google)"

    # Pages are served from inside one company's folder and nowhere else.
    assert vault.file("AAA", "")[0].name == "index.html"
    assert vault.file("AAA", "biznes")[0] == (research / "AAA" / "biznes" / "index.html").resolve()
    assert vault.file("AAA", "../BBB/profil.json") is None        # another company: no
    assert vault.file("AAA", "../../secret.md") is None           # outside the folder: no
    assert vault.file("AAA", "leak") is None                      # a symlink out: no
    assert vault.file("AAA", "zbuduj.py") is None                 # not a page type: no
    assert vault.file("../AAA", "") is None and vault.file("NOPAGE", "") is None
    # A lower-case folder is not a company even where the disk ignores case
    # (macOS): "nauka-x" upper-cased looks like a ticker.
    assert vault.file("nauka-x", "") is None and vault.file("NAUKA-X", "") is None

    # Hiding is stored, case-insensitive, and undone by the same call.
    state = {"portfolios": []}
    store.set_watch_hidden(state, "aaa", True)
    store.set_watch_hidden(state, "BBB", True)
    store.set_watch_hidden(state, "BBB", False)
    assert store.watch_hidden(state) == ["AAA"], state
    try:
        store.set_watch_hidden(state, "../x", True)
        raise AssertionError("a non-ticker was accepted")
    except ValueError:
        pass

    # A demo portfolio never reads the real research folder.
    (data / store.DEMO_MARKER).write_text("", "utf-8")
    assert vault.root() is None and vault.companies() == []

print("ok")
