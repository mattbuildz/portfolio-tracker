"use strict";

/* What the pictures of the app share: one movement (glide), one set of colours,
   the treemap layout, the price-against-your-average drawing and the little
   weight track. Loaded after app.js and before every script that draws. */

/* ---------- movement ----------
   Everything moves the same way: from where it is now to where it should be,
   quickly at first and settling at the end. `owner` is the element that moves
   (one movement at a time each), `to` a list of numbers, `draw` puts them on
   screen. Calling it again half way starts from what is on screen, so a value
   that keeps changing never jumps. Nothing moves the first time, when the
   element is not on screen, or when the system asks for less motion. */
const GLIDES = new WeakMap();
function glide(owner, to, draw, ms) {
  let g = GLIDES.get(owner);
  if (g && g.to.length === to.length && g.to.every((v, i) => v === to[i])) { g.draw = draw; draw(g.now); return; }
  if (g) cancelAnimationFrame(g.raf);
  const from = g && g.to.length === to.length ? g.now : null;
  g = { now: from || to, to: to.slice(), draw, raf: 0 };
  GLIDES.set(owner, g);
  if (!from || reducedMotion || document.hidden || !owner.getClientRects().length) { g.now = to.slice(); draw(g.now); return; }
  const start = performance.now(), took = ms || 450;
  const tick = (t) => {
    const k = Math.min(1, Math.max(0, (t - start) / took)), e = 1 - (1 - k) ** 3;
    g.now = to.map((v, i) => (k < 1 ? from[i] + (v - from[i]) * e : v));
    g.draw(g.now);
    if (k < 1) g.raf = requestAnimationFrame(tick);
  };
  g.raf = requestAnimationFrame(tick);
}

/* A figure that counts to its new value. */
function tickTo(el, n, format) {
  if (n === null || n === undefined || !Number.isFinite(n)) {
    const g = GLIDES.get(el);
    if (g) { cancelAnimationFrame(g.raf); GLIDES.delete(el); }
    el.textContent = "—";
    return;
  }
  glide(el, [n], ([v]) => { el.textContent = format(v); });
}

/* Uncover a chart from left to right, once per `key`: the page redraws its
   charts on every keystroke and price, and only new data should be unveiled. */
function reveal(svg, key) {
  if (svg.dataset.drawn === key) return;
  svg.dataset.drawn = key;
  svg.classList.remove("viz-reveal");
  void svg.getBoundingClientRect();        // restarts the CSS animation
  svg.classList.add("viz-reveal");
}

/* ---------- colour ---------- */
const hexRgb = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mixHex = (a, b, t) => {
  const x = hexRgb(a), y = hexRgb(b), k = Math.max(0, Math.min(1, t));
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * k).toString(16).padStart(2, "0")).join("");
};
const luminance = (h) => {
  const [r, g, b] = hexRgb(h).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
  return .2126 * r + .7152 * g + .0722 * b;
};
/* Whichever of white and near-black reads better on this fill. */
const inkOn = (h) => (1.05 / (luminance(h) + .05) > (luminance(h) + .05) / .058 ? "#FFFFFF" : "#15181C");
/* v in −1…1: grey in the middle, one colour towards each end. */
const diverging = (mid, low, high, v) => mixHex(mid, v < 0 ? low : high, Math.min(1, Math.abs(v)) ** .75);
const themeHex = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/* One reading of drift on every screen: within a percentage point counts as on
   target (green), above it is amber, below it blue. */
const NEAR_TARGET = 1;
const driftTone = (d) => (d === null || d === undefined ? "none" : Math.abs(d) <= NEAR_TARGET ? "ok" : d > 0 ? "over" : "under");
const points = (d, dp) => (Math.abs(d) < 0.005 ? "0" : (d < 0 ? MINUS : "+") + Math.abs(d).toFixed(dp === undefined ? 1 : dp)) + " pp";

/* ---------- treemap ----------
   Squarified layout (Bruls, Huizing, van Wijk): tiles as close to squares as the
   sizes allow. Sizes in, largest first for the best shape; boxes out, same order. */
function squarify(sizes, w, h) {
  const add = (a) => a.reduce((x, y) => x + y, 0), total = add(sizes), out = [];
  if (!(total > 0)) return sizes.map(() => ({ x: 0, y: 0, w: 0, h: 0 }));
  const areas = sizes.map(v => v / total * w * h);
  let x = 0, y = 0, i = 0;
  while (i < areas.length) {
    const side = Math.min(w, h);
    const worst = (row) => { const s = add(row); return Math.max(...row.map(a => Math.max(side * side * a / (s * s), s * s / (side * side * a)))); };
    const row = [areas[i]];
    let j = i + 1;
    while (j < areas.length && worst([...row, areas[j]]) <= worst(row)) row.push(areas[j++]);
    const thick = add(row) / side;
    let along = 0;
    for (const a of row) {
      const long = a / thick;
      out.push(w >= h ? { x, y: y + along, w: thick, h: long } : { x: x + along, y, w: long, h: thick });
      along += long;
    }
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    i = j;
  }
  return out;
}

/* ---------- price against your average ----------
   Path data for one company: the price, your average price, and the space
   between them split into where the price was above and where it was below.
   Days without a price or without shares are gaps. */
function priceAgainst(close, avg, sx, sy) {
  const p = (x, y) => x.toFixed(2) + " " + y.toFixed(2);
  let price = "", mine = "", up = "", down = "";
  for (let i = 0; i < close.length; i++) {
    const c = close[i], a = avg[i], hasC = c !== null && c !== undefined, hasA = a !== null && a !== undefined;
    const c0 = i ? close[i - 1] : null, a0 = i ? avg[i - 1] : null;
    const hadC = c0 !== null && c0 !== undefined, hadA = a0 !== null && a0 !== undefined;
    if (hasC) price += (hadC ? "L" : "M") + p(sx(i), sy(c));
    if (hasA) mine += (hadA ? "L" : "M") + p(sx(i), sy(a));
    if (!hasC || !hasA || !hadC || !hadA) continue;
    const d0 = c0 - a0, d1 = c - a, x0 = sx(i - 1), x1 = sx(i);
    if (d0 * d1 < 0) {                      // they cross between the two days: a triangle on each side
      const k = d0 / (d0 - d1), xm = x0 + (x1 - x0) * k, ym = sy(c0 + (c - c0) * k);
      const left = `M${p(x0, sy(c0))}L${p(xm, ym)}L${p(x0, sy(a0))}Z`, right = `M${p(x1, sy(c))}L${p(xm, ym)}L${p(x1, sy(a))}Z`;
      if (d0 > 0) { up += left; down += right; } else { down += left; up += right; }
    } else {
      const s = `M${p(x0, sy(c0))}L${p(x1, sy(c))}L${p(x1, sy(a))}L${p(x0, sy(a0))}Z`;
      if (d0 + d1 >= 0) up += s; else down += s;
    }
  }
  return { price, mine, up, down };
}

/* The daily closes with your trades threaded in. A close is the end of its day,
   so a trade sits between it and the close before, at the price you got: a share
   bought at the day's high starts the line there, not at that evening's close.
   The average holds until the day's last trade and then steps, so a buy moves it
   straight up or down instead of sloping from the day before.
   `trades` are {i: day index, price} in ledger order. Returns the points as
   {x: in days, c: price, a: average}, and `at`, each trade's x in that order. */
function threadTrades(close, avg, trades) {
  const byDay = new Map(), points = [], at = [];
  trades.forEach((t, k) => { if (!byDay.has(t.i)) byDay.set(t.i, []); byDay.get(t.i).push(k); });
  for (let i = 0; i < close.length; i++) {
    const today = byDay.get(i) || [], a1 = avg[i] ?? null, a0 = (i ? avg[i - 1] : null) ?? a1;
    today.forEach((k, j) => {
      at[k] = i - 1 + (j + 1) / (today.length + 1);
      points.push({ x: at[k], c: trades[k].price, a: a0 });
      if (j === today.length - 1 && a1 !== a0) points.push({ x: at[k], c: trades[k].price, a: a1 });
    });
    points.push({ x: i, c: close[i], a: a1 });
  }
  return { points, at };
}

/* The same picture as a small stretchable svg: `h` is one entry of the
   /api/history holdings. It fills the width from your first purchase, at `start`.
   `marks` are the trades on it, each with its `x` in days. */
function priceSvg(h, cls) {
  const from = firstHeld(h), n = h.close.length, trades = h.marks.filter(m => m.i >= from);
  const t = threadTrades(h.close.slice(from), h.avg.slice(from), trades.map(m => ({ i: m.i - from, price: m.price })));
  const start = from + t.points[0].x, close = t.points.map(p => p.c), avg = t.points.map(p => p.a);
  const seen = close.concat(avg).filter(v => v !== null && v !== undefined);
  const lo = Math.min(...seen), hi = Math.max(...seen), span = hi - lo || hi || 1;
  const y = (v) => 96 - (v - lo) / span * 92;
  const d = priceAgainst(close, avg, (k) => dayAt(from + t.points[k].x, start, n), y);
  return { y, start, marks: trades.map((m, k) => ({ ...m, x: from + t.at[k] })), html: `<svg class="viz-pva ${cls || ""}" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">` +
    `<path class="pva-up" d="${d.up}"/><path class="pva-down" d="${d.down}"/><path class="pva-mine" d="${d.mine}"/><path class="pva-price" d="${d.price}"/></svg>` };
}
const firstHeld = (h) => Math.max(0, h.shares.findIndex(s => s > 0));
/* Where day `i` falls across that width, in %, and back again. `start` may lie between two days. */
const dayAt = (i, start, n) => (n - 1 > start ? (i - start) / (n - 1 - start) * 100 : 50);
const dayFrom = (at, start, n) => Math.max(Math.ceil(start), Math.min(n - 1, Math.round(start + at / 100 * (n - 1 - start))));
/* This company's daily picture, once /api/history has arrived (overview.js loads it). */
const historyOf = (ticker) => (typeof ovData !== "undefined" && ovData && ovOwner === SERVER.active && ovData.holdings && ovData.holdings[ticker]) || null;

const tradeMark = (kind, style) => `<svg class="viz-mark ${kind}" viewBox="0 0 14 14" style="${style || ""}" aria-hidden="true"><path d="${
  kind === "buy" ? "M7 1.5L13 11.5H1Z" : "M7 12.5L13 2.5H1Z"}"/></svg>`;

/* ---------- weight track ----------
   A dot for where a company is, a marker for its target, the gap between them
   tinted. Built once, then only moved, so CSS carries it from place to place. */
function trackHtml() {
  return '<i class="tk-rail"></i><i class="tk-band"></i><i class="tk-gap"></i><i class="tk-ghost"></i><i class="tk-dot"></i><i class="tk-goal"></i>';
}
/* What the tracks run to: the next ten above everything on them, at most 100. */
const trackMax = (values) => Math.min(100, Math.ceil(Math.max(...values, 5) / 10 + .3) * 10);
/* v: {now, goal, ghost, max, tone}; now or goal may be null, ghost is where the dot started. */
function moveTrack(el, v) {
  const at = (x) => Math.max(0, Math.min(100, x / v.max * 100)), part = (c) => el.querySelector(".tk-" + c);
  const has = (x) => x !== null && x !== undefined, place = (c, on, left, width) => {
    const e = part(c);
    e.style.opacity = on ? "" : "0";
    if (on) { e.style.left = left + "%"; if (width !== undefined) e.style.width = width + "%"; }
  };
  el.dataset.tone = v.tone;
  place("dot", has(v.now), at(v.now || 0));
  place("goal", has(v.goal), at(v.goal || 0));
  const lo = at(Math.max(0, (v.goal || 0) - NEAR_TARGET));
  place("band", has(v.goal), lo, at((v.goal || 0) + NEAR_TARGET) - lo);
  place("gap", has(v.now) && has(v.goal), Math.min(at(v.now || 0), at(v.goal || 0)), Math.abs(at(v.now || 0) - at(v.goal || 0)));
  place("ghost", has(v.ghost), at(v.ghost || 0));
}

if (typeof module !== "undefined") module.exports = { squarify, priceAgainst, threadTrades, priceSvg, driftTone, trackMax, dayAt, dayFrom, mixHex, inkOn, diverging };
