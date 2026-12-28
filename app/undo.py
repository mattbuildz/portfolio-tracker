"""Taking back the last change to a ledger: a trade recorded, removed, edited or imported.

What is kept is the difference between the ledger before and after, row by row,
not a copy of the old file. Putting the difference back leaves alone whatever
else moved in the meantime, a target weight above all. The rows go back with
their own ids and to their own places, because two trades of one day fold in the
order they stand in the file.

Kept in memory only: "last change" means since the app was started. If the
ledger no longer looks the way the change left it (the command-line import ran,
the file was edited by hand), the change is `blocked`: the button says so and
`revert` refuses, touching nothing.
"""

from __future__ import annotations

import copy

KEPT = 50
_changes: dict[str, list[dict]] = {}        # portfolio id -> changes, newest last


def diff(before: dict, after: dict) -> dict:
    """What made portfolio `before` into `after`."""
    old = {t["id"]: t for t in before["transactions"]}
    new = {t["id"]: t for t in after["transactions"]}
    metas = before.get("meta") or {}, after.get("meta") or {}
    return copy.deepcopy({
        "added": [t for t in after["transactions"] if t["id"] not in old],
        "removed": [(i, t) for i, t in enumerate(before["transactions"]) if t["id"] not in new],
        "changed": [(old[i], new[i]) for i in old if i in new and old[i] != new[i]],
        "meta": {t: (metas[0].get(t), metas[1].get(t)) for t in set(metas[0]) | set(metas[1]) if metas[0].get(t) != metas[1].get(t)},
    })


def blocked(pf: dict, change: dict) -> bool:
    """True when the rows the change left behind are no longer as it left them."""
    rows = {t["id"]: t for t in pf["transactions"]}
    expected = change["added"] + [new for _, new in change["changed"]]
    return any(rows.get(t["id"]) != t for t in expected) or any(t["id"] in rows for _, t in change["removed"])


def revert(pf: dict, change: dict) -> None:
    """Undo `change` in the portfolio, or raise ValueError and leave it as it is."""
    if blocked(pf, change):
        raise ValueError("the ledger was changed outside the app since, so this can no longer be undone safely")
    gone = {t["id"] for t in change["added"]}
    back = {new["id"]: old for old, new in change["changed"]}
    ledger = [back.get(t["id"], t) for t in pf["transactions"] if t["id"] not in gone]
    for i, t in change["removed"]:              # ascending places, so each lands where it stood
        ledger.insert(min(i, len(ledger)), t)
    pf["transactions"] = copy.deepcopy(ledger)
    meta = pf.setdefault("meta", {})
    for ticker, (old, new) in change["meta"].items():
        if meta.get(ticker) != new:             # retyped since: the newer word stands
            continue
        if old is None:
            meta.pop(ticker, None)
        else:
            meta[ticker] = copy.deepcopy(old)


def push(portfolio_id: str, action: str, before: dict, after: dict) -> None:
    change = diff(before, after)
    if change["added"] or change["removed"] or change["changed"]:
        stack = _changes.setdefault(portfolio_id, [])
        stack.append(change | {"action": action})
        del stack[:-KEPT]


def last(portfolio_id: str) -> dict | None:
    stack = _changes.get(portfolio_id)
    return stack[-1] if stack else None


def drop(portfolio_id: str) -> None:
    _changes[portfolio_id].pop()


def describe(pf: dict) -> dict | None:
    """What the Undo button would take back: {action, count, row, blocked} or None."""
    change = last(pf["id"])
    if not change:
        return None
    rows = change["added"] + [t for _, t in change["removed"]] + [new for _, new in change["changed"]]
    return {"action": change["action"], "count": len(rows), "row": rows[0], "blocked": blocked(pf, change)}
