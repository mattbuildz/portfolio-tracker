"""The AI supply chain: who sells to whom, between the companies in the app.

One file holds it, data/chain/relations.json (machine-local, git-ignored; the
demo's own, demo/chain/relations.json, is a short example). It is
read-only for the app and for the Analyst: relations are collected from public
sources by an agent or by hand and written to the file; nothing here fetches.

Every relation has a status. "confirmed" needs at least one named source with a
web address; "guess" is an inference, and says why. The page shows the status
on every line, and the Analyst is told to quote it.

File layout:

    {
      "updated": "2026-12-20",
      "entities": {"MU": {"name": "Micron Technology", "short": "Micron", "layer": "memory"}, ...},
      "relations": [
        {"from": "TSM", "to": "AVGO", "kind": "supplies",
         "what": "Manufactures Broadcom's custom AI accelerators",
         "short": "Chip fabrication",
         "status": "confirmed",
         "sources": [{"title": "...", "publisher": "...", "url": "https://...",
                      "date": "2026-09-04", "quote": "short verbatim passage"}],
         "note": "", "checked": "2026-12-20"}
      ]
    }

`kind`: supplies (from sells to), competes, partner, invests (from holds a stake in to).
`layer`: where the company sits, upstream to downstream (LAYERS below).
`short` is optional in both places: a company name that fits a small box, and
two or three words for what is sold, shown under the name on the graph.

validate() never raises on a bad relation: it drops it and says why, so one
slip in a long file does not blank the page.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import store

LAYERS = [
    ("equipment", "Equipment & materials"),
    ("foundry", "Foundry & packaging"),
    ("memory", "Memory & storage"),
    ("chips", "AI chips"),
    ("network", "Networking & optics"),
    ("power", "Power & cooling"),
    ("systems", "Servers & systems"),
    ("cloud", "Cloud & compute"),
    ("apps", "Models & software"),
]
LAYER_IDS = {k for k, _ in LAYERS}
KINDS = ("supplies", "competes", "partner", "invests")
STATUSES = ("confirmed", "guess")
TICKER = re.compile(r"[A-Z0-9][A-Z0-9.\-]{0,11}")
MAX_SOURCES = 5


def path() -> Path:
    """A demo has a map of its own, and never shows yours."""
    base = store.data_dir() if store.is_demo() else store.local_dir()
    return base / "chain" / "relations.json"


def _s(value, limit: int) -> str:
    return value.strip()[:limit] if isinstance(value, str) else ""


def _source(raw) -> dict | None:
    if not isinstance(raw, dict):
        return None
    url = _s(raw.get("url"), 500)
    if url and not re.match(r"https?://[^\s]+$", url):
        url = ""
    title, publisher = _s(raw.get("title"), 200), _s(raw.get("publisher"), 80)
    if not url and not title:
        return None
    return {"title": title, "publisher": publisher, "url": url,
            "date": _s(raw.get("date"), 10), "quote": _s(raw.get("quote"), 240)}


def validate(doc) -> tuple[dict, list[str]]:
    """(clean document, problems). A relation that fails is left out."""
    problems: list[str] = []
    if not isinstance(doc, dict):
        return {"updated": "", "entities": {}, "relations": []}, ["the file is not a JSON object"]

    entities: dict[str, dict] = {}
    raw_entities = doc.get("entities") if isinstance(doc.get("entities"), dict) else {}
    for tk, e in raw_entities.items():
        tk = str(tk).strip().upper()
        if not TICKER.fullmatch(tk) or not isinstance(e, dict):
            problems.append(f"entity {tk!r} skipped")
            continue
        layer = e.get("layer") if e.get("layer") in LAYER_IDS else ""
        entities[tk] = {"name": _s(e.get("name"), 80) or tk, "layer": layer}
        if _s(e.get("short"), 16):
            entities[tk]["short"] = _s(e.get("short"), 16)

    relations, seen = [], set()
    raw_relations = doc.get("relations") if isinstance(doc.get("relations"), list) else []
    for i, r in enumerate(raw_relations):
        label = f"relation #{i + 1}"
        if not isinstance(r, dict):
            problems.append(f"{label}: not an object")
            continue
        a, b = str(r.get("from", "")).strip().upper(), str(r.get("to", "")).strip().upper()
        label = f"{a}->{b}"
        kind, status = r.get("kind"), r.get("status")
        sources = [s for s in (_source(x) for x in (r.get("sources") if isinstance(r.get("sources"), list) else [])) if s][:MAX_SOURCES]
        if not (TICKER.fullmatch(a) and TICKER.fullmatch(b)) or a == b:
            problems.append(f"{label}: bad tickers")
        elif kind not in KINDS:
            problems.append(f"{label}: unknown kind {kind!r}")
        elif status not in STATUSES:
            problems.append(f"{label}: status must be confirmed or guess")
        elif not _s(r.get("what"), 300):
            problems.append(f"{label}: no description")
        elif status == "confirmed" and not any(s["url"] for s in sources):
            problems.append(f"{label}: marked confirmed but has no source with an address")
        elif status == "guess" and not (_s(r.get("note"), 300) or sources):
            problems.append(f"{label}: a guess must say why (note) or cite what it rests on")
        elif (a, b, kind) in seen or (kind == "competes" and (b, a, kind) in seen):
            problems.append(f"{label}: duplicate {kind}")
        else:
            seen.add((a, b, kind))
            relations.append({"from": a, "to": b, "kind": kind, "what": _s(r.get("what"), 300),
                              "short": _s(r.get("short"), 24), "status": status, "sources": sources, "note": _s(r.get("note"), 300),
                              "checked": _s(r.get("checked"), 10)})
            for tk in (a, b):
                entities.setdefault(tk, {"name": tk, "layer": ""})
    return {"updated": _s(doc.get("updated"), 10), "entities": entities, "relations": relations}, problems


def load() -> tuple[dict, list[str]]:
    """(document, problems). A missing file is an empty map, not an error."""
    p = path()
    if not p.is_file():
        return {"updated": "", "entities": {}, "relations": []}, []
    try:
        return validate(json.loads(p.read_text("utf-8")))
    except (OSError, ValueError) as exc:
        return {"updated": "", "entities": {}, "relations": []}, [f"the file could not be read: {exc}"]


def answer(scope: dict[str, str]) -> dict:
    """What GET /api/chain returns. `scope` is {ticker: name} for the companies
    in the app: they are flagged, and the rest of the map comes along whole, so
    any company on it can be put in the middle."""
    doc, problems = load()
    rel = doc["relations"]
    used = set(doc["entities"]) | set(scope)
    ents = {t: dict(doc["entities"].get(t) or {"name": scope.get(t, t), "layer": ""}) for t in used}
    for t, name in scope.items():
        ents[t]["in_app"] = True
        if ents[t]["name"] == t:
            ents[t]["name"] = name or t
    return {"layers": [{"id": k, "name": n} for k, n in LAYERS], "updated": doc["updated"],
            "entities": ents, "relations": rel, "problems": problems}


def prompt_lines(scope: set[str], limit: int = 140) -> list[str]:
    """The map as short lines for the Analyst's context: only relations that touch
    the companies in the app, confirmed first."""
    doc, _ = load()
    rel = [r for r in doc["relations"] if r["from"] in scope or r["to"] in scope]
    if not rel:
        return []
    rel.sort(key=lambda r: (r["status"] != "confirmed", r["from"], r["to"]))
    arrow = {"supplies": "->", "competes": "<->", "partner": "<->", "invests": "=>"}
    out = ["", "### Mapa łańcucha dostaw (relacje z pliku aplikacji; status i źródło przy każdej)", "",
           "Zapis: A -> B = A dostarcza B; A <-> B = konkurencja albo partnerstwo; A => B = A ma udział w B."]
    for r in rel[:limit]:
        src = next((s["url"] for s in r["sources"] if s["url"]), "")
        label = "potwierdzone" if r["status"] == "confirmed" else "ZGADYWANIE" + (f" ({r['note']})" if r["note"] else "")
        out.append(f"- {r['from']} {arrow[r['kind']]} {r['to']} [{r['kind']}, {label}]: {r['what']}" + (f" — {src}" if src else ""))
    if len(rel) > limit:
        out.append(f"(+{len(rel) - limit} dalszych relacji w pliku, pominięte tutaj)")
    return out
