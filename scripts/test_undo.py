"""Checks for undoing a ledger change (app/undo.py), what a change is said to move
(positions.effect), and the owner's target and words surviving a save, a load and an import.
Run: python3 scripts/test_undo.py"""
import copy
import importlib.util
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))

with tempfile.TemporaryDirectory() as tmp:
    os.environ["PORTFOLIO_DATA_DIR"] = tmp
    os.environ["PORTFOLIO_NO_SNAPSHOT"] = "1"
    os.environ.pop("PORTFOLIO_LOCAL_DIR", None)
    import positions
    import server
    import store
    import undo

    server.CACHE.refresh = lambda tickers: {}        # no network
    pf = lambda: store.active_portfolio(store.load())

    def buy(ticker, shares, price, day, **more):
        def edit(state, p):
            p["transactions"].append(store.new_transaction(
                {"kind": "buy", "ticker": ticker, "shares": shares, "price": price, "date": day, **more}))
            p["meta"].setdefault(ticker, {"name": ticker, "target": 0.0})
        return server.change_ledger("recorded", edit)

    def take_back():
        state = store.load()
        p = store.active_portfolio(state)
        undo.revert(p, undo.last(p["id"]))
        store.save(state)
        undo.drop(p["id"])

    assert undo.describe(pf()) is None
    buy("AAA", 10, 10.0, "2026-01-05")
    effect = buy("AAA", 10, 20.0, "2026-01-05", target=30, why="  cheap on sales ")
    assert effect["companies"] == [{"ticker": "AAA", "shares": [10.0, 20.0], "avg": [10.0, 15.0]}], effect
    buy("AAA", 1, 5.0, "2026-01-05")

    # The owner's words are on the row, trimmed, and only there.
    rows = pf()["transactions"]
    assert rows[1]["target"] == 30.0 and rows[1]["why"] == "cheap on sales"
    assert "target" not in rows[0] and "why" not in rows[0]
    assert "target" not in store.new_transaction({"kind": "split", "ratio": 2, "target": 5})

    # Removing the middle one of three trades of a day and taking it back: same id, same place.
    whole = pf()
    middle = rows[1]["id"]
    effect = server.change_ledger("removed", lambda s, p: p["transactions"].remove(server.find_trade(p, middle)))
    assert effect["later"] == 1 and len(pf()["transactions"]) == 2
    said = undo.describe(pf())
    assert (said["action"], said["count"], said["row"]["id"], said["blocked"]) == ("removed", 1, middle, False)
    take_back()
    assert pf() == whole

    # A sale that empties the position retires its target weight; undoing brings the weight back...
    state = store.load()
    store.active_portfolio(state)["meta"]["AAA"]["target"] = 12.0
    store.save(state)

    def sell_all(state, p):
        p["transactions"].append(store.new_transaction({"kind": "sell", "ticker": "AAA", "shares": 21, "price": 30, "date": "2026-02-02"}))
        store.retire_targets(p, ["AAA"])
    server.change_ledger("recorded", sell_all)
    assert pf()["meta"]["AAA"]["target"] == 0.0
    take_back()
    assert pf()["meta"]["AAA"]["target"] == 12.0 and len(pf()["transactions"]) == 3
    # ...unless a newer weight was typed since, which stands.
    server.change_ledger("recorded", sell_all)
    state = store.load()
    store.active_portfolio(state)["meta"]["AAA"]["target"] = 7.0
    store.save(state)
    take_back()
    assert pf()["meta"]["AAA"]["target"] == 7.0

    # A row changed behind the app's back: nothing is undone and nothing is touched.
    buy("BBB", 1, 1.0, "2026-03-03")
    state = store.load()
    store.active_portfolio(state)["transactions"][-1]["price"] = 2.0
    store.save(state)
    now = pf()
    assert undo.describe(now)["blocked"] is True
    try:
        undo.revert(now, undo.last(now["id"]))
        raise AssertionError("must refuse")
    except ValueError:
        assert now == pf()

    # A failed edit saves nothing and leaves nothing to undo.
    depth = len(undo._changes[now["id"]])
    try:
        server.change_ledger("removed", lambda s, p: p["transactions"].remove(server.find_trade(p, "nope")))
        raise AssertionError("must raise")
    except LookupError:
        assert pf() == now and len(undo._changes[now["id"]]) == depth

    # The words survive the XTB import: a row it knows, a typed row it adopts, and --replace.
    spec = importlib.util.spec_from_file_location("import_xtb", Path(__file__).with_name("import-xtb.py"))
    xtb = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(xtb)
    typed = store.new_transaction({"kind": "buy", "ticker": "CCC", "shares": 2, "price": 9, "date": "2026-04-01", "target": 20, "why": "reason"})
    incoming = [{"date": "2026-04-02", "kind": "buy", "ticker": "CCC", "shares": 2.0, "price": 9.5, "fee": 0.0, "note": "XTB #7"}]
    fresh, adopted = xtb.merge([typed], copy.deepcopy(incoming))
    assert not fresh and adopted and (typed["price"], typed["target"], typed["why"]) == (9.5, 20.0, "reason")
    assert xtb.merge([typed], incoming) == ([], [])
    replaced = copy.deepcopy(incoming)
    xtb.keep_words([typed], replaced)
    assert store.new_transaction(replaced[0])["target"] == 20.0 and replaced[0]["why"] == "reason"

    # An import is taken back as one change: rows it added go, a typed row it adopted is typed again.
    before = pf()
    after = copy.deepcopy(before)
    after["transactions"][0].update(price=11.0, note="XTB #1")
    after["transactions"].append(store.new_transaction(incoming[0]))
    change = undo.diff(before, after)
    assert len(change["added"]) == len(change["changed"]) == 1
    undo.revert(after, change)
    assert after == before

    # What a change is said to do to sales that no longer fit.
    ledger = [{"id": "b", "date": "2026-01-01", "kind": "buy", "ticker": "Z", "shares": 5, "price": 1},
              {"id": "s", "date": "2026-01-02", "kind": "sell", "ticker": "Z", "shares": 5, "price": 3}]
    out = positions.effect(ledger, ledger[1:], 100.0)
    assert out["realised"] == [110.0, 100.0] and out["later"] == 1 and [s["id"] for s in out["sales"]] == ["s"]
    assert positions.effect(ledger, ledger)["companies"] == []

print("ok")
