"use strict";

/* Performance tab: three line charts in plain SVG — return against indices,
   money paid in against value, and profit over time. The curves come from
   /api/history (app/history.py); this file only draws them. Loaded after
   app.js, which owns TABS and showTab. */

const PERF_RATE = 5;          // the flat yearly-rate line, % — a "did I beat a savings account" reference
const BOX = { W: 1000, H: 420, L: 60, R: 84, T: 14, B: 34 };
const TEAL = "#2E9E6B", RED = "#D2543D";
let perfData = null;
const hidden = { perf: new Set(), val: new Set(), pl: new Set() };   // legend toggles, per chart

let perfMethod = "twr";       // or "xirr": the same payments put into each index

if (typeof document !== "undefined") {
  if (localStorage.getItem("perfMethod") === "xirr") perfMethod = "xirr";
  $("perf-method").value = perfMethod;
  $("perf-method").addEventListener("change", (e) => {
    perfMethod = e.target.value;
    localStorage.setItem("perfMethod", perfMethod);
    if (perfData) renderPerformance();
  });
  TABS.push("performance");
  $("tab-performance").addEventListener("click", () => { showTab("performance"); loadPerformance(); });
}

/* The growth G at which payments, each left to grow for its share of the time
   since the first one, add up to `value`: XIRR over the whole stretch instead of
   over a year. flows are [day, amount], money taken out negative; null if none. */
function moneyGrowth(flows, day, value) {
  const span = day - flows[0][0];
  const gap = (g) => flows.reduce((sum, [t, f]) => sum + f * g ** (span ? (day - t) / span : 1), -value);
  let lo = 0, hi = 100;
  const below = gap(lo) < 0;
  if (below === gap(hi) < 0) return null;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (gap(mid) < 0 === below) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/* The money-weighted comparison: every payment in or out of the portfolio (buys,
   sales, dividends and interest) is made in each index too, on the same day at
   its close, so all lines share the size and timing of the money. Same shape as
   /api/history, plus what each would now be worth and its yearly rate. An index
   that could not have paid out what the portfolio did stops there. */
function samePayments(d) {
  const days = d.dates.map(x => Date.parse(x) / 864e5), n = days.length;
  const paid = d.invested.map((v, i) => v - (i ? d.invested[i - 1] : 0));
  const rates = {}, worth = {};
  const curve = (name, valueAt) => {
    const flows = [];
    const line = days.map((day, i) => {
      if (Math.abs(paid[i]) > 0.005) flows.push([day, paid[i]]);
      const v = valueAt(i);
      if (i === n - 1) worth[name] = v;
      const g = v === null || !flows.length ? null : moneyGrowth(flows, day, v);
      if (i === n - 1) rates[name] = g === null || day - flows[0][0] < 30 ? null : (g ** (365 / (day - flows[0][0])) - 1) * 100;
      return g === null ? null : (g - 1) * 100;
    });
    return line;
  };
  const benchmarks = {};
  for (const [name, b] of Object.entries(d.benchmarks)) {
    let units = 0, broke = false;
    benchmarks[name] = curve(name, (i) => {
      if (b[i] === null) broke = true;      // no close to buy at
      const level = 1 + b[i] / 100;
      units += paid[i] / level;
      if (units < -1e-6) broke = true;
      return broke ? null : units * level;
    });
  }
  return { portfolio: curve("portfolio", (i) => d.value[i]), benchmarks, rates, worth };
}

/* What the charts were drawn from. A fetch, a trade or a portfolio switch changes
   it, and render() asks refreshPerformance() so an open tab never shows old data. */
let perfStamp = "";
const stampNow = () => [SERVER.active, SERVER.transactions.length, SERVER.snapshot.fetched_at].join("|");
function refreshPerformance() {
  if (!$("panel-performance").hidden && stampNow() !== perfStamp) loadPerformance();
}

async function loadPerformance() {
  perfStamp = stampNow();
  $("perf-note").textContent = "Loading price history…";
  try {
    perfData = await api("/api/history");
    renderPerformance();
  } catch (err) {
    $("perf-note").textContent = "Could not load price history: " + err.message;
  }
}

function niceStep(span) {
  const raw = span / 6, mag = 10 ** Math.floor(Math.log10(raw)), n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
}

const plain = (v) => Math.round(v * 100) / 100;
const compact = (v) => v.toLocaleString("en-US", { maximumFractionDigits: 0 });

/* One frame of a chart: the lines, grid and end labels on the scale [lo, hi].
   `goal` is the scale the axis is sliding to, whose ticks are the ones shown. */
function paintChart(cfg, shown, [lo, hi], goal, step, x) {
  const { W, H, L, R, T, B } = BOX, id = cfg.id, svg = $(id + "-chart"), n = cfg.dates.length;
  const y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  let out = "";
  if (cfg.split) {
    const z = Math.min(1, Math.max(0, (y(0) - T) / (H - T - B)));
    out += `<defs><linearGradient id="${id}-sign" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${T}" y2="${H - B}">` +
           `<stop offset="${z}" stop-color="${TEAL}"/><stop offset="${z}" stop-color="${RED}"/></linearGradient></defs>`;
  }
  for (let v = goal[0]; v <= goal[1] + step / 2; v += step) {
    if (y(v) < T - 1 || y(v) > H - B + 1) continue;
    out += `<line class="${Math.abs(v) < step / 2 ? "zero" : "grid"}" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>` +
           `<text class="tick" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${compact(plain(v))}</text>`;
  }
  const every = Math.ceil(n / 8);
  for (let i = 0; i < n; i += every) {
    out += `<text class="tick" x="${x(i)}" y="${H - 10}" text-anchor="middle">${cfg.dates[i].slice(2)}</text>`;
  }
  for (const l of shown) {
    let path = "", pen = false;
    l.values.forEach((v, i) => {
      if (v === null) { pen = false; return; }
      path += (pen ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1);
      pen = true;
    });
    out += `<path d="${path}" fill="none" stroke="${cfg.split ? `url(#${id}-sign)` : l.color}" stroke-width="${l.width || 1.6}"` +
           (l.dash ? ` stroke-dasharray="${l.dash}"` : "") + ` stroke-linejoin="round"/>`;
  }
  // End-of-line labels, nudged apart so that close finishes stay readable.
  const ends = shown.map(l => ({ l, v: l.values.at(-1), y: y(l.values.at(-1)) })).filter(e => e.v !== null)
    .sort((a, b) => a.y - b.y);
  ends.forEach((e, i) => { if (i && e.y < ends[i - 1].y + 18) e.y = ends[i - 1].y + 18; });
  for (const e of ends) {
    const fill = cfg.split ? (e.v < 0 ? RED : TEAL) : e.l.color;
    out += `<rect x="${W - R + 6}" y="${e.y - 10}" width="${R - 8}" height="20" rx="5" fill="${fill}"/>` +
           `<text x="${W - R + 6 + (R - 8) / 2}" y="${e.y + 4}" text-anchor="middle" fill="#fff" font-size="12" font-weight="700">${cfg.end(e.v)}</text>`;
  }
  out += `<circle id="${id}-dot" r="5" fill="#fff" stroke-width="2" visibility="hidden"/>`;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = out;
}

/* cfg: id prefix, dates, lines [{key,label,color,width,dash,values}], fmt for the
   tooltip, end for the label at the end of a line, and `split` to colour a single
   line by the sign of its values. */
function drawChart(cfg) {
  const { W, H, L, R, T, B } = BOX, id = cfg.id, svg = $(id + "-chart"), n = cfg.dates.length;
  const shown = cfg.lines.filter(l => !hidden[id].has(l.key));
  const all = shown.flatMap(l => l.values).filter(v => v !== null).concat(cfg.floor ?? []);
  const step = niceStep(Math.max(...all) - Math.min(...all) || 1);
  const lo = Math.floor(Math.min(...all) / step) * step, hi = Math.ceil(Math.max(...all) / step) * step;
  const x = (i) => L + (W - L - R) * (n > 1 ? i / (n - 1) : 0);
  const y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  // Hiding a line changes the scale: the axis slides to the new one (visuals.js).
  glide(svg, [lo, hi], ([a, b]) => paintChart(cfg, shown, [a, b], [lo, hi], step, x));
  reveal(svg, [SERVER.active, cfg.dates[0], perfMethod].join("|"));

  const legend = $(id + "-legend");
  legend.textContent = "";
  for (const l of cfg.lines) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("aria-pressed", hidden[id].has(l.key) ? "false" : "true");
    b.innerHTML = `<i style="background:${l.color}"></i>`;
    b.append(l.label);
    b.addEventListener("click", () => { hidden[id].has(l.key) ? hidden[id].delete(l.key) : hidden[id].add(l.key); drawChart(cfg); });
    legend.append(b);
  }

  // The tip appears only while the pointer is on a line, and follows the pointer.
  const tip = $(id + "-tip"), wrap = svg.parentElement;
  const leave = () => { $(id + "-dot").setAttribute("visibility", "hidden"); tip.dataset.on = "0"; };
  svg.onmousemove = (ev) => {
    const box = svg.getBoundingClientRect();
    const px = (ev.clientX - box.left) / box.width * W, py = (ev.clientY - box.top) / box.height * H;
    const i = Math.max(0, Math.min(n - 1, Math.round((px - L) / (W - L - R) * (n - 1))));
    const near = shown.filter(l => l.values[i] !== null)
      .map(l => ({ l, d: Math.abs(y(l.values[i]) - py) })).sort((a, b) => a.d - b.d)[0];
    if (!near || near.d > 12 || px < L || px > W - R) return leave();
    const dot = $(id + "-dot");         // looked up each time: the chart is repainted while its scale slides
    dot.setAttribute("cx", x(i)); dot.setAttribute("cy", y(near.l.values[i]));
    dot.setAttribute("stroke", cfg.split ? TEAL : near.l.color); dot.setAttribute("visibility", "visible");
    tip.innerHTML = `<b>${cfg.dates[i]}</b>` + shown.filter(l => l.values[i] !== null).map(l =>
      `<div class="perf-tip-row"><span><i style="background:${l.color};display:inline-block"></i> ` +
      `${l === near.l && shown.length > 1 ? "&gt;&gt; " : ""}${l.label}</span><span>${cfg.fmt(l.values[i])}</span></div>`).join("");
    const at = wrap.getBoundingClientRect(), left = ev.clientX - at.left;
    tip.style.left = left + "px";
    tip.style.top = (ev.clientY - at.top) + "px";
    tip.style.transform = left > at.width / 2 ? "translate(calc(-100% - 14px), 14px)" : "translate(14px, 14px)";
    tip.dataset.on = "1";
  };
  svg.onmouseleave = leave;
}

function renderPerformance() {
  const d = perfData, note = [];
  if (!d.dates.length) {
    for (const id of ["perf", "val", "pl"]) { $(id + "-chart").textContent = ""; $(id + "-legend").textContent = ""; }
    $("perf-note").textContent = "Nothing to chart yet: it needs a purchase of a listed company.";
    return;
  }
  const t0 = Date.parse(d.dates[0]);
  const rate = d.dates.map(x => ((1 + PERF_RATE / 100) ** ((Date.parse(x) - t0) / 864e5 / 365) - 1) * 100);
  const same = perfMethod === "xirr" ? samePayments(d) : null, from = same || d;
  $("perf-hint").textContent = same
    ? "as if every payment, in or out, had gone into each index on the same day"
    : "how good the picks were, whatever you paid in and when; with your dividends and interest";
  const returns = [
    { key: "portfolio", label: "Your portfolio", color: "var(--blue)", width: 2.6, values: from.portfolio },
    { key: "SMH", label: "SMH", color: "#E08A00" },
    { key: "NASDAQ 100", label: "NASDAQ 100", color: RED },
    { key: "S&P 500", label: "S&P 500", color: TEAL },
    { key: "rate", label: "Flat " + PERF_RATE + "% a year", color: "var(--muted)", dash: "5 4", values: rate },
  ].map(l => ({ ...l, values: l.values || from.benchmarks[l.key] })).filter(l => l.values);

  drawChart({ id: "perf", dates: d.dates, lines: returns, floor: 0, fmt: (v) => pct(v), end: (v) => v.toFixed(2) });
  drawChart({ id: "val", dates: d.dates, floor: 0, fmt: money, end: compact, lines: [
    { key: "value", label: "Portfolio value", color: TEAL, width: 2.2, values: d.value },
    { key: "invested", label: "Money paid in", color: "var(--blue)", width: 2.2, values: d.invested },
  ] });
  drawChart({ id: "pl", dates: d.dates, floor: 0, split: true, fmt: (v) => money(v, true), end: compact, lines: [
    { key: "profit", label: "Profit since first purchase", color: TEAL, width: 2.2, values: d.value.map((v, i) => v - d.invested[i]) },
  ] });

  if (d.parked.length) note.push(`${d.parked.join(", ")} left out: a bond has no price history.`);
  if (d.left_out.length) note.push(`${d.left_out.join(", ")} left out: no price history from the source.`);
  if (d.missing_benchmarks.length) note.push(`${d.missing_benchmarks.join(", ")} unavailable right now.`);
  if (same) {
    const say = (name, label) => same.worth[name] === null ? `${label}: could not have paid out what you took out`
      : `${label} ${money(same.worth[name])}` + (same.rates[name] === null ? "" : ` (${pct(same.rates[name], 1)} a year)`);
    note.push("With the same payments you would now hold: " +
      [say("portfolio", "your portfolio"), ...Object.keys(d.benchmarks).map(k => say(k, k))].join(" · ") + ".");
    note.push("The lines show the return over the whole stretch; the yearly rate in brackets is XIRR, as on the Overview's CAGR card. The S&P 500 and NASDAQ 100 are price indices, without dividends.");
  } else note.push("Benchmarks start from the close before your first purchase. Your line includes dividends and interest; the S&P 500 and NASDAQ 100 are price indices, without theirs. The TWR choice on the Overview's CAGR card is this line carried to a year.");
  $("perf-note").textContent = note.join(" ");
}

if (typeof module !== "undefined") module.exports = { moneyGrowth, samePayments };
