"use strict";

/* The charts of a company page. The page has one large drawing area, and the
   figure you press turns into its history there, so every chart can say what its
   outline is and start from the outline of the one before it:

     coPlot      bars and lines from a list of periods (company.js and financials.js make the lists)
     coSegments  two or more periods split into parts, in dollars or as shares
     coPrice     daily closes from /api/prices against your average price day by day
                 (/api/history), with your buys and sales at the price you got

   Each returns { grow() the entrance, shape() its outline, morph(f) from outline
   f }, and redraws itself when its box changes width. Drawn at true pixels, so
   the labels keep their size on a phone. Plain SVG; CO, esc and say come from
   company.js, the bar and line geometry from financials.js. */

const mixOf = (a, b, k) => a + (b - a) * k;
const within = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/* Calls draw() again whenever the box has a new width; stops with the page or the box. */
function onResize(box, width, draw) {
  const ro = new ResizeObserver(() => {
    if (!box.isConnected) return ro.disconnect();
    if (box.clientWidth && Math.abs(box.clientWidth - width()) > 1) draw();
  });
  ro.observe(box);
  CO.signal.addEventListener("abort", () => ro.disconnect());
}

/* The large chart stands as tall as the rail beside it; on a phone it takes less of the screen. */
const stageHeight = (w) => (w > 640 ? 480 : 340);

/* spec: { title, h (else the height of the stage), items: [{name, name2, v, lo, hi, label, tone, tip, group}],
           lines: [{vals, tone, fmt}] instead of bars, band: {name, vals, fmt} a line on its own scale above them,
           axis: v => text for gridlines, click: i => …, ask: what a press does }
   `group` says which bars belong together when set() swaps quarters for years. */
function coPlot(box, spec) {
  let S = spec, G;
  box.classList.add("cx-plot");
  const all = (s) => [...box.querySelectorAll(s)];

  function build() {
    const W = Math.max(220, box.clientWidth || 600), n = S.items.length, R = 2, band = S.band && S.band.vals.some(v => v !== null) ? S.band : null;
    const T = (band ? 74 : 0) + 24, H = S.h || stageHeight(W), vals = S.items.map(i => i.v), low = !S.lines && vals.some(v => v < 0) ? 14 : 0;
    const B = (S.items.some(i => i.name2) ? 38 : 22) + low, high = Math.max(0, ...S.items.flatMap(i => [i.v || 0, i.hi || 0]));
    const hi = S.axis ? niceMax(high * 1.05) : high, L = S.axis ? Math.max(...[1, 2, 3, 4].map(i => S.axis(hi * i / 4).length)) * 6.8 + 14 : 2;
    const geo = { W, H, L, R, T, B, bar: 84, hi };
    const bars = S.lines ? null : finBars(vals, geo), lines = S.lines ? finLines(S.lines.map(l => l.vals), geo) : null;
    const slot = (W - L - R) / n, X = (i) => L + slot * (i + .5), y = (lines || bars).y;
    const every = (key) => Math.max(1, Math.ceil((Math.max(...S.items.map(i => String(i[key] || "").length)) * 6.8 + 5) / slot));
    const named = new Set(finLabelIdx(n, every("name"))), told = new Set(finLabelIdx(n, every("label")));
    let s = "";
    if (S.axis) for (let i = 0; i <= 4; i++) {
      const v = geo.hi * i / 4;
      s += `<line class="cx-grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="cx-ax" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${esc(S.axis(v))}</text>`;
    } else { const base = lines ? H - B : bars.zero; s += `<line class="cx-grid" x1="${L}" x2="${W - R}" y1="${base}" y2="${base}"/>`; }
    if (bars) bars.bars.forEach((b, i) => {
      const it = S.items[i], cx = X(i);
      if (b.v !== null) s += `<rect class="cx-bar ${it.tone || ""}${b.neg ? " neg" : ""}" data-i="${i}" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="2.5"/>`;
      const range = it.hi !== null && it.hi !== undefined && it.lo !== null && it.lo !== undefined;
      if (range) s += `<path class="cx-wh" data-i="${i}" d="M${cx} ${y(it.hi)}V${y(it.lo)}M${cx - 7} ${y(it.hi)}h14M${cx - 7} ${y(it.lo)}h14"/>`;
      if (told.has(i)) s += `<text class="cx-val" data-i="${i}" x="${cx}" y="${b.v === null ? bars.zero - 5 : range ? Math.min(y(it.hi), b.y) - 6 : b.neg ? b.labelY + 2 : b.labelY}" text-anchor="middle">${esc(it.label)}</text>`;
    });
    let year = "";
    S.items.forEach((it, i) => {
      if (named.has(i)) s += `<text class="cx-ax" x="${within(X(i), String(it.name).length * 3.4, W - String(it.name).length * 3.4)}" y="${H - B + low + 16}" text-anchor="middle">${esc(it.name)}</text>`;
      if (it.name2 && it.name2 !== year) { year = it.name2; s += `<text class="cx-ax cx-year" x="${X(i) - Math.min(slot * .34, 42)}" y="${H - B + low + 32}">${esc(year)}</text>`; }
    });
    const lineSvg = (vals, Y, tone, fmt, d, below) => {
      const step = Math.max(1, Math.ceil(44 / slot)), shown = new Set(finLabelIdx(n, step));
      return `<path class="cx-line ${tone}" d="${d}"/>` +
        vals.map((v, i) => (v === null || v === undefined ? "" : `<circle class="cx-dot ${tone}" cx="${X(i)}" cy="${Y(v)}" r="3"/>` +
          (shown.has(i) ? `<text class="cx-lab ${tone}" x="${within(X(i), L + 18, W - R - 19)}" y="${Y(v) + (below ? 17 : -9)}" text-anchor="middle">${esc(fmt(v))}</text>` : ""))).join("");
    };
    if (band) {
      const g = finLines([band.vals], { W, H: 74, L, R, T: 16, B: 6 });
      s += `<text class="cx-lab amber" x="${L}" y="11">${esc(band.name)}</text>` + lineSvg(band.vals, g.y, "amber", band.fmt, g.paths[0]);
    }
    if (lines) S.lines.forEach((l, k) => { s += lineSvg(l.vals, y, l.tone, l.fmt, lines.paths[k], k); });
    const words = S.items.map(i => i.name + (i.name2 ? " " + i.name2 : "") + " " + i.label);
    box.style.height = H + "px";
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(S.title + ": " + words.join(", "))}">${s}</svg>` +
      `<div class="cx-cols" style="left:${L}px;right:${R}px">` + S.items.map((it, i) => S.click
        ? `<button type="button" data-i="${i}" aria-label="${esc(words[i] + ". " + (S.ask || ""))}"></button>` : `<i data-i="${i}"></i>`).join("") + "</div>";
    G = { W, H, L, R, n, slot, X, y };
  }

  const rects = () => all(".cx-bar").map(r => ({ group: S.items[+r.dataset.i].group, x: +r.getAttribute("x"), y: +r.getAttribute("y"), w: +r.getAttribute("width"), h: +r.getAttribute("height") }));
  const appear = (sel, delay) => all(sel).forEach(e => CO.play(e, [{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay }));
  /* the bars start from other rectangles: the same data cut another way, or another chart's outline */
  function travel(from) {
    if (CO.calm()) return;
    const bars = all(".cx-bar"), to = rects();
    appear(".cx-val,.cx-lab,.cx-wh,.cx-dot", 450);
    CO.tween((k) => bars.forEach((b, i) => {
      const a = from(+b.dataset.i), z = to[i];
      for (const [name, key] of [["x", "x"], ["y", "y"], ["width", "w"], ["height", "h"]]) b.setAttribute(name, Math.max(key === "w" || key === "h" ? .5 : -1e4, mixOf(a[key], z[key], k)));
    }), { duration: 750, ease: "inout" });
  }
  function shape() {
    const g = G, s = S;
    return (u) => {
      if (!s.lines) return g.y(Math.max(0, s.items[within(Math.floor(u * g.n), 0, g.n - 1)].v || 0)) / g.H;
      const v = s.lines[0].vals, at = within(Math.round(u * g.n - .5), 0, g.n - 1);
      return v[at] === null ? .5 : g.y(v[at]) / g.H;
    };
  }
  function morph(f) {
    if (CO.calm()) return;
    if (!S.lines) {
      travel((i) => { const base = G.y(0), top = Math.min(f((i + .5) / G.n) * G.H, base - 2); return { x: G.L + G.slot * i, w: G.slot, y: top, h: base - top }; });
      return all(".cx-line").forEach(l => CO.draw(l, { duration: 800, delay: 350 }));
    }
    appear(".cx-lab,.cx-dot", 480);
    all(".cx-line").forEach(l => {
      const end = l.getAttribute("d"), pts = (end.match(/[ML][^ML]+/g) || []).map(t => [t[0], ...t.slice(1).split(" ").map(Number)]);
      CO.tween((k) => l.setAttribute("d", k === 1 ? end : pts.map(([t, x, yy]) => t + x + " " + mixOf(f((x - G.L) / (G.W - G.L - G.R)) * G.H, yy, k)).join("")), { duration: 750, ease: "inout" });
    });
  }
  function grow() {
    const bars = all(".cx-bar"), gap = Math.min(45, 500 / Math.max(1, bars.length));
    bars.forEach((b, i) => CO.play(b, [{ transform: "scaleY(0)" }, { transform: "none" }], { duration: 700, delay: i * gap }));
    all(".cx-line").forEach(l => CO.draw(l, { duration: 900, delay: bars.length ? 300 : 0 }));
    appear(".cx-val,.cx-wh", 500);
    appear(".cx-lab,.cx-dot", 700);
  }
  /* the same history in other steps: four quarters flow together into their year, and back */
  function set(next) {
    const was = rects(), f = shape(), lines = S.lines;
    S = next; build();
    if (next.lines || lines || !was.length) return morph(f);
    travel((i) => {
      const it = S.items[i], same = was.filter(r => r.group === it.group), peers = S.items.filter(x => x.group === it.group);
      if (!same.length) return { x: G.X(i) - 1, w: 2, y: G.y(0), h: 0 };
      const x = Math.min(...same.map(r => r.x)), w = (Math.max(...same.map(r => r.x + r.w)) - x) / peers.length;
      return { x: x + w * peers.indexOf(it), w: w - (peers.length > 1 ? 1 : 0), y: Math.min(...same.map(r => r.y)), h: Math.max(...same.map(r => r.h)) };
    });
  }

  const off = () => { CO.tip(""); all(".cx-bar.on").forEach(x => x.classList.remove("on")); };
  const over = (e) => {
    const c = e.target.closest(".cx-cols [data-i]");
    off();
    if (!c) return;
    const r = c.getBoundingClientRect(), bar = box.querySelector(`.cx-bar[data-i="${c.dataset.i}"]`), tip = S.items[+c.dataset.i].tip;
    if (bar) bar.classList.add("on");
    if (tip) CO.tip(tip, e.clientX || r.left + r.width / 2, e.clientY || r.top + r.height / 3);
  };
  box.onpointermove = over; box.onpointerleave = off; box.onfocusout = off;
  box.onfocusin = (e) => { if (e.target.matches(":focus-visible")) over(e); };
  box.onclick = (e) => { const c = e.target.closest(".cx-cols button"); if (c) { off(); S.click(+c.dataset.i); } };
  build();
  onResize(box, () => G.W, build);
  return { grow, morph, set, shape };
}

/* chart: {series: [names], points: [{period, values}]}, values in millions */
function coSegments(box, chart) {
  const pts = chart.points.map(p => ({ period: String(p.period || ""), values: list(p.values).map(num) }));
  const totals = pts.map(p => p.values.reduce((a, b) => a + b, 0)), max = Math.max(...totals) || 1;
  let share = false, W = 0;
  box.innerHTML = '<div class="cx-segtop"><span class="viz-seg" role="group" aria-label="' + esc(two("Show as", "Pokaż jako")) + '">' +
    [["", two("Dollars", "Dolary")], ["1", two("Share", "Udział")]].map(([k, l]) => `<button type="button" data-share="${k}" aria-pressed="${!k}">${l}</button>`).join("") + "</span></div>" +
    pts.map((p, i) => `<div class="cx-seg"><b>${esc(p.period)}</b><div class="cx-segbar">` +
      p.values.map((v, j) => `<i class="s${j % 5}" title="${esc((list(chart.series)[j] || "") + ", " + p.period + ": " + dollars(v, max))}"><span class="num"></span></i>`).join("") +
      `</div><span class="num cx-segtot">${dollars(totals[i], max)}</span></div>`).join("");
  const bars = [...box.querySelectorAll(".cx-segbar")];
  function paint() {
    W = box.clientWidth;
    bars.forEach((bar, i) => [...bar.children].forEach((part, j) => {
      const v = pts[i].values[j], k = v / (share ? totals[i] || 1 : max);
      part.style.width = k * 100 + "%";
      const text = share ? dec(k * 100, 0) + "%" : dollars(v, max);
      part.firstChild.textContent = k * (bar.clientWidth || 500) < text.length * 7.4 + 14 ? "" : text;     // the tip of the bar still says it
    }));
  }
  box.onclick = (e) => {
    const b = e.target.closest("[data-share]");
    if (!b) return;
    share = !!b.dataset.share;
    box.querySelectorAll("[data-share]").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
    paint();
  };
  paint();
  onResize(box, () => W, paint);
  const grow = () => bars.forEach((r, i) => CO.play(r, [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], { duration: 800, delay: i * 120 }));
  return { grow, morph: grow, shape: () => () => .5 };
}

/* ---------------------------------------------------------------- price */
const PRICE_RANGES = [["1M", 30], ["3M", 91], ["6M", 182], ["1Y", 365], ["2Y", 9999]];
const PRICE_CACHE = new Map();      // ticker -> {bars:[[date, close]]} | {error}
let priceRange = "6M";

async function loadPrices(ticker) {
  if (PRICE_CACHE.has(ticker)) return;
  try { PRICE_CACHE.set(ticker, await api("/api/prices?ticker=" + encodeURIComponent(ticker))); }
  catch (err) { PRICE_CACHE.set(ticker, { error: err.message || "unavailable" }); setTimeout(() => PRICE_CACHE.delete(ticker), 30000); }
}
/* Why there is nothing to draw, or "" when there is. */
function noPrices(ticker) {
  const d = PRICE_CACHE.get(ticker);
  return !d ? "Loading prices…" : d.error ? "Price history is not available right now." : (d.bars || []).length < 2 ? "No price history from the source for this symbol." : "";
}

/* What the line is made of: closes, your average on each day and your trades threaded in. */
function priceModel(ticker) {
  const bars = PRICE_CACHE.get(ticker).bars, close = bars.map(b => b[1]);
  const row = computed().rows.find(r => r.t === ticker), avg = row && row.c > 0 && !row.parked ? row.c : null;
  // The average as it was on each day; without the history, today's average as a flat line.
  const h = avg === null ? null : historyOf(ticker), byDay = h && new Map(ovData.dates.map((d, i) => [d, h.avg[i]]));
  const mine = bars.map(b => (h ? byDay.get(b[0]) ?? null : avg));
  // On the line at their own price. Without the history a price may predate a split, so those sit on the close.
  const trades = (h ? h.marks : (SERVER.transactions || []).filter(t => t.ticker === ticker && (t.kind === "buy" || t.kind === "sell")))
    .filter(t => t.date >= bars[0][0]).map(t => ({ kind: t.kind, date: t.date, shares: t.shares, price: t.price, i: bars.findIndex(b => b[0] >= t.date) })).filter(t => t.i >= 0);
  const line = threadTrades(close, mine, h ? trades : []);
  trades.forEach((t, k) => { t.x = h ? line.at[k] : t.i; t.y = h ? t.price : close[t.i]; });
  return { bars, close, avg, mine, trades, points: line.points };
}

function coPrice(box, ticker) {
  const L = 50, R = 8, T = 22, B = 26, id = "co-price-clip";
  let D = priceModel(ticker), seen = JSON.stringify(D), W, H, V, run = 0;
  box.innerHTML = '<div class="cx-phead"><span class="hint cx-span"></span><span class="viz-seg" role="group" aria-label="Range">' +
    PRICE_RANGES.map(([k]) => `<button type="button" data-r="${k}" aria-pressed="${k === priceRange}">${k}</button>`).join("") + "</span></div>" +
    `<div class="cx-pwrap"><svg role="img" aria-label="Closing price with your average and your trades"><defs><clipPath id="${id}"><rect/></clipPath></defs><g class="g0"></g>` +
    `<g clip-path="url(#${id})"><path class="pr-up"/><path class="pr-down"/><path class="pr-mine"/><path class="cx-pline"/></g><g class="g1"></g><g class="g2"></g></svg>` +
    '<input class="cx-scrub" type="range" step="1" aria-label="Pick a day on the price chart with the arrow keys"></div><div class="ov-legend"></div>';
  const $1 = (s) => box.querySelector(s), svg = $1("svg"), wrap = $1(".cx-pwrap"), scrub = $1(".cx-scrub");

  /* the window of a range: first and last day, lowest and highest price */
  function windowOf(range) {
    const last = D.bars.length - 1, days = PRICE_RANGES.find(r => r[0] === range)[1];
    const cut = new Date(Date.parse(D.bars[last][0]) - days * 864e5).toISOString().slice(0, 10), a = Math.min(last - 1, D.bars.findIndex(b => b[0] >= cut));
    const v = D.points.filter(p => p.x >= a).flatMap(p => [p.c, p.a]).filter(x => x !== null), lo = Math.min(...v), hi = Math.max(...v), pad = (hi - lo) * .1 || hi * .02 || 1;
    return { a, b: last, lo: lo - pad, hi: hi + pad };
  }
  const scale = (v) => ({ x: (i) => L + (W - L - R) * (i - v.a) / (v.b - v.a), y: (p) => T + (H - T - B) * (1 - (p - v.lo) / (v.hi - v.lo)), price: (Y) => v.lo + (1 - (Y - T) / (H - T - B)) * (v.hi - v.lo) });
  /* v is what is on screen now, to where it is going; f and k blend in the outline of the chart before */
  function frame(v, to, f, k) {
    const { x, y, price } = scale(v), pts = D.points.filter(p => x(p.x) > -80), X = pts.map(p => x(p.x));
    const bend = (p, at) => (p === null || !f ? p : price(mixOf(f(within((at - L) / (W - L - R), 0, 1)) * H, y(p), k)));
    const d = priceAgainst(pts.map((p, i) => bend(p.c, X[i])), pts.map((p, i) => bend(p.a, X[i])), (i) => X[i], y);
    $1(".pr-up").setAttribute("d", d.up); $1(".pr-down").setAttribute("d", d.down); $1(".pr-mine").setAttribute("d", d.mine); $1(".cx-pline").setAttribute("d", d.price);
    const step = ovNiceStep(to.hi - to.lo);
    let s = "";
    for (let p = Math.ceil(to.lo / step) * step; p <= to.hi; p += step) {
      const Y = y(p);
      if (Y > T - 8 && Y < H - B + 4) s += `<line class="cx-grid" x1="${L}" x2="${W - R}" y1="${Y}" y2="${Y}"/><text class="cx-ax" x="${L - 8}" y="${Y + 4}" text-anchor="end">${step >= 1 ? Math.round(p) : p.toFixed(2)}</text>`;
    }
    const names = Math.min(to.b - to.a, Math.max(2, Math.floor((W - L - R) / 92)));
    for (let j = 0; j < names; j++) {
      const i = Math.round(to.a + (to.b - to.a) * (j + .5) / names), at = x(i);
      if (at > L && at < W - R) s += `<text class="cx-ax" x="${at}" y="${H - 6}" text-anchor="middle">${D.bars[i][0].slice(to.b - to.a < 80 ? 5 : 2)}</text>`;
    }
    $1(".g0").innerHTML = s;
    const seenClose = D.close.slice(to.a), ends = [[Math.max(...seenClose), "High", -9], [Math.min(...seenClose), "Low", 17]].map(([p, word, dy]) => {
      const i = to.a + seenClose.indexOf(p), at = x(i), Y = y(bend(p, at));
      return `<circle class="cx-hl" cx="${at}" cy="${Y}" r="3.2"/><text class="cx-hlt" x="${within(at, L + 44, W - R - 44)}" y="${Y + dy}" text-anchor="middle">${word} ${money(p)}</text>`;
    }).join("");
    $1(".g1").innerHTML = ends + D.trades.filter(t => t.i >= to.a).map(t => {
      const at = Math.max(L, x(t.x)), Y = y(bend(t.y, at)), u = t.kind === "buy" ? 1 : -1;
      return `<path class="pr-mark ${t.kind}" d="M${at} ${Y - 6 * u}L${at + 6.5} ${Y + 5 * u}H${at - 6.5}Z"/>`;
    }).join("");
  }
  function text() {
    const v = windowOf(priceRange), c = D.close.slice(v.a), change = (c[c.length - 1] / c[0] - 1) * 100, last = D.bars[v.b][0];
    $1(".cx-span").textContent = D.bars[v.a][0] + " → " + last + " · daily closes";
    $1(".ov-legend").innerHTML = `<span>Last close <b class="num">${money(c[c.length - 1])}</b></span><span class="${change >= 0 ? "gain" : "loss"}">${priceRange} <b class="num">${pct(change, 1)}</b></span>` +
      `<span>High <b class="num">${money(Math.max(...c))}</b></span><span>Low <b class="num">${money(Math.min(...c))}</b></span>` +
      (D.avg !== null ? `<span><i class="ov-k-paid"></i>Your average <b class="num">${money(D.avg)}</b></span>` : "") +
      ["buy", "sell"].map(kind => {
        const count = D.trades.filter(t => t.kind === kind && t.i >= v.a).length;
        return count ? `<span>${tradeMark(kind)}${count} ${(kind === "buy" ? "buy" : "sale") + (count === 1 ? "" : "s")}</span>` : "";
      }).join("");
    scrub.min = v.a; scrub.max = v.b; scrub.value = v.b;
  }
  function rest() {
    W = Math.max(240, wrap.clientWidth || 600); H = stageHeight(W) - 60;     // the ranges above and the legend below take the rest
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.style.height = H + "px";
    const r = $1("clipPath rect");
    for (const [k, val] of Object.entries({ x: L, y: 0, width: W - L - R, height: H - B + 2 })) r.setAttribute(k, val);
    run++; V = windowOf(priceRange); frame(V, V);
  }
  const hide = () => { $1(".g2").innerHTML = ""; CO.tip(""); };
  function at(i, cx, cy) {
    const { x, y } = scale(V), X = x(i), a = D.mine[i], r = svg.getBoundingClientRect(), row = (name, v) => `<br>${name} <span class="num">${v}</span>`;
    $1(".g2").innerHTML = `<line class="cx-cross" x1="${X}" x2="${X}" y1="${T}" y2="${H - B}"/><circle class="cx-pdot" cx="${X}" cy="${y(D.close[i])}" r="4"/>`;
    CO.tip(`<b>${D.bars[i][0]}</b>` + row("Close", money(D.close[i])) + (a ? row("Your average", money(a)) + row("Against it", pct((D.close[i] / a - 1) * 100, 1)) : "") +
      D.trades.filter(t => t.i === i).map(t => row((t.kind === "buy" ? "Bought " : "Sold ") + shares(t.shares) + " at", money(t.price) + ", " + t.date)).join(""), cx ?? r.left + X, cy ?? r.top + y(D.close[i]));
    scrub.setAttribute("aria-valuetext", D.bars[i][0] + ", close " + money(D.close[i]));
  }
  wrap.onpointermove = (e) => {
    const r = svg.getBoundingClientRect(), u = (e.clientX - r.left - L) / (W - L - R);
    if (u < -.01 || u > 1.01) return hide();
    const i = within(Math.round(V.a + u * (V.b - V.a)), 0, V.b);
    scrub.value = i; at(i, e.clientX, e.clientY);
  };
  wrap.onpointerleave = hide; scrub.onblur = hide; scrub.oninput = () => at(+scrub.value);
  scrub.onfocus = () => { if (scrub.matches(":focus-visible")) at(+scrub.value); };
  /* another range stretches or squeezes the same line */
  $1(".viz-seg").onclick = (e) => {
    const b = e.target.closest("[data-r]");
    if (!b || b.dataset.r === priceRange) return;
    priceRange = b.dataset.r;
    box.querySelectorAll("[data-r]").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
    text(); hide();
    const from = V, to = windowOf(priceRange), me = ++run;
    CO.tween((k) => {
      if (me !== run) return;
      V = k === 1 ? to : { a: mixOf(from.a, to.a, k), b: to.b, lo: mixOf(from.lo, to.lo, k), hi: mixOf(from.hi, to.hi, k) };
      frame(V, to);
    }, { duration: 750, ease: "inout" });
  };
  text(); rest();
  onResize(wrap, () => W, rest);
  return {
    grow: () => CO.play(svg, [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], { duration: 900, easing: CO.EASE.inout }),
    shape: () => { const v = V, { y } = scale(v), close = D.close; return (u) => y(close[within(Math.round(v.a + u * (v.b - v.a)), 0, close.length - 1)]) / H; },
    morph(f) {
      if (CO.calm()) return;
      const me = ++run;
      CO.tween((k) => { if (me === run) frame(V, V, k === 1 ? null : f, k); }, { duration: 750, ease: "inout" });
      CO.play($1(".g1"), [{ opacity: 0 }, { opacity: 1 }], { duration: 350, delay: 550 });
    },
    /* after a price fetch, a trade or the arrival of the history: the same view with the new numbers */
    sync() {
      const next = priceModel(ticker), now = JSON.stringify(next);
      if (now === seen) return;
      D = next; seen = now; text(); rest();
    },
  };
}
