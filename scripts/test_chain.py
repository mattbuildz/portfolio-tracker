"""Checks for app/chain.py on a made-up map (fictional companies). No network.
Run: python3 scripts/test_chain.py"""
import json
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))

SRC = {"title": "Annual report", "publisher": "Acme", "url": "https://example.com/ar", "date": "2026-02-01", "quote": "We buy wafers from Bolt."}
DOC = {
    "updated": "2026-12-20",
    "entities": {"BOLT": {"name": "Bolt Foundry", "short": "Bolt", "layer": "foundry"},
                 "ACME": {"name": "Acme Chips", "layer": "chips"},
                 "ZED": {"name": "Zed Cloud", "layer": "nonsense"}},
    "relations": [
        {"from": "bolt", "to": "ACME", "kind": "supplies", "what": "Makes Acme's wafers", "short": "Wafers", "status": "confirmed", "sources": [SRC]},
        {"from": "ACME", "to": "ZED", "kind": "supplies", "what": "Sells accelerators", "status": "guess", "note": "Zed is the largest buyer in the sector", "sources": []},
        {"from": "ACME", "to": "OUTSIDE", "kind": "competes", "what": "Rival", "status": "guess", "note": "same market"},
        {"from": "ACME", "to": "ACME", "kind": "supplies", "what": "itself", "status": "guess", "note": "x"},                  # same end
        {"from": "ACME", "to": "ZED", "kind": "sells", "what": "bad kind", "status": "guess", "note": "x"},                   # unknown kind
        {"from": "ACME", "to": "ZED", "kind": "partner", "what": "no proof", "status": "confirmed", "sources": []},         # confirmed without a source
        {"from": "ACME", "to": "ZED", "kind": "invests", "what": "no reason", "status": "guess"},                              # guess without a reason
        {"from": "ACME", "to": "ZED", "kind": "supplies", "what": "dup", "status": "guess", "note": "dup"},                  # duplicate of #2
        {"from": "ACME", "to": "ZED", "kind": "partner", "what": "javascript url", "status": "confirmed",
         "sources": [{"title": "x", "url": "javascript:alert(1)"}]},                                                          # a source without a usable address
        {"from": "A B", "to": "ZED", "kind": "supplies", "what": "bad ticker", "status": "guess", "note": "x"},
        "not an object",
        {"from": "ZED", "to": "BOLT", "kind": "competes", "what": "x", "status": "guess", "note": "x"},
        {"from": "BOLT", "to": "ZED", "kind": "competes", "what": "reverse duplicate", "status": "guess", "note": "x"},
    ],
}

with tempfile.TemporaryDirectory() as tmp:
    os.environ["PORTFOLIO_DATA_DIR"] = tmp
    os.environ.pop("PORTFOLIO_LOCAL_DIR", None)
    import chain
    import chat

    # A missing file is an empty map, not an error.
    d, p = chain.load()
    assert d["relations"] == [] and p == [], (d, p)
    assert chain.answer({"ACME": "Acme Chips"})["relations"] == []

    clean, problems = chain.validate(DOC)
    pairs = [(r["from"], r["to"], r["kind"]) for r in clean["relations"]]
    assert pairs == [("BOLT", "ACME", "supplies"), ("ACME", "ZED", "supplies"), ("ACME", "OUTSIDE", "competes"), ("ZED", "BOLT", "competes")], pairs
    text = " | ".join(problems)
    for needle in ("bad tickers", "unknown kind", "no source with an address", "must say why", "duplicate supplies", "duplicate competes"):
        assert needle in text, (needle, problems)
    assert any("not an object" in x for x in problems)
    assert clean["entities"]["ZED"]["layer"] == ""                       # an unknown layer is dropped
    assert clean["entities"]["OUTSIDE"] == {"name": "OUTSIDE", "layer": ""}   # an end with no entity row still gets one
    assert clean["relations"][0]["sources"][0]["url"] == "https://example.com/ar"

    # Not JSON, or not an object: a message, never an exception.
    assert chain.validate([1, 2])[1] == ["the file is not a JSON object"]
    folder = Path(tmp) / "chain"
    folder.mkdir()
    (folder / "relations.json").write_text("{broken", "utf-8")
    d, p = chain.load()
    assert d["relations"] == [] and "could not be read" in p[0]

    (folder / "relations.json").write_text(json.dumps(DOC), "utf-8")
    d, p = chain.load()
    assert len(d["relations"]) == 4 and p

    # Short labels are optional: kept when given, absent or empty when not.
    assert d["entities"]["BOLT"]["short"] == "Bolt" and "short" not in d["entities"]["ACME"]
    assert [r["short"] for r in d["relations"]] == ["Wafers", "", "", ""]

    # The page's answer: the whole map, with the companies in the app flagged.
    a = chain.answer({"ACME": "Acme Chips"})
    assert len(a["relations"]) == 4 and set(a["entities"]) == {"BOLT", "ACME", "ZED", "OUTSIDE"}
    assert a["entities"]["ACME"]["in_app"] is True and "in_app" not in a["entities"]["BOLT"]
    assert a["layers"][0] == {"id": "equipment", "name": "Equipment & materials"} and a["problems"]
    # A company that is in the app but unknown to the file still appears as a node.
    assert chain.answer({"NEWCO": "New Co"})["entities"]["NEWCO"] == {"name": "New Co", "layer": "", "in_app": True}

    # The Analyst's context: confirmed first, every line carries its status, a guess carries its reason.
    lines = chain.prompt_lines({"ACME"})
    block = "\n".join(lines)
    assert "BOLT -> ACME [supplies, potwierdzone]" in block and "https://example.com/ar" in block
    assert "ACME -> ZED [supplies, ZGADYWANIE (Zed is the largest buyer in the sector)]" in block
    assert block.index("potwierdzone") < block.index("ZGADYWANIE")
    assert chain.prompt_lines({"NOBODY"}) == []
    assert "(+" in "\n".join(chain.prompt_lines({"ACME"}, limit=1))

    # ...and it reaches the chat's system prompt, so scenario answers can cite it.
    state = {"active_name": "T", "holdings": [{"ticker": "ACME", "name": "Acme Chips", "shares": 1, "value": 10, "price": 10}], "research": {"companies": []}}
    assert "Mapa łańcucha dostaw" in chat.build_context(state) and "BOLT -> ACME" in chat.build_context(state)
    (folder / "relations.json").write_text("{broken", "utf-8")
    assert "Mapa łańcucha" not in chat.build_context(state)                # a broken file leaves the rest of the context intact

print("test_chain.py: ok")
