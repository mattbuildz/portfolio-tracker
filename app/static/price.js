"use strict";

/* Price chart on a company page: daily closes from /api/prices against your
   average price day by day (/api/history), shaded where the price was above or
   below it, with your buys and sales as triangles at the price you got. Loaded after
   company.js, which calls renderPrice() whenever it draws a company's
   Overview. Plain SVG. */

const PR = { W: 1100, H: 260, L: 52, R: 14, T: 14, B: 26 };
const PRICE_RANGES = [["1M", 30], ["3M", 91], ["6M", 182], ["1Y", 365], ["2Y", 9999]];
const PRICE_CACHE = new Map();      // ticker -> {bars:[[date, close]]} | {error}
let priceRange = "6M";

async function renderPrice() {
  const box = $("co-price");
  if (!box || !COMPANY) return;
  const ticker = COMPANY;
  box.innerHTML = '<div class="card-head"><span class="card-title">Price</span><span class="hint" id="pr-hint"></span>' +
    '<span class="pr-ranges" role="group" aria-label="Range">' +
    PRICE_RANGES.map(([k]) => '<button type="button" data-r="' + k + '" aria-pressed="' + (k === priceRange) + '">' + k + "</button>").join("") +
    '</span></div><div class="pr-wrap"><svg id="pr-chart" role="img" aria-label="Closing price"></svg><div class="ov-tip" id="pr-tip"></div></div>' +
    '<div class="ov-legend" id="pr-legend"></div>';
  box.querySelectorAll(".pr-ranges button").forEach(b => b.addEventListener("click", () => {
    priceRange = b.dataset.r;
    box.querySelectorAll(".pr-ranges button").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
    drawPrice(ticker);
  }));
  if (!PRICE_CACHE.has(ticker)) {
    $("pr-chart").setAttribute("viewBox", `0 0 ${PR.W} 90`);
    $("pr-chart").innerHTML = `<text class="ov-empty" x="${PR.W / 2}" y="45" text-anchor="middle">Loading prices…</text>`;
    try { PRICE_CACHE.set(ticker, await api("/api/prices?ticker=" + encodeURIComponent(ticker))); }
    catch (err) { PRICE_CACHE.set(ticker, { error: err.message || "unavailable" }); setTimeout(() => PRICE_CACHE.delete(ticker), 30000); }
  }
  if (COMPANY === ticker && $("co-price") === box) drawPrice(ticker);
}

function drawPrice(ticker) {
  const svg = $("pr-chart");
  if (!svg || COMPANY !== ticker) return;
  const data = PRICE_CACHE.get(ticker), tip = $("pr-tip"), legend = $("pr-legend"), hint = $("pr-hint");
  tip.dataset.on = "0";
  const all = (data && data.bars) || [];
  if (all.length < 2) {
    svg.setAttribute("viewBox", `0 0 ${PR.W} 90`);
    svg.innerHTML = `<text class="ov-empty" x="${PR.W / 2}" y="45" text-anchor="middle">${
      data && data.error ? "Price history is not available right now." : "No price history from the source for this symbol."}</text>`;
    legend.textContent = ""; hint.textContent = "";
    return;
  }
  const days = PRICE_RANGES.find(r => r[0] === priceRange)[1];
  const cutoff = new Date(Date.parse(all[all.length - 1][0]) - days * 864e5).toISOString().slice(0, 10);
  const bars = all.filter(b => b[0] >= cutoff);
  const n = bars.length, closes = bars.map(b => b[1]);
  const row = computed().rows.find(r => r.t === ticker);
  const avg = row && row.c > 0 && !row.parked ? row.c : null;
  // The average as it was on each day; without the history, today's average as a flat line.
  const h = avg === null ? null : historyOf(ticker);
  const byDay = h && new Map(ovData.dates.map((d, i) => [d, h.avg[i]]));
  const mine = bars.map(b => (h ? byDay.get(b[0]) ?? null : avg));
  const trades = h ? h.marks.filter(m => m.date >= bars[0][0])
    : (SERVER.transactions || []).filter(t => t.ticker === ticker && (t.kind === "buy" || t.kind === "sell") && t.date >= bars[0][0]);
  // On the line at their own price. Without the history a price may predate a split, so those sit on the close.
  const placed = trades.map(t => ({ t, i: bars.findIndex(b => b[0] >= t.date) })).filter(p => p.i >= 0);
  const line = threadTrades(closes, mine, h ? placed.map(p => ({ i: p.i, price: p.t.price })) : []);

  const vals = line.points.flatMap(p => [p.c, p.a]).filter(v => v !== null);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.08 || hi * 0.02; lo -= pad; hi += pad;
  const { W, H, L, R, T, B } = PR;
  const x = (i) => L + (W - L - R) * (n > 1 ? i / (n - 1) : 0);
  const y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const step = ovNiceStep(hi - lo);
  let out = "";
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step)
    out += `<line class="ov-gridline" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>` +
           `<text class="ov-tick" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${step >= 1 ? Math.round(v) : v.toFixed(2)}</text>`;
  const every = Math.max(1, Math.ceil(n / 7));
  for (let i = 0; i < n; i += every)
    out += `<text class="ov-tick" x="${x(i)}" y="${H - 7}" text-anchor="middle">${bars[i][0].slice(priceRange === "1M" || priceRange === "3M" ? 5 : 2, 10)}</text>`;
  const at = (i) => x(Math.max(0, i));       // a trade on the first day shown starts at the edge
  const path = line.points.map((p, i) => (i ? "L" : "M") + at(p.x).toFixed(1) + " " + y(p.c).toFixed(1)).join("");
  if (avg === null) out += `<path class="ov-area" d="${path}L${x(n - 1)} ${H - B}L${x(0)} ${H - B}Z"/>`;
  else {
    const p = priceAgainst(line.points.map(p => p.c), line.points.map(p => p.a), (i) => at(line.points[i].x), y);
    out += `<path class="pr-up" d="${p.up}"/><path class="pr-down" d="${p.down}"/><path class="pr-mine" d="${p.mine}"/>`;
  }
  out += `<path class="ov-value" d="${path}"/>`;
  for (const [k, { t, i }] of placed.entries()) {
    const X = h ? at(line.at[k]) : x(i), Y = y(h ? t.price : closes[i]), s = t.kind === "buy" ? 1 : -1;
    out += `<path class="pr-mark ${t.kind}" d="M${X} ${Y - 6 * s}L${X + 6.5} ${Y + 5 * s}H${X - 6.5}Z"><title>${t.kind === "buy" ? "Bought" : "Sold"} ${shares(t.shares)} at ${money(t.price)}, ${t.date}</title></path>`;
  }
  out += `<line class="ov-cursor" id="pr-cursor" y1="${T}" y2="${H - B}" visibility="hidden"/><circle class="ov-dot" id="pr-dot" r="4" visibility="hidden"/>`;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = out;
  reveal(svg, ticker + priceRange);

  const first = closes[0], last = closes[n - 1], chg = (last / first - 1) * 100;
  hint.textContent = bars[0][0] + " → " + bars[n - 1][0] + " · daily closes";
  legend.innerHTML = `<span>Last close <b class="num">${money(last)}</b></span>` +
    `<span class="${chg >= 0 ? "gain" : "loss"}">${priceRange} <b class="num">${pct(chg, 1)}</b></span>` +
    `<span>High <b class="num">${money(Math.max(...closes))}</b></span><span>Low <b class="num">${money(Math.min(...closes))}</b></span>` +
    (avg !== null ? `<span><i class="ov-k-paid"></i>Your average <b class="num">${money(avg)}</b></span>` : "") +
    ["buy", "sell"].map(k => {
      const c = trades.filter(t => t.kind === k).length;
      return c ? `<span>${tradeMark(k)}${c} ${(k === "buy" ? "buy" : "sale") + (c === 1 ? "" : "s")}</span>` : "";
    }).join("");

  const cursor = $("pr-cursor"), dot = $("pr-dot"), wrap = svg.parentElement;
  const leave = () => { cursor.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); tip.dataset.on = "0"; };
  svg.onmouseleave = leave;
  svg.onmousemove = (ev) => {
    const box = svg.getBoundingClientRect();
    const px = (ev.clientX - box.left) / box.width * W;
    if (px < L || px > W - R) return leave();
    const i = Math.max(0, Math.min(n - 1, Math.round((px - L) / (W - L - R) * (n - 1))));
    cursor.setAttribute("x1", x(i)); cursor.setAttribute("x2", x(i)); cursor.setAttribute("visibility", "visible");
    dot.setAttribute("cx", x(i)); dot.setAttribute("cy", y(closes[i])); dot.setAttribute("visibility", "visible");
    tip.innerHTML = `<b>${bars[i][0]}</b><div><span>Close</span><span class="num">${money(closes[i])}</span></div>` +
      (mine[i] ? `<div><span>Your average</span><span class="num">${money(mine[i])}</span></div>` +
        `<div><span>Against it</span><span class="num">${pct((closes[i] / mine[i] - 1) * 100, 1)}</span></div>` : "");
    const at = wrap.getBoundingClientRect(), left = ev.clientX - at.left;
    tip.style.left = left + "px"; tip.style.top = (ev.clientY - at.top) + "px";
    tip.style.transform = left > at.width / 2 ? "translate(calc(-100% - 14px), 14px)" : "translate(14px, 14px)";
    tip.dataset.on = "1";
  };
}
