"use strict";

/* Overview: tiles that grow. Each tile gives one answer; the one you click takes
   the full width with its whole picture and the others shrink into a strip of
   figures above it. The companies below are tiles too, or the full table.
   This file also loads /api/history, which every price picture in the app reads.
   app.js calls renderOverview(state) after every render. */

let ovData = null, ovStamp = "", ovBusy = false, ovError = "";
let ovOwner = null, ovVersion = 0;      // whose prices ovData holds, and a number that changes with every delivery

function renderOverview(state) {
  if (!SERVER) return;
  const stamp = [SERVER.active, SERVER.transactions.length, SERVER.snapshot.fetched_at].join("|");
  if (stamp !== ovStamp && !ovBusy) {
    ovBusy = true;
    ovStamp = stamp;
    const owner = SERVER.active;
    api("/api/history").then(d => { ovData = d; ovOwner = owner; ovVersion++; ovError = ""; })
      .catch(err => { ovData = null; ovError = err.message || "unavailable"; })
      .finally(() => { ovBusy = false; render({ keepInputs: true }); });   // redraws all that uses the daily prices, and asks again if the portfolio changed meanwhile
  }
  drawOverview(state);
}

/* The time-weighted return line carried to a year. `from` is the start of a
   window inside the history; null means the whole line. */
function twrYearly(d, from) {
  const n = d.dates.length;
  let at = -1;
  if (from) while (at + 1 < n && d.dates[at + 1] <= from) at++;
  const since = d.dates[Math.max(at, 0)], base = at < 0 ? 1 : 1 + d.portfolio[at] / 100;
  const days = n ? Math.round((Date.parse(d.dates[n - 1]) - Date.parse(since)) / 864e5) : 0;
  const pct = days < 30 || base <= 0 ? null
    : (((1 + d.portfolio[n - 1] / 100) / base) ** (365 / days) - 1) * 100;
  return { since, days, pct };
}

function ovNiceStep(span) {
  const raw = span / 4, mag = 10 ** Math.floor(Math.log10(raw || 1)), n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
}
const ovCompact = (v) => Math.abs(v) >= 1e6 ? +(v / 1e6).toFixed(1) + "M" : Math.abs(v) >= 1e3 ? +(v / 1e3).toFixed(1) + "k" : String(+v.toFixed(2));

/* Overall profit taken apart: what sales realised, income, and the profit still
   on paper, company by company. `skip` holds the tickers the total leaves out.
   Interest and an opening balance belong to no company: that is what is left. */
function profitParts(rows, ledger, skip, total) {
  const sum = (kind, field) => {
    const by = new Map();
    for (const t of ledger) if (t.kind === kind && t.ticker && t[field] && !skip.has(t.ticker)) by.set(t.ticker, (by.get(t.ticker) || 0) + t[field]);
    return [...by].map(([t, v]) => ({ t, v }));
  };
  const down = (a) => a.filter(p => Math.abs(p.v) >= .005).sort((a, b) => b.v - a.v);
  const parts = [
    ...down(sum("sell", "realised")).map(p => ({ ...p, kind: "realised" })),
    ...down(sum("income", "amount")).map(p => ({ ...p, kind: "income" })),
    ...down(rows.filter(r => r.pl !== null && !skip.has(r.t)).map(r => ({ t: r.t, v: r.pl }))).map(p => ({ ...p, kind: "unrealised" })),
  ];
  const rest = total - parts.reduce((a, p) => a + p.v, 0);
  if (Math.abs(rest) >= .005) parts.push({ t: "", v: rest, kind: "other" });
  return parts;
}

/* Where the months start between day `from` and the end, thinned out to at most
   `max` labels; under two months, a few single days. Returns [[day index, label]]. */
function monthTicks(dates, from, max) {
  const name = (d, o) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { timeZone: "UTC", ...o });
  const starts = [];
  for (let i = from + 1; i < dates.length; i++) if (dates[i].slice(0, 7) !== dates[i - 1].slice(0, 7)) starts.push(i);
  if (starts.length < 2) {
    const n = dates.length - from, step = Math.max(1, Math.ceil(n / Math.min(max, 5)));
    return Array.from({ length: Math.ceil(n / step) }, (_, k) => [from + k * step, name(dates[from + k * step], { day: "numeric", month: "short" })]);
  }
  const every = [1, 2, 3, 6, 12].find(k => starts.length / k <= max) || Math.ceil(starts.length / max / 12) * 12;
  const month = (i) => Number(dates[i].slice(5, 7)) - 1;
  const kept = starts.filter(i => (every <= 12 ? month(i) % every === 0 : month(i) === 0 && Number(dates[i].slice(0, 4)) % (every / 12) === 0));
  return kept.map(i => [i, month(i) === 0 ? dates[i].slice(0, 4) : name(dates[i], { month: "short" })]);
}

/* What stands in the panel; replaced below, once there is a page to draw on. */
let drawOverview = () => {}, jumpToRow = () => {};

if (typeof document !== "undefined") (function () {
  const MO = M.scope(), panel = $("panel-overview");
  const LABEL = { value: "Value", overall: "Overall profit", unrealised: "Unrealised profit", ret: "Total return", cagr: "CAGR" };
  const HELP = {
    value: "Every position valued at its latest price snapshot.",
    unrealised: "Value minus what you paid, using the average price you entered. Moves with every price.",
    overall: "Realised + unrealised + income: what you have today (shares at current prices, money taken out by sales, dividends and interest net of tax) minus everything you paid for buys.",
    ret: "Overall profit divided by everything you paid for buys, over the chosen period.",
    cagr: "Yearly rate of return. Money-weighted (XIRR) turns each buy and sale, on its own date, into today's value, so late purchases count only for the time they were held. Simple takes the total return and carries it to a year as if all the money had been in from day one. Time-weighted (TWR) chains each day's return, dividends and interest included, so the size and timing of your buys do not matter; it covers listed shares only.",
  };
  const PERIODS = { max: "Since first purchase", "1y": "Last 1 year", "3y": "Last 3 years", "5y": "Last 5 years" };
  const METHODS = { xirr: "Money-weighted (XIRR)", simple: "Simple, annualised", twr: "Time-weighted (TWR)" };
  const HOW = { xirr: "each buy counted from its own date", simple: "money counted as in from day one", twr: "with dividends, whatever the size of each buy" };
  const SORTED = {
    name: "company", shares: "share count", avg: "average price", price: "last price",
    value: "current value", pl: "unrealised profit", weight: "current weight", drift: "drift",
  };
  const FEW_WEIGHTS = 6;           // rows in the closed weights tile; it stands beside three headlines

  let S = null, F = null, owner = null;      // the state and the figures on screen, and whose they are
  let as = localStorage.getItem("overviewAs") === "table" ? "table" : "tiles";
  let seen = false;                // the entrance plays once
  const drawnCharts = new Set(), CHARTS = new Map();
  const EXPANDED = new Set();      // companies showing their transactions in the table
  const main = { host: $("ov-main"), open: null, mode: new Map() }, cos = { host: $("ov-cos"), open: null, mode: new Map() };

  try { const s = JSON.parse(localStorage.getItem("positionsSort")); if (s && POSITION_COLUMNS[s.key]) SORT.positions = { key: s.key, dir: s.dir === "asc" ? "asc" : "desc" }; } catch (e) { /* no saved order */ }

  const cls = (v) => (v === null || v === undefined || Math.abs(v) < .005 ? "" : v > 0 ? "gain" : "loss");
  const nb = (s) => esc(s).replace(/[−+]\$?\d[\d,.]*%?|\d{4}-\d\d-\d\d/g, '<span class="nb">$&</span>');   // a line break is allowed after a minus and inside a date
  const hist = () => (ovData && ovOwner === SERVER.active && ovData.dates && ovData.dates.length ? ovData : null);
  const reading = () => ovBusy || (!ovData && !ovError);

  /* ---------- drawing over what is there ----------
     Every tile is written as HTML and laid over the nodes already on screen, so
     a button keeps its focus, a dot slides to its new place and a scrolled box
     stays where it was. data-id names a node that may move among its siblings,
     data-keep keeps a node's own attributes, data-own leaves it alone entirely. */
  const LAST = new WeakMap();
  function patch(el, html) {
    if (LAST.get(el) === html) return;
    LAST.set(el, html);
    const t = document.createElement("template");
    t.innerHTML = html;
    const focus = document.activeElement;
    merge(el, t.content);
    if (focus !== document.activeElement && focus && focus.isConnected && panel.contains(focus)) focus.focus({ preventScroll: true });   // moving a node drops its focus
  }
  const idOf = (n) => (n.nodeType === 1 && n.dataset.id) || "";
  function merge(from, to) {
    const keyed = new Map([...from.children].filter(idOf).map(n => [idOf(n), n]));
    let at = from.firstChild;
    for (const want of [...to.childNodes]) {
      const id = idOf(want), have = id ? keyed.get(id) : at && !idOf(at) ? at : null;
      if (!have || have.nodeName !== want.nodeName) { from.insertBefore(want, at); continue; }
      if (have === at) at = at.nextSibling; else from.insertBefore(have, at);
      if (have.nodeType !== 1) { if (have.nodeValue !== want.nodeValue) have.nodeValue = want.nodeValue; continue; }
      if ("own" in want.dataset) continue;
      if (!("keep" in want.dataset)) {
        for (const a of [...have.attributes]) if (!want.hasAttribute(a.name)) have.removeAttribute(a.name);
        for (const a of want.attributes) if (have.getAttribute(a.name) !== a.value) have.setAttribute(a.name, a.value);
      }
      const value = want.nodeName === "SELECT" ? want.value : null;
      merge(have, want);
      if (value !== null && have.value !== value) have.value = value;
    }
    while (at) { const next = at.nextSibling; at.remove(); at = next; }
  }

  /* Runs `change` and lets every element that ends up elsewhere travel there. */
  function travel(els, change, o) {
    const was = new Map(els.map(e => [e, e.getBoundingClientRect()]));
    change();
    for (const [e, a] of was) {
      if (!e.isConnected || !a.width) continue;
      const b = e.getBoundingClientRect(), dx = a.left - b.left, dy = a.top - b.top;
      if (b.width && Math.abs(dx) + Math.abs(dy) > 2) MO.play(e, [{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }], { duration: 700, easing: MO.EASE.inout, ...o });
    }
  }

  /* ---------- the five figures ----------
     Overall profit, return and CAGR come from the server (returns.py), for the
     scope the Equities / With bonds switch picks. Drift stays equity-only. */
  const returnsNow = () => { const scoped = (SERVER.returns || {})[scopeKey()] || {}; return scoped[returnPeriod] || scoped.max || null; };
  function yearly(method) {
    const r = returnsNow();
    if (method !== "twr") {
      const v = r ? (method === "simple" ? r.cagr_simple_pct : r.cagr_pct) : null;
      return { v, days: r ? r.days : null, sub: v === null || v === undefined ? (r && r.note) || "needs a purchase and a price" : "", out: [] };
    }
    const d = hist(), line = d && r ? twrYearly(d, r.days === null ? r.since : null) : null;    // days is null for a window inside the history
    return { v: line ? line.pct : null, days: line ? line.days : null, out: d ? [...(d.parked || []), ...(d.left_out || [])] : [],
      sub: !d ? (reading() ? "loading price history…" : ovError ? "price history is not available right now" : "needs a purchase of a listed company")
        : !line || line.pct === null ? "under 30 days of history — too short to annualise" : "" };
  }
  function figures(state) {
    const rows = state.wealthMode ? state.rows : state.rows.filter(r => !r.parked), priced = rows.filter(r => r.priced);
    const unrealised = priced.reduce((a, r) => a + r.pl, 0), pricedBasis = priced.reduce((a, r) => a + r.basis, 0), basis = rows.reduce((a, r) => a + r.basis, 0);
    const bonds = state.rows.filter(r => r.parked && r.priced).reduce((a, r) => a + r.v, 0);
    const when = rows[0] && rows[0].as_of_kind === "close" ? "the last close" : "current market prices";
    const r = returnsNow(), profit = r ? r.profit : null, income = (r && r.income) || 0, realised = realisedCounted(), none = !SERVER.transactions.length;
    const parkedNow = new Set(SERVER.holdings.filter(h => h.parked).map(h => h.ticker));
    const left = (SERVER.returns_left_out || []).filter(t => scopeKey() === "all" || !parkedNow.has(t));
    const c = yearly(cagrMethod);
    const signed = (v) => money(v, true);
    return {
      realised, income, invested: r ? r.invested : null, skip: new Set([...left, ...(scopeKey() === "all" ? [] : parkedNow)]),
      value: { v: state.wealthMode ? state.total : state.equityTotal, f: (v) => money(v), sub: !rows.length ? "nothing held yet"
        : priced.length < rows.length ? "across " + priced.length + " of " + rows.length + " positions — the rest are unpriced"
        : !bonds ? "at " + when
        : state.wealthMode ? money(state.equityTotal) + " in equities · " + money(bonds) + " in bonds"
        : "equities only, " + money(bonds) + " in bonds left out · at " + when },
      // the cost basis is reported here because unrealised profit is measured against it
      unrealised: { v: priced.length ? unrealised : null, f: signed, tone: 1, delta: priced.length && pricedBasis ? unrealised / pricedBasis * 100 : null,
        sub: basis ? "against " + money(rows.reduce((a, x) => a + x.paid, 0)) + " invested · " + shares(rows.reduce((a, x) => a + x.s, 0)) + " shares at the prices you paid for them"
          : "needs a buy with its price" },
      overall: { v: profit, f: signed, tone: 1, sub: profit === null || none ? (r && r.note) || "nothing bought yet"
        : "realised " + signed(realised) + " · unrealised " + signed(profit - realised - income) + (income ? " · income " + signed(income) : "") +
          (left.length ? " · excludes unpriced: " + left.join(", ") : "") },
      ret: { v: r ? r.return_pct : null, f: (v) => pct(v, 2), tone: 1, sub: !r || r.return_pct === null ? (r && r.note) || "nothing bought yet"
        : "on " + money(r.invested) + " paid in" + (r.since ? " · since " + r.since : "") + (r.clamped ? " (history is shorter than the period)" : "") },
      cagr: { v: c.v, f: (v) => pct(v, 1), tone: 1, sub: c.sub || (c.days < 365 ? "annualised from " + (c.days / 30.4).toFixed(1) + " months — read as indicative" : "per year over " + (c.days / 365).toFixed(1) + " years") +
        " · " + HOW[cagrMethod] + (c.out.length ? " · excludes " + c.out.join(", ") : "") },
    };
  }
  const big = (k) => `<div class="kpi-value num"><span data-own data-fig="${k}"></span>${k === "unrealised" && F.unrealised.delta !== null
    ? `<span class="delta ${F.unrealised.delta >= 0 ? "delta-gain" : "delta-loss"}">${F.unrealised.delta >= 0 ? "▲" : "▼"} ${Math.abs(F.unrealised.delta).toFixed(1)}%</span>` : ""}</div>`;
  const sub = (k) => `<div class="kpi-sub">${nb(F[k].sub)}</div>`;
  const select = (k) => { const all = k === "ret" ? PERIODS : METHODS, now = k === "ret" ? returnPeriod : cagrMethod;
    return `<select class="period-select" data-sel="${k}" aria-label="${k === "ret" ? "Return period" : "How CAGR is calculated"}">` +
      Object.entries(all).map(([v, l]) => `<option value="${v}"${v === now ? " selected" : ""}>${l}</option>`).join("") + "</select>"; };
  /* The figures count to their new value, so they are written here and not with the rest. */
  function paintFigures(fromZero) {
    for (const el of main.host.querySelectorAll("[data-fig]")) {
      const f = F[el.dataset.fig], v = f.v === undefined ? null : f.v;
      el.className = f.tone ? cls(v) : "";
      if (fromZero && v !== null) tickTo(el, 0, f.f);
      tickTo(el, v, f.f);
    }
  }

  /* ---------- charts ----------
     A stretched svg with its ticks and marks in HTML, so text never scales. The
     pointer and the arrow keys read one day; CHARTS holds how, by data-chart. */
  const chart = (id, label, h, yTicks, inside, xTicks) => `<div class="ovp"${h ? ` style="--h:${h}px"` : ""}><div class="ovp-y">${yTicks}</div>` +
    `<div class="ovp-box" data-keep data-chart="${esc(id)}" tabindex="0" role="slider" aria-label="${esc(label)}">${inside}<i class="ovp-cur" data-own></i><i class="ovp-dot" data-own></i></div><div class="ovp-x">${xTicks}</div></div>`;
  const tick = (top, text) => `<span style="top:${top.toFixed(2)}%"><b>${text}</b></span>`;
  const daily = (i, rows) => ({ html: `<b>${ovData.dates[i]}</b>` + rows.map(([l, v]) => `<div class="ov-tr"><span>${l}</span><span class="num">${v}</span></div>`).join(""),
    text: ovData.dates[i] + ", " + rows.map(([l, v]) => l + " " + v).join(", ") });

  function valueChart(h) {
    const d = hist();
    if (!d) return `<p class="ovt-none">${reading() ? "Loading price history…" : ovError ? "Price history is not available right now." : "Nothing to chart yet — it needs a purchase of a listed company."}</p>`;
    const n = d.dates.length, all = d.value.concat(d.invested).filter(v => v !== null), step = ovNiceStep(Math.max(...all, 1));
    const hi = Math.ceil(Math.max(...all, 1) / step) * step, lo = Math.min(0, Math.floor(Math.min(...all) / step) * step);
    const x = (i) => dayAt(i, 0, n), y = (v) => 100 - (v - lo) / (hi - lo) * 100, line = (a) => MO.line(a.map((v, i) => [x(i), y(v)]));
    let ticks = "";
    for (let v = lo; v <= hi + step / 2; v += step) ticks += tick(y(v), ovCompact(v));
    CHARTS.set("value", { from: 0, to: n - 1, at: x, day: (k) => dayFrom(k, 0, n), read: (i) => ({ y: y(d.value[i]),
      ...daily(i, [["Value", money(d.value[i])], ["Paid in", money(d.invested[i])], ["Difference", money(d.value[i] - d.invested[i], true)]]) }) });
    const gap = d.value[n - 1] - d.invested[n - 1];
    return chart("value", "Portfolio value and money paid in over time", h, ticks,
      `<svg data-keep data-draw="value ${esc(SERVER.active)} ${d.dates[0]}" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="ov-area" d="${line(d.value)}L100 ${y(0)}L0 ${y(0)}Z"/><path class="ov-paid" d="${line(d.invested)}"/><path class="ov-value" d="${line(d.value)}"/></svg>`,
      monthTicks(d.dates, 0, 12).map(([i, l]) => `<span style="left:${x(i).toFixed(2)}%">${l}</span>`).join("")) +
      `<div class="ov-legend"><span><i class="ov-k-value"></i>Value <b class="num">${money(d.value[n - 1])}</b></span><span><i class="ov-k-paid"></i>Paid in <b class="num">${money(d.invested[n - 1])}</b></span>` +
      `<span class="${cls(gap)}">Difference <b class="num">${money(gap, true)}</b></span></div>`;
  }
  function valueCaption() {
    const d = hist();
    if (!d) return "Against money paid in";
    const out = [...(d.parked || []).map(t => t + " left out (a bond has no price history)"), ...(d.left_out || []).map(t => t + " left out (no price history)")];
    return "Against money paid in, since " + d.dates[0] + " · daily closes" + (out.length ? " · " + out.join(" · ") : "");
  }

  const PRICE_KEY = '<div class="w-key ov-pkey"><span><i class="k-line"></i>price</span><span><i class="k-line dash"></i>your average</span><span><i class="k-area"></i>above it</span>' +
    `<span><i class="k-area down"></i>below it</span><span>${tradeMark("buy")}buy</span><span>${tradeMark("sell")}sell</span></div>`;
  const noHistory = (r) => (r.parked ? "A bond has no price history." : !(r.s > 0) ? "Nothing bought yet." : reading() ? "Loading price history…" : ovError ? "Price history is not available right now." : "No price history from the source.");
  function priceChart(r, h) {
    const d = historyOf(r.t);
    if (!d) return `<p class="ovt-none">${noHistory(r)}</p>`;
    const p = priceSvg(d), n = d.close.length, from = firstHeld(d), slope = p.y(0) - p.y(1), lo = (p.y(0) - 96) / slope, hi = (p.y(0) - 4) / slope, step = ovNiceStep((hi - lo) * 1.3 || hi || 1);
    let ticks = "";
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) ticks += tick(p.y(v), "$" + ovCompact(v));
    const x = (i) => dayAt(i, p.start, n);
    CHARTS.set("price-" + r.t, { from, to: n - 1, at: x, day: (k) => dayFrom(k, p.start, n), read: (i) => {
      while (i > from && (d.close[i] === null || d.close[i] === undefined)) i--;
      return { y: p.y(d.close[i]), ...daily(i, [["Close", money(d.close[i])], ["Your average", money(d.avg[i])], ["Shares", shares(d.shares[i])],
        ...d.marks.filter(m => m.i === i).map(m => [m.kind === "buy" ? "Bought" : "Sold", shares(m.shares) + " at " + money(m.price)])]) };
    } });
    return `<p class="hint ovt-cap">Price against your average, since ${ovData.dates[from]} · daily closes</p>` + chart("price-" + r.t, r.name + ": price against your average", h, ticks,
      p.html + p.marks.map(m => tradeMark(m.kind, `left:${dayAt(m.x, p.start, n).toFixed(2)}%;top:${p.y(m.price).toFixed(2)}%`)).join(""),
      monthTicks(ovData.dates, from, 12).filter(([i]) => x(i) >= 0).map(([i, l]) => `<span style="left:${x(i).toFixed(2)}%">${l}</span>`).join("")) + PRICE_KEY;
  }

  let live = null;                 // the chart being read
  function readDay(box, i, px, py) {
    const c = CHARTS.get(box.dataset.chart);
    if (!c) return;
    i = Math.max(c.from, Math.min(c.to, i));
    if (live && live !== box) stopReading();
    live = box;
    const s = c.read(i), at = c.at(i), r = box.getBoundingClientRect(), line = box.querySelector(".ovp-cur"), dot = box.querySelector(".ovp-dot");
    box._day = i;
    line.style.left = dot.style.left = at + "%";
    dot.style.top = s.y + "%";
    box.dataset.on = "1";
    for (const [k, v] of [["min", c.from], ["max", c.to], ["now", i], ["text", s.text]]) box.setAttribute("aria-value" + k, v);
    MO.tip(s.html, px ?? r.left + r.width * at / 100, py ?? r.top + r.height * s.y / 100);
  }
  function stopReading() { if (!live) return; delete live.dataset.on; live = null; MO.tip(""); }

  /* ---------- rows of bars ----------
     r: {id, label, chip, a, b, join, goal, tone, text, view, strong, dim}; a bar runs from a to b. */
  function bars(rows) {
    const all = rows.flatMap(r => [r.a, r.b, r.goal ?? 0, 0]).filter(v => v !== null), lo = Math.min(...all), span = Math.max(...all) - lo || 1, x = (v) => ((v - lo) / span * 100).toFixed(2);
    return `<div class="ovb">` + rows.map(r => {
      const label = `<span class="ovb-l">${r.chip ? `<i class="ov-chip" style="--c:${r.chip}"></i>` : ""}<span>${r.label}</span></span>`;
      const bar = r.b === null ? "" : `<i class="ovb-b" data-tone="${r.tone}" style="left:${x(Math.min(r.a, r.b))}%;width:${Math.max(.4, Math.abs(x(r.b) - x(r.a)))}%"></i>`;
      const inside = label + `<span class="ovb-p"><i class="ovb-0" style="left:${x(0)}%"></i>${r.join !== undefined ? `<i class="ovb-j" style="left:${x(r.join)}%"></i>` : ""}${bar}${r.goal != null ? `<i class="ovb-g" style="left:${x(r.goal)}%"></i>` : ""}</span><span class="ovb-v num">${r.text}</span>`;
      const c = `class="ovb-r${r.strong ? " strong" : ""}${r.dim ? " dim" : ""}" data-id="${esc(r.id)}"`;
      return r.view ? `<button type="button" ${c} data-view="${esc(r.view)}" title="Open the company page">${inside}</button>` : `<div ${c}>${inside}</div>`;
    }).join("") + "</div>";
  }
  const colour = (t) => (S.rows.find(r => r.t === t) || {}).col || "var(--faint)";
  const coloured = (v, text) => `<span class="${cls(v)}">${text}</span>`;

  function profitPicture() {
    if (F.overall.v === null) return "";
    let run = 0;
    const rows = profitParts(S.rows, SERVER.transactions, F.skip, F.overall.v).map(p => {
      const a = run;
      run += p.v;
      return { id: p.kind + p.t, label: p.t ? `${esc(p.t)} <small>${p.kind}</small>` : "Other <small>interest or profit with no company</small>", chip: p.t ? colour(p.t) : "",
        a, b: run, join: run, tone: cls(p.v), text: coloured(p.v, money(p.v, true)) };
    });
    if (!rows.length) return "";
    return '<p class="hint">each bar starts where the one above it ends</p>' + bars([...rows, { id: "all", label: "Overall profit", a: 0, b: F.overall.v, tone: "ink", strong: 1, text: coloured(F.overall.v, money(F.overall.v, true)) }]);
  }
  const heldNow = () => shownRows().filter(r => r.s > 0);
  function paperPicture() {
    const rows = heldNow(), priced = rows.filter(r => r.priced).sort((a, b) => b.pl - a.pl);
    const out = rows.filter(r => !r.priced).map(r => r.t);
    return (priced.length ? bars(priced.map(r => ({ id: r.t, label: esc(r.t), chip: r.col, a: 0, b: r.pl, tone: cls(r.pl), text: cell.pl(r) }))) : "") +
      (out.length ? `<p class="hint">No price, so not counted: ${esc(out.join(", "))}.</p>` : "");
  }
  function yearlyPicture() {
    const r = returnsNow();
    if (!r || r.return_pct === null) return "";
    const line = (id, label, v, why, o) => ({ id, label: `${label} <small>${why}</small>`, a: 0, b: v ?? null, tone: cls(v), text: v === null || v === undefined ? "—" : coloured(v, pct(v, o && o.dp)), ...o });
    return bars([line("ret", "Total return", r.return_pct, "not annualised", { dp: 2, tone: "ink", strong: 1 }),
      ...Object.keys(METHODS).map(k => { const y = yearly(k); return line(k, METHODS[k], y.v, y.v === null || y.v === undefined ? y.sub : HOW[k], { dp: 1, dim: k !== cagrMethod }); })]);
  }
  function miniBars() {
    const rows = [["realised", F.realised], ["unrealised", F.overall.v - F.realised - F.income]];
    if (F.income) rows.push(["income", F.income]);
    const lo = Math.min(0, ...rows.map(r => r[1])), span = Math.max(0, ...rows.map(r => r[1])) - lo;
    if (F.overall.v === null || !span) return "";
    return '<span class="ovt-mini">' + rows.map(([l, v]) => `<span><small>${l}</small><span><i class="ovb-b" data-tone="${cls(v)}" style="left:${(Math.min(0, v) - lo) / span * 100}%;width:${Math.abs(v) / span * 100}%"></i></span></span>`).join("") + "</span>";
  }

  /* ---------- weights against targets ----------
     With bonds on, weights are shares of everything while a target is a share of
     the equities; the marker moves by the same factor so the gap stays true. */
  const goal = (r) => (r.parked || !(r.target > 0) ? null : r.target * (r.wEq ? r.w / r.wEq : 1));
  const weighed = () => shownRows().filter(r => r.priced && r.w !== null && r.v > 0).sort((a, b) => b.w - a.w);
  const farthest = () => weighed().filter(r => goal(r) !== null && r.d !== null).sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
  const drift = (r) => (goal(r) === null || r.d === null ? "" : `<span class="w-drift num" data-tone="${driftTone(r.d)}">${atTarget(r) ? "on target" : points(r.d)}</span>`);
  function track(r, max) {
    const at = (v) => Math.max(0, Math.min(100, v / max * 100)), g = goal(r), now = at(r.w), to = g === null ? now : at(g);
    return `<span class="track small" data-tone="${g === null ? "none" : driftTone(r.d)}"><i class="tk-rail"></i><i class="tk-gap" style="left:${Math.min(now, to)}%;width:${Math.abs(now - to)}%"></i>` +
      `<i class="tk-dot" data-from="${to}" style="left:${now}%"></i><i class="tk-goal" style="left:${to}%${g === null ? ";opacity:0" : ""}"></i></span>`;
  }
  const weightKey = (now) => '<div class="w-key">' + (now ? '<span><i class="k-dot"></i>weight now</span>' : "") + '<span><i class="k-goal"></i>target</span><span><i class="k-dot over"></i>over</span>' +
    `<span><i class="k-dot under"></i>under</span><span><i class="k-dot ok"></i>within ${NEAR_TARGET} pp</span></div>`;
  const NO_WEIGHTS = '<p class="ovt-none">Nothing priced yet — buy a company and fetch prices.</p>';
  function weightsMid() {
    const all = weighed();
    if (!all.length) return NO_WEIGHTS;
    const far = farthest(), many = all.length > FEW_WEIGHTS + 1, rows = !many ? all : (far.length >= FEW_WEIGHTS ? far : all).slice(0, FEW_WEIGHTS), max = trackMax(all.flatMap(r => [r.w, goal(r) || 0]));
    return (many ? `<p class="hint">${far.length >= FEW_WEIGHTS ? "the " + FEW_WEIGHTS + " furthest from target" : "the " + FEW_WEIGHTS + " largest"} of ${all.length} <button type="button" class="linklike" data-show="weights">Show all</button></p>` : "") +
      '<div class="ovt-ws">' + rows.map(r => `<button type="button" class="w-row" data-id="${esc(r.t)}" data-view="${esc(r.t)}" title="${esc(r.name)} — open the company"><span class="w-tkr"><i class="ov-chip" style="--c:${r.col}"></i>${esc(r.t)}</span>${track(r, max)}` +
      `<span class="w-num num">${r.w.toFixed(1)}%<small>${goal(r) === null ? "no target" : "target " + r.target.toFixed(1) + "%"}</small></span>${drift(r) || "<span></span>"}</button>`).join("") + "</div>" + weightKey(true);
  }
  function weightsFull() {
    const all = weighed();
    if (!all.length) return NO_WEIGHTS;
    return `<p class="hint">${S.wealthMode ? "share of total wealth, bonds included" : "share of equities"}</p>` + bars(all.map(r => ({ id: r.t, label: esc(r.t), chip: r.col, a: 0, b: r.w, goal: goal(r), tone: goal(r) === null ? "" : driftTone(r.d), view: r.t,
      text: `${r.w.toFixed(1)}% ${drift(r)}<span class="sub">${goal(r) === null ? "no target" : "target " + r.target.toFixed(1) + "%"}</span>` }))) + weightKey(false);
  }

  /* ---------- one company: the same figures in a tile, a row and the full view ---------- */
  const shownRows = () => (S.wealthMode ? S.rows : S.rows.filter(r => !r.parked));
  const cell = {
    pl: (r) => (r.pl === null ? '<span class="pending">no price</span>' : !(r.s > 0) ? '<span class="pending">not bought yet</span>'
      : `<span class="${cls(r.pl)}">${r.pl >= 0 ? "▲" : "▼"} ${r.basis ? pct(r.pl / r.basis * 100, 2) : "—"}<span class="sub num ${cls(r.pl)}">${money(r.pl, true)}</span></span>`),   // the percentage leads, the amount sits under it
    shares: (r) => shares(r.s),
    avg: (r) => (r.s > 0 ? `${money(r.c)}<span class="sub num">${money(r.paid)} paid</span>` : "—"),
    price: (r) => (r.priced ? money(r.price) : '<span class="pending">no price</span>') + stamp(r),
    trend: (r) => { const d = historyOf(r.t); return d ? `<span class="trend">${priceSvg(d).html}</span>` : '<span class="pending">—</span>'; },
    value: (r) => (r.priced ? money(r.v) : "—"),
    weight: (r) => `<span class="ov-w">${r.w !== null && r.w !== undefined ? r.w.toFixed(2) + "%" : "—"}</span><span class="sub num">${r.parked ? "no target" : r.target.toFixed(2) + "%"}</span>`,
    drift: (r) => {
      if (!r.priced || r.parked || r.d === null) return `<span class="num d-at">${r.parked ? "parked" : "—"}</span><div class="d-bar"></div>`;
      const w = Math.abs(r.d) / Math.max(...S.rows.filter(x => !x.parked).map(x => Math.abs(x.d || 0)), .01) * 48;
      return atTarget(r) ? '<span class="num d-val d-at">at target</span><div class="d-bar"></div>'
        : `<span class="num d-val">${points(r.d, 2)}</span><div class="d-bar"><i class="d-${driftTone(r.d)}" style="${r.d >= 0 ? "left" : "right"}:50%;width:${w}%"></i></div>`;
    },
  };
  /* The freshest stamp on the page is the yardstick: a source that has stopped
     updating shows up as a price lagging the others. Accrual stamps are an FX
     publication day, not a venue, so bonds are left out of it. */
  function stamp(r) {
    if (!r.priced) return '<span class="chip-unpriced">no quote</span>';
    const freshest = S.rows.filter(x => !x.parked).reduce((a, x) => (x.as_of && x.as_of > a ? x.as_of : a), "");
    if (!r.parked && freshest && r.as_of !== freshest) return `<span class="chip-stale" title="source: ${esc(r.source || "unknown")}">stale · ${esc(stampText(r))}</span>`;
    return `<span class="sub faint">${esc(r.source || "")} · ${esc(stampText(r))}${r.parked && !S.wealthMode ? " · outside equity weights" : ""}</span>`;
  }
  const who = (r) => `<div class="co"><span class="co-avatar" style="background:${r.col}">${esc(r.t.slice(0, 2))}</span><span class="co-text"><span class="t" title="${esc(r.name)}">${esc(shortName(r.name))}</span><span class="n">${esc(r.t)}</span></span></div>`;
  function view(r) {
    const profiled = (SERVER.profiles || []).includes(r.t);
    return `<button type="button" class="co-open${profiled ? " has-profile" : ""}" data-view="${esc(r.t)}" aria-label="${profiled ? "Profile" : "View"}: ${esc(r.name)}" title="${profiled ? "Company view — company profile, charts, transcripts" : "Company view — earnings-call transcripts"}">${profiled ? "Profile" : "View"}</button>`;
  }

  /* Oldest first: an average price accumulates, and reading how it got where it
     is only works forwards. Ordered by the server's `seq`, its position in the
     fold, and not by date: two trades on one date would swap their running counts. */
  function lots(r) {
    const rows = SERVER.transactions.filter(t => t.ticker === r.t && t.kind !== "income").sort((a, b) => (a.seq || 0) - (b.seq || 0));
    const line = (t, i) => {
      const split = t.kind === "split", gain = t.kind === "sell" && t.realised !== null && t.realised !== undefined;
      return `<tr${i === rows.length - 1 ? ' class="final"' : ""}><td class="date">${esc(t.date || "opening balance")}</td><td><span class="badge badge-${esc(t.kind)}">${esc(t.kind.toUpperCase())}</span></td>` +
        `<td>${split ? "×" + shares(t.ratio) : shares(t.shares)}</td><td>${split ? "—" : money(t.price)}</td>` +
        `<td>${split ? "—" : money((t.shares || 0) * (t.price || 0))}${gain ? ` <span class="realised-note${t.realised < 0 ? " loss" : ""}">${money(t.realised, true)}</span>` : ""}</td>` +
        `<td class="run">${shares(t.shares_after)}</td><td class="run">${money(t.avg_after)}</td></tr>`;
    };
    return `<div class="lots-head"><b>${esc(r.t)}</b> · ${rows.length}${rows.length === 1 ? " transaction" : " transactions"} ${rows.length ? '<span class="hint">oldest first · the last two columns are the position after each one</span>' : ""}` +
      `<button type="button" class="btn-tiny lots-edit" data-edit="${esc(r.t)}">Rename or remove…</button></div>` +
      (rows.length ? `<div class="table-scroll"><table class="lots-table"><thead><tr><th>Date</th><th>Type</th><th>Shares</th><th>Price</th><th>Amount</th><th>Shares held</th><th>Average price</th></tr></thead><tbody>${rows.map(line).join("")}</tbody></table></div>` : "");
  }
  const facts = (r) => '<dl class="ov-facts">' + [["pl", "Unrealised profit"], ["shares", "Shares"], ["avg", "Avg price"], ["price", "Price"], ["value", "Current value"], ["weight", "Weight · target"], ["drift", "Drift"]]
    .map(([k, l]) => `<div><dt>${l}</dt><dd class="num">${cell[k](r)}</dd></div>`).join("") + "</dl>";

  /* ---------- the tiles ----------
     Each has three sizes: small in the strip, mid at rest, full when open. */
  const formula = () => { const r = returnsNow(); return !r || r.return_pct === null ? "" : `<p class="ovt-sum num"><span>${money(r.profit, true)}<small>overall profit</small></span><b>÷</b><span>${money(r.invested)}<small>paid for buys</small></span><b>=</b><span class="${cls(r.return_pct)}">${pct(r.return_pct, 2)}<small>total return</small></span></p>`; };
  const figureTile = (k, mid, full) => ({ k, label: LABEL[k], help: k, small: () => big(k), mid: () => big(k) + sub(k) + mid(), full: () => big(k) + sub(k) + full() });
  const picked = (t) => ({ ...t, mid: () => select(t.k) + t.mid(), full: () => select(t.k) + t.full() });
  const nothing = () => "";
  const TILES = [
    figureTile("value", () => `<p class="hint ovt-cap">${nb(valueCaption())}</p><div class="ovt-chart">${valueChart(0)}</div>`, () => `<p class="hint ovt-cap">${nb(valueCaption())}</p><div class="ovt-chart">${valueChart(320)}</div>`),
    { k: "overall", label: LABEL.overall, help: "overall", small: () => big("overall"), mid: () => big("overall") + miniBars() + sub("overall"), full: () => big("overall") + sub("overall") + profitPicture() },
    figureTile("unrealised", nothing, paperPicture),
    picked(figureTile("ret", nothing, formula)),
    picked(figureTile("cagr", nothing, yearlyPicture)),
    { k: "weights", title: "Weights against targets", label: "Furthest from target", mid: weightsMid, full: weightsFull,
      small: () => { const r = farthest()[0]; return `<div class="kpi-value num">${r ? `<span class="w-drift" data-tone="${driftTone(r.d)}">${esc(r.t)} ${points(r.d)}</span>` : "—"}</div>`; } },
    { k: "news", title: "Important for your companies", label: "Important news" },      // its body is #ov-news, drawn by news.js
  ];
  const companyTile = (r) => ({ k: r.t, r, small: () => `<div class="ovt-cv num">${cell.pl(r)}</div>`,
    mid: () => { const d = historyOf(r.t); return `<div class="ovt-cv num">${cell.pl(r)}</div>${d ? `<span class="trend">${priceSvg(d).html}</span>` : `<span class="trend ovt-none">${noHistory(r)}</span>`}` +
      `<dl class="ovt-dl"><div><dt>Price</dt><dd class="num">${cell.price(r)}</dd></div><div><dt>Current value</dt><dd class="num">${cell.value(r)}</dd></div>` +
      `<div><dt>Weight · target</dt><dd class="num">${r.w === null ? "—" : r.w.toFixed(1) + "%"} · ${r.parked || !(r.target > 0) ? "none" : r.target.toFixed(1) + "%"} ${drift(r)}</dd></div></dl>`; },
    full: () => `<div class="ovt-acts">${view(r)}</div>${facts(r)}${priceChart(r, 260)}<div class="ovt-lots">${lots(r)}</div>` });

  function drawTiles(b, tiles) {
    const old = new Map([...b.host.children].map(e => [e.dataset.k, e])), open = tiles.some(t => t.k === b.open) ? b.open : null;
    const changed = [];
    b.host.toggleAttribute("data-open", open !== null);
    let at = b.host.firstElementChild;
    for (const t of tiles) {
      let e = old.get(t.k);
      old.delete(t.k);
      if (!e) {
        e = MO.el(`<article class="ovt" data-k="${esc(t.k)}"><i class="ovt-bg"></i><div class="ovt-c"><div class="ovt-h"><button type="button" class="ovt-go"><span></span><i aria-hidden="true"></i></button>` +
          (t.help ? `<button type="button" class="help ov-help" data-help="${t.help}" aria-label="${esc(LABEL[t.help] + ": " + HELP[t.help])}">?</button>` : "") + '</div><div class="ovt-b"></div></div></article>');
        if (t.k === "news") e.querySelector(".ovt-b").append(MO.el('<div class="kpi-value num ovt-count"></div>'), $("ov-news"));
      }
      if (e === at) at = at.nextElementSibling; else b.host.insertBefore(e, at);
      const m = open === t.k ? "full" : open !== null ? "small" : "mid", go = e.querySelector(".ovt-go");
      if (e.dataset.m !== m) { e.dataset.m = m; changed.push(e); }
      if (t.r) e.style.setProperty("--w", Math.max(.5, t.r.w || 0).toFixed(2));
      patch(go.firstChild, t.r ? who(t.r) : esc(m === "small" ? t.label : t.title || t.label));
      go.setAttribute("aria-expanded", String(m === "full"));
      go.title = m === "full" ? "Close" : "Open";
      go.lastChild.textContent = m === "full" ? "✕" : "⤢";
      if (t[m]) patch(e.querySelector(".ovt-b"), t[m]());
    }
    old.forEach(e => e.remove());
    return changed;
  }

  /* Opens tile `k` of a group, or puts them all back. Frames stretch and contents
     only fade, so text is never squashed; what stands below slides after them. */
  function openTile(b, k) {
    const was = new Map([...b.host.children].map(e => [e, e.getBoundingClientRect()])), below = [], target = k || b.open;
    for (let e = b.host.nextElementSibling; e; e = e.nextElementSibling) if (!e.hidden) below.push([e, e.getBoundingClientRect().top]);
    stopReading();
    b.open = k;
    const changed = b === main ? drawTiles(main, TILES) : drawTiles(cos, sortedRows().map(companyTile));
    spread();
    paintFigures();
    // with many companies the opened tile lands under a strip of the others: bring it into view
    const el = [...b.host.children].find(e => e.dataset.k === target), bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bar")) || 52;
    const top = el ? el.getBoundingClientRect().top : bar + 12;
    if (top < bar || top > innerHeight - 200) window.scrollBy({ top: top - bar - 12, behavior: "instant" });
    const o = { duration: 700, easing: MO.EASE.inout };
    for (const [e, a] of was) {
      const c = e.getBoundingClientRect(), dx = a.left - c.left, dy = a.top - c.top;
      if (Math.abs(dx) + Math.abs(dy) + Math.abs(a.width - c.width) + Math.abs(a.height - c.height) < 3) continue;
      MO.play(e.querySelector(".ovt-bg"), [{ transformOrigin: "0 0", transform: `translate(${dx}px,${dy}px) scale(${a.width / c.width},${a.height / c.height})` }, { transformOrigin: "0 0", transform: "none" }], o);
      MO.play(e.querySelector(".ovt-h"), [{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }], o);
      if (changed.includes(e)) MO.play(e.querySelector(".ovt-b"), [{ opacity: 0 }, { opacity: 0, offset: .5 }, { opacity: 1 }], { duration: 850, easing: "linear" });
    }
    for (const [e, y] of below) MO.play(e, [{ transform: `translateY(${y - e.getBoundingClientRect().top}px)` }, { transform: "none" }], o);
    if (k && el) MO.enter(el.querySelectorAll(".ovb-b"), { frames: [{ opacity: 0 }, { opacity: 1 }], delay: 350, gap: 50 });
  }

  /* A tile starts at a width its figures fit in, and every percent of weight adds
     to it. On one row the browser shares out all the room by weight; on several,
     one percent is worth the same number of pixels on each. */
  function spread() {
    const W = cos.host.clientWidth, n = cos.host.children.length, least = 190, gap = 12;
    if (!W || !n) return;
    const rows = Math.ceil(n * (least + gap) / (W + gap));
    cos.host.toggleAttribute("data-many", rows > 1);
    $("ov-width-hint").textContent = rows === 1 && n > 1 && cos.open === null ? " · a tile is as wide as the company's weight" : "";     // several rows are each stretched to the edge, so there it is only roughly true
    cos.host.style.setProperty("--k", (rows > 1 ? (rows * (W + gap) - n * (least + gap)) / 100 * .8 : 0).toFixed(2) + "px");
  }

  /* ---------- the companies, as tiles or as the table ---------- */
  const sortedRows = () => sortRows("positions", shownRows(), POSITION_COLUMNS);
  const sortWords = () => { const s = SORT.positions; return "sorted by " + SORTED[s.key] + (s.key === "name" ? (s.dir === "asc" ? " — A first" : " — Z first") : s.dir === "asc" ? " — smallest first" : " — largest first"); };
  function drawTable() {
    const row = (r) => `<tr id="row-${esc(r.t)}" data-id="${esc(r.t)}"><td class="rail"></td><td class="holding" data-name="${esc(r.t)}"><button type="button" class="co-toggle" data-toggle="${esc(r.t)}" aria-expanded="${EXPANDED.has(r.t)}"><i class="chev">\u203a</i>${who(r)}</button>${view(r)}</td>` +
      [["pl", "Unrealised profit"], ["shares", "Shares"], ["avg", "Avg price"], ["price", "Price"], ["trend", "Against your average"], ["value", "Current value"], ["weight", "Weight · target"], ["drift", "Drift"]]
        .map(([k, l]) => `<td class="${k === "trend" ? "trend-cell" : k === "drift" ? "drift-cell" : "num"}${k === "pl" ? " pl" : ""}" data-label="${l}">${cell[k](r)}</td>`).join("") + "</tr>" +
      (EXPANDED.has(r.t) ? `<tr class="lots" data-id="lots ${esc(r.t)}"><td colspan="10"><div class="ov-grow"><div class="lots-inner">${priceChart(r, 220)}${lots(r)}</div></div></td></tr>` : "");
    patch($("positions-tbody"), sortedRows().map(row).join(""));
    paintSortHeaders("positions");
    $("positions-hint").textContent = SORT.positions ? sortWords()
      : S.wealthMode ? "weights are % of total wealth — drift still measures equities vs their targets" : "sorted by absolute drift — the largest gap from target weight first";
    fitTrend();
  }
  /* The little price chart is the first thing to go when the table is wider than
     its card: every other column is a figure you would have to scroll to. */
  function fitTrend() {
    const table = $("positions-tbody").parentElement, box = table.parentElement;
    table.classList.remove("no-trend");
    if (box.clientWidth) table.classList.toggle("no-trend", box.scrollWidth > box.clientWidth + 1);
  }
  const folding = new Set();
  async function toggleRow(t) {
    if (folding.has(t)) return;
    const row = () => [...$("positions-tbody").children].find(e => e.dataset.id === "lots " + t);
    if (EXPANDED.has(t)) {
      const g = row() && row().querySelector(".ov-grow");
      folding.add(t);
      if (g) await MO.play(g, [{ height: g.offsetHeight + "px", opacity: 1 }, { height: "0px", opacity: 0 }], { duration: 420, easing: MO.EASE.inout, fill: "both" });
      folding.delete(t);
      EXPANDED.delete(t);
      return draw();
    }
    EXPANDED.add(t);
    draw();
    const low = row();
    if (!low) return;
    const g = low.querySelector(".ov-grow"), small = low.previousElementSibling.querySelector(".trend svg"), large = low.querySelector(".ovp .viz-pva");
    const a = small && small.getBoundingClientRect(), b = large && large.getBoundingClientRect();
    MO.play(g, [{ height: "0px" }, { height: g.offsetHeight + "px" }], { duration: 600, easing: MO.EASE.inout });
    if (a && a.width && b.width) {       // the small picture in the row grows into the big one: same data, same drawing
      g.style.overflow = "visible";
      MO.play(low.querySelector(".lots-inner"), [{ backgroundColor: "transparent" }, {}], { duration: 600 });
      MO.play(large, [{ transformOrigin: "0 0", transform: `translate(${a.left - b.left}px,${a.top - b.top}px) scale(${a.width / b.width},${a.height / b.height})` }, { transformOrigin: "0 0", transform: "none" }], { duration: 750, easing: MO.EASE.inout }).then(() => { g.style.overflow = ""; });
      MO.enter(low.querySelectorAll(".ovt-cap,.ovp-y,.ovp-x,.ovp .viz-mark,.ov-pkey"), { frames: [{ opacity: 0 }, { opacity: 1 }], delay: 600, gap: 30, duration: 300 });
    }
    MO.enter(low.querySelectorAll(".lots-head,.lots-table tr"), { delay: 260, gap: 45, y: 8, duration: 420 });
  }

  let order = "";                  // the companies as they stand now, to see when they change places
  function drawCompanies() {
    const rows = sortedRows(), table = as === "table", next = as + rows.map(r => r.t).join();
    cos.host.hidden = table || !rows.length;
    $("ov-table").hidden = !table || !rows.length;
    $("ov-bar").hidden = !rows.length;
    $("ov-order").hidden = table;
    $("ov-order-by").value = SORT.positions ? SORT.positions.key : "";
    for (const b of $("ov-as").children) b.setAttribute("aria-pressed", String(b.dataset.as === as));
    $("ov-hold-hint").textContent = table ? "" : SORT.positions ? sortWords() : "largest gap from target weight first";
    $("ov-width-hint").textContent = "";
    const put = table ? drawTable : () => { drawTiles(cos, rows.map(companyTile)); spread(); };
    const els = [...(table ? $("positions-tbody") : cos.host).children];
    if (order && order !== next && order.startsWith(as) && els.length) travel(els, put); else put();
    order = next;
  }
  /* Tiles to table and back: each company's badge and name travel across. */
  function showAs(next) {
    if (next === as) return;
    const from = [...(as === "table" ? $("ov-table") : cos.host).querySelectorAll(".co")], name = (e) => e.querySelector(".n").textContent;
    const was = new Map(from.map(e => [name(e), e.getBoundingClientRect()]));
    stopReading();
    as = next;
    localStorage.setItem("overviewAs", as);
    draw();
    const box = as === "table" ? $("ov-table") : cos.host;
    MO.play(box, [{ opacity: 0 }, { opacity: 1 }], { duration: 500 });
    for (const e of box.querySelectorAll(".co")) {
      const a = was.get(name(e)), b = e.getBoundingClientRect();
      if (a && b.width) MO.play(e, [{ transform: `translate(${a.left - b.left}px,${a.top - b.top}px)` }, { transform: "none" }], { duration: 700, easing: MO.EASE.inout });
    }
  }

  /* ---------- the whole tab ---------- */
  function draw(state) {
    if (state) S = state;
    if (!S || !SERVER || panel.hidden) return;          // drawn when the tab opens
    if (owner !== SERVER.active) { owner = SERVER.active; main.open = cos.open = null; EXPANDED.clear(); order = ""; }
    F = figures(S);
    const none = !shownRows().length;
    $("ov-start").hidden = !none;
    $("ov-start-title").textContent = SERVER.transactions.length ? "Nothing held right now" : "Start with your first buy";
    drawTiles(main, TILES);
    drawCompanies();
    $("ov-note").firstChild.textContent = none ? "Stored in " : "Open a " + (as === "table" ? "row" : "tile") + " to see its transactions, rename it or remove it. Stored in ";
    $("data-file").textContent = SERVER.data_file;
    newsCount();
    // Loading an address of another tab draws this one first; the entrance waits until it is really seen.
    const now = !seen && (!location.hash || location.hash === "#/overview");
    paintFigures(now);
    for (const svg of panel.querySelectorAll("svg[data-draw]")) {
      if (drawnCharts.has(svg.dataset.draw)) continue;
      drawnCharts.add(svg.dataset.draw);
      MO.play(svg, [{ clipPath: "inset(-5% 100% -5% 0)" }, { clipPath: "inset(-5% 0 -5% 0)" }], { duration: 1000, easing: MO.EASE.inout });
    }
    if (now) { seen = true; entrance(); }
  }
  function entrance() {
    MO.enter(main.host.children, { gap: 55, y: 12 });
    MO.enter(as === "table" ? $("positions-tbody").children : cos.host.children, { gap: 45, y: 12, delay: 200 });
    main.host.querySelectorAll(".track").forEach((t, i) => {       // each dot starts on its target and slides to where the company is
      const dot = t.querySelector(".tk-dot"), gap = t.querySelector(".tk-gap"), o = { duration: 750, easing: MO.EASE.inout, delay: 400 + i * 60 };
      MO.play(dot, [{ left: dot.dataset.from + "%" }, { left: dot.style.left }], o);
      MO.play(gap, [{ left: dot.dataset.from + "%", width: "0%" }, { left: gap.style.left, width: gap.style.width }], o);
    });
  }
  /* news.js writes "8 important, 4 skipped" into its card; the small tile shows the first number. */
  function newsCount() {
    const el = main.host.querySelector(".ovt-count"), hint = $("ov-news").querySelector(".hint"), m = hint && /^\s*(\d+)/.exec(hint.textContent);
    if (el) el.textContent = m ? m[1] : "—";
  }

  drawOverview = draw;
  /* After a buy or a sell: go to the company and light it up. */
  jumpToRow = (ticker) => {
    showTab("overview");
    const el = as === "table" ? $("row-" + ticker) : [...cos.host.children].find(e => e.dataset.k === ticker);
    if (!el) return;
    el.scrollIntoView({ behavior: MO.still() ? "auto" : "smooth", block: "center" });
    el.classList.add("row-flash");
    setTimeout(() => el.classList.remove("row-flash"), MO.still() ? 150 : 900);
  };

  /* ---------- what a click, a key and the pointer do ---------- */
  const near = (e, sel) => (e.target.closest ? e.target.closest(sel) : null);
  panel.addEventListener("click", (e) => {
    if ($("ov-news").contains(e.target)) return;       // news.js answers for its own card
    let b;
    if ((b = near(e, ".ovt-go"))) {
      const t = b.closest(".ovt"), g = t.parentElement === main.host ? main : cos;
      openTile(g, g.open === t.dataset.k ? null : t.dataset.k);
      b.focus({ preventScroll: true });
    } else if ((b = near(e, "[data-show]"))) {
      const k = b.dataset.show;
      openTile(main, k);
      main.host.querySelector(`[data-k="${k}"] .ovt-go`).focus({ preventScroll: true });
    } else if ((b = near(e, "[data-view]"))) openCompany(b.dataset.view);
    else if ((b = near(e, "[data-edit]"))) companyDialog(POSITIONS.find(p => p.t === b.dataset.edit));
    else if ((b = near(e, "[data-toggle]"))) toggleRow(b.dataset.toggle);
    else if ((b = near(e, "[data-help]"))) help(b);
    else if ((b = near(e, "[data-as]"))) showAs(b.dataset.as);
  });
  panel.addEventListener("change", (e) => {
    const k = e.target.dataset.sel;
    if (k === "ret") { returnPeriod = e.target.value; localStorage.setItem("returnPeriod", returnPeriod); draw(); }
    else if (k === "cagr") { cagrMethod = e.target.value; localStorage.setItem("cagrMethod", cagrMethod); draw(); }
    else if (e.target.id === "ov-order-by") {
      const key = e.target.value;
      if (key) SORT.positions = { key, dir: POSITION_COLUMNS[key].text ? "asc" : "desc" }; else delete SORT.positions;
      orderChanged();
    }
  });
  function orderChanged() {
    if (SORT.positions) localStorage.setItem("positionsSort", JSON.stringify(SORT.positions)); else localStorage.removeItem("positionsSort");
    draw();
  }
  wireSorting("positions", POSITION_COLUMNS, orderChanged);
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      const g = main.open !== null && main.host.contains(e.target) ? main : cos.open !== null && cos.host.contains(e.target) ? cos : null;
      if (!g) return;
      const k = g.open;
      openTile(g, null);
      const t = [...g.host.children].find(x => x.dataset.k === k);
      if (t) t.querySelector(".ovt-go").focus({ preventScroll: true });
      return;
    }
    const box = near(e, ".ovp-box"), by = { ArrowLeft: -1, ArrowRight: 1, PageUp: -20, PageDown: 20 }[e.key], c = box && CHARTS.get(box.dataset.chart);
    if (!c || !by) return;
    e.preventDefault();
    readDay(box, (box._day ?? c.to) + by);
  });
  const help = (b) => { const r = b.getBoundingClientRect(); MO.tip(esc(HELP[b.dataset.help]), r.left, r.top); };
  panel.addEventListener("pointermove", (e) => {
    const box = near(e, ".ovp-box"), c = box && CHARTS.get(box.dataset.chart);
    if (!c) return stopReading();
    const r = box.getBoundingClientRect();
    readDay(box, c.day((e.clientX - r.left) / r.width * 100), e.clientX, e.clientY);
  });
  panel.addEventListener("pointerleave", stopReading);
  panel.addEventListener("focusout", stopReading);
  for (const [on, show] of [["pointerover", 1], ["focusin", 1], ["pointerout", 0], ["focusout", 0]])
    panel.addEventListener(on, (e) => { const b = near(e, "[data-help]"); if (b) { if (show) help(b); else MO.tip(""); } });
  $("ov-first-buy").addEventListener("click", () => openBuy());
  $("ov-first-import").addEventListener("click", () => $("btn-import-xtb").click());

  window.addEventListener("tabshown", (e) => { stopReading(); MO.tip(""); if (e.detail === "overview" && SERVER) draw(computed()); });
  new ResizeObserver(() => { if (!panel.hidden) { spread(); fitTrend(); } }).observe(panel);
  new MutationObserver(newsCount).observe($("ov-news"), { childList: true, subtree: true, characterData: true });
})();

if (typeof module !== "undefined") module.exports = { twrYearly, profitParts, monthTicks };
