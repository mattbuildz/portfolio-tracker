# How to use

Cheat sheet for day-to-day use. Full technical documentation: [`app/README.md`](app/README.md).

## Starting the app

Double-click **Portfolio.app** on the desktop. That starts the server, fetches quotes, and
opens the page in your browser.

From the terminal, the same thing, from the repository root:

```bash
python3 app/server.py
```

The page lives at `http://127.0.0.1:8777/` — you can type it manually or bookmark it.

First install, extras and what to do after moving the folder: [Setup in the README](README.md#setup).

## Is the server running?

Most reliable — ask the server itself. `200` means it is up:

```bash
curl -s -o /dev/null -w "%{http_code}\n" --max-time 3 localhost:8777/api/state
```

Or check the process. It prints a line if running, nothing if not:

```bash
pgrep -fl "app/server.py"
```

What is happening inside — log from the last start, with every page request:

```bash
tail -20 ~/Library/Logs/portfolio-app.log
```

Stop it by hand:

```bash
pkill -f "app/server.py"
```

## How long the server stays up

It is a process, not a tab — closing the tab (⌘W) does not kill it by itself. So the open
page pings the server once a minute, and the server **shuts down on its own 30 minutes after
the last tab closed**. Nothing starts at login, nothing runs overnight. The next double-click
is up in a second.

Different idle time or no auto-shutdown:

```bash
PORTFOLIO_IDLE_MINUTES=120 python3 app/server.py   # longer leash
PORTFOLIO_IDLE_MINUTES=0   python3 app/server.py   # runs until you kill it
```

## Transactions — where the numbers come from

The app stores **only transactions**: buys, sells, and splits. Share count, average price,
and realised profit are not in the file — they are recomputed from that list every time you
open the app. That is why you no longer enter average price by hand: only a buy, a sell, or
a split changes it.

The **Trades** tab is that list. Each row can be struck out with “×” — everything after
it is recalculated from scratch. **Undo last change** at the top of the tab takes back the last
thing recorded, removed, imported or typed since the app was started.

Three things follow from the arithmetic, not from any special decision in the code:

- **A sale does not move average price.** What you paid for the shares you still hold does
  not change because of what you received for the ones you sold. The difference versus your
  average is realised profit and goes on its own tile.
- **A split does not move money.** Share count changes; average price divides itself.
- **Commission is counted separately, outside average price** — because in the XTB statement
  the share price is what XTB reports, and the average must match that.

The **Record transaction…** button at the top is for what **Buy…** and **Sell…** are not
for: a transaction from before you started logging, and splits. A transaction with an earlier
date is inserted into the middle of history and everything after it is recomputed.

**Click a trade** to compare its day with today: price, market value, P/S, P/E, revenue growth and
gross margin. The figures of that day come only from SEC filings made on or before it. You can
also type a target price and why you made the trade; the upside is counted from that target and
from nothing else. A company that files no quarterly reports with the SEC shows only price and
target.

## Sorting and expanding

**Every column header sorts** — in the tables on Overview and Trades. First click sorts
from highest value (for text, A first), second click reverses, **third click restores the
original order**. That third click matters: the Overview table’s default order is by drift —
why you opened it. A row with no quote always sits at the bottom — missing is not the same as
small.

**Open a company on Overview to see its transactions** — oldest first, with position
state after each one in the last two columns. You see how average price builds — from the
first buy to what you have today. The last row always matches the collapsed row — same ledger
replay, not a separate calculation.

## Profit, return and CAGR

Each of these is a tile on **Overview**:

- **Overall profit** — realised plus unrealised plus income. What the portfolio is worth today
  (open positions at the latest prices) plus the money sales took out plus the dividends and
  interest it paid (net of tax), minus everything you paid for buys. The parts are drawn and
  written on the tile, so the sum never hides them. Income comes from the *Cash
  operations* sheet of an XTB statement: import it like any other (`scripts/import-xtb.py`,
  or the import in the app) and it shows on Trades as `INCOME` rows.
- **Total return** — overall profit divided by everything you paid for buys, over the period
  chosen in the menu on that card: *since first purchase*, or the last 1, 3 or 5 years.
- **CAGR** — the same result as a yearly rate. The menu on that card picks how:
  - **Money-weighted (XIRR)**, the default: each buy and sale counts from its own date, so
    money paid in last month is not credited with a year of growth.
  - **Simple, annualised**: the total return carried to a year, as if all the money had been
    in from day one. Usually lower than XIRR when you bought gradually and the portfolio rose.
  - **Time-weighted (TWR)**: each day's return, dividends and interest included, chained and
    carried to a year. How much you paid in and when does not matter, so it is the one to
    compare with an index or a fund. It is the portfolio line of the Performance tab, read
    from daily closes (CNBC), so it needs the network and
    leaves out a bond and any ticker without price history; the card names them. The closes are
    downloaded at most once an hour, whatever you click, so TWR and the charts can trail the
    quotes by up to an hour.

Reading it:

- A window longer than your history (the last 5 years, with nine months of trades) is the same
  as *since first purchase*, and the card says so. A window that lands *inside* your history
  shows "—": it would need the value on that past date. TWR has the closes, so it shows a rate.
- Under 30 days there is no CAGR. Under a year it is an extrapolation of a short stretch,
  marked "read as indicative" — one good month moves it a lot.
- **Total return and CAGR can look far apart** (11% against 26%, say). The first divides the
  profit by all the money, the second knows that most of the money came in late. Neither is
  wrong; they answer different questions.
- Commission follows the rest of the app: taken off a sale's proceeds, not added to a buy's cost.
- A holding with no quote is left out of all of this, with its transactions, and is named under
  Overall profit.
- Other tools can show other numbers. myfund.pl defaults to TWR, which ignores when and how much
  you paid in; compare the nominal profit, not the percentage.

Hover the **?** next to any card for a one-line definition.

**Against the benchmarks.** The menu on the first chart of **Performance** picks the question:

- **Time-weighted (TWR)** — were the picks better than the index? Your line ignores how much you
  paid in and when; an index line is its price change since the close before your first purchase.
- **Same payments (XIRR)** — would your money have done better in the index? Every buy, sale,
  dividend and interest payment is repeated in each index on the same day, at its close, so all
  lines share the timing of your money. The note under the chart says what you would now hold and
  the yearly rate; yours is the XIRR of the CAGR card without the bond. The lines themselves show
  the return over the whole stretch, not per year, and jump about in the first weeks, when little
  money was in. An index that could not have paid out what you took from your portfolio stops there.
- **On the money paid in** — the plainest figure: profit over the money you had paid in by each day,
  next to the same payments in each index. It ignores time, so a large payment pulls it towards zero.
- **Ahead of the risk** — your time-weighted line over each index *at your risk* (see below). Zero is
  what the risk alone would have paid; above it, the picks added something. It needs 60 trading days.

The S&P 500 and NASDAQ 100 are price indices: their dividends are missing in every view.

**How it's counted**, at the right of that card and of the one below it, opens the chosen figure step by
step: where the prices come from, what is compared with what, and each formula with your own numbers in
it, so you can work it out again by hand.

**Return for the risk.** The card under that chart asks whether the return was worth the swings. Its
menu picks the index, SMH by default. The table puts one result three ways, for you, for the index, and
for *the index at your risk*, the first two with your payments on your days:

- **On the money paid in** — profit over the most you ever had paid in. Money from a sale that went
  into the next buy counts once; *Total return* on Overview divides by every buy, so it is lower.
- **A year, by payment dates (XIRR)** — picks and timing together, as a yearly rate.
- **The picks alone (TWR)** — since the first purchase, as if payments had not mattered.
- **SMH at your risk** — the bar to beat: the index and cash, mixed so that they swing with the index
  as much as you did. A past beta of 0.8 is 80% in SMH and 20% in cash; 1.3 is 130% in SMH, 30% of
  the money borrowed. It is also the dashed line on the chart above. It needs 60 trading days.

Below it, the risk itself:

- **Beta today** — how far what you hold now moves when the index moves 1%. Each company has its own
  beta from up to two years of its daily closes, whether or not you held it then, and yours is their
  average by weight. The table under the tiles shows every company and what it adds. The smaller
  figure is the beta of what you really held since the first purchase, sold companies included.
- **Alpha** — what you earned a year beyond what that past beta and the risk-free rate explain, with
  the range it most likely lies in (two standard errors each way). It turns green or red only when
  zero is outside that range. It needs your own history: run backwards on today's companies it would
  only reward having picked past winners.
- **If SMH returns … % a year** — type a return and read what your portfolio should make at today's
  beta: the risk-free rate, plus beta times what the index makes above it.

The risk-free rate is taken as 4% a year (`RISK_FREE` in `app/static/performance.js`). Beta sees only
what moves with the index: one company falling on its own is a risk these figures do not price.

## Equities / With bonds

The switch in the top bar (it appears only if you hold a savings bond) rules the whole
Overview:

| | Equities | With bonds |
|---|---|---|
| Value, Unrealised, Realised, Overall profit, Total return, CAGR | without the bond | with it |
| Weights on Overview | % of equities | % of total wealth |
| Overview table, Holdings map | bond hidden | bond shown |
| Drift, Rebalance | equities only, always | equities only, always |

A bond bought in PLN is judged by its **interest**, not by the exchange rate: its cost is
restated at today's USD/PLN rate, so a weaker zloty does not show an accruing bond as a loss.
The ledger, the average price and the "paid" figure are untouched. The choice is remembered in
the browser.

## Import from XTB

In the app: **Trades → Import XTB statement…**, pick the .xlsx, and read the result it
shows. It only adds what is missing and refuses to write if the portfolio would not match XTB
afterwards.

The same import runs from the repository root as one command. Dry
run first — writes nothing, only shows what would happen and whether it matches XTB:

```bash
python3 scripts/import-xtb.py portfolio.xlsx
```

If the table at the end is all “ok”, you can save:

```bash
python3 scripts/import-xtb.py portfolio.xlsx --into "Main Portfolio"
```

The data file is copied to `.backup.json` first, and re-importing the same statement does not
duplicate — XTB position numbers travel with the rows and the app uses them to recognise the
same transactions.

Import **refuses to write** if its own recomputation does not match XTB totals. Differences
at the fourth decimal place are normal: XTB rounds its summary to cents.

## Where quotes come from

One request for the whole portfolio — all tickers at once — to CNBC’s public quote endpoint:

```
https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=AMD|NVDA|MSFT&output=json
```

From the response the app takes four things: price, currency, quote time, and error code (that
is how you tell a typo in the ticker from a dead network). No login, API key, or account —
for quotes, **only company symbols** go out, nothing about your positions. The one other
request the app makes is a transcript fetch, and only when you click for it: a ticker, a
quarter and your Alpha Vantage key (see below).

Yahoo is the first choice in code but needs `pip3 install curl_cffi`, because it rejects
clients that do not look like a browser. Without that, the app runs on CNBC alone — which is
usually enough. Order: Yahoo → CNBC → last known prices (with their date, never silently).

When it fetches:

- **on startup**, in the background — the page does not wait on the network;
- **after clicking Fetch prices** in the top right;
- **after adding a new ticker** — immediately, no extra click.

A failed fetch keeps the last prices and says so in red. A position with no quote is marked
“no quote”, never valued at zero.

Under each price you see the source and quote time. `close 17 Sep` means the closing price
from that day — because outside session hours there is nothing newer, and pretending otherwise
would be misleading.

## Company view and transcripts

Each holding's row has a button — **Profile** if that company has a profile, **View**
otherwise. It opens the **Company** tab: the position (price, weight vs target, drift,
profit), the company profile if `companies/<TICKER>.json` exists in the data folder, and
earnings-call transcripts for any ticker.

Transcripts come from Alpha Vantage and need a free key (alphavantage.co). The public `demo`
key only works for their sample tickers, such as IBM. Paste the key once into the form on the
Company tab; it is saved in `secrets.json` (readable only by you) and never shown back.

Pick a quarter, click **Fetch transcript**. Only then does anything go out: the ticker, the
quarter and the key. The transcript is saved in `transcripts/` and opens from disk next time
(**Open saved**). A quarter with no published transcript is remembered for 14 days, so the
small daily allowance is not spent checking it again. Both `secrets.json` and `transcripts/`
are git-ignored.

## Try the demo

```bash
python3 app/server.py --demo
```

A made-up portfolio from `demo/`, at `http://127.0.0.1:8778/` — its own port, so it can run
next to the real one. It works on a temporary copy that is deleted when the app stops (also
on idle shutdown), and writes no status export. It has its own small Chain map and a made-up
watchlist and calendar, whose dates move along so there are always reports ahead. Your key and fetched transcripts stay in the
normal data folder, so they are still there after the demo is gone.

## Daily workflow

| I want to | Where |
|---|---|
| enter a transaction (including an old one) or a split | **Trades** tab → **Record transaction…** |
| see history and undo a mistake | **Trades** tab — “×” on the row, or **Undo last change** |
| add a company and set its weight before you buy | **Add company…** — ticker, name and target weight |
| rename or remove a company | **Overview** → open its tile or row → **Rename or remove…** |
| see what a company cost when you bought it | **Trades** → click the trade |
| buy more | **Buy…** — shows how average price will change before you confirm |
| sell | **Sell…** — shows realised profit on that sale before you confirm |
| set target weights | **Rebalance** tab — drag the marker or type the number; the other weights adjust to 100%, a pinned one stays |
| see what to buy for a given amount | **Rebalance** → *New money*, typed or on the slider; the plan follows |
| work out how large one company may be | **Rebalance**, at the bottom — pick it and the loss you accept; it shows the ceiling, the reasons, what would change it and, folded, the formulas |
| see which companies carry the portfolio | **Holdings** — the map, by value or by profit |
| see when a company was above or below your price | **Holdings** → **Prices**; point at one to read the same day on all |
| see which company made or lost the money, and when | **Holdings** — *How it got here, day by day* |
| switch / add / remove a portfolio | portfolio name in the top left |
| refresh quotes | **Fetch prices** (TWR and the charts follow at most once an hour) |
| include or leave out the bond | **Equities / With bonds** in the top bar |
| change how return or CAGR is read | the menus on the **Total return** and **CAGR** cards |
| read a company's profile or earnings call | **View** / **Profile** on its row |

Average price is computed from your transactions — you do not type it and cannot override it.
On **Overview**, expand a row to see the transactions that produced it. From the
network you only get the current quote.

**A buy** moves average price (weighted average of old and new); **a sell does not** — a sale
only reduces share count, and the gap between sale price and your average goes on the
**Realised profit** tile. Realised and unrealised profit stay on their own tiles, because one is
fixed and the other moves with every quote; their sum is **Overall profit**, a separate figure
([above](#profit-return-and-cagr)). Selling the whole position removes the row, but the profit
it made stays.

## Where data lives

```
data/portfolios.json
```

In the project directory, next to the code. Plain JSON — open, read, copy:

```bash
cat data/portfolios.json
```

It used to live in `~/Library/Application Support/InvestmentPortfolio/`. That is the usual
pattern and has one advantage: deleting the code directory does not take your data. It lost
to the hassle of pasting that path every time you wanted to peek at the portfolio. Now it is
the other way around — the file is at hand, but **deleting the project checkout also deletes
your transactions**, and git ignores it only via `.gitignore`. If the portfolio must survive
an accident, keep a copy somewhere else.

`data/closes/` holds the daily closes behind TWR and the charts, one JSON file per company or
index (`date: close`). CNBC serves only about the last two years, so the app adds new days to
these files and never removes old ones: **do not delete the folder**, the older days cannot be
downloaded again. Open the app at least once every two years or there will be a gap. A folder
named `data/closes-backup-<date>/` is a read-only copy the app does not touch. To restore it, copy
its files into `data/closes/`; the next download adds the days since then. The two index files,
`.SPX.json` and `.NDX.json`, start with a dot, so Finder hides them.

The path is resolved from `app/store.py`, not from the directory you start the server in —
the desktop icon and the terminal read the same file. To put it elsewhere:
`PORTFOLIO_DATA_DIR=/your/path python3 app/server.py`.

`secrets.json` (the Alpha Vantage key) and `transcripts/` sit in the same folder by default.
`PORTFOLIO_LOCAL_DIR=/your/path` moves only those two. In `--demo` it stays pointed at the
normal data folder.

Target weights sit in `portfolios[].meta` — one entry per company, `target` in percent:

```json
"meta": {
  "NVDA": { "name": "NVIDIA", "target": 60.0 },
  "MSFT": { "name": "Microsoft", "target": 40.0 }
}
```

You can edit them by hand with the server stopped — the total does not have to be 100; the
app shows whatever it is.

Inside are **transactions only**, plus target weights and company names. Share counts and
average prices are not stored — they come from transactions on every open.

Writes go through a temp file and replace, so a crash mid-write does not eat the previous
version. A corrupted file is moved aside as `portfolios.corrupt.json`, never overwritten. On
first run of a new version the old file is kept as `portfolios.v1.json`.

## Status export (Markdown)

The app can write a one-file status export — positions, weights, drift, P&L —
so you have the numbers in readable form beside your investing notes without opening
`data/portfolios.json` (that file is only the transaction ledger).

**You do not have to run anything.** The file saves itself:

- when you open the app and after **Fetch prices** (quotes change),
- after every portfolio change — buy, sell, split, striking a transaction,
  changing target weights, switching portfolio.

Default destination (override with `PORTFOLIO_SNAPSHOT_FILE`):

```
~/Documents/portfolio-status.md
```

Inside: one row per company — shares, average price, quote, value, weight now
vs target, drift, unrealised profit — plus frontmatter totals.

**A failed quote fetch does not overwrite the file.** Last known quotes stay;
an honest old file beats week-old prices stamped as fresh.

**A transaction overwrites even when the network is down.** Share count really
changed. Quote age sits in `prices_as_of`; `price_source` says when prices are
stale.

By hand, when the app is not running or the file should go elsewhere:

macOS / Linux:

```bash
python3 scripts/portfolio-snapshot.py
python3 scripts/portfolio-snapshot.py --stdout
python3 scripts/portfolio-snapshot.py -o /other/path.md
```

Windows:

```bat
python scripts/portfolio-snapshot.py
python scripts/portfolio-snapshot.py --stdout
python scripts/portfolio-snapshot.py -o C:\other\path.md
```

The file is **read-only** and fully overwritten on every export, so a hand edit
does not vanish silently without a fight. On macOS that is `chmod 444` plus the
`uchg` flag; on Linux only `chmod 444` (weaker). Unlock on macOS if you must:

```bash
chflags nouchg "$HOME/Documents/portfolio-status.md"
```

If the destination folder is missing, the app does **not** create it and does
not stop — it notes that on the price line.

Turn off: `PORTFOLIO_NO_SNAPSHOT=1` when starting the server.
Other path: `PORTFOLIO_SNAPSHOT_FILE=/path/file.md`, or put that path as the only line of
`snapshot-path.txt` in the data folder — the double-click launcher sees no shell variables,
so the file is what makes it stick there.

A PLN bond's unrealised profit in the export is its interest, measured the same way as on the
screen (see *Equities / With bonds*).

Facts only — how much you hold and how far from target. No verdicts.

## App launcher

The first start of the server installs a double-clickable app for this checkout:

- **macOS:** `~/Applications/Portfolio.app`
- **Windows:** Start Menu + Desktop `Portfolio.bat`
- **Linux:** `~/.local/share/applications/portfolio.desktop`

Hand-build / refresh after moving the repo:

```bash
bash scripts/make-desktop-shortcut.sh
```

On Windows: `scripts\make-desktop-shortcut.bat`. Skip auto-install with
`PORTFOLIO_NO_APP_INSTALL=1`.

**The icon stops working after you move the repository, or after the Python it used is
removed** (a Homebrew uninstall, a conda switch). The launcher has the folder and the `python3`
path written into it, and the server cannot repair it, because it is the server that is not
starting. The log says which one it is (`No such file or directory`, or `cannot execute`). Fix:
run the script above again from the new location, for every copy you have (`~/Applications`
and `~/Desktop`). macOS may ask once to allow access to the folder; allow it.


## What the other files do

| File | Role |
|---|---|
| `app/server.py` | server, API, automatic fetch on start, idle shutdown |
| `app/prices.py` | fetching prices and source order |
| `app/store.py` | read and safe write of the transaction file |
| `app/positions.py` | fold transactions into positions: shares, average price, realised profit |
| `app/returns.py` | overall profit, total return and CAGR (XIRR) from the ledger and current value |
| `app/history.py` | daily value, money paid in and return against S&P 500, NASDAQ 100 and SMH, for the Performance tab (CNBC closes) |
| `app/bonds.py` | savings bonds priced from emission terms; their cost at today's exchange rate |
| `app/snapshot.py` | the Markdown status export |
| `app/transcripts.py` | earnings-call transcripts: API key, fetch, local cache |
| `scripts/import-xtb.py` | import XTB statement |
| `scripts/test_returns.py`, `scripts/test_import_xtb.py`, `scripts/test_history.py` | plain checks, run with `python3 scripts/<name>.py`; they print `ok` |
| `app/static/index.html` | UI — structure and CSS |
| `app/static/app.js` | UI logic: state, tabs, weights, drift, rebalance arithmetic |
| `app/static/motion.js`, `motion.css` | shared by the screens: movement, windows, hints; stands still under reduced motion |
| `app/static/overview.js` | Overview tab: the tiles and the holdings table |
| `app/static/trades.js` | Trades tab: ledger, price line, the trade window, recording, import, undo |
| `app/valuation.py` | what a company cost on the day of a trade, from the filings known then |
| `app/undo.py` | taking back the last change to the ledger |
| `app/static/visuals.js`, `visuals.css` | shared by the charts: animation, colours, the weight track, treemap layout, price against average |
| `app/static/holdings.js` | Holdings tab: map, bars and prices, and profit day by day |
| `app/static/rebalance.js` | Rebalance tab: tracks, new-money slider, circle, the ceiling for one company |
| `app/static/company.js` | Company tab: position, company profile, transcript reader |
| `app/static/performance-how.js` | the *How it's counted* windows of the Performance tab |
| `app/static/performance.js` | Performance tab: three SVG line charts drawn from `/api/history`, and beta and alpha against an index |
| `scripts/make-desktop-shortcut.sh` | build `~/Applications/Portfolio.app` (macOS) |
| `scripts/make-desktop-shortcut.bat` | Start Menu + Desktop launcher (Windows) |
| `app/launcher.py` | auto-install of the launcher on first server start |

## When something breaks

| Symptom | What to do |
|---|---|
| double-click does nothing | `tail -20 ~/Library/Logs/portfolio-app.log` — the reason is there |
| double-click does nothing after moving the repo or changing Python | log says `No such file or directory` or `cannot execute` — rebuild the icon: `bash scripts/make-desktop-shortcut.sh ~/Desktop/Portfolio.app` |
| macOS asked about folder access and nothing starts | allow it (Settings → Privacy & Security → Files and Folders), then double-click again |
| a number looks wrong | compare the nominal profit with your broker's, not the percentage; TWR in other tools differs by design |
| page does not open | check if the server is up (above); if not — launch the icon |
| “Operation not permitted” in the log | `bash scripts/make-desktop-shortcut.sh` and approve the access prompt |
| quotes do not fetch | the app says whether it is network or a bad ticker — the message distinguishes them |
| Firefox password popup | not this app — Firefox updater; you can cancel |
