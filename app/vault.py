"""Company research kept outside this app, in a notes folder.

A research folder holds one subfolder per company, named by its ticker, each
with an `index.html` (the full analysis, many linked pages) and optionally a
`profil.json` (the short profile in the shape of data/companies/AVGO.json).
The app never writes there. It reads three things:

- which companies have been researched — every `<TICKER>/index.html`;
- the short profile, which takes precedence over data/companies/<TICKER>.json;
- the full analysis pages themselves, served read-only under /vault/.

A researched company the active portfolio does not hold is a **watched
company** (CONTEXT.md). It is derived, not stored: writing an analysis puts a
company on the list, buying it moves it to the holdings. The one thing stored
is the opposite — companies you looked at and set aside (`watch_hidden` in
portfolios.json).

Where the folder is: PORTFOLIO_VAULT_DIR, or the first line of `vault-path.txt`
in the local folder (store.local_dir). Neither set means no research folder and
no watchlist. A demo portfolio never reads it: the point of the demo is to show
nothing real. It has a made-up one, `vault` in its own data folder.
"""

from __future__ import annotations

import html
import json
import os
import re
from pathlib import Path

import store

PROFILE_FILE = "profil.json"
EVENT_DIR = re.compile(r"(\d{4}-\d{2}-\d{2})-.+")
H1 = re.compile(r"<h1[^>]*>(.*?)</h1>", re.S | re.I)
# "(KRX: 005930; ...)" at the end of a name: an exchange code, a colon, a symbol.
LISTING_NOTE = re.compile(r"\s*\([A-Z]{2,10}:\s*[^()]*\)\s*$")

# What the analysis pages are made of. Anything else is not served.
SERVED = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".md": "text/plain; charset=utf-8",
    ".json": "application/json; charset=utf-8",
}


def root() -> Path | None:
    """The research folder, or None when there is none to read."""
    if store.is_demo():
        folder = store.data_dir() / "vault"
        return folder if folder.is_dir() else None
    configured = os.environ.get("PORTFOLIO_VAULT_DIR", "").strip()
    if not configured:
        try:
            configured = (store.local_dir() / "vault-path.txt").read_text("utf-8").strip().splitlines()[0]
        except (OSError, IndexError):
            return None
    folder = Path(configured).expanduser()
    return folder if folder.is_dir() else None


def _folder(ticker: str) -> Path | None:
    base = root()
    ticker = ticker.upper()
    if base is None or not store.TICKER.fullmatch(ticker):
        return None
    # The folder must be named exactly so. On a case-insensitive disk (macOS)
    # base / "NAUKA-KURS" would otherwise open a course folder called nauka-kurs.
    try:
        if ticker not in os.listdir(base):
            return None
    except OSError:
        return None
    folder = base / ticker
    return folder if (folder / "index.html").is_file() else None


def _plain_name(name: str) -> str:
    """The name without a trailing listing note: "Samsung (KRX: 005930; ...)"."""
    return LISTING_NOTE.sub("", name).strip() or name


def profile(ticker: str) -> dict | None:
    folder = _folder(ticker)
    if folder is None:
        return None
    try:
        data = json.loads((folder / PROFILE_FILE).read_text("utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(data, dict):
        return None
    if isinstance(data.get("name"), str):
        data["name"] = _plain_name(data["name"])
    return data


def _name(folder: Path) -> str:
    """The company name from the analysis's own heading: "Broadcom Inc. — AVGO"."""
    try:
        head = (folder / "index.html").read_text("utf-8", errors="replace")
    except OSError:
        return folder.name
    m = H1.search(head)
    if not m:
        return folder.name
    text = html.unescape(re.sub(r"<[^>]+>", "", m.group(1))).strip()
    return _plain_name(text.split(" — ")[0].strip()) or folder.name


def companies() -> list[dict]:
    """Every researched company, with what the list on screen needs.

    `analysed` is the newest dated event folder (2026-10-28-wyniki-q3): when the
    company was last looked at, which the pages alone do not say.
    """
    base = root()
    if base is None:
        return []
    out = []
    for folder in sorted(base.iterdir()):
        if not (folder.is_dir() and store.TICKER.fullmatch(folder.name)
                and (folder / "index.html").is_file()):
            continue
        events = sorted(m.group(1) for d in folder.iterdir()
                        if d.is_dir() and (m := EVENT_DIR.fullmatch(d.name)))
        prof = profile(folder.name) or store.company_profile(folder.name)      # the same order the company page uses
        status = (prof or {}).get("status") or {}
        out.append({
            "ticker": folder.name,
            "name": str((prof or {}).get("name") or _name(folder)),
            "has_profile": prof is not None,
            "status": status.get("value"),
            "status_label": status.get("label"),
            "next_review": status.get("next_review"),
            "earnings": (prof or {}).get("earnings"),   # the calendar tab (calendar.js)
            "analysed": events[-1] if events else None,
            "events": len(events),
        })
    return out


def file(ticker: str, rel: str) -> tuple[Path, str] | None:
    """A page of one company's analysis, or None.

    Confined to that company's folder: the resolved path must sit inside it,
    so `..` or a symlink cannot reach the rest of the notes.
    """
    folder = _folder(ticker)
    if folder is None:
        return None
    base = folder.resolve()
    target = (base / (rel or "index.html")).resolve()
    if target.is_dir():
        target = target / "index.html"
    if not target.is_relative_to(base) or not target.is_file():
        return None
    ctype = SERVED.get(target.suffix.lower())
    return (target, ctype) if ctype else None
