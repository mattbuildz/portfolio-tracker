"use strict";

/* Holdings tab, two cards. The first is one set of shapes, a shape per company,
   that turns between a map (area = money), a ranking (bars on one scale) and
   price charts (price against your average). The second draws the profit of each
   company in dollars at every close. Both can go back to a past day.
   The daily prices come from /api/history through overview.js. app.js calls
   renderHoldings(state) after every render, which includes the history landing.
   Nothing is typed here, so a redraw only has to keep the day, the chosen
   company, the focus and an open window: shapes are kept by ticker, not rebuilt. */

let mapForm = "map", mapSize = "value", mapColour = "profit";      // or bars, prices; profit; drift. Remembered in the browser
let holdingsState = null;
const MAP_PROFIT = 35, MAP_DRIFT = 9;      // where the two colour scales reach full strength, % and pp

let drawHoldings = () => {};              // set below, where there is a page
function renderHoldings(state) {
  if (state) holdingsState = state;
  if (holdingsState && !$("panel-holdings").hidden) drawHoldings();      // drawn when the tab opens
}

/* ---------- arithmetic ---------- */

/* What the shapes are sized by. By profit, the best earner is the largest and the
   largest loss the smallest. Area can only be positive, so it counts how far a
   company is above the worst one, plus a floor that leaves the worst room for its figures. */
function mapSizes(rows, by) {
  if (by !== "profit") return rows.map(r => r.v);
  const pl = rows.map(r => r.pl || 0), low = Math.min(...pl), span = Math.max(...pl) - low;
  return span > 0 ? pl.map(v => v - low + span * .2) : rows.map(r => r.v);
}
const mapRows = (state) => state.rows.filter(r => r.priced && r.v > 0 && (state.wealthMode || !r.parked)).sort((a, b) => b.v - a.v);
const plPct = (r) => (r.basis ? r.pl / r.basis * 100 : null);

/* One company at the close of day `i`. `h` is its entry in /api/history, where
   positions.py has already replayed the ledger: the shares and the average price
   of every day, both in today's shares, so a split needs nothing here. */
function closeOf(h, i) {
  const s = h.shares[i], price = h.close[i] ?? null, c = h.avg[i] ?? null;
  if (!(s > 0) || price === null || c === null) return { on: false, price, s: 0, v: 0, paid: 0, pl: 0, p: null, w: null, d: null };
  return { on: true, price, s, c, v: s * price, paid: s * c, pl: s * (price - c), p: c ? (price / c - 1) * 100 : null, w: null, d: null };
}
/* Every company on day `i`, or now at the fetched prices when `i` is null.
   `daily(ticker)` gives the history entry; without one a past day is unknown. */
function bookOn(rows, daily, i) {
  const book = new Map();
  if (i === null) {
    for (const r of rows) book.set(r.t, { on: true, price: r.price, s: r.s, c: r.c, v: r.v, paid: r.paid, pl: r.pl, p: plPct(r), w: r.w, d: r.d });
    return book;
  }
  let total = 0;
  for (const r of rows) {
    const h = daily(r.t), s = h ? closeOf(h, i) : { on: false, unknown: true, price: null, s: 0, v: 0, paid: 0, pl: 0, p: null, w: null, d: null };
    book.set(r.t, s);
    if (!r.parked) total += s.v;
  }
  for (const r of rows) {
    const s = book.get(r.t);
    if (s.on && total && !r.parked) { s.w = s.v / total * 100; s.d = s.w - r.target; }
  }
  return book;
}
/* The unrealised profit of each company at every close, and of all of them
   together; null on the days nothing was held. */
function profitByDay(daily, tickers, n) {
  const each = {}, all = new Array(n).fill(null);
  for (const t of tickers) {
    each[t] = Array.from({ length: n }, (_, i) => { const s = closeOf(daily(t), i); return s.on ? s.pl : null; });
    each[t].forEach((v, i) => { if (v !== null) all[i] = (all[i] || 0) + v; });
  }
  return { each, all };
}
/* Label heights that keep their order and stay `gap` apart between `top` and `low`. */
function spread(wanted, gap, top, low) {
  const order = wanted.map((_, k) => k).sort((a, b) => wanted[a] - wanted[b]), y = wanted.slice();
  order.forEach((k, j) => { y[k] = Math.max(y[k], j ? y[order[j - 1]] + gap : top); });
  for (let j = order.length - 1, limit = low; j >= 0; j--, limit -= gap) y[order[j]] = Math.min(y[order[j]], limit);
  return y;
}

/* ---------- where the shapes go ---------- */

/* The box of every shape in each form; `sizes` decide the order, largest first.
   In all three a later shape is below or to the right of an earlier one, which is
   what lets the forms turn into each other without crossing (formAt). */
function formBoxes(form, sizes, W) {
  const n = sizes.length, narrow = W < 560, order = sizes.map((_, k) => k).sort((a, b) => sizes[b] - sizes[a]), box = [], rank = [];
  order.forEach((k, r) => { rank[k] = r; });
  if (form === "map") {
    const lay = typeof squarify === "function" ? squarify : require("./visuals.js").squarify;
    const H = narrow ? 460 : 520, live = order.filter(k => sizes[k] > 0);
    lay(live.map(k => sizes[k]), W, H).forEach((b, j) => { box[live[j]] = b; });
    for (const k of order) box[k] = box[k] || { x: W, y: H, w: 0, h: 0 };
    return { H, box, rank };
  }
  if (form === "bars") {
    const row = n > 5 ? (narrow ? 58 : 46) : narrow ? 74 : 104;
    for (const k of order) box[k] = { x: 0, y: rank[k] * row, w: W, h: row };
    return { H: n * row, box, rank };
  }
  const cols = W > 820 ? 3 : W > 520 ? 2 : 1, w = (W - (cols - 1) * 12) / cols, h = n > 6 ? 190 : 254;
  for (const k of order) box[k] = { x: (rank[k] % cols) * (w + 12), y: Math.floor(rank[k] / cols) * (h + 12), w, h };
  return { H: Math.ceil(n / cols) * (h + 12) - 12, box, rank };
}

/* How far a change of form has come at `k` (0 to 1): sideways, down the page, and
   down the page into the rows first. The two directions take turns, because two
   shapes that are apart in one of them cannot meet while only the other moves.
   Between the map and the price cards everything passes through the rows. */
const easeBoth = (t) => (t < .5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
const partOf = (k, a, b) => easeBoth(Math.max(0, Math.min(1, (k - a) / (b - a))));
function formAt(from, to, k) {
  if (from === to) { const e = 1 - (1 - k) ** 3; return { x: e, rows: null, y: e }; }
  if (to === "bars") return { x: partOf(k, .5, 1), rows: null, y: partOf(k, 0, .5) };
  if (from === "bars") return { x: partOf(k, 0, .5), rows: null, y: partOf(k, .5, 1) };
  return { x: partOf(k, 1 / 3, 2 / 3), rows: partOf(k, 0, 1 / 3), y: partOf(k, 2 / 3, 1) };
}
const blend = (a, b, k) => a.map((v, i) => (k === 1 ? b[i] : v + (b[i] - v) * k));
const blendVia = (a, rows, b, at) => (at.rows === null ? blend(a, b, at.y) : at.y > 0 ? blend(rows, b, at.y) : blend(a, rows, at.rows));

if (typeof module !== "undefined") module.exports = { mapSizes, closeOf, bookOn, profitByDay, spread, formBoxes, formAt, blend, blendVia };

/* ---------- screen ---------- */
if (typeof document !== "undefined") {
  const HO = M.scope(), list = (a) => (a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);
  const longDay = (iso) => HO.day(iso, { year: "numeric" });
  const plain = (n) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 4 });
  const weight = (w) => (w === null || w === undefined ? "—" : w.toFixed(1) + "%");

  /* The daily prices, only when they belong to the portfolio on screen. */
  const daily = () => (typeof ovData !== "undefined" && ovData && ovOwner === SERVER.active && ovData.holdings && ovData.dates && ovData.dates.length ? ovData : null);
  const dailyLoading = () => typeof ovBusy !== "undefined" && ovBusy;
  const dailyText = () => (dailyLoading() ? "Loading price history…" : "Price history is not available right now.");
  const pictureKey = (t) => (historyOf(t) ? ovVersion + "|" + SERVER.active + "|" + t : "");

  /* ---------- one chart: the price against your average ---------- */
  const pictures = new Map();
  function pictureOf(t) {
    const key = pictureKey(t);
    if (!key) return null;
    let p = pictures.get(t);
    if (!p || p.key !== key) { const h = historyOf(t); pictures.set(t, p = { key, h, from: firstHeld(h), ...priceSvg(h) }); }
    return p;
  }
  function plotHtml(t) {
    const p = pictureOf(t);
    if (!p) return "";
    const n = p.h.close.length;
    return `<span class="ho-plot" data-p="${esc(t)}" data-many="${p.marks.length > 14}">${p.html}` + p.marks.map(m =>
      tradeMark(m.kind, `left:${dayAt(m.x, p.start, n).toFixed(2)}%;top:${p.y(m.price).toFixed(2)}%`)).join("") + '<i class="ho-cur"></i><i class="ho-dot"></i></span>';
  }
  /* Fill `slot` with the chart of `t`, only when it changed. True the first time a chart appears in it. */
  function putPlot(slot, t, none) {
    const key = pictureKey(t) || "none|" + t + none;
    if (slot.dataset.key === key) return false;
    const first = !slot.querySelector(".ho-plot") && Boolean(pictureKey(t));
    slot.dataset.key = key;
    slot.innerHTML = plotHtml(t) || (none ? '<span class="ho-none">' + esc(none) + "</span>" : "");
    return first;
  }
  /* Move the cursor of every chart under `box` to day `i`. */
  function cursors(box, i) {
    for (const el of box.querySelectorAll(".ho-plot")) {
      const p = pictureOf(el.dataset.p), price = p && i !== null ? p.h.close[i] : null, on = Boolean(p) && i !== null && i >= p.from && price !== null && price !== undefined;
      el.dataset.on = String(on);
      if (!on) continue;
      const left = dayAt(i, p.start, p.h.close.length).toFixed(2) + "%";
      el.querySelector(".ho-cur").style.left = left;
      Object.assign(el.querySelector(".ho-dot").style, { left, top: p.y(price).toFixed(2) + "%" });
    }
  }

  /* ---------- the day shown ----------
     Pinned by a slider, or held for a moment by the pointer; null is now. The pin
     is a date, so it survives a fetch that adds a day. */
  function dayState(paint) {
    const d = { pin: null, hov: null,
      at() {
        const h = daily();
        if (!h) return null;
        if (d.hov !== null && d.hov < h.dates.length) return d.hov;
        if (d.pin === null) return null;
        let i = h.dates.length - 1;
        while (i > 0 && h.dates[i] > d.pin) i--;
        return i;
      },
      hover(i) { if (i !== d.hov) { d.hov = i; paint(); } },
      set(i) { const h = daily(); d.pin = !h || i === null || i >= h.dates.length ? null : h.dates[Math.max(0, i)]; d.hov = null; paint(); } };
    return d;
  }
  /* The slider under a picture. Its last step, after the last close, is now. */
  function dayBar(box, label, day, onMove) {
    box.innerHTML = '<label><span>Day</span><input type="range" min="0" step="1"></label><output class="num"></output><button type="button" class="btn">Back to now</button>';
    const range = box.querySelector("input"), out = box.querySelector("output"), back = box.querySelector("button");
    range.setAttribute("aria-label", label);
    range.addEventListener("input", () => { if (onMove) onMove(); day.set(+range.value); });
    back.addEventListener("click", () => { if (onMove) onMove(); day.set(null); range.focus(); });
    return () => {
      const h = daily(), i = day.at();
      box.hidden = !h;
      if (!h) return;
      const n = h.dates.length, at = i ?? n, text = i === null ? "Now" : longDay(h.dates[i]);
      range.max = n;
      range.value = at;
      range.style.setProperty("--k", at / n * 100 + "%");
      range.setAttribute("aria-valuetext", text);
      out.textContent = text;
      back.disabled = i === null;
    };
  }
  /* Pointing at a chart under `box` asks for its day; leaving gives it back. */
  function pointDays(box, day, when) {
    box.addEventListener("pointermove", (e) => {
      const el = e.target.closest(".ho-plot"), p = el && pictureOf(el.dataset.p);
      if (!p || (when && !when())) return day.hover(null);
      const b = el.getBoundingClientRect();
      day.hover(Math.max(p.from, dayFrom((e.clientX - b.left) / b.width * 100, p.start, p.h.close.length)));
    });
    box.addEventListener("pointerleave", () => day.hover(null));
  }

  /* ---------- figures of one company ---------- */
  function priceFrom(r) {
    if (!r.as_of) return "";
    const newest = holdingsState.rows.reduce((a, x) => (!x.parked && x.as_of && x.as_of > a ? x.as_of : a), "");
    return (r.source ? r.source + ", " : "") + stampText(r) + (!r.parked && r.as_of !== newest ? " (stale)" : "");
  }
  function factsHtml(r, s, i) {
    const line = (k, v, cls) => "<div><dt>" + k + '</dt><dd class="num ' + (cls || "") + '">' + v + "</dd></div>", past = i !== null;
    if (!s.on) return "<dl>" + line(longDay(daily().dates[i]), s.unknown ? "no price history" : "not held") + (s.price === null ? "" : line("Price that day", money(s.price))) + "</dl>";
    return "<dl>" + line(past ? "Value that day" : "Current value", money(s.v)) + line("Paid", money(s.paid)) +
      line("Profit", money(s.pl, true) + "<small>" + pct(s.p, 1) + "</small>", s.pl >= 0 ? "gain" : "loss") +
      line("Shares", shares(s.s)) + line("Average price", money(s.c)) +
      line(past ? "Price that day" : "Price now", money(s.price) + "<small>" + (past ? "close" : esc(priceFrom(r))) + "</small>") +
      line("Weight / target", weight(s.w) + " / " + (r.parked ? "none" : weight(r.target))) + "</dl>";
  }
  const legendHtml = '<span><i class="k-line"></i>price</span><span><i class="k-line dash"></i>your average price on each day</span>' +
    '<span><i class="k-area up"></i>above what you paid</span><span><i class="k-area down"></i>below</span><span>' + tradeMark("buy") + "a buy</span><span>" + tradeMark("sell") + "a sale</span>";

  /* ---------- the window of one company: it grows out of what was clicked ---------- */
  let openWin = null;              // {t, fill, close}
  function openHolding(origin, t) {
    const row = () => mapRows(holdingsState).find(r => r.t === t), r0 = row();
    if (!r0) return;
    const w = HO.modal(origin, t + " · " + shortName(r0.name), '<div class="ho-big"><span class="ho-hi num"></span><div class="ho-slot"></div><span class="ho-lo num"></span></div>' +
      '<p class="ho-read num" role="status"></p><div class="ho-day"></div><div class="ho-two"><div class="ho-facts"></div><div><h3>Your trades</h3><ul class="ho-trades" tabindex="0" aria-label="Your trades"></ul>' +
      '<button type="button" class="btn btn-primary">Open the company page</button></div></div><div class="w-key ho-key">' + legendHtml + "</div>", { cls: "ho-win", onClose: () => { openWin = null; } });
    const q = (c) => w.win.querySelector(c), day = dayState(() => fill()), bar = dayBar(q(".ho-day"), "Day shown for " + t, day);
    function fill() {
      const r = row();
      if (!r) return w.close();
      const i = day.at(), s = bookOn(mapRows(holdingsState), historyOf, i).get(t), p = pictureOf(t);
      putPlot(q(".ho-slot"), t, r.parked ? "A bond has no price history." : daily() ? "No price history from the source for this symbol." : dailyText());
      q(".ho-key").hidden = !p;
      if (p) {
        const seen = [...p.h.close.slice(p.from), ...p.h.avg.slice(p.from), ...p.marks.map(m => m.price)].filter(v => v !== null && v !== undefined);
        q(".ho-hi").textContent = money(Math.max(...seen));
        q(".ho-lo").textContent = money(Math.min(...seen));
      }
      cursors(w.win, i);
      bar();
      q(".ho-day").hidden = !p;
      q(".ho-facts").innerHTML = factsHtml(r, s, i);
      q(".ho-read").innerHTML = (i === null ? "Now" : longDay(daily().dates[i])) + ": " + (!s.on ? "not held"
        : "price " + money(s.price) + ", average " + money(s.c) + ', <b class="' + (s.pl >= 0 ? "gain" : "loss") + '">' + pct(s.p, 1) + "</b>");
      const trades = SERVER.transactions.filter(x => x.ticker === t && ["buy", "sell", "split"].includes(x.kind)).sort((a, b) => b.seq - a.seq);
      const html = trades.map(x => '<li><span class="badge badge-' + x.kind + '">' + KIND_LABEL[x.kind] + '</span><span class="num">' + esc(x.date) + '</span><span class="num">' +
        (x.kind === "split" ? plain(x.ratio) + " for 1" : plain(x.shares) + " at " + money(x.price)) + "</span></li>").join("");
      if (q(".ho-trades").innerHTML !== html) q(".ho-trades").innerHTML = html;
    }
    pointDays(q(".ho-big"), day);
    q(".btn-primary").addEventListener("click", () => openCompany(t, "holdings"));      // leaving the tab closes the window
    openWin = { t, fill, close: w.close };
    fill();
  }

  /* ---------- first card: one set of shapes, three forms ---------- */
  const stage = $("ho-stage"), side = $("ho-side"), zero = stage.querySelector(".ho-zero"), shapes = new Map();      // ticker -> its element and parts
  let pick = null, entered = false, drawnW = 0, owner = null, move = null, still = null;      // `still`: what is on screen, numbers per ticker
  const mapDay = dayState(() => drawForms({ ms: 200 })), mapBar = dayBar($("map-day"), "Day shown on every company", mapDay);
  $("map-key").innerHTML = legendHtml;
  side.innerHTML = '<div class="ms-t"></div><div class="ms-n"></div><div class="ms-spark"></div><div class="ms-cap"></div><div class="ho-facts"></div>';

  function shapeOf(r) {
    let s = shapes.get(r.t);
    if (s) return s;
    const el = document.createElement("button");
    el.type = "button";
    el.className = "ho-s";
    el.dataset.t = r.t;
    el.innerHTML = '<i class="ho-fill"></i><i class="ho-paid"></i><span class="ho-pl"></span><b></b><span class="nm"></span><span class="pc num"></span><span class="am num"></span><span class="si"></span>';
    const q = (c) => el.querySelector(c);
    s = { el, fill: q(".ho-fill"), paid: q(".ho-paid"), plot: q(".ho-pl"), b: q("b"), nm: q(".nm"), pc: q(".pc"), am: q(".am"), si: q(".si") };
    s.b.textContent = r.t;
    stage.append(el);
    shapes.set(r.t, s);
    return s;
  }
  const paint = (s) => {
    const mid = themeHex("--viz-mid"), drift = mapColour === "drift", v = drift ? (s.d === null ? 0 : s.d / MAP_DRIFT) : (s.p || 0) / MAP_PROFIT;
    const fill = drift ? diverging(mid, themeHex("--blue"), themeHex("--amber"), v) : diverging(mid, themeHex("--red"), themeHex("--teal"), v);
    return { fill, ink: inkOn(fill) };
  };
  const reading = (s) => (s.unknown ? "no history" : !s.on ? "not held" : mapColour === "drift" ? (s.d === null ? "no target" : points(s.d)) : pct(s.p, 1));

  /* Where everything belongs in one form. Per shape: `x` and `y` are the numbers
     that move sideways and down the page, `o` what fades, `s` what is swapped
     while it cannot be seen, `say` writes the texts and colours. */
  function layout(form, rows, book, shown, i, W) {
    const states = rows.map(r => book.get(r.t)), on = rows.map((r, k) => k).filter(k => states[k].on), sizes = rows.map(() => 0);
    mapSizes(on.map(k => states[k]), mapSize).forEach((v, j) => { sizes[on[j]] = v; });
    const { H, box, rank } = formBoxes(form, sizes, W), n = rows.length, narrow = W < 560, out = new Map();
    const left = narrow ? 0 : 160, value = (s) => (mapSize === "profit" ? s.pl : s.v), values = states.map(value).concat(form === "bars" && mapSize === "value" ? states.map(s => s.paid) : []);
    const X = HO.lin(Math.min(0, ...values), Math.max(...values, 1), left, left + (narrow ? W : W - left - 300));
    rows.forEach((r, k) => {
      const b = box[k], s = states[k], now = shown.get(r.t), p = paint(now), has = Boolean(pictureOf(r.t));
      const main = reading(now), whole = !s.on ? "" : mapSize === "profit" ? HO.signed(s.pl, 0) : moneyShort(s.v), share = s.on && mapSize === "value" && s.w !== null ? " · " + weight(s.w) : "";
      const base = { fill: now.on ? p.fill : "var(--sunken)", main, name: shortName(r.name), amount: whole + share, ink: "", mainInk: "", right: false, nameW: 0, on: now.on };
      let t;
      if (form === "map") {
        const w = Math.max(0, b.w - 3), h = Math.max(0, b.h - 3), L = b.w > 150 && b.h > 110, l = L ? 13 : b.w > 72 ? 8 : 6;
        const fs = { b: L ? 21 : b.w > 58 ? 13 : 11, pc: L ? 16 : b.w > 58 ? 12.5 : 11, am: L ? 12.5 : 11.5 }, fits = (text, size) => l + text.length * size * .61 <= w - 3;      // mono digits are .61 em wide
        const amount = fits(whole + share, fs.am) && L ? whole + share : whole, ph = Math.max(0, Math.min(h * .46, h - (L ? 104 : 74)));
        t = { x: [b.x + 1.5, w, 0, w, 0, l], y: [b.y + 1.5, h, 0, h, 0, 0, L ? 11 : 5, fs.b], o: [s.on ? 1 : 0, b.h >= 22 && fits(r.t, fs.b) ? 1 : 0],
          s: [8, h - ph - 8, Math.max(0, w - 16), ph, has && ph > 14 && w > 30 ? .45 : 0, 0, l, 40, 0, l, L ? 41 : 23, fs.pc, b.h >= 42 && fits(main, fs.pc) ? 1 : 0, l, L ? 66 : 41, fs.am, b.h >= 60 && fits(amount, fs.am) ? .92 : 0, l, 0, 0],
          say: { ...base, amount, ink: p.ink, mainInk: p.ink } };
      } else if (form === "bars") {
        const row = b.h, tall = row > 60, v = value(s), a = X(Math.min(0, v)), z = X(Math.max(0, v)), bh = narrow ? (n > 5 ? 14 : 20) : Math.min(44, row - 14), by = narrow ? row - bh - 12 : (row - bh) / 2, mid = row / 2;
        t = { x: [0, W, a, s.on ? Math.max(2, z - a) : 0, X(s.paid) - 1.5, 8], y: [b.y, row, by, bh, by - 6, bh + 12, narrow ? 8 : mid - (tall ? 21 : 12), narrow ? 14 : 16], o: [1, 1],
          s: [narrow ? W - 60 : W - 282, narrow ? 4 : mid - Math.min(26, row * .32), narrow ? 60 : 120, narrow ? 20 : Math.min(52, row * .64), has && !narrow ? 1 : 0, mapSize === "value" && s.on ? 1 : 0, 8, mid + 3, narrow || !tall ? 0 : .92,
            W - 8, narrow ? 8 : mid - (tall ? 21 : 19), narrow ? 14 : 16, 1, narrow ? W - 84 : W - 8, narrow ? 10 : mid + (tall ? 3 : 2), 12, .92, 8, 0, 0],
          say: { ...base, right: true, nameW: left - 20, mainInk: now.on ? "" : "var(--muted)" } };
      } else {
        const past = i !== null, two = past ? (now.on ? "average " + money(now.c) : "") : moneyShort(s.v) + (s.w === null ? "" : " · " + weight(s.w)), one = past && now.on ? "price " + money(now.price) : shortName(r.name);
        t = { x: [b.x, b.w, b.w - 104, 92, 0, 14], y: [b.y, b.h, 10, 26, 0, 0, 11, 16], o: [1, 1],
          s: [14, 70, b.w - 28, b.h - 106, 1, 0, 14, 38, .92, b.w - 20, 14, 13.5, 1, b.w - 14, 41, 12, .92, 14, b.h - 26, has ? .92 : 0],
          say: { ...base, right: true, name: one, amount: two, nameW: Math.max(60, b.w - 40 - two.length * 7.4), mainInk: now.on ? p.ink : "var(--muted)", since: has ? "since " + daily().dates[pictureOf(r.t).from] : "" } };
      }
      out.set(r.t, t);
    });
    return { form, H: [H], zero: X(0) - 1, items: out };
  }
  function put(now, dim) {              // numbers to the page; `dim` fades everything but the colour and the ticker
    const px = (el, l, t, w, h) => { const c = el.style; c.left = l.toFixed(1) + "px"; if (t !== null) c.top = t.toFixed(1) + "px"; if (w !== null) c.width = Math.max(0, w).toFixed(1) + "px"; if (h !== null) c.height = Math.max(0, h).toFixed(1) + "px"; };
    const show = (el, o) => { el.style.opacity = o.toFixed(3); el.style.visibility = o < .01 ? "hidden" : ""; };
    stage.style.height = now.H[0].toFixed(1) + "px";
    for (const [t, { x, y, o, s }] of now.items) {
      const q = shapes.get(t);
      if (!q) continue;
      px(q.el, x[0], y[0], x[1], y[1]);
      px(q.fill, x[2], y[2], x[3], y[3]);
      px(q.paid, x[4], y[4], null, y[5]);
      px(q.b, x[5], y[6], null, null);
      q.b.style.fontSize = y[7].toFixed(1) + "px";
      px(q.plot, s[0], s[1], s[2], s[3]);
      px(q.nm, s[6], s[7], null, null);
      px(q.pc, s[9], s[10], null, null);
      q.pc.style.fontSize = s[11].toFixed(1) + "px";
      px(q.am, s[13], s[14], null, null);
      q.am.style.fontSize = s[15].toFixed(1) + "px";
      px(q.si, s[17], s[18], null, null);
      show(q.el, o[0]); show(q.b, o[1]); show(q.plot, s[4] * dim); show(q.paid, s[5] * dim); show(q.nm, s[8] * dim); show(q.pc, s[12] * dim); show(q.am, s[16] * dim); show(q.si, s[19] * dim);
    }
  }
  function say(goal) {                  // the texts and colours of a form
    stage.dataset.form = goal.form;
    zero.style.left = goal.zero.toFixed(1) + "px";
    for (const [t, { say: v }] of goal.items) {
      const q = shapes.get(t), set = (el, text) => { if (el.textContent !== text) el.textContent = text; };
      q.fill.style.background = v.fill;
      set(q.pc, v.main); set(q.nm, v.name); set(q.am, v.amount); set(q.si, v.since || "");
      q.b.style.color = q.nm.style.color = q.am.style.color = v.ink;
      q.plot.style.color = v.ink;
      q.pc.style.color = v.mainInk;
      q.nm.style.maxWidth = v.nameW ? v.nameW.toFixed(0) + "px" : "";
      q.el.classList.toggle("right", v.right);
    }
  }
  const same = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < .05);
  /* Take the shapes from where they are to `goal`. Only the last call counts. */
  function go(goal, rowsY, ms) {
    if (move && move.form !== goal.form) move = null;
    if (move && move.turns) { move.goal = goal; move.rowsY = rowsY; if (move.said) say(goal); return; }      // a price landed while the form is changing: same movement, new end
    const from = still, turns = Boolean(from) && from.form !== goal.form;
    if (!turns) say(goal);
    if (!from || !ms || HO.calm()) { move = null; say(goal); still = { form: goal.form, H: goal.H, items: goal.items, dim: 1 }; return put(goal, 1); }
    if (!turns && same(from.H, goal.H) && from.items.size === goal.items.size && [...goal.items].every(([t, g]) => { const f = from.items.get(t); return f && ["x", "y", "o", "s"].every(c => same(f[c], g[c])); })) { move = null; return; }
    const me = move = { form: goal.form, turns, goal, rowsY, said: !turns }, start = from.dim, was = from.form;
    HO.tween((k) => {
      if (move !== me) return;
      const g = me.goal, at = formAt(was, g.form, k), items = new Map();
      if (turns && k >= .5 && !me.said) { me.said = true; say(g); }
      const dim = !turns ? start + (1 - start) * k : k < .25 ? start * (1 - k / .25) : k > .75 ? (k - .75) / .25 : 0;
      for (const [t, b] of g.items) {
        const a = from.items.get(t) || { ...b, o: [0, b.o[1]] }, mid = me.rowsY && me.rowsY.items.get(t);
        items.set(t, { x: blend(a.x, b.x, at.x), y: blendVia(a.y, mid ? mid.y : b.y, b.y, at), o: blend(a.o, b.o, k), s: turns ? (k < .5 ? a.s : b.s) : blend(a.s, b.s, at.x) });
      }
      still = { form: k < .5 ? was : g.form, H: blendVia(from.H, me.rowsY ? me.rowsY.H : g.H, g.H, at), items, dim };
      if (k === 1) { still = { form: g.form, H: g.H, items: g.items, dim: 1 }; move = null; }
      put(still, still.dim);
    }, { duration: ms, ease: "linear" });
  }

  function drawForms(o = {}) {
    const rows = mapRows(holdingsState), W = stage.clientWidth;
    for (const [id, v] of [["map-form", mapForm], ["map-colour", mapColour], ["map-size", mapSize]])
      for (const b of $(id).children) b.setAttribute("aria-pressed", String(b.dataset.v === v));
    $("map-empty").hidden = rows.length > 0;
    $("map-empty").textContent = "Nothing priced yet. Record a buy and fetch prices.";
    $("map-body").hidden = !rows.length;
    for (const [t, q] of shapes) if (!rows.some(r => r.t === t)) { q.el.remove(); shapes.delete(t); if (still) still.items.delete(t); }
    const i = mapDay.at(), d = daily(), form = mapForm;
    $("map-label").textContent = { map: "Portfolio map", bars: "Portfolio ranked", prices: "Every company against your price" }[form];
    $("map-hint").textContent = !rows.length ? "" : form === "map" ? "where the money sits and what it is doing; click a company to open it" : form === "bars" ? "the same shapes on one scale, largest first; click a company to open it"
      : !d ? "" : i === null ? "point at a chart to read one day on all of them" : longDay(d.dates[i]) + ", the same day on every card";
    if (!rows.length || !W) return;

    // The cards keep today's order while a pointer runs over their days; the map and the bars are that day.
    const now = bookOn(rows, historyOf, null), shown = i === null ? now : bookOn(rows, historyOf, i), book = form === "prices" ? now : shown;
    const fresh = [];
    for (const r of rows) {
      const isNew = !shapes.has(r.t), q = shapeOf(r), s = book.get(r.t);
      const first = putPlot(q.plot, r.t, r.parked ? "A bond has no price history." : d ? "No price history from the source for this symbol." : dailyText());
      if (isNew) fresh.push(q);
      if (first && entered) HO.play(q.plot.querySelector(".viz-pva"), [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], { duration: 800 });
      q.el.setAttribute("aria-label", r.name + ", " + (s.on ? money(s.v) + ", " + (mapColour === "drift" ? reading(s) + " from target" : reading(s)) : reading(s)) + ". Open its figures");
    }
    const goal = layout(form, rows, book, shown, i, W), via = still && still.form !== form && still.form !== "bars" && form !== "bars" ? layout("bars", rows, book, shown, i, W) : null;
    const resized = W !== drawnW;
    drawnW = W;
    go(goal, via, resized ? 0 : o.ms || (still && still.form !== form ? (via ? 1050 : 850) : 450));
    if (!entered) {
      entered = true;
      HO.enter(fresh.map(q => q.el), { gap: 70, duration: 650, frames: [{ opacity: 0, transform: "scale(.86)" }, { opacity: 1, transform: "none" }] });
      fresh.forEach((q, k) => HO.play(q.plot.querySelector(".viz-pva"), [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], { delay: 250 + Math.min(k, 8) * 60, duration: 900 }));
    }

    const drift = mapColour === "drift", mid = themeHex("--viz-mid"), lo = themeHex(drift ? "--blue" : "--red"), hi = themeHex(drift ? "--amber" : "--teal");
    $("map-scale").style.background = "linear-gradient(90deg," + [-1, -.75, -.5, -.25, 0, .25, .5, .75, 1].map(v => diverging(mid, lo, hi, v)).join(",") + ")";
    $("map-low").textContent = drift ? MAP_DRIFT + " pp under target" : MINUS + MAP_PROFIT + "%";
    $("map-high").textContent = drift ? MAP_DRIFT + " pp over" : "+" + MAP_PROFIT + "%";
    const out = holdingsState.rows.filter(r => !r.priced && r.s > 0).map(r => r.t), bare = rows.filter(r => !r.parked && !historyOf(r.t)).map(r => r.t), bonds = holdingsState.rows.filter(r => r.parked);
    $("map-note").textContent = [
      form === "map" ? (mapSize === "profit" ? "The more a company has earned, the larger its tile; the largest loss is the smallest." : i === null ? "Tile area is the current value." : "Tile area is the value that day.")
        : form === "bars" ? (mapSize === "profit" ? "Bars run from zero: profit to the right, loss to the left." : "Bar length is the " + (i === null ? "current value" : "value that day") + "; the upright tick is what you paid.")
        : "Each card runs from the day you first held the company.",
      i !== null && form !== "prices" ? "Shown at the close of " + longDay(d.dates[i]) + (drift ? ", against today's targets." : ".") : "",
      out.length ? list(out) + (out.length === 1 ? " has" : " have") + " no price, so no shape." : "",
      bonds.length && !holdingsState.wealthMode ? "Bonds are left out while the switch at the top says Equities." : bonds.length && i !== null ? "Bonds have no daily prices, so a past day leaves them out." : "",
      !d ? dailyText() : bare.length ? "No price history from the source for " + list(bare) + "." : "",
    ].filter(Boolean).join(" ");
    $("map-key").hidden = !d;
    mapBar();
    drawSide(rows, shown, i);
    cursors(stage, i);
  }
  function drawSide(rows, shown, i) {
    const r = rows.find(x => x.t === pick) || rows[0], p = pictureOf(r.t), q = (c) => side.querySelector(c);
    for (const [t, s] of shapes) s.el.classList.toggle("on", t === pick);
    q(".ms-t").textContent = r.t;
    q(".ms-n").textContent = shortName(r.name);
    putPlot(q(".ms-spark"), r.t, "");
    q(".ms-cap").textContent = p ? "against your average since " + daily().dates[p.from] : r.parked || daily() ? "no price history" : dailyText();
    q(".ho-facts").innerHTML = factsHtml(r, shown.get(r.t), i);
    cursors(side, i);
  }
  const choose = (t) => {
    if (t === pick) return;
    pick = t;
    const rows = mapRows(holdingsState), i = mapDay.at();
    if (rows.length) drawSide(rows, bookOn(rows, historyOf, i), i);
  };

  const pickSeg = (id, key, set) => $(id).addEventListener("click", (e) => {
    const v = e.target.dataset.v;
    if (!v || e.target.getAttribute("aria-pressed") === "true") return;
    set(v);
    localStorage.setItem(key, v);
    drawForms();
  });
  if (["bars", "prices"].includes(localStorage.getItem("mapForm"))) mapForm = localStorage.getItem("mapForm");
  if (localStorage.getItem("mapSize") === "profit") mapSize = "profit";
  if (localStorage.getItem("mapColour") === "drift") mapColour = "drift";
  pickSeg("map-form", "mapForm", (v) => { mapForm = v; });
  pickSeg("map-size", "mapSize", (v) => { mapSize = v; });
  pickSeg("map-colour", "mapColour", (v) => { mapColour = v; });

  const shapeAt = (e) => (e.target.closest ? e.target.closest(".ho-s") : null);
  stage.addEventListener("pointerover", (e) => { const s = shapeAt(e); if (s) choose(s.dataset.t); });
  stage.addEventListener("focusin", (e) => { const s = shapeAt(e); if (s) choose(s.dataset.t); });
  stage.addEventListener("focusout", (e) => { if (!stage.contains(e.relatedTarget) && !openWin) choose(null); });
  stage.addEventListener("pointerleave", () => { const s = document.activeElement && document.activeElement.matches(".ho-s:focus-visible") ? document.activeElement : null; choose(s ? s.dataset.t : null); });
  stage.addEventListener("click", (e) => { const s = shapeAt(e); if (s) openHolding(s, s.dataset.t); });
  pointDays(stage, mapDay, () => mapForm === "prices");
  pointDays(side, mapDay);

  /* ---------- second card: the profit of each company, day by day ---------- */
  const story = $("ho-story"), chart = $("story-chart"), draw = chart.querySelector(".ho-draw"), labs = chart.querySelector(".ho-labs"), sayEl = $("story-say"), control = (a) => story.querySelector('[data-a="' + a + '"]');
  const day = dayState(() => readDay()), storyBar = dayBar($("story-day"), "Day shown on the lines", day, () => stop());
  let view = null, lineKey = "", linesSeen = false, kept = null, over = null, playing = 0;      // `kept` is the company picked by a click, `over` the one under the pointer

  function drawStory() {
    const d = daily(), all = mapRows(holdingsState).filter(r => !r.parked), rows = all.filter(r => historyOf(r.t)), empty = !rows.length;
    $("story-empty").hidden = !empty;
    $("story-body").hidden = empty;
    if (empty) {
      stop();
      view = null;
      lineKey = "";
      $("story-empty").textContent = !all.length ? "Nothing to draw yet. It starts with the first buy of a listed company that has a price." : d ? "No price history from the source for " + list(all.map(r => r.t)) + "." : dailyText();
      return;
    }
    if (!rows.some(r => r.t === kept)) kept = null;
    if (!rows.some(r => r.t === over)) over = null;
    const width = chart.clientWidth;
    if (!width) return;
    const key = [ovVersion, SERVER.active, width, ...rows.map(r => r.t + r.pl.toFixed(2) + colourOf(r.t).col)].join("|");
    if (key !== lineKey) { lineKey = key; buildLines(d, rows, width); }

    const span = (Date.parse(d.dates[d.dates.length - 1]) - Date.parse(d.dates[0])) / 864e5;
    control("play").dataset.label = span > 250 && span < 400 ? "Play the year" : "Play from the start";
    if (!playing) control("play").textContent = control("play").dataset.label;
    const gone = [...new Set(SERVER.transactions.filter(t => t.kind === "buy").map(t => t.ticker))].filter(t => !holdingsState.rows.some(r => r.t === t));
    const bare = holdingsState.rows.filter(r => !r.parked && r.s > 0 && !rows.includes(r)), bonds = holdingsState.rows.filter(r => r.parked);
    $("story-note").textContent = "Unrealised profit or loss of each company in dollars at every close: the shares you held that day, at that day's price against your average. The thick line, All, is " +
      (rows.length === 1 ? "that one company" : "these " + rows.length + " companies together") + ". The marks are your trades. Not counted: profit already realised by sales, income and fees" +
      (gone.length ? ", and companies you have sold completely (" + list(gone) + ")" : "") + "." +
      (bare.length ? " " + list(bare.map(r => r.t)) + (bare.length === 1 ? " is" : " are") + " left out: no price or no price history." : "") +
      (bonds.length ? " Bonds are left out: they have no price history." : "");
    readDay();
  }
  /* The twelve colours of the app repeat, so from the thirteenth company on the line is dashed. */
  function colourOf(t) { const k = POSITIONS.findIndex(p => p.t === t); return { col: POSITIONS[k].col, dash: k >= SLICE.length }; }

  function buildLines(d, rows, W) {
    const N = d.dates.length, tickers = rows.map(r => r.t), { each, all } = profitByDay(historyOf, tickers, N), now = rows.reduce((a, r) => a + r.pl, 0);
    const n = rows.length + 1, H = Math.max(330, n * 17 + 46), L = W < 520 ? 62 : 66, R = W < 520 ? 74 : 92, low = H - 26;
    const flat = tickers.flatMap(t => each[t]).concat(all, rows.map(r => r.pl), now, 0).filter(v => v !== null), step = ovNiceStep((Math.max(...flat) - Math.min(...flat)) / 2 || 1);
    const min = Math.min(...flat), max = Math.max(...flat), X = HO.lin(0, N, L, W - R), Y = HO.lin(min, max === min ? min + 1 : max, low, 12);
    const path = (v, end) => {                      // days without shares are gaps
      let out = "", on = false;
      v.forEach((y, i) => { if (y !== null) out += (on ? "L" : "M") + X(i).toFixed(1) + " " + Y(y).toFixed(1); on = y !== null; });
      return out + (on ? "L" : "M") + X(N).toFixed(1) + " " + Y(end).toFixed(1);
    };
    let grid = "";
    for (let v = Math.ceil(min / step) * step; v <= max; v += step)
      grid += `<line class="gr${Math.abs(v) < step / 2 ? " zero" : ""}" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text class="ax" x="${L - 8}" y="${Y(v) + 4}" text-anchor="end">${Math.abs(v) < step / 2 ? "$0" : HO.signed(v, step >= 1 ? 0 : 2)}</text>`;
    const months = d.dates.map((x, i) => i).filter(i => i && d.dates[i].slice(0, 7) !== d.dates[i - 1].slice(0, 7)), every = Math.max(1, Math.ceil(months.length * 52 / (W - L - R)));
    months.forEach((i, k) => { if (k % every === 0) grid += `<text class="ax" x="${X(i)}" y="${H - 6}" text-anchor="middle">${d.dates[i].slice(5, 7) === "01" ? d.dates[i].slice(0, 4) : HO.day(d.dates[i], { day: undefined })}</text>`; });
    const co = (t) => { const c = colourOf(t); return `data-t="${esc(t)}" style="--co:${c.col}"${c.dash ? ' stroke-dasharray="6 3"' : ""}`; };
    const marks = rows.flatMap(r => historyOf(r.t).marks.map(m => ({ ...m, t: r.t }))).filter(m => each[m.t][m.i] !== null);
    const labX = W - R + 24, ends = [...rows.map(r => ({ t: r.t, y: Y(r.pl) })), { t: "", y: Y(now) }], at = spread(ends.map(e => e.y), Math.min(20, (H - 24) / n), 8, H - 12);

    draw.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="Unrealised profit of each company in dollars, day by day">${grid}` +
      ends.map((e, k) => `<path class="lk${e.t ? "" : " sum"}" ${e.t ? co(e.t) : ""} d="M${(W - R + 6).toFixed(1)} ${e.y.toFixed(1)}L${labX - 3} ${at[k].toFixed(1)}"/>`).join("") +
      rows.map(r => `<path class="ln" ${co(r.t)} d="${path(each[r.t], r.pl)}"/>`).join("") + `<path class="ln sum" d="${path(all, now)}"/>` +
      marks.map(m => `<path class="tm ${m.kind}" data-t="${esc(m.t)}" transform="translate(${X(m.i).toFixed(1)},${Y(each[m.t][m.i]).toFixed(1)})" d="${m.kind === "buy" ? "M0-6L6 5H-6Z" : "M0 6L6-5H-6Z"}"/>`).join("") +
      `<g class="now"><line y1="8" y2="${H - 24}"/>${rows.map(r => `<circle r="4" ${co(r.t)}/>`).join("")}<circle r="5" class="sum"/></g></svg>`;
    chart.dataset.many = String(rows.length > 8);
    // Names are buttons kept from one drawing to the next, so a price that lands never takes the focus.
    const old = new Map([...labs.children].map(el => [el.dataset.t, el]));
    ends.forEach((e, k) => {
      let el = old.get(e.t);
      old.delete(e.t);
      if (!el) {
        el = document.createElement("button");
        el.type = "button";
        el.className = "ho-lab" + (e.t ? "" : " sum");
        el.dataset.t = e.t;
        el.textContent = e.t || "All";
        el.setAttribute("aria-label", e.t ? "Show only " + e.t : "Show all companies");
        labs.append(el);
      }
      el.style.left = labX + "px";
      el.style.top = at[k].toFixed(1) + "px";
      el.style.height = Math.min(20, (H - 24) / n).toFixed(1) + "px";
      if (e.t) el.style.setProperty("--co", colourOf(e.t).col);
    });
    old.forEach(el => el.remove());

    const best = all.indexOf(Math.max(...all.filter(v => v !== null))), worst = all.indexOf(Math.min(...all.filter(v => v !== null)));
    view = { N, X, Y, L, R, W, rows, each, all, now, marks, best, worst, dates: d.dates, stops: [...new Set([...marks.map(m => m.i), best, worst])].filter(i => i >= 0).sort((a, b) => a - b).concat(N) };
    if (!linesSeen) {
      linesSeen = true;
      const paths = draw.querySelectorAll(".ln:not([stroke-dasharray])"), svg = draw.firstElementChild;
      if (!HO.still()) HO.onView(chart, () => { if (svg.isConnected) paths.forEach((p, k) => HO.draw(p, { duration: 1000, delay: Math.min(k * 60, 500) })); });
    }
  }

  const nameOf = (t) => '<button type="button" class="ho-w" data-go="' + esc(t) + '">' + esc(t) + "</button>";
  const profitAt = (t, i) => (t === "" ? (i === null ? view.now : view.all[i]) : i === null ? view.rows.find(r => r.t === t).pl : view.each[t][i]);
  /* The sentence for one day: what you did, who carried the most and who weighed the most. */
  function sentence(i) {
    const past = i !== null, sum = profitAt("", i), did = past ? view.marks.filter(m => m.i === i) : [], b = (v) => '<b class="' + (v >= 0 ? "gain" : "loss") + '">' + money(v, true) + "</b>";
    const on = view.rows.map(r => ({ t: r.t, pl: profitAt(r.t, i) })).filter(x => x.pl !== null).sort((a, c) => c.pl - a.pl), top = on[0], end = on[on.length - 1];
    let lead = "";
    if (did.length && did.length <= 3) lead = did.map(m => "you " + (m.kind === "buy" ? "bought " : "sold ") + plain(m.shares) + " " + nameOf(m.t) + " at " + money(m.price)).join("; ") + ". ";
    else if (did.length) { const who = [...new Set(did.map(m => m.t))]; lead = "you made " + did.length + " trades, in " + list(who.length > 4 ? [...who.slice(0, 3).map(nameOf), who.length - 3 + " more"] : who.map(nameOf)) + ". "; }
    else if (past && on.length && view.rows.length > 1 && (i === view.best || i === view.worst)) lead = i === view.best ? "the best close so far. " : "the lowest close so far. ";
    const start = (word) => (lead ? word[0].toUpperCase() + word.slice(1) : word);
    let text;
    if (!on.length) text = start("none of these companies was in the portfolio.");
    else if (on.length === 1) text = start("only ") + nameOf(top.t) + (past ? " was" : " is") + " in the picture, at " + b(top.pl) + ".";
    else text = (top.pl > 0 ? nameOf(top.t) + (past ? " carried" : " carries") + " the most, " + money(top.pl, true) : start("no company ") + (past ? "was" : "is") + " above your average; " + nameOf(top.t) + (past ? " was" : " is") + " the closest, " + money(top.pl, true)) +
      (end.pl < 0 ? ", " + nameOf(end.t) + (past ? " weighed" : " weighs") + " the most, " + money(end.pl, true) : "") + ". Together " + b(sum) + ".";
    // A minus never stays behind at the end of a line.
    return { html: ((past ? longDay(view.dates[i]) : "Now") + ": " + lead + text).replace(/([−+])\$/g, "$1\u2060$"), top: top && top.t, end: end && end.t };
  }
  function readDay() {
    if (!view) return;
    const i = day.at(), x = view.X(i ?? view.N), g = draw.querySelector(".now"), s = sentence(i);
    storyBar();
    g.firstElementChild.setAttribute("x1", x);
    g.firstElementChild.setAttribute("x2", x);
    for (const c of g.querySelectorAll("circle")) {
      const v = profitAt(c.dataset.t || "", i);
      c.style.display = v === null ? "none" : "";
      if (v !== null) { c.setAttribute("cx", x); c.setAttribute("cy", view.Y(v)); }
    }
    if (sayEl.dataset.html !== s.html) { sayEl.dataset.html = s.html; sayEl.innerHTML = s.html; }
    for (const p of draw.querySelectorAll(".ln, circle")) p.classList.toggle("lead", p.dataset.t === s.top || p.dataset.t === s.end);
    control("prev").disabled = (i ?? view.N) <= view.stops[0];
    control("next").disabled = i === null;
    light();
  }
  /* One company in full strength, the rest dimmed: the one pointed at, or the one kept by a click. */
  function light() {
    if (!view) return;
    const t = over || kept, i = day.at(), v = t ? profitAt(t, i) : null;
    for (const el of chart.querySelectorAll("[data-t]")) {
      el.classList.toggle("dim", Boolean(t) && el.dataset.t !== t);
      el.classList.toggle("lit", Boolean(t) && el.dataset.t === t);
      if (el.matches(".ho-lab")) el.setAttribute("aria-pressed", String(el.dataset.t === (kept || "")));
    }
    draw.querySelectorAll(".sum").forEach(el => el.classList.toggle("dim", Boolean(t)));
    const s = t && v !== null ? (i === null ? plPct(view.rows.find(r => r.t === t)) : closeOf(historyOf(t), i).p) : null;
    $("story-pick").innerHTML = t ? '<b class="num">' + esc(t) + "</b> " + (v === null ? "not held that day" : '<span class="num ' + (v >= 0 ? "gain" : "loss") + '">' + money(v, true) + ", " + pct(s, 1) + "</span>") +
      (kept === t ? ' <button type="button" class="btn" data-a="all">Show all</button>' : "") : view.rows.length > 1 ? "point at a line or a name to see one company, click to keep it" : "";
  }
  const keep = (t) => { kept = t && t !== kept ? t : null; over = null; light(); };

  function stop() {
    clearInterval(playing);
    playing = 0;
    trip++;
    control("play").textContent = control("play").dataset.label || "Play the year";
  }
  /* Step to a moment: the day travels there, it does not jump. */
  let trip = 0;
  function travel(to) {
    stop();
    const from = day.at() ?? view.N, me = trip;
    sayEl.removeAttribute("aria-live");
    HO.tween((k) => {
      if (me !== trip) return;
      if (k === 1) sayEl.setAttribute("aria-live", "polite");      // read out where it stopped, not every day on the way
      day.set(Math.round(from + (to - from) * k));
    }, { duration: Math.max(300, Math.min(900, Math.abs(to - from) * 9)), ease: "inout" });
  }
  function play() {
    if (playing) return stop();
    stop();
    sayEl.removeAttribute("aria-live");
    const jumps = HO.still(), hop = Math.max(1, Math.round(view.N / 240));      // about twelve seconds; with less motion, from one moment to the next
    let k = day.at() ?? 0;
    if (jumps && day.at() === null) k = view.stops[0];
    day.set(k);
    control("play").textContent = "Pause";
    playing = setInterval(() => {
      if (!view) return stop();
      k = jumps ? view.stops.find(s => s > k) ?? view.N : Math.min(view.N, k + hop);
      day.set(k);
      if (k >= view.N) stop();
    }, jumps ? 1500 : 50);
  }
  story.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!view || !b) return;
    const i = day.at() ?? view.N;
    if (b.dataset.a === "prev") travel(view.stops.filter(s => s < i).pop() ?? view.stops[0]);
    else if (b.dataset.a === "next") travel(view.stops.find(s => s > i) ?? view.N);
    else if (b.dataset.a === "play") play();
    else if (b.dataset.a === "all") { keep(null); labs.querySelector(".sum").focus({ preventScroll: true }); }
    else if (b.dataset.go) openHolding(b, b.dataset.go);
    else if (b.matches(".ho-lab")) keep(b.dataset.t);
  });
  const named = (e) => { const b = e.target.closest(".ho-lab, .ho-w"); return b ? b.dataset.go || b.dataset.t || null : null; };
  const aim = (t) => { if (t !== over) { over = t; light(); } };
  for (const box of [labs, sayEl]) {
    box.addEventListener("pointerover", (e) => aim(named(e)));
    box.addEventListener("pointerleave", () => aim(null));
    box.addEventListener("focusin", (e) => { if (e.target.matches(":focus-visible")) aim(named(e)); });
    box.addEventListener("focusout", () => aim(null));
  }
  story.addEventListener("keydown", (e) => { if (e.key === "Escape" && (kept || over)) { e.stopPropagation(); keep(null); } });
  const near = (e) => {                 // the line under the pointer, within reach of it
    const b = draw.getBoundingClientRect(), y = e.clientY - b.top, i = day.at();
    let best = null, gap = 16;
    for (const r of view.rows) { const v = profitAt(r.t, i), g = v === null ? 99 : Math.abs(view.Y(v) - y); if (g < gap) { gap = g; best = r.t; } }
    return best;
  };
  draw.addEventListener("pointermove", (e) => {
    if (!view || playing) return;
    const x = e.clientX - draw.getBoundingClientRect().left;
    day.hover(Math.max(0, Math.min(view.N - 1, Math.round((x - view.L) / (view.W - view.L - view.R) * view.N))));
    if (!kept) aim(near(e));
  });
  draw.addEventListener("pointerleave", () => { day.hover(null); aim(null); });
  draw.addEventListener("click", (e) => { if (!view) return; const t = near(e); if (t || kept) keep(t); });

  /* ---------- drawing ---------- */
  drawHoldings = () => {
    if (owner !== SERVER.active) {      // another portfolio: its days and companies are not these
      owner = SERVER.active;
      stop();
      mapDay.pin = mapDay.hov = day.pin = day.hov = pick = kept = over = null;
      if (openWin) openWin.close();
    }
    drawForms();
    drawStory();
    if (openWin) openWin.fill();
  };
  window.addEventListener("tabshown", (e) => { if (e.detail !== "holdings") { stop(); if (openWin) openWin.close(); } });
  // A new width needs a new layout, a new theme new colours. Opening the tab counts as a new width.
  const watch = new ResizeObserver(() => { if (stage.clientWidth !== drawnW || (view && chart.clientWidth !== view.W)) renderHoldings(); });
  watch.observe(stage);
  watch.observe(chart);
  new MutationObserver(() => renderHoldings()).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
}
