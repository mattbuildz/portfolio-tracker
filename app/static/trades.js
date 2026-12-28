"use strict";

/* The Trades tab: one ledger in two shapes, a table and the companies' price
   lines, where every row has its mark on the day and at the price it happened.
   A row or a mark opens a window that sets the company's valuation on that day
   against today (app/valuation.py). The windows for recording, buying, selling,
   importing and removing live here too. Loaded after app.js and motion.js.

   The ledger is the only thing this app stores. Every figure elsewhere on the
   screen is folded out of it, so it is also where a mistake gets corrected:
   strike the event and the derived numbers follow on their own. */

/* ---------- pure: the rows as the page needs them ---------- */

/* Newest first, in the order the server folded them (`seq`): two trades of one
   day keep the order they were entered in. Interest names no company and is not
   folded, so it has no `seq` and opens its day. `later` is the product of the
   splits that came after a row: dividing by it puts an old price on today's scale. */
function tradeRows(list) {
  const rows = list.map(t => ({ ...t })).sort((a, b) =>
    (b.date || "").localeCompare(a.date || "") || (b.seq ?? 1e9) - (a.seq ?? 1e9));
  const ratio = {};
  for (const r of rows) {
    r.later = ratio[r.ticker] || 1;
    if (r.kind === "split" && r.ratio > 0) ratio[r.ticker] = r.later * r.ratio;
  }
  return rows;
}

/* Per company: what is held after its last row, and what its sales realised. */
function tradeBooks(rows) {
  const books = {};
  for (const r of rows) {
    if (!r.ticker) continue;
    const b = books[r.ticker] = books[r.ticker] || { shares: r.shares_after || 0, avg: r.avg_after || 0, realised: 0, sales: 0, n: 0 };
    b.n++;
    if (r.kind === "sell") { b.sales++; b.realised += r.realised || 0; }
  }
  return books;
}

/* $4.79T, $812.4M: a market value or a revenue is read, not added up. */
function bigMoney(v) {
  const a = Math.abs(v), [d, u] = a >= 1e12 ? [1e12, "T"] : a >= 1e9 ? [1e9, "B"] : a >= 1e6 ? [1e6, "M"] : [1, ""];
  return (v < 0 ? "−" : "") + "$" + (a / d).toLocaleString("en-US", { minimumFractionDigits: u ? 2 : 0, maximumFractionDigits: u ? 2 : 0 }) + u;
}

/* ---------- the screen ---------- */
if (typeof document !== "undefined") (() => {
  const TX = M.scope(), DUST = 1e-9, NS = 420;
  const $$ = (root, q) => [...root.querySelectorAll(q)];
  const moves = (t) => t.kind === "buy" || t.kind === "sell";
  const cut = (v) => Number(v || 0).toLocaleString("en-US", { maximumFractionDigits: 4 });      // shares in prose, without the zeros
  const plural = (n, w) => n + " " + w + (n === 1 ? "" : "s");
  const tone = (v) => (Math.abs(v) < .005 ? "" : v > 0 ? "gain" : "loss");
  const signed = (v) => (Math.abs(v) < .005 ? money(0) : money(v, true));
  const F = { sh: shares, usd: money, sig: signed };
  const dayNo = (iso) => Date.parse(iso + "T00:00:00Z") / 864e5;
  const day = (iso) => (iso ? M.day(iso, { month: "short", year: "numeric" }) : "opening balance");
  const TX_COLUMNS = {
    date:   { get: t => t.date || "", text: true },
    kind:   { get: t => t.kind, text: true },
    ticker: { get: t => t.ticker, text: true },
    shares: { get: t => (t.kind === "split" ? t.ratio : t.kind === "income" ? null : t.shares) },
    price:  { get: t => (moves(t) ? t.price : null) },
    fee:    { get: t => (moves(t) ? t.fee || 0 : null) },
    amount: { get: t => (t.kind === "split" ? null : t.kind === "income" ? t.amount : (t.shares || 0) * (t.price || 0)) },
  };
  const COLUMNS = 11;

  let rows = [], byId = new Map(), books = {}, tickers = [];
  let view = "table", company = "all", owner = null, drawn = "", entered = false, morphing = 0;

  const panel = $("panel-tx"), frame = $("tx-frame"), tbody = $("tx-tbody"), stage = $("tx-stage"), chips = $("tx-chips");
  const line = $("tx-line"), lanes = $("tx-lanes"), svg = lanes.querySelector("svg");

  const nameOf = (t) => { const p = POSITIONS.find(x => x.t === t); return p ? shortName(p.name) : ""; };
  const colOf = (t) => { const p = POSITIONS.find(x => x.t === t); return p ? p.col : "var(--muted)"; };
  /* a figure that can roll to a new value: its key, value and format travel in the element */
  const fig = (k, v, f) => `<span class="num" data-k="${M.esc(k)}" data-v="${v}" data-f="${f}">${F[f](v)}</span>`;
  const tag = (t) => `<span class="ldg-tag"><i style="background:${colOf(t)}"></i><span class="tkr">${M.esc(t || "interest")}</span></span>`;
  const badge = (r) => `<span class="badge badge-${M.esc(r.kind)}">${M.esc(KIND_LABEL[r.kind] || r.kind)}</span>`;

  const what = (t) => t.kind === "split" ? "the " + cut(t.ratio) + "-for-1 split of " + t.ticker
    : t.kind === "income" ? "the " + money(t.amount, true) + " income from " + (t.ticker || "interest") + " on " + t.date
    : (t.kind === "sell" ? "sale" : "buy") + " of " + shares(t.shares) + " " + t.ticker + " at " + money(t.price);

  /* A sale of more shares than were held (a buy struck out, or dated after it).
     The server marks the row with `short`; the fold counts only what was held. */
  const heldText = (n) => (n > DUST ? "only " + shares(n) : "none");
  const oversoldText = (s) => "the sale of " + shares(s.shares) + " " + s.ticker + (s.date ? " on " + s.date : "") + " (" + heldText(s.held) + " held)";

  /* ---------- motion ---------- */
  const figures = (scope) => new Map($$(scope, "[data-k]").map(e => [e.dataset.k, +e.dataset.v]));
  function roll(scope, old) {
    for (const e of $$(scope, "[data-k]")) {
      const was = old.get(e.dataset.k), to = +e.dataset.v;
      if (was === undefined || Math.abs(was - to) < DUST) continue;
      TX.count(e, to, F[e.dataset.f], { from: was, duration: 1100, ease: "inout" });
      const wash = { backgroundColor: "var(--blue-wash)", boxShadow: "0 0 0 4px var(--blue-wash)" };
      TX.play(e, [wash, { ...wash, offset: .7 }, { backgroundColor: "transparent", boxShadow: "0 0 0 4px transparent" }], { duration: 2600, easing: "linear", fill: "none" });
    }
  }
  const onScreen = (r) => r.bottom > -60 && r.top < innerHeight + 60 && r.width > 0;
  /* a row that leaves is copied to a fixed layer and slides away, so the rest can close the gap at once */
  function leave(tr, r) {
    if (M.calm() || !onScreen(r)) return;
    const copy = tr.cloneNode(true), t = document.createElement("table"), body = document.createElement("tbody");
    [...tr.children].forEach((c, i) => { copy.children[i].style.width = c._w + "px"; });
    $$(copy, "[data-id],[data-k],[data-open]").forEach(x => { for (const a of ["id", "k", "open"]) delete x.dataset[a]; });
    delete copy.dataset.id;
    t.className = "tx ldg-tab ldg-ghost"; t.setAttribute("aria-hidden", "true"); t.inert = true;
    Object.assign(t.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
    body.append(copy); t.append(body); panel.append(t);
    TX.play(t, [{ opacity: 1, transform: "none" }, { opacity: 1, transform: "translateX(-6px)", offset: .25 }, { opacity: 0, transform: "translateX(70px)" }],
      { duration: 480, easing: M.EASE.inout, fill: "both" }).then(() => t.remove());
  }
  /* measure, draw, move every row from its old place; roll the figures that changed */
  function shift(draw) {
    const old = new Map(), figs = figures(tbody), cap = frame.clientHeight;
    $$(tbody, "tr[data-id]").forEach(e => { const r = e.getBoundingClientRect(); if (onScreen(r)) [...e.children].forEach(c => { c._w = c.offsetWidth; }); old.set(e.dataset.id, { e, r }); });
    draw();
    let k = 0; const now = new Set();
    for (const e of $$(tbody, "tr[data-id]")) {
      now.add(e.dataset.id);
      const was = old.get(e.dataset.id), r = e.getBoundingClientRect();
      if (!was) { if (onScreen(r)) TX.play(e, [{ opacity: 0, transform: "translateY(-18px) scale(.97)" }, { opacity: 1, transform: "none" }], { duration: 450, easing: M.EASE.back, delay: Math.min(250 + k++ * 30, 1200) }); continue; }
      if (!onScreen(r) && !onScreen(was.r)) continue;
      const dy = Math.max(-cap, Math.min(cap, was.r.top - r.top));
      if (Math.abs(dy) > 1) TX.play(e, [{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 700, easing: M.EASE.inout, delay: Math.min(k++ * 12, 300) });
    }
    let gone = 0;
    old.forEach(({ e, r }, id) => { if (!now.has(id) && gone < 30 && onScreen(r)) { gone++; leave(e, r); } });
    roll(tbody, figs);
  }

  /* ---------- the table ---------- */
  const shown = () => rows.filter(r => company === "all" || r.ticker === company);

  function rowHtml(r) {
    const said = [r.target ? "target " + money(r.target) : "", r.why].filter(Boolean).join(" · ");
    const count = r.kind === "split" ? "×" + shares(r.ratio) : r.kind === "income" ? "—" : shares(r.shares);
    /* the warning stands next to the count that is wrong; the Amount column can be scrolled out of sight */
    const short = r.short ? `<span class="status-badge warn sm">${heldText(r.shares - r.short)} held</span> ` : "";
    const amount = r.kind === "split" ? `— <span class="hint">${cut(r.ratio)} for 1 · no money moves</span>`
      : r.kind === "income" ? `${money(r.amount, true)} <span class="hint">net of tax</span>`
      : (r.kind === "sell" ? `<span class="realised-note${r.realised >= 0 ? "" : " loss"}">${fig(r.id + ":r", r.realised || 0, "sig")} realised</span>&nbsp; ` : "") + money(r.shares * r.price);
    const label = `${KIND_LABEL[r.kind] || r.kind} ${r.ticker || "interest"}, ${r.date || "opening balance"}: open`;
    /* An undated row is one migrated from the old holdings-only file: there is
       no day to show, and inventing one would be the app telling a story. */
    return `<tr data-id="${M.esc(r.id)}"><td class="date"><button type="button" class="ldg-open" data-open="${M.esc(r.id)}" aria-label="${M.esc(label)}">${r.date || "opening balance"}</button></td>
      <td class="l">${badge(r)}</td><td class="l">${tag(r.ticker)}</td><td class="num">${short}${count}</td>
      <td class="num">${moves(r) ? money(r.price) : "—"}</td><td class="num">${moves(r) ? money(r.fee || 0) : "—"}</td><td class="num">${amount}</td>
      <td class="run">${r.ticker ? fig(r.id + ":s", r.shares_after || 0, "sh") : "—"}</td><td class="run">${r.shares_after > DUST ? fig(r.id + ":a", r.avg_after, "usd") : "—"}</td>
      <td class="l ldg-n">${said ? `<b>${M.esc(said)}</b>` : ""}${M.esc(r.note)}</td>
      <td class="strike"><button type="button" class="row-kill" data-kill="${M.esc(r.id)}" title="Remove this transaction" aria-label="Remove this transaction: ${M.esc(what(r))}">×</button></td></tr>`;
  }
  function tableHtml() {
    const at = document.activeElement, inside = tbody.contains(at) ? at.dataset : null;
    paintSortHeaders("tx");
    const list = sortRows("tx", shown(), TX_COLUMNS);
    tbody.innerHTML = list.length ? list.map(rowHtml).join("")
      : `<tr><td colspan="${COLUMNS}" class="tx-empty">No transactions yet. Record a buy and the position appears on its own.</td></tr>`;
    if (inside) { const b = inside.open ? opener(inside.open) : $$(tbody, "[data-kill]").find(x => x.dataset.kill === inside.kill); if (b) b.focus({ preventScroll: true }); }
  }
  const opener = (id) => (view === "line" ? mark.get(id) : $$(tbody, "[data-open]").find(b => b.dataset.open === id));

  /* ---------- the price lines ---------- */
  let G = null;                                   // the geometry on screen now; draw() paints any blend of two
  const node = new Map(), mark = new Map(), SVGNS = "http://www.w3.org/2000/svg";
  const closes = (t) => { const p = PRICE_CACHE.get(t); return (p && p.bars) || []; };
  const missing = () => tickers.filter(t => !PRICE_CACHE.has(t));

  /* Daily closes of every company traded, sold ones too; the same cache as the company page. */
  let loading = null;
  function loadCloses() {
    if (loading) return loading;
    const ask = missing();
    if (!ask.length) return Promise.resolve();
    loading = Promise.all(ask.map(async t => {
      try { PRICE_CACHE.set(t, await api("/api/prices?ticker=" + encodeURIComponent(t))); }
      catch (err) { PRICE_CACHE.set(t, { error: err.message || "unavailable" }); setTimeout(() => PRICE_CACHE.delete(t), 30000); }
    })).then(() => { loading = null; });
    return loading;
  }

  function avgSamples(own, t0, t1) {              // the average price after each trade, on today's scale, evenly over the axis
    const out = Array(NS).fill(null); let k = 0, a = null;
    for (let i = 0; i < NS; i++) {
      const t = t0 + (t1 - t0) * i / (NS - 1);
      while (k < own.length && (own[k].date ? dayNo(own[k].date) : t0) <= t + 1e-6) { a = own[k].shares_after > DUST ? own[k].avg_after / own[k].later : null; k++; }
      out[i] = a;
    }
    return out;
  }
  const priceAt = (r) => (moves(r) ? r.price : r.avg_after) / r.later;
  const pathOf = (vals, x, y) => { let d = "", pen = false; vals.forEach((v, i) => { if (v == null) { pen = false; return; } d += (pen ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1); pen = true; }); return d; };
  const mix = (a, b, k) => a + (b - a) * k;

  function geometry() {
    const W = lanes.clientWidth, wide = W > 640, days = rows.filter(r => r.date).map(r => dayNo(r.date));
    const t1 = Math.max(dayNo(today()), ...days), t0 = Math.min(t1 - 30, ...days);
    const on = tickers.filter(t => company === "all" || t === company), h = on.length === 1 ? (wide ? 420 : 380) : wide ? 122 : 172;
    const g = { W, t0, t1, gut: wide ? 172 : 0, head: wide ? 12 : 66, H: Math.max(1, on.length) * h + 26, lanes: {} };
    let top = 0;
    for (const t of tickers) {
      const own = rows.filter(r => r.ticker === t).reverse(), vis = on.includes(t);
      const bars = closes(t).filter(b => dayNo(b[0]) >= t0 - 4).map(b => [dayNo(b[0]), b[1]]);
      const vals = [...bars.map(b => b[1]), ...own.filter(r => moves(r) || r.shares_after > DUST).map(priceAt), ...own.filter(r => r.shares_after > DUST).map(r => r.avg_after / r.later)].filter(v => v > 0);
      const lo = vals.length ? Math.min(...vals) : 0, hi = vals.length ? Math.max(...vals) : 1, pad = (hi - lo) * .06 || hi * .05 || 1;
      g.lanes[t] = { top, h: vis ? h : 0, o: vis ? 1 : 0, lo: Math.max(0, lo - pad), hi: hi + pad, avg: avgSamples(own, t0, t1), bars, many: own.length > (on.length === 1 ? 45 : 14) };
      if (vis) top += h;
    }
    return g;
  }
  function blend(a, b, k) {
    const g = { ...b, H: mix(a.H, b.H, k), t0: mix(a.t0, b.t0, k), lanes: {} };
    for (const t of new Set([...Object.keys(a.lanes), ...Object.keys(b.lanes)])) {
      const y = b.lanes[t] || { ...a.lanes[t], o: 0, h: 0 }, x = a.lanes[t] || { ...y, o: 0 };
      g.lanes[t] = { many: y.many, bars: y.bars, avg: y.avg.map((v, i) => { const u = x.avg[i]; return u == null ? (k > .5 ? v : null) : v == null ? (k < .5 ? u : null) : mix(u, v, k); }) };
      for (const f of ["top", "h", "o", "lo", "hi"]) g.lanes[t][f] = mix(x[f], y[f], k);
    }
    return g;
  }
  function months(t0, t1) {
    const out = []; let d = new Date(t0 * 864e5); d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    while (d / 864e5 <= t1) {
      out.push([d / 864e5, d.getUTCMonth() ? d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }) : String(d.getUTCFullYear())]);
      d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    }
    return out;
  }
  function draw(g) {
    G = g; svg.setAttribute("width", g.W); svg.setAttribute("height", g.H); lanes.style.height = g.H + "px";
    const X = M.lin(g.t0, g.t1, g.gut + 58, g.W - 16);
    let axis = svg.querySelector(".ax");
    if (!axis) { axis = document.createElementNS(SVGNS, "g"); axis.setAttribute("class", "ax"); svg.prepend(axis); }
    const ms = months(g.t0, g.t1), need = ms.length / (g.W / 62), every = [1, 2, 3, 4, 6].find(n => n >= need) || 12;
    axis.innerHTML = ms.filter(([t]) => new Date(t * 864e5).getUTCMonth() % every === 0).map(([t, n]) => `<path d="M${X(t).toFixed(1)} 0V${(g.H - 22).toFixed(1)}"/><text x="${X(t).toFixed(1)}" y="${(g.H - 6).toFixed(1)}">${n}</text>`).join("");
    for (const [t, n] of node) if (!g.lanes[t]) { n.g.remove(); n.b.remove(); node.delete(t); }
    for (const [t, l] of Object.entries(g.lanes)) {
      let n = node.get(t);
      if (!n) {
        n = { g: document.createElementNS(SVGNS, "g"), b: M.el('<div class="ldg-lane"></div>') };
        n.g.innerHTML = '<path class="rule"/><path class="ldg-close"/><path class="ldg-avg" stroke-dasharray="6 4"/><text class="hi"/><text class="lo"/>';
        n.g.dataset.t = t; svg.append(n.g); lanes.append(n.b); node.set(t, n);
      }
      const y = l.y = M.lin(l.lo, l.hi, l.top + Math.max(l.h - 14, 0), l.top + Math.min(g.head, l.h)), [rule, close, avg, hi, lo] = n.g.children;
      n.g.style.opacity = n.b.style.opacity = l.o; n.b.style.visibility = l.o < .02 ? "hidden" : "";
      n.b.style.translate = `0 ${l.top}px`; n.b.style.width = (g.gut || g.W) + "px"; n.b.classList.toggle("flat", !g.gut);
      rule.setAttribute("d", `M0 ${(l.top + l.h).toFixed(1)}H${g.W}`);
      close.setAttribute("d", l.o ? pathOf(l.bars.map(b => b[1]), (i) => Math.max(X(g.t0), X(l.bars[i][0])), y) : "");
      avg.setAttribute("d", l.o ? pathOf(l.avg, (i) => X(g.t0 + (g.t1 - g.t0) * i / (NS - 1)), y) : "");
      const dp = l.hi < 20 ? 2 : 0;
      for (const [e, v, dy] of [[hi, l.hi, 9], [lo, l.lo, 0]]) { e.setAttribute("x", g.gut + 48); e.setAttribute("y", y(v) + dy); e.textContent = "$" + M.num(v, dp); }
    }
    for (const [, b] of mark) {
      const r = b._r, l = g.lanes[r.ticker]; if (!l) continue;
      const p = priceAt(r);
      b.style.translate = `${X(r.date ? dayNo(r.date) : g.t0).toFixed(1)}px ${l.y(p > 0 ? p : l.lo).toFixed(1)}px`;
      b.style.opacity = l.o; b.style.visibility = l.o < .02 ? "hidden" : ""; b.classList.toggle("dot", l.many);
    }
  }
  function marks() {
    for (const [id, b] of mark) if (!byId.has(id)) {
      mark.delete(id);
      TX.play(b, [{ scale: 1, opacity: 1 }, { scale: 1.5, opacity: 1, offset: .3 }, { scale: 0, opacity: 0 }], { duration: 450, easing: "ease-in-out" }).then(() => b.remove());
    }
    for (const r of rows) {
      if (!r.ticker) continue;
      let b = mark.get(r.id); const fresh = !b;
      if (fresh) { b = M.el('<button type="button" class="ldg-mark"><span></span></button>'); b.dataset.open = r.id; b.dataset.tip = r.id; lanes.append(b); mark.set(r.id, b); }
      b.className = "ldg-mark " + r.kind + (r.short ? " short" : "") + (b.classList.contains("dot") ? " dot" : "");
      b.firstChild.textContent = r.kind === "split" ? "×" + cut(r.ratio) : r.kind === "income" ? "$" : (r.kind === "buy" ? "+" : "−") + cut(r.shares);
      b._r = r; b.setAttribute("aria-label", `${KIND_LABEL[r.kind] || r.kind} ${r.ticker} ${r.date || "opening balance"}: open`);
      if (fresh && !line.hidden && !morphing) TX.play(b, [{ transform: "translateY(-40px) scale(.4)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 450, easing: M.EASE.back, delay: 350 });
    }
    /* Tab walks the marks in the order of the days, lane by lane */
    for (const t of tickers) rows.filter(r => r.ticker === t).reverse().forEach(r => { const b = mark.get(r.id); if (b !== document.activeElement) lanes.append(b); });
  }
  function labels() {
    for (const [t, n] of node) {
      const b = books[t]; if (!b) continue;
      const noLine = PRICE_CACHE.has(t) && !closes(t).length;
      n.b.innerHTML = `${tag(t)}<small>${M.esc(nameOf(t))}</small><span class="ldg-lv">${fig(t + ":s", b.shares, "sh")} shares</span><span class="ldg-lv">${b.shares > DUST ? fig(t + ":a", b.avg, "usd") + " average" : "no shares left"}</span>` +
        (b.sales ? `<span class="ldg-lv ${tone(b.realised)}">${fig(t + ":r", b.realised, "sig")} realised</span>` : "") + (noLine ? '<span class="ldg-lv">no price history</span>' : "");
    }
  }
  function layout(animate) {
    marks();
    const to = geometry(), from = G;
    if (!animate || !from) { draw(to); labels(); }
    else {
      const f = figures(lanes);
      draw(blend(from, to, 0)); labels(); roll(lanes, f);
      TX.tween((k) => draw(k === 1 ? to : blend(from, to, k)), { duration: 750, ease: "inout" });
    }
    const failed = tickers.filter(t => (PRICE_CACHE.get(t) || {}).error), wait = missing().length;
    $("tx-line-note").innerHTML = wait ? "Loading daily closes…"
      : failed.length ? `Daily closes did not arrive for ${M.esc(failed.join(", "))}. <button type="button" class="more-btn" id="tx-line-retry">Try again</button>`
      : "A mark sits on its date, at the price you got, on today’s side of any split. Click it for the whole trade." + (SERVER.demo ? " The demo trades are made up, so a mark can sit off the line." : "");
  }

  /* every visible row shrinks into its mark, and back */
  async function morph(to) {
    if (to === view) return;
    $$(panel, "[data-view]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.view === to)));
    view = to;
    if (to === "line" && missing().length) {
      const late = loadCloses().then(() => { if (view === "line" && !line.hidden) layout(true); });
      await Promise.race([late, new Promise(ok => setTimeout(ok, 900))]);     // cached closes are here at once; slow ones join later
      if (view !== "line") return;
    }
    if (panel.hidden) { swap(to); return; }
    morphing++;
    const h0 = stage.offsetHeight, box = frame.getBoundingClientRect();
    const clip = (r) => { const y = Math.max(box.top + 40, Math.min(box.bottom - 20, r.top)); return { left: r.left, top: y, width: r.width, height: r.height, out: y !== r.top }; };
    const boxes = () => { const o = new Map(); $$(tbody, "tr[data-id]").forEach(tr => o.set(tr.dataset.id, { row: clip(tr.getBoundingClientRect()), badge: clip(tr.querySelector(".badge").getBoundingClientRect()) })); return o; };
    const at = () => new Map([...mark].map(([id, b]) => [id, b.getBoundingClientRect()]));
    const ghost = (a, b, delay, out) => {
      const g = M.el('<i class="ldg-plate" aria-hidden="true"></i>');
      Object.assign(g.style, { left: a.left + "px", top: a.top + "px", width: a.width + "px", height: a.height + "px" }); panel.append(g);
      TX.play(g, [{ transformOrigin: "0 0", transform: "none", opacity: out ? .95 : .2 }, { transformOrigin: "0 0", transform: `translate(${b.left - a.left}px,${b.top - a.top}px) scale(${b.width / a.width},${b.height / a.height})`, opacity: out ? .2 : .95 }],
        { duration: 700, easing: M.EASE.inout, delay, fill: "both" }).then(() => g.remove());
    };
    let i = 0;
    if (to === "line") {
      const src = boxes(); swap(to); const dst = at();
      for (const [id, b] of mark) {
        const s = src.get(id), d = dst.get(id); if (!s || !d.width || s.row.out) continue;
        const wait = Math.min(i++ * 28, 420);
        TX.play(b, [{ transform: `translate(${s.badge.left + s.badge.width / 2 - d.left - d.width / 2}px,${s.badge.top + s.badge.height / 2 - d.top - d.height / 2}px)` }, { transform: "none" }], { duration: 750, easing: M.EASE.inout, delay: wait });
        if (!M.calm()) ghost(s.row, d, wait, true);
      }
      $$(svg, "g[data-t]").forEach((g, n) => { TX.draw(g.querySelector(".ldg-close"), { delay: 250 + Math.min(n * 60, 900) }); TX.play(g.querySelector(".ldg-avg"), [{ opacity: 0 }, { opacity: 1 }], { duration: 500, delay: 900 }); });
    } else {
      const src = at(); swap(to); const dst = boxes();
      $$(tbody, "tr[data-id]").forEach(tr => {
        const s = src.get(tr.dataset.id), d = dst.get(tr.dataset.id); if (d.row.out) return;
        const wait = Math.min(i++ * 28, 420);
        if (s && s.width && !M.calm()) { ghost(s, d.row, wait, false); TX.play(tr.querySelector(".badge"), [{ transform: `translate(${s.left - d.badge.left}px,${s.top - d.badge.top}px)` }, { transform: "none" }], { duration: 750, easing: M.EASE.inout, delay: wait }); }
        [...tr.children].forEach(td => { if (!td.querySelector(".badge")) TX.play(td, [{ opacity: 0 }, { opacity: 1 }], { duration: 350, delay: wait + 480 }); });
      });
    }
    TX.play(stage, [{ height: h0 + "px" }, { height: stage.offsetHeight + "px" }], { duration: 750, easing: M.EASE.inout });
    setTimeout(() => { morphing--; }, 900);
  }
  function swap(to) {
    frame.hidden = to === "line"; line.hidden = to !== "line";
    if (to === "line") layout(false); else tableHtml();
  }

  /* ---------- the whole tab ---------- */
  function renderTransactions() {
    const list = SERVER.transactions || [];
    $("tab-tx-count").textContent = list.length;
    if (panel.hidden) return;                       // drawn when it is opened
    /* render() also runs on every price fetch and keystroke elsewhere: nothing here depends on those */
    const stamp = JSON.stringify([SERVER.active, list, SERVER.undo, POSITIONS.map(p => [p.t, p.name, p.col])]);
    if (stamp === drawn) return;
    const other = owner !== SERVER.active, first = !drawn || other;
    drawn = stamp;
    if (other) { owner = SERVER.active; company = "all"; G = null; mark.forEach(b => b.remove()); mark.clear(); }
    rows = tradeRows(list); byId = new Map(rows.map(r => [r.id, r])); books = tradeBooks(rows);
    tickers = Object.keys(books).sort();            // a fixed order, so a change moves figures and not whole companies
    if (company !== "all" && !books[company]) company = "all";

    $("tx-bar").hidden = !rows.length;
    if (!rows.length && view === "line") { view = "table"; $$(panel, "[data-view]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.view === view))); swap(view); }
    renderActions(); renderOversold(); renderChips();
    if (view === "line") {
      if (missing().length) loadCloses().then(() => { if (view === "line") layout(true); });
      layout(!first);
    } else if (first) tableHtml(); else shift(tableHtml);
    const undated = rows.filter(t => !t.date).length;
    $("tx-note").textContent = undated ? plural(undated, "opening balance") + " carried over from before transactions were recorded." : "";
    $("tx-note").hidden = !undated;
    if (!entered) { entered = true; if (view === "table") TX.enter($$(tbody, "tr").slice(0, 20), { gap: 45, y: -14 }); }
  }

  const DID = { recorded: "recorded ", removed: "removed ", edited: "edited the note or target on " };
  function lastChange() {
    const u = SERVER.undo;
    if (!u) return "";
    return u.action === "imported" ? "imported " + plural(u.count, "XTB transaction") : (DID[u.action] || "") + what(u.row);
  }
  function renderActions() {
    const u = SERVER.undo, btn = $("btn-undo-tx");
    btn.disabled = !u || u.blocked;
    btn.title = u ? "" : "Nothing to undo since the app was started";
    $("tx-last").textContent = !u ? "" : u.blocked ? "The last change can no longer be undone: the ledger was changed outside the app since." : "Last change: " + lastChange() + ".";
  }
  function renderOversold() {
    const short = rows.filter(t => t.short), box = $("tx-oversold");
    box.hidden = !short.length;
    if (!short.length) { box.textContent = ""; return; }
    box.innerHTML = `<div><strong>More sold than held.</strong> ${short.slice(0, 6).map(t => `<button type="button" class="ldg-link" data-open="${M.esc(t.id)}">${M.esc(oversoldText({ ...t, held: t.shares - t.short }))}</button>`).join("; ")}` +
      `${short.length > 6 ? " and " + (short.length - 6) + " more" : ""}. Realised profit counts only the shares that were held. Record the missing buy, correct the dates or remove the sale.</div>`;
  }
  function renderChips() {
    const at = chips.contains(document.activeElement) ? document.activeElement.dataset.co : null;
    chips.innerHTML = [["all", "All", rows.length], ...tickers.map(t => [t, t, books[t].n])].map(([k, l, n]) =>
      `<button type="button" class="ldg-chip" data-co="${M.esc(k)}" aria-pressed="${k === company}">${k === "all" ? "" : `<i style="background:${colOf(k)}"></i>`}${M.esc(l)} <span class="num">${n}</span></button>`).join("");
    if (at) { const b = $$(chips, "[data-co]").find(x => x.dataset.co === at); if (b) b.focus({ preventScroll: true }); }
  }

  /* ---------- changing the ledger ----------
     Every change goes to the server, which answers with the new state and with
     what the change moved (positions.effect). One bar says it, on any tab. */
  const was = (x, f) => `<span class="was num">${F[f](x)}</span>`;
  function effectHtml(e, key) {
    const now = (k, x, f) => (key ? `<b>${fig(key + k, x, f)}</b>` : `<b class="num">${F[f](x)}</b>`), out = [];
    for (const { ticker: t, shares: [s0, s1], avg: [a0, a1] } of e.companies.slice(0, 5)) {
      const held = e.companies.length < 3 ? `shares ${was(s0, "sh")} → ${now(t + ":s", s1, "sh")}, ` : "";
      out.push(`<span class="ldg-i"><b class="tkr">${M.esc(t)}</b> ${held}${s1 <= DUST ? "no shares left" : s0 <= DUST ? `average ${now(t + ":a", a1, "usd")}` : Math.abs(a0 - a1) < .005 ? `average unchanged at <b class="num">${money(a1)}</b>` : `average ${was(a0, "usd")} → ${now(t + ":a", a1, "usd")}`}</span>`);
    }
    if (e.companies.length > 5) out.push(`<span class="ldg-i">${plural(e.companies.length - 5, "more position")} changed</span>`);
    const [r0, r1] = e.realised;
    out.push(`<span class="ldg-i">Realised total ${Math.abs(r0 - r1) < .005 ? `unchanged at <b class="num">${signed(r1)}</b>` : `${was(r0, "sig")} → ${now("real", r1, "sig")}`}</span>`);
    if (e.later) out.push(`<span class="ldg-i">${plural(e.later, "later row")} recomputed</span>`);
    if (e.sales.length) out.push(`<span class="ldg-i ldg-warn">More sold than held after this: ${M.esc(e.sales.slice(0, 4).map(oversoldText).join("; "))}${e.sales.length > 4 ? " and " + (e.sales.length - 4) + " more" : ""}</span>`);
    return out.join("");
  }

  const bar = M.el('<div class="ldg-impact" role="status" tabindex="-1" hidden></div>');
  document.body.append(bar);
  let barTimer = null;
  function say(title, effect) {
    const fresh = bar.hidden;
    bar.hidden = false;
    bar.innerHTML = `<div><strong>${M.esc(title)}</strong>${effect ? `<p>${effectHtml(effect, "bar:")}</p>` : ""}</div>${SERVER.undo && !SERVER.undo.blocked ? '<button type="button" class="btn" data-undo>Undo last change</button>' : ""}<button type="button" class="ldg-shut" data-shut aria-label="Close this message">✕</button>`;
    if (fresh) TX.play(bar, [{ transform: "translate(-50%,120%)", opacity: 0 }, { transform: "translate(-50%,0)", opacity: 1 }], { duration: 600 });
    if (effect) {
      const old = new Map([["bar:real", effect.realised[0]]]);
      for (const c of effect.companies) { old.set("bar:" + c.ticker + ":s", c.shares[0]); old.set("bar:" + c.ticker + ":a", c.avg[0]); }
      roll(bar, old);
    }
    if (document.activeElement === document.body) bar.focus({ preventScroll: true });     // what was clicked may be gone with its row
    clearTimeout(barTimer); barTimer = setTimeout(hideBar, 14000);
  }
  function hideBar() {
    clearTimeout(barTimer);
    if (bar.matches(":hover") || (bar.contains(document.activeElement) && document.activeElement !== bar)) { barTimer = setTimeout(hideBar, 4000); return; }
    shutBar();
  }
  const shutBar = () => TX.play(bar, [{ transform: "translate(-50%,0)", opacity: 1 }, { transform: "translate(-50%,120%)", opacity: 0 }], { duration: 320, easing: M.EASE.inout, fill: "none" }).then(() => { bar.hidden = true; });
  bar.addEventListener("click", (e) => { if (e.target.closest("[data-shut]")) { clearTimeout(barTimer); shutBar(); } else if (e.target.closest("[data-undo]")) undoLast(); });

  let undoing = false;
  async function undoLast() {
    if (undoing || !SERVER.undo) return;
    undoing = true;
    const title = "Undone: " + lastChange() + ".";
    try { const p = await api("/api/transactions/undo", {}); adopt(p); say(title, p.effect); }
    catch (err) { try { adopt(await api("/api/state")); } catch (_) { /* the message below says enough */ } say("Not undone: " + err.message + "."); }
    finally { undoing = false; }
  }

  /* ---------- windows ---------- */
  const foot = (buttons) => `<div class="ldg-foot">${buttons}</div>`;
  /* the window goes back into what opened it; a row drawn anew since then still gets the focus back */
  const window_ = (origin, title, html, id) => {
    const w = M.modal(origin, title, html, { cls: "ldg-win", onClose: () => { if (id && document.activeElement === document.body) { const b = opener(id); if (b) b.focus({ preventScroll: true }); } } });
    w.win.addEventListener("click", (e) => { if (e.target.closest("[data-x]")) w.close(); });
    return w;
  };

  /* removing: what it would move is asked of the server before anything is struck */
  async function removeInto(box, r, w) {
    box.innerHTML = `<p>Striking ${M.esc(what(r))} rewrites what follows it: shares, average price, profit and return are all recomputed from the transactions that remain.</p>
      <p class="buy-effect ldg-diff" aria-live="polite">Working out what changes…</p><p class="ldg-err" role="alert"></p>${foot('<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn btn-danger" data-go>Remove</button>')}`;
    box.querySelector("[data-x]").focus();
    box.querySelector("[data-go]").addEventListener("click", async (e) => {
      e.target.disabled = true;
      try { const p = await api("/api/transactions/delete", { id: r.id }); await w.close(); adopt(p); say("Removed: " + what(r) + ".", p.effect); }
      catch (err) { e.target.disabled = false; box.querySelector(".ldg-err").textContent = "Not removed: " + err.message; }
    });
    const diff = box.querySelector(".ldg-diff");
    try { diff.innerHTML = effectHtml(await api("/api/transactions/preview?without=" + encodeURIComponent(r.id))); }
    catch (err) { diff.textContent = "What it would change could not be worked out: " + err.message; }
  }
  function askRemove(origin, id) {
    const r = byId.get(id); if (!r) return;
    const w = window_(origin, "Remove this transaction?", "<div></div>", id);
    removeInto(w.win.querySelector(".mo-body > div"), r, w);
  }

  /* ---------- one trade: then and now ---------- */
  function facts(r) {
    const p = [["Date", r.date || "opening balance"], ["Type", KIND_LABEL[r.kind] || r.kind], ["Ticker", M.esc((r.ticker || "interest") + (nameOf(r.ticker) ? " · " + nameOf(r.ticker) : ""))]];
    if (r.kind === "split") p.push(["Shares", "×" + shares(r.ratio)], ["Amount", cut(r.ratio) + " for 1 · no money moves"]);
    else if (r.kind === "income") p.push(["Amount", signed(r.amount) + " net of tax"]);
    else p.push(["Shares", shares(r.shares)], ["Price", money(r.price)], ["Commission", money(r.fee || 0)], ["Amount", money(r.shares * r.price)]);
    if (r.kind === "sell") p.push(["Realised", `<span class="${tone(r.realised)}">${signed(r.realised || 0)}</span>`]);
    if (r.basis) p.push(["Bought at (this lot)", money(r.basis)]);
    if (r.ticker) p.push(["Shares held after", shares(r.shares_after)], ["Average price after", r.shares_after > DUST ? money(r.avg_after) : "—"]);
    if (r.short) p.push(["Held when sold", heldText(r.shares - r.short)]);
    p.push(["Note", M.esc(r.note || "—")]);
    return `<dl class="ldg-facts">${p.map(([k, x]) => `<div><dt>${k}</dt><dd class="num">${x}</dd></div>`).join("")}</dl>`;
  }

  function openTrade(origin, id) {
    const r = byId.get(id); if (!r) return;
    const priced = moves(r), sign = r.kind === "split" ? splitSays(r) : r.kind === "income" ? incomeSays(r) : "";
    const w = window_(origin, `${KIND_LABEL[r.kind] || r.kind} ${r.ticker || "interest"}, ${r.date ? M.day(r.date, { month: "long", year: "numeric" }) : "opening balance"}`,
      `${priced ? '<div class="ldg-val" aria-live="polite"></div>' : sign}
       <form class="ldg-form ldg-plan" novalidate>${priced ? `<div class="field"><label for="ldg-target">Target price <span class="hint">optional</span></label><input type="number" id="ldg-target" step="any" min="0" placeholder="none" value="${r.target || ""}"></div>` : ""}
         <div class="field full"><label for="ldg-why">Why <span class="hint">optional, in your words</span></label><textarea id="ldg-why" rows="2" maxlength="2000">${M.esc(r.why || "")}</textarea></div>
         <div class="full ldg-saveline"><button class="btn btn-primary" type="submit" disabled>Save</button><span class="hint" role="status"></span></div></form>
       <h3>This row in the ledger</h3>${facts(r)}<div class="ldg-kill">${foot('<button type="button" class="btn btn-remove" data-ask>Remove…</button>')}</div>`, id);
    const q = (s) => w.win.querySelector(s), form = q("form"), save = q("[type=submit]"), said = q(".ldg-saveline .hint"), box = q(".ldg-val");
    if (priced) loadValue(box, r, form);

    const typed = () => ({ target: priced ? q("#ldg-target").value : "", why: q("#ldg-why").value.trim() });
    let kept = typed();
    const changed = () => { const t = typed(); return t.target !== kept.target || t.why !== kept.why || (priced && q("#ldg-target").validity.badInput); };
    form.addEventListener("input", () => { save.disabled = !changed(); said.textContent = ""; said.classList.remove("ldg-err"); });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const t = typed(), bad = (text) => { said.textContent = text; said.classList.add("ldg-err"); };
      if (priced && (q("#ldg-target").validity.badInput || (t.target && !(parseFloat(t.target) > 0)))) return bad("A target price must be a number above zero. Empty it to have none.");
      save.disabled = true;
      try { adopt(await api("/api/valuation", { id: r.id, ...t })); }
      catch (err) { save.disabled = false; return bad("Not saved: " + err.message); }
      kept = t; save.disabled = !changed(); said.textContent = "Saved with the transaction.";
      if (priced && w.win.isConnected) loadValue(box, byId.get(r.id) || r, form, true);
    });
    q("[data-ask]").addEventListener("click", () => {
      const b = q(".ldg-kill"); b.innerHTML = "<h3>Remove this transaction?</h3><div></div>";
      removeInto(b.lastChild, byId.get(r.id) || r, w); b.scrollIntoView({ block: "nearest", behavior: M.still() ? "auto" : "smooth" });
    });
  }

  /* what makes sense for a split and for income is in the ledger itself */
  function before(r) {                             // the row of this company that came just before
    return rows.filter(x => x.ticker === r.ticker && x.seq < r.seq).sort((a, b) => b.seq - a.seq)[0] || { shares_after: 0, avg_after: 0 };
  }
  const pairs = (list) => `<table class="ldg-cmp"><thead><tr><th></th><th scope="col">Before</th><th scope="col">After</th></tr></thead><tbody>${list.map(([k, a, b]) => `<tr><th scope="row">${k}</th><td><b class="num">${a}</b></td><td><b class="num">${b}</b></td></tr>`).join("")}</tbody></table>`;
  function splitSays(r) {
    const b = before(r), held = b.shares_after > DUST, old = rows.filter(x => x.ticker === r.ticker && moves(x) && x.seq < r.seq).length;
    return `<p>Each old share became ${cut(r.ratio)}. No money moved: the position was worth exactly what it was worth.</p>` +
      (held ? pairs([["Shares held", shares(b.shares_after), shares(r.shares_after)], ["Average price", money(b.avg_after), money(r.avg_after)], ["Paid for the position", money(b.shares_after * b.avg_after), money(r.shares_after * r.avg_after)]])
        : "<p>Nothing was held on that day, so it changed nothing here.</p>") +
      (old ? `<p class="hint">${plural(old, "earlier trade")} in ${M.esc(r.ticker)} ${old === 1 ? "keeps the price" : "keep the prices"} typed on the old scale; the windows of those trades convert them.</p>` : "");
  }
  function incomeSays(r) {
    if (!r.ticker) return `<p>Interest on free funds, net of its tax: <b class="num">${signed(r.amount)}</b>. It belongs to no company and counts as profit.</p>`;
    const held = r.shares_after > DUST, cost = r.shares_after * r.avg_after;
    const same = rows.filter(x => x.kind === "income" && x.ticker === r.ticker), all = same.reduce((a, x) => a + x.amount, 0);
    return `<p>${r.amount >= 0 ? "Paid by" : "Taken back by"} ${M.esc(r.ticker)}, net of the tax withheld. It counts as profit and leaves shares and average price alone.</p><dl class="ldg-facts">` +
      [["Amount", signed(r.amount)], ...(held ? [["Per share held", (r.amount < 0 ? MINUS : "") + "$" + Math.abs(r.amount / r.shares_after).toFixed(4)], ["Against what the position cost", pct(r.amount / cost * 100, 2)]] : []),
        ["All income from " + M.esc(r.ticker), signed(all) + (same.length > 1 ? " in " + same.length : "")]].map(([k, v]) => `<div><dt>${k}</dt><dd class="num">${v}</dd></div>`).join("") + "</dl>";
  }

  /* ---------- the valuation table ---------- */
  async function loadValue(box, r, form, quiet) {
    if (!quiet) box.innerHTML = '<p class="ldg-msg">Reading the filings known on that day…</p>';
    try {
      const v = await api("/api/valuation?id=" + encodeURIComponent(r.id));
      if (!box.isConnected) return;
      const open = box.querySelector("details[open]");
      box.innerHTML = valueHtml(r, v);
      if (open) box.querySelector("details").open = true;
      if (!quiet) TX.enter($$(box, "tbody tr"), { gap: 40, y: 8, duration: 450 });
    } catch (err) {
      if (!box.isConnected) return;
      box.innerHTML = `<p class="ldg-msg">The valuation could not be worked out: ${M.esc(err.message)} <button type="button" class="more-btn" data-again>Try again</button></p>`;
    }
    const again = box.querySelector("[data-again]"), aim = box.querySelector("[data-aim]");
    if (again) again.addEventListener("click", () => loadValue(box, r, form));
    if (aim) aim.addEventListener("click", () => { const i = form.querySelector("#ldg-target"); i.focus(); i.scrollIntoView({ block: "center", behavior: M.still() ? "auto" : "smooth" }); });
  }
  const link = (s) => (/^https:\/\/www\.sec\.gov\//.test(s.url || "") ? `<a href="${M.esc(s.url)}" target="_blank" rel="noopener noreferrer">${M.esc(s.form)} filed ${M.esc(day(s.filed))}</a>` : `${M.esc(s.form)} filed ${M.esc(day(s.filed))}`);
  const filings = (src) => [...new Map(src.map(s => [s.accn, s])).values()].sort((a, b) => b.filed.localeCompare(a.filed));
  const from = (src) => { const f = filings(src); return link(f[0]) + (f.length > 1 ? " + " + (f.length - 1) + " earlier" : ""); };
  const times = (v) => (v >= 100 ? Math.round(v).toLocaleString("en-US") : v.toFixed(1)) + "×";
  const COUNT = { cover: "on the cover of the filing", average: "average of the last quarter, as there is no single count of all share classes", "balance sheet": "on the balance sheet" };

  function valueHtml(r, v) {
    const D = v.day, N = v.now, last = v.last, ratio = (a, b) => (a && b && a.v > 0 && b.v > 0 ? pct((b.v / a.v - 1) * 100, 1) : ""), diff = (a, b) => (a && b ? points(b.v - a.v, 1) : "");
    const cell = (big, small, cls) => `<td><b class="num ${cls || ""}">${big}</b>${small ? `<small>${small}</small>` : ""}</td>`;
    const none = (why) => cell("—", why);
    const off = v.scale === null ? "left out, see the note above" : "";
    const no = (f, text) => (f && f.shares ? off || text : f ? "the filings give no share count" : "");
    const cap = (f) => (!f ? none("") : f.cap ? cell(bigMoney(f.cap.v), `${bigMoney(f.shares.v).slice(1)} shares${Math.abs(f.shares.split - 1) > 1e-9 ? " × " + cut(f.shares.split) + " for the split" : ""}<br>${from(f.cap.src)}`) : none(no(f, "no price")));
    const ps = (f) => (!f ? none("") : f.ps ? cell(times(f.ps.v), `${bigMoney(f.revenue.v)} revenue to ${day(f.revenue.end)}<br>${from(f.revenue.src)}`) : none(f.revenue ? no(f, "no price") : "no revenue on file for the last four quarters"));
    const pe = (f) => {
      if (!f) return none("");
      if (!f.net) return none("no net income on file for the last four quarters");
      const src = `to ${day(f.net.end)}<br>${from(f.net.src)}`;
      if (f.net.v <= 0) return cell("Loss", `${bigMoney(Math.abs(f.net.v))} lost in four quarters ${src}`);
      return f.pe ? cell(times(f.pe.v), `${bigMoney(f.net.v)} earned ${src}`) : none(no(f, "no price"));
    };
    const rate = (k, sign) => (f) => (!f ? none("") : f[k] ? cell(sign ? pct(f[k].v, 1) : f[k].v.toFixed(1) + "%", `quarter to ${day(f[k].end)}<br>${from(f[k].src)}`) : none("not on file"));
    const line = (name, hint, f, change) => `<tr><th scope="row">${name}<small>${hint}</small></th>${f(D)}${f(N)}<td class="ldg-ch num">${change || "—"}</td></tr>`;
    const rowsOf = [
      `<tr><th scope="row">Price<small>per share</small></th>${cell(money(v.paid), (r.kind === "buy" ? "you paid" : "you got") + (v.close && v.scale ? "; close " + money(v.close * v.scale) : ""))}` +
        `${last ? cell(money(last.price), M.esc(stampText(last)) + (last.source ? " · " + M.esc(last.source) : "")) : none("no price")}<td class="ldg-ch num ${v.change === null || r.kind === "sell" ? "" : tone(v.change)}">${v.change === null ? "—" : pct(v.change, 1)}</td></tr>`];
    if (D || N) rowsOf.push(
      line("Market value", "price × shares", cap, D && N && ratio(D.cap, N.cap)), line("P/S", "to a year’s revenue", ps, D && N && ratio(D.ps, N.ps)), line("P/E", "to a year’s net income", pe, D && N && ratio(D.pe, N.pe)),
      line("Revenue growth", "last quarter, on the year", rate("growth", true), D && N && diff(D.growth, N.growth)), line("Gross margin", "last quarter", rate("margin"), D && N && diff(D.margin, N.margin)));
    const up = v.upside;
    rowsOf.push(up ? `<tr><th scope="row">Upside<small>to your target</small></th>${cell(pct(up.day, 1), "to " + money(v.target))}${up.now === null ? none(off || "no price") : cell(pct(up.now, 1), "to " + money(v.target / v.scale))}<td class="ldg-ch num">${up.now === null ? "—" : points(up.now - up.day, 1)}</td></tr>`
      : '<tr><th scope="row">Upside<small>to your target</small></th><td colspan="3" class="l"><button type="button" class="more-btn" data-aim>Add a target price</button><small>It is only counted from a price you type.</small></td></tr>');
    const splits = v.splits.length && v.scale !== 1 && v.scale !== null
      ? `<p class="ldg-msg">Split ${v.splits.map(s => cut(s.ratio) + " for 1 on " + day(s.date)).join(" and ")}: ${money(v.paid)} then is ${money(v.paid / v.scale)} on today’s scale${v.target ? ", and the target is on the same side as the price of the trade" : ""}.</p>` : "";
    const said = [v.reason, r.date ? v.reason_day : D || N ? "This opening balance has no date, so there is no day to look up." : "", v.stale ? "The SEC did not answer just now, so these are the filings saved last time." : ""].filter(Boolean);
    return (v.warn ? `<p class="ldg-warnbox">${M.esc(v.warn)}</p>` : "") + splits + said.map(t => `<p class="ldg-msg">${M.esc(t)}</p>`).join("") +
      `<table class="ldg-cmp"><thead><tr><th><span class="sr-only">Figure</span></th><th scope="col">On the day</th><th scope="col">Now</th><th scope="col">Change</th></tr></thead><tbody>${rowsOf.join("")}</tbody></table>` + howHtml(v);
  }
  /* the arithmetic with its numbers, and every filing behind it */
  function howHtml(v) {
    const parts = [["On the day", v.day, v.scale ? v.paid / v.scale : null], ["Now", v.now, v.last && v.last.price]].filter(([, f]) => f);
    if (!parts.length) return "";
    const one = ([name, f, price]) => {
      const li = [], n = f.shares;
      if (f.cap) li.push(`Market value: ${money(price)} × ${Math.round(n.v * n.split).toLocaleString("en-US")} shares (${COUNT[n.how]}) = ${bigMoney(f.cap.v)}`);
      if (f.ps) li.push(`P/S: ${bigMoney(f.cap.v)} ÷ ${bigMoney(f.revenue.v)}, ${f.revenue.how === "fiscal year" ? "the fiscal year" : "four quarters"} to ${day(f.revenue.end)}`);
      if (f.pe && f.pe.v) li.push(`P/E: ${bigMoney(f.cap.v)} ÷ ${bigMoney(f.net.v)} net income`);
      const all = filings(["shares", "revenue", "net", "growth", "margin"].flatMap(k => (f[k] ? f[k].src : [])));
      return `<h4>${name}</h4><ul>${li.map(t => `<li>${t}</li>`).join("")}<li>Filings used: ${all.map(link).join(", ")}</li></ul>`;
    };
    return `<details class="ldg-how"><summary>How it is counted</summary><p>Only filings made on or before the day of the trade count for that day, with the numbers as they stood then. A quarter missing from a report of its own is the year minus nine months.</p>${parts.map(one).join("")}</details>`;
  }

  /* ---------- recording: one form for a buy, a sale and a split ----------
     The Buy… and Sell… buttons open it for a trade as it happens; Record
     transaction… for one from last year, or a split, which has no price at all.
     The arithmetic is said out loud before it is committed: an average price that
     moved without you seeing it move is how a portfolio stops matching the broker. */
  function tradeForm(origin, mode, prefill) {
    const record = mode === "record", sale = mode === "sell", title = { record: "Record transaction", buy: "Buy", sell: "Sell" }[mode];
    const opt = (v, t) => `<option value="${M.esc(v)}">${M.esc(t)}</option>`, held = POSITIONS.filter(p => p.t && p.s > DUST);
    const field = (id, label, input, more) => `<div class="field ${more || ""}" data-f="${id}"><label for="ldg-${id}">${label}</label>${input}</div>`;
    const num = (id, ph) => `<input type="number" id="ldg-${id}" step="any" min="0" placeholder="${ph}">`, later = '<span class="hint">optional</span>';
    const w = window_(origin, title, `<form novalidate><div class="ldg-form">
      ${record ? field("type", "Type", `<select id="ldg-type">${opt("buy", "Buy")}${opt("sell", "Sell")}${opt("split", "Split")}</select>`) : ""}
      ${sale ? field("tkr", "Ticker", `<select id="ldg-tkr">${held.map(p => opt(p.t, p.t + " — " + shortName(p.name) + " · " + shares(p.s))).join("")}</select>`)
        : field("tkr", "Ticker", `<input type="text" id="ldg-tkr" list="ldg-known" autocomplete="off" spellcheck="false" placeholder="AAPL"><datalist id="ldg-known">${POSITIONS.filter(p => p.t).map(p => `<option value="${M.esc(p.t)}" label="${M.esc(p.name)}">`).join("")}</datalist>`)}
      ${field("sh", "Shares", num("sh", "0.0000"))}${field("pr", sale ? "Price received, per share" : record ? "Price (USD)" : "Price paid, per share", num("pr", "0.00"))}
      ${field("fee", "Commission " + later, num("fee", "0.00"))}${field("ra", "New shares per old share", num("ra", "10"))}
      ${field("date", "Date", `<input type="date" id="ldg-date" value="${today()}" max="${today()}">`)}
      ${field("name", "Company " + later, '<input type="text" id="ldg-name" autocomplete="off" placeholder="its name, for a new ticker">')}
      ${field("target", "Target price " + later, num("target", "none"))}
      ${field("why", 'Why <span class="hint">optional, in your words</span>', '<textarea id="ldg-why" rows="2" maxlength="2000"></textarea>', "full")}
      <p class="buy-effect full" aria-live="polite"></p></div><p class="ldg-err" role="alert"></p>
      ${foot(`<button type="button" class="btn" data-x>Cancel</button><button class="btn ${mode === "buy" ? "btn-buy-go" : sale ? "btn-sell-go" : "btn-primary"}" type="submit">${title}</button>`)}</form>`);
    const q = (s) => w.win.querySelector(s), g = (id) => q("#ldg-" + id), box = q(".buy-effect"), err = q(".ldg-err"), go = q("[type=submit]"), form = q("form");
    if (prefill) g("tkr").value = prefill;

    /* what is typed as a request, or a sentence saying what is missing */
    function read() {
      const kind = record ? g("type").value : mode, split = kind === "split", ticker = g("tkr").value.trim().toUpperCase(), p = POSITIONS.find(x => x.t === ticker), own = p ? p.s : 0;
      const show = { sh: !split, pr: !split, fee: !split, target: !split, ra: split, name: kind === "buy" && ticker && !p };
      for (const [k, on] of Object.entries(show)) q(`[data-f="${k}"]`).hidden = !on;
      if (record) go.textContent = "Record " + kind;
      const no = (why, html) => ({ why, html: html || M.esc(why) });
      if (sale && !held.length) return no("Nothing is held in this portfolio, so there is nothing to sell.");
      if (!ticker) return no("Type a ticker." + (kind === "buy" ? " One you already hold adds to it; a new one starts a position." : ""));
      const date = g("date").value, late = date && rowsNow().some(t => t.date && t.date > date), body = { ticker, date, why: g("why").value.trim() };
      if (g("date").validity.badInput || (date && date > today())) return no("The date cannot be in the future.");
      if (split) {
        body.ratio = parseFloat(g("ra").value);
        if (!(body.ratio > 0)) return no("How many shares each old share becomes: 10 for a 10-for-1 split.");
        return { kind, path: "/api/split", body, html: own > DUST ? "No money moves: the position is worth exactly what it was worth." : `${M.esc(ticker)} is not held. The split will be recorded and will apply to whatever transactions you enter before it.` };
      }
      body.shares = parseFloat(g("sh").value); body.price = parseFloat(g("pr").value); body.fee = parseFloat(g("fee").value) || 0;
      if (!(body.shares > 0) || !(body.price > 0)) return no("Shares and the price per share are both needed.", own > DUST
        ? `You hold <b>${shares(own)}</b> ${M.esc(ticker)} at an average of <b>${money(p.c)}</b>. Enter the shares and the price.` : kind === "buy" ? `${M.esc(ticker)} is not in this portfolio yet, so this will start a position.` : "");
      if (kind === "sell" && body.shares > own + 1e-9) return no(own > DUST ? `You hold only ${shares(own)} ${ticker}: ${shares(body.shares)} cannot be sold.` : `${ticker} is not held, so there is nothing to sell.`);
      if (g("target").validity.badInput || g("target").value && !(parseFloat(g("target").value) > 0)) return no("A target price must be a number above zero, or empty.");
      if (g("target").value) body.target = parseFloat(g("target").value);
      if (kind === "buy" && !p) body.name = g("name").value.trim();
      const money_ = body.shares * body.price + (kind === "buy" ? body.fee : -body.fee);
      return { kind, path: "/api/" + kind, body, html: `${kind === "buy" ? "Paying" : "Receiving"} <b>${money(money_)}</b> for ${shares(body.shares)} ${M.esc(ticker)} at ${money(body.price)}${body.fee ? " · commission " + money(body.fee) : ""}.` +
        (body.target ? ` Your target is <b>${pct((body.target / body.price - 1) * 100, 1)}</b> from this price.` : "") + " " +
        (late ? "This is dated before transactions already on file, so it is inserted into the history and everything after it is recomputed."
          : kind === "sell" ? `A sale does not move the average price: the difference against it (${pct((body.price / p.c - 1) * 100, 1)}) becomes realised profit.`
          : p && own > DUST ? "The average price becomes the weighted average of this purchase and the ones before it." : "") };
    }
    const rowsNow = () => SERVER.transactions || [];
    let asked = 0, timer = null;
    function effect() {
      const t = read(), n = ++asked;
      err.textContent = ""; clearTimeout(timer);
      box.innerHTML = t.html;
      if (!t.path) return;
      box.insertAdjacentHTML("beforeend", '<span class="ldg-diff"></span>');
      timer = setTimeout(async () => {                      // the server folds the whole ledger with this row in it
        const { why, target, name, ...f } = t.body;
        try { const e = await api("/api/transactions/preview?" + new URLSearchParams({ ...f, kind: t.kind })); if (n === asked && box.isConnected) box.querySelector(".ldg-diff").innerHTML = effectHtml(e); }
        catch (_) { /* the sentence above stands; saving will say what is wrong */ }
      }, 180);
    }
    form.addEventListener("input", effect);
    /* The last price is a convenience, not the truth: it fills the field only while
       it is empty, and what you actually paid always wins. An old trade gets none. */
    g("tkr").addEventListener("change", () => {
      const p = POSITIONS.find(x => x.t === g("tkr").value.trim().toUpperCase());
      if (!record && p && p.price && !g("pr").value) { g("pr").value = p.price; effect(); }
    });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (go.disabled) return;
      const t = read();
      if (!t.path) { err.textContent = t.why; return; }
      go.disabled = true;
      try {
        const p = await api(t.path, t.body);
        await w.close();
        adopt(p);
        say("Recorded: " + what({ ...t.body, kind: t.kind }) + ".", p.effect);
        if (!record && panel.hidden && typeof jumpToRow === "function") jumpToRow(t.body.ticker);
      } catch (x) { go.disabled = false; err.textContent = "Not recorded: " + x.message; }
    });
    effect();
    (record ? g("type") : prefill || sale ? g("sh") : g("tkr")).focus();
  }

  /* ---------- XTB statement import ---------- */
  function openImport(origin) {
    const w = window_(origin, "Import XTB statement", `<p>Reads an XTB account statement (.xlsx), checks its own totals against the broker’s and skips what is already in the ledger. Nothing is written when they do not agree. An import can be taken back with Undo last change.</p>
      <div class="field"><label for="ldg-file">Statement file</label><input type="file" id="ldg-file" accept=".xlsx"></div>
      <pre class="ldg-log" aria-live="polite" tabindex="0" hidden></pre>${foot('<button type="button" class="btn" data-x>Close</button>')}`);
    const log = w.win.querySelector(".ldg-log"), input = w.win.querySelector("input"), write = (t) => { log.hidden = false; log.textContent = t; };
    input.focus();
    input.addEventListener("change", async () => {
      const file = input.files[0];
      if (!file) return;
      input.disabled = true; write("Importing " + file.name + "…");
      try {
        const url = await new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = () => no(f.error); f.readAsDataURL(file); });
        const p = await api("/api/import/xtb", { file: url.slice(url.indexOf(",") + 1) });
        adopt(p); write(p.log);
        if (p.undo && p.undo.action === "imported") say("Imported from " + file.name + ".", p.effect);
      } catch (err) { write("Not imported.\n\n" + err.message); }
      input.disabled = false; input.value = "";              // so the same file can be picked again
    });
  }

  /* ---------- wiring ---------- */
  wireSorting("tx", TX_COLUMNS, () => shift(tableHtml));
  $("btn-buy").addEventListener("click", (e) => tradeForm(e.currentTarget, "buy"));
  $("btn-sell").addEventListener("click", (e) => tradeForm(e.currentTarget, "sell"));
  $("btn-record-tx").addEventListener("click", (e) => tradeForm(e.currentTarget, "record"));
  $("btn-import-xtb").addEventListener("click", (e) => openImport(e.currentTarget));
  $("btn-undo-tx").addEventListener("click", undoLast);
  panel.addEventListener("click", (e) => {
    const t = e.target, kill = t.closest("[data-kill]"), open = t.closest("[data-open]"), v = t.closest("[data-view]"), c = t.closest("[data-co]"), row = t.closest("tr[data-id]");
    M.tip("");
    if (kill) return askRemove(kill, kill.dataset.kill);
    if (open) return openTrade(row || open, open.dataset.open);
    if (v) return void morph(v.dataset.view);
    if (c) {
      if (c.dataset.co === company) return;
      company = c.dataset.co; $$(chips, "[data-co]").forEach(b => b.setAttribute("aria-pressed", String(b === c)));
      return view === "line" ? layout(true) : shift(tableHtml);
    }
    if (t.closest("#tx-line-retry")) { tickers.forEach(x => { if ((PRICE_CACHE.get(x) || {}).error) PRICE_CACHE.delete(x); }); const p = loadCloses(); layout(false); return void p.then(() => layout(true)); }
    if (row && !String(getSelection())) openTrade(row, row.dataset.id);
  });
  /* hover or focus on a mark shows its row */
  const over = (e) => {
    const m = e.target.closest && e.target.closest("[data-tip]"), r = m && byId.get(m.dataset.tip);
    if (!r) return M.tip("");
    const b = m.getBoundingClientRect(), body = r.kind === "split" ? "×" + shares(r.ratio) : r.kind === "income" ? signed(r.amount) + " net of tax" : `${shares(r.shares)} at ${money(r.price)} = ${money(r.shares * r.price)}`;
    M.tip(`<b>${r.date || "opening balance"} · ${KIND_LABEL[r.kind] || M.esc(r.kind)} ${M.esc(r.ticker)}</b><br><span class="num">${body}</span>${r.kind === "sell" ? `<br><span class="num">${signed(r.realised || 0)} realised</span>` : ""}${r.short ? `<br>${heldText(r.shares - r.short)} held` : ""}<br><span class="num">After: ${shares(r.shares_after)}${r.shares_after > DUST ? " at " + money(r.avg_after) : ""}</span>`, b.left + b.width / 2, b.top);
  };
  lanes.addEventListener("mouseover", over); lanes.addEventListener("focusin", over);
  lanes.addEventListener("mouseleave", () => M.tip("")); lanes.addEventListener("focusout", () => M.tip(""));
  window.addEventListener("tabshown", (e) => { if (e.detail === "tx" && SERVER) renderTransactions(); });
  let width = 0;
  new ResizeObserver(() => { const w = lanes.clientWidth; if (w && Math.abs(w - width) > 1) { width = w; if (view === "line" && !line.hidden && G) draw(geometry()); } }).observe(lanes);

  Object.assign(window, { renderTransactions, openTx: () => tradeForm($("btn-record-tx"), "record"), openBuy: (t) => tradeForm(document.activeElement, "buy", t), openSell: (t) => tradeForm(document.activeElement, "sell", t) });
})();

if (typeof module !== "undefined") module.exports = { tradeRows, tradeBooks, bigMoney };
