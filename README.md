# Portfolio Tracker

A portfolio app that runs on your own computer. It keeps your trades, shows how far you are from the weights you chose, and has Claude check the week's news against the reasons you own each company.

![The whole app in three and a half minutes, tab by tab: overview, rebalance, holdings, trades, performance, watchlist, events, chain and calendar, then a company page, a buy, the Analyst and dark mode](docs/demo.gif)

The same film, sharp and at 60 frames a second: [docs/demo.mp4](docs/demo.mp4). The trades, the watchlist and the calendar dates in it are made up. The prices and headlines are real.

It goes through the menu from top to bottom: 0:00 Overview · 0:13 Rebalance · 0:33 Holdings · 0:50 Trades · 1:02 Performance · 1:23 Watchlist · 1:31 Events · 1:51 Chain · 2:10 Calendar · 2:29 a company page · 3:01 a buy · 3:12 Analyst and dark mode.

## Quick start

With Python 3.9 or newer and Git already there:

```bash
git clone https://github.com/mattbuildz/portfolio-tracker.git investment-portfolio
cd investment-portfolio
python3 app/server.py --demo      # Windows: py app\server.py --demo
```

That opens the demo portfolio at [127.0.0.1:8778](http://127.0.0.1:8778/). Leave out `--demo` to start your own. There are no libraries to install and no account to create.

**No Python, no Git, or never used a terminal?** [Setup](#setup) goes through it step by step on Windows, macOS and Linux.

**On this page:** [The screens](#the-screens), including the [Calendar](#calendar) · [Claude without an API key](#claude-without-an-api-key) · [How the numbers are made](#how-the-numbers-are-made) · [What leaves your computer](#what-leaves-your-computer) · [Setup](#setup) · [Your data](#your-data) · [Limits](#limits)

## Why I built it

My broker tells me what I hold. It doesn't tell me how far I am from the weights I chose, and it has no place to write down why I bought something. So I read the news about my companies without a clear question to ask of it.

The news part began as a separate project, [Stock Market News Digest](https://github.com/mattbuildz/stock-market-news-digest), which paid for a model API. I moved the idea in here, next to the portfolio, and swapped the API for the `claude` command that was already signed in on my Mac.

## The screens

| Screen | The question it answers | Needs Claude |
|---|---|---|
| [Overview](#overview) | What is it worth, and what has moved away from its target? | no |
| [Rebalance](#rebalance) | I have $1,000. What do I buy? | no |
| [Holdings](#holdings) | Which companies carry the result? | no |
| [Trades](#trades) | What did this company cost when I bought it? | no |
| [Performance](#performance) | Would an index have done better? | no |
| [Company](#company) | Why do I own this, and what would change my mind? | no |
| [Events](#events) | Did anything this week touch my reasons? | from step 2 on |
| [Chain](#chain) | Who sells to whom around my companies? | no |
| [Watchlist](#watchlist) | What have I studied but not bought? | no |
| [Calendar](#calendar) | Who reports next, and when? | no |
| [Analyst](#analyst) | Anything else I want to ask | yes |

Press `/` to search for a company from any screen. The moon in the top bar turns on dark mode.

### Overview

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/screens/overview-dark.png">
  <img src="docs/diagrams/screens/overview-light.png" alt="Overview: tiles for value, profit, return and CAGR above the weight of each company against its target" width="100%">
</picture>

Click a tile and it opens to full width, while the others shrink to a strip above it. The holdings are further down, as tiles or as a table.

Realised and unrealised profit are shown apart, because one is settled and the other moves with every quote. CAGR can be read three ways: money-weighted, simple or time-weighted. When it comes from less than a year of data, the tile says so.

**To record a trade**, press **Buy…** or **Sell…**. Before you confirm, the window shows what the trade does to your shares, average price and realised profit.

### Rebalance

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/screens/rebalance-dark.png">
  <img src="docs/diagrams/screens/rebalance-light.png" alt="Rebalance: a slider for new money, a track per company with its target marker, and the orders that follow" width="100%">
</picture>

1. Set the new money with the slider, or type the amount.
2. Drag a company's marker to change its target. The other targets make room.
3. Read the orders on the right.

**Contribute** never sells: it puts the new money into the companies furthest below target. **Full** allows sales.

At the bottom, *How large may one company be?* works out a ceiling from the loss you say you can accept and from how your companies move together. It shows the reasons and the formulas with your numbers in them.

### Holdings

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/screens/holdings-dark.png">
  <img src="docs/diagrams/screens/holdings-light.png" alt="Holdings: a map of five companies sized by value and coloured by profit, with the selected company's figures beside it" width="100%">
</picture>

One shape per company, in three views. **Map** sizes it by value, **Bars** ranks it, and **Prices** draws its price against your average with your buys and sales marked. Point at any day in Prices and every card shows that same day.

### Trades

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/screens/trades-dark.png">
  <img src="docs/diagrams/screens/trades-light.png" alt="Trades: each company's price line with its buys and sales marked, and the average price as a dashed line" width="100%">
</picture>

This is the ledger, as a table or on the price line. Click a trade to compare its day with today: price, market value, P/S, P/E, revenue growth and gross margin. The figures come from the SEC filings that were public on that day, and each one links to its filing.

Typed something wrong? Strike the row and everything after it is worked out again. **Undo last change** brings it back.

### Performance

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/screens/performance-dark.png">
  <img src="docs/diagrams/screens/performance-light.png" alt="Performance: the portfolio's time-weighted return against SMH, the NASDAQ 100, the S&P 500 and a flat 5% a year" width="100%">
</picture>

Your return next to the S&P 500, the NASDAQ 100, SMH (a semiconductor ETF) and a flat 5% a year. The menu changes the question:

- **Time-weighted (TWR)**: how good were the picks, whenever the money went in?
- **Same payments (XIRR)**: what if each payment had gone into the index on the same day?
- **On the money paid in**: what is the plain profit over what you put in?
- **Ahead of the risk**: how far ahead of an index are you, once your portfolio's risk is counted?

Below that are the beta of each company and alpha with its margin of error. **How it's counted** opens any figure step by step, with your numbers in the formulas, so you can check it by hand.

### Company

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/screens/company-dark.png">
  <img src="docs/diagrams/screens/company-light.png" alt="Company: Broadcom's thesis on a scale, three pillars on one side and the conditions that would break it on the other" width="100%">
</picture>

Your position, the figures from SEC filings, and a profile you write: the thesis, what would break it, the risks and a scorecard. The thesis sits on a scale. Press a condition to see what happens to the thesis if it comes true.

A profile is one JSON file, `data/companies/<TICKER>.json`. Copy [`demo/companies/AVGO.json`](demo/companies/AVGO.json) for the shape. With a free Alpha Vantage key you can also fetch earnings-call transcripts and search them.

### Events

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/screens/events-dark.png">
  <img src="docs/diagrams/screens/events-light.png" alt="Events: the four steps, refresh, sort, weigh and analyze, above a card for each company with its verdict" width="100%">
</picture>

Hundreds of headlines a week, most of them noise. Events works through them in steps, and each step waits for you to press its button.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/news-dark.png">
  <img src="docs/diagrams/news-light.png" alt="Real counts from the five companies the demo holds for the week to 28 December 2026: 919 headlines, 359 that carry a fact, 127 events, 67 that go on to be read, and a report with a verdict per company" width="100%">
</picture>

1. **Refresh news** gets headlines from Finnhub and filings from the SEC. No model is used, except for a company neither of them covers, which Claude looks up on the web.
2. **Sort with Claude** keeps or skips each headline, with a line that says why.
3. **Weigh with Claude** merges repeats into one event and grades how much it matters to the business and to your thesis.
4. **Analyze with Claude** reads the articles against your thesis and gives a verdict for each company: thesis stronger, unchanged, weaker or unclear. An event without a source is dropped.
5. **Report** writes up the week on one page.

**Analyze everything and report**, at the top, does the last two in one go. Claude writes its answers here in Polish, because the prompts are in Polish. They live in [`app/news.py`](app/news.py) if you want another language.

### Chain

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/screens/chain-dark.png">
  <img src="docs/diagrams/screens/chain-light.png" alt="Chain: what happens around Broadcom if it disappoints, with TSMC feeling it first" width="100%">
</picture>

Suppliers on the left, customers on the right. Pick an event, such as *disappoints* or *cannot deliver*, and the map shows who feels it within two steps. It gives a direction, never a size.

Each relation is either confirmed, with a source and a quote, or marked as a guess. The demo has a small map of 18 companies to try it on. **Your own map starts empty and doesn't fill itself in:** the app reads it from `data/chain/relations.json`, and [Claude Code can write that file for you](#6-fill-chain-calendar-and-watchlist).

### Watchlist

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/screens/watchlist-dark.png">
  <img src="docs/diagrams/screens/watchlist-light.png" alt="Watchlist: researched companies grouped by when their thesis is due for review, with price, thesis status and results date" width="100%">
</picture>

Companies you have studied but don't own. Nothing is typed here. A company appears when you write an analysis of it, and moves to your holdings when you buy it. Group the list by the next thesis review, the next results, the thesis status or the age of the analysis. **Hide** sets a company aside.

### Calendar

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/screens/calendar-dark.png">
  <img src="docs/diagrams/screens/calendar-light.png" alt="Calendar: the next report with a countdown, the current week, the busiest weeks and the reports of companies you hold" width="100%">
</picture>

The next earnings report of every company you follow, held or watched, by day, week or month. It also shows which weeks are busy, which dates are only estimates, and which have passed so the profile needs refreshing.

The demo has made-up dates for eight companies. **In your own portfolio, Watchlist and Calendar stay hidden until you have a research folder,** and the dates in it don't update themselves. [Claude Code can write the folder for you](#6-fill-chain-calendar-and-watchlist), or you can do it by hand, with one subfolder per ticker:

```text
research/
  AVGO/
    index.html     your analysis; its <h1> is the company's name. Without this file the company isn't shown
    profil.json    optional: the thesis status and the dates
```

The date on the calendar comes from `profil.json`:

```json
{
  "name": "Broadcom",
  "status": { "value": "confirmed", "label": "Thesis confirmed", "next_review": "2027-03-08" },
  "earnings": { "next": "2027-03-04", "confirmed": false, "period": "Q1 FY2027", "time": "after the close" }
}
```

Then put the folder's full path in `data/vault-path.txt` and reload the page, or start the app with `PORTFOLIO_VAULT_DIR=/path/to/research`. The app reads the folder and never writes to it.

### Analyst

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/screens/analyst-dark.png">
  <img src="docs/diagrams/screens/analyst-light.png" alt="The Analyst panel open beside the overview, with a question typed about Micron" width="100%">
</picture>

A chat beside the app. It knows your portfolio, your profiles and the chain, and can search the web. It can read but not write: it has no tool for changing a file, running a command or placing a trade.

This is the only part of the app that sends your amounts anywhere. See [What leaves your computer](#what-leaves-your-computer).

## Claude without an API key

Apps that use a model usually ask for an API key and bill you for every call. This one starts `claude -p`, the same command you would type in a terminal. It is signed in with your own Claude subscription, so there is no key to paste and no separate bill. Each call counts towards your plan's usage limit.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/claude-dark.png">
  <img src="docs/diagrams/claude-light.png" alt="A button press goes to the local server, which starts claude -p as a child process signed in with your subscription. API keys are removed from its environment, the Analyst has read-only tools, and questions run one at a time." width="100%">
</picture>

To turn it on, install [Claude Code](https://claude.com/claude-code) and sign in:

```bash
claude auth login
```

- **An API key in your shell is not used.** The app removes it before it starts `claude`. The Analyst also stops if Claude reports that it is using a key anyway.
- **Nothing runs by itself.** Every call follows a button you press, and finished answers are kept on disk.
- **Small jobs go to a small model.** Sorting and weighing use Haiku. Analysis and the report use Sonnet. Each can be changed with a [setting](#settings).

Without Claude Code, everything outside Events and the Analyst still works.

## How the numbers are made

The app stores your trades and your targets. It works out shares, average prices, profit and drift from them each time it opens, so a correction in the middle of the history needs no repair afterwards.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/pipeline-dark.png">
  <img src="docs/diagrams/pipeline-light.png" alt="Trades are replayed into positions, prices turn positions into value and weight, targets turn weight into drift, and every screen reads the result. Trades and Company also read SEC filings." width="100%">
</picture>

Prices come from Yahoo, then CNBC, then the last known price, each labelled with its source and time. Commission is recorded but kept out of the average price, so the average matches your broker's statement. [`CONTEXT.md`](CONTEXT.md) defines every term.

## What leaves your computer

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/machine-boundary-dark.png">
  <img src="docs/diagrams/machine-boundary-light.png" alt="The browser talks only to a local server, which keeps plain files. Ticker symbols go to CNBC and Yahoo, SEC numbers to SEC EDGAR, tickers to Finnhub, article addresses to news sites, a ticker and quarter to Alpha Vantage, a currency code to NBP, headlines, articles and your thesis to Claude for news, and your question with your portfolio, amounts included, to Claude for the Analyst." width="100%">
</picture>

- **Prices, filings and news sources** get ticker symbols, company names or a company's SEC number. They never get an amount.
- **Claude, in Events,** gets headlines, articles, your written thesis and whether you hold the company or only watch it. It gets no amounts.
- **Claude, in the Analyst,** gets your question and your portfolio, including shares, prices, values and recent trades. If you don't want that, don't use the Analyst. The rest of the app doesn't need it.

The server answers only your own computer and refuses changes requested by any other web page.

## Setup

This starts from a computer with nothing installed. It takes about five minutes.

| You need | For what |
|---|---|
| Python 3.9 or newer | required, it runs the app |
| Git | optional, it downloads the app and its updates. You can take a ZIP instead |
| Claude Code | optional, only for Events and the Analyst |
| Python libraries | **none.** There is no `pip install` step. Two optional ones are under [extras](#4-add-extras-if-you-want-them) |

### 1. Install Python and Git

**Windows.** Open PowerShell from the Start Menu and paste these one at a time:

```powershell
winget install Python.Python.3.13
```

```powershell
winget install Git.Git
```

Close PowerShell and open it again, or it won't see them. Then check that this prints 3.9 or more:

```powershell
py --version
```

**macOS.** Open Terminal and check what you have:

```bash
python3 --version
```

If macOS offers to install the *command line developer tools*, accept. They contain both Python and Git. When it's done, run the command again: 3.9 or more is fine.

**Linux** (Ubuntu, Debian; on Fedora use `dnf`):

```bash
sudo apt install python3 git
```

### 2. Download the app

The same on every system. It makes a folder called `investment-portfolio` in the place where your terminal is now:

```bash
git clone https://github.com/mattbuildz/portfolio-tracker.git investment-portfolio
```

```bash
cd investment-portfolio
```

**Without Git:** [download the ZIP](https://github.com/mattbuildz/portfolio-tracker/archive/refs/heads/main.zip) and unpack it. Then type `cd`, a space, drag the unpacked folder onto the terminal window and press Enter.

### 3. Start it

Try the demo first. Its portfolio is made up, and nothing you do in it is kept:

| | Demo | Your own portfolio |
|---|---|---|
| **Windows** | `py app\server.py --demo` | `py app\server.py` |
| **macOS, Linux** | `python3 app/server.py --demo` | `python3 app/server.py` |
| **Address** | [127.0.0.1:8778](http://127.0.0.1:8778/) | [127.0.0.1:8777](http://127.0.0.1:8777/) |

The browser opens by itself. The terminal shows something like this, and has to stay open while you use the app:

```
Investment Portfolio — DEMO, made-up data — http://127.0.0.1:8778/
  stops by itself 30 min after the last page closes
  startup fetch: ok — yahoo skipped: curl_cffi not installed; cnbc: 5/5
```

"yahoo skipped" is not an error: the prices came from CNBC.

- **To stop it,** press `Ctrl+C` in the terminal, or close the page and leave it.
- **Next time,** use the icon. The first start of your own portfolio adds one: `Portfolio.bat` in the Start Menu and on the Desktop on Windows, `Portfolio.app` in the Applications folder of your home folder on macOS, `Portfolio` in the app menu on Linux. The demo doesn't add it. If macOS asks whether the app may read its folder, say yes, or the icon does nothing.
- **To update,** run `git pull` in the folder and start the app again. With a ZIP, download it again and copy your `data` folder into the new one.

The demo comes with trades, a full Broadcom profile, a small supply chain, and a watchlist and calendar with made-up theses and dates. The news and verdicts in the film, and its larger supply chain, come from my own setup and aren't included.

### 4. Add extras if you want them

Every one of these is optional. Restart the app after adding one.

**Events and the Analyst: Claude Code.** You need a Claude subscription. Install it:

```powershell
irm https://claude.ai/install.ps1 | iex          # Windows
```

```bash
curl -fsSL https://claude.ai/install.sh | bash   # macOS, Linux
```

Then open a new terminal and sign in:

```bash
claude auth login
```

**Headlines, not only SEC filings: a Finnhub key.** Get a free one at [finnhub.io](https://finnhub.io/register) and save it on your computer, with your key in place of `your-key`:

```powershell
setx FINNHUB_API_KEY "your-key"                                 # Windows, then open a new PowerShell
```

```bash
echo 'export FINNHUB_API_KEY="your-key"' >> ~/.zshrc            # macOS, then open a new Terminal
```

```bash
echo 'export FINNHUB_API_KEY="your-key"' >> ~/.profile          # Linux, then sign out and in again
```

**Yahoo as a second price source: the `curl_cffi` library.** Run this in the app's folder:

```powershell
py -m pip install -r app\requirements.txt        # Windows
```

```bash
python3 -m pip install -r app/requirements.txt   # macOS, Linux
```

**Cleaner article text for Events: the `trafilatura` library.** It gets a folder of its own, which the app finds by itself. Run both lines in the app's folder:

```powershell
py -m venv data\venv-news                                         # Windows
data\venv-news\Scripts\python -m pip install trafilatura
```

```bash
python3 -m venv data/venv-news                                    # macOS, Linux
data/venv-news/bin/python -m pip install trafilatura
```

**Earnings-call transcripts.** Paste a free [Alpha Vantage key](https://www.alphavantage.co/support/#api-key) on a company's page in the app.

**A Markdown file of your positions, for your notes.** The app writes one by itself if you have a `Documents` folder. Set `PORTFOLIO_SNAPSHOT_FILE` to put it somewhere else.

### 5. Put your portfolio in

Your own portfolio starts empty.

- **By hand:** **Add company…** for a ticker and its target weight, then **Buy…**. For older trades and splits, use **Trades → Record transaction…**.
- **From XTB:** **Trades → Import XTB statement…**, or from a terminal. The command only shows what it would import until you add `--into`:

```bash
python3 scripts/import-xtb.py statement.xlsx
python3 scripts/import-xtb.py statement.xlsx --into "Main Portfolio"
```

### 6. Fill Chain, Calendar and Watchlist

These three screens don't fill themselves in. They read files, and Claude Code can write the files for you. You need [Claude Code](#4-add-extras-if-you-want-them) and at least one company in your portfolio.

Open a terminal in the app's folder and paste one of these. They work the same in PowerShell. Claude asks before it searches the web or writes a file, and the work counts towards your subscription's limit.

**Chain:** who sells to whom around your companies.

```bash
claude "Build data/chain/relations.json, the supply chain map of this app. The file format is at the top of app/chain.py and demo/chain/relations.json is an example. Take the tickers from data/portfolios.json and nothing else from it: never put share counts, prices paid or amounts in a web search. For each company find its main suppliers, customers and rivals on the web. Mark a relation confirmed only if you opened a source that says it, and give its link and a short quote. Mark the rest as guess and say why in note. Keep what is already in the file. At the end run it through validate() in app/chain.py and fix every problem it reports."
```

**Calendar and Watchlist:** a short analysis and the next earnings date for each company.

```bash
claude "Set up the research folder for this app. Copy the shape from demo/vault. In a folder called research, make one subfolder for each ticker in data/portfolios.json, with an index.html and a profil.json. Take only the tickers from that file: never put share counts, prices paid or amounts in a web search. In index.html write a short analysis of the company with links to your sources. In profil.json fill in name, status, headline, thesis, invalidation and earnings. Take the next earnings date from the company's investor relations page. Set confirmed to true only if the company announced the date itself, otherwise use your best estimate and false. Put the link in source. Then write the full path of the research folder into data/vault-path.txt."
```

Reload the page in the browser and the two tabs appear in the menu. The Watchlist shows only companies you don't own, so add the ones you want to follow:

```bash
claude "Add NVDA and TSM to the research folder named in data/vault-path.txt, in the same shape as the companies already there."
```

**New dates.** Run this after each earnings season:

```bash
claude "Go through every profil.json in the research folder named in data/vault-path.txt. Where the earnings date has passed or is not confirmed, look up the next one on the company's investor relations page and update the earnings block. Leave everything else as it is."
```

Read what Claude wrote before you rely on it, above all the dates and the theses. To see what the files look like, open [`demo/chain/relations.json`](demo/chain/relations.json) and [`demo/vault/MU/profil.json`](demo/vault/MU/profil.json).

### If something doesn't work

| You see | Do this |
|---|---|
| `py` or `python3` is not found | Open a new terminal. If that doesn't help on Windows, try `python` instead of `py` |
| `winget` is not found | Install Python from [python.org](https://www.python.org/downloads/) and tick **Add python.exe to PATH**. Take the app as a ZIP |
| Windows opens the Microsoft Store when you type `python` | Python isn't installed yet: go back to step 1 |
| `can't open file … server.py` | The terminal is in another folder. Go to the app's folder with `cd`, then try again |
| No prices, and `cnbc failed (URLError)` in the terminal on a Mac | With Python from python.org, open its folder in Applications and double-click **Install Certificates.command** |
| `externally-managed-environment` from `pip` | Your system protects its Python. Skip `curl_cffi`, because CNBC prices are enough |
| "Claude Code is not installed", but it is | Set `CLAUDE_BIN` to the full path of the program. `where.exe claude` (Windows) or `which claude` shows it |
| Chain is empty, or Calendar and Watchlist aren't in the menu | They need files first: see [step 6](#6-fill-chain-calendar-and-watchlist) |
| The icon stopped working after you moved the folder or replaced Python | Start your own portfolio once from the terminal. On a Mac, if that isn't enough, run `bash scripts/make-desktop-shortcut.sh` |

I develop the app on a Mac. After every push, GitHub runs the tests and starts the app on Windows and Linux too: [see the results](https://github.com/mattbuildz/portfolio-tracker/actions).

### Settings

All of them are optional environment variables.

| Variable | What it does |
|---|---|
| `PORTFOLIO_DATA_DIR` | keeps your data somewhere else |
| `PORTFOLIO_VAULT_DIR` | the research folder for Watchlist and Calendar |
| `PORTFOLIO_CHAT_MODEL` | the Analyst's model |
| `PORTFOLIO_NEWS_MODEL`, `PORTFOLIO_NEWS_WEIGH_MODEL` | the models that sort and weigh |
| `PORTFOLIO_NEWS_ANALYZE_MODEL`, `PORTFOLIO_NEWS_REPORT_MODEL` | the models that analyze and write the report |
| `PORTFOLIO_NEWS_FIND_MODEL` | the model that looks for news on the web |
| `PORTFOLIO_NO_APP_INSTALL=1` | skips the launcher |

## Your data

Everything is in `data/`, next to the code, in files you can open and read. `data/portfolios.json` holds the trades and targets. Git ignores the folder, so `git pull` updates the app and leaves your data alone.

There is no other copy. If you delete the folder, the data goes with it, so back it up.

## Limits

- It never places a trade and never says what to buy. The rebalance plan is arithmetic on weights you chose.
- US-listed shares in dollars, plus Polish savings bonds. SEC figures exist only for companies that file with the SEC.
- Daily closes go back about two years, so longer comparisons aren't possible at first. The app keeps each day it downloads.
- Claude can be wrong. Its verdicts link to the articles, so check them there.

## More documentation

- [`how-to-use.md`](how-to-use.md): the day-to-day cheat sheet, and what to do when something breaks
- [`app/README.md`](app/README.md): how the app is built, and why
- [`CONTEXT.md`](CONTEXT.md): what each term means

## Disclaimer and licence

This is a personal project, shared for information. It is not investment advice. Prices come from public sources and can be late or wrong, so check them against your broker. No warranty.

GPL v3, see [LICENSE](LICENSE).
