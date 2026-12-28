"use strict";

/* Performance tab: three line charts in plain SVG — return against indices,
   money paid in against value, and profit over time — and the beta and alpha of
   the portfolio against one of those indices. The curves come from
   /api/history (app/history.py); this file only draws them. Loaded after
   app.js, which owns TABS and showTab. */

const PERF_RATE = 5;          // the flat yearly-rate line, % — a "did I beat a savings account" reference
const RISK_FREE = 4;          // what money without risk is taken to earn a year, %: part of beta, alpha and the same-risk line
const RISK_DAYS = 60;         // fewer daily returns than this say nothing about beta
const BOX = { W: 1000, H: 420, L: 60, R: 84, T: 14, B: 34 };
const TEAL = "#2E9E6B", RED = "#D2543D";
let perfData = null;
const hidden = { perf: new Set(), val: new Set(), pl: new Set() };   // legend toggles, per chart

// What the first chart measures: the picks alone, the same payments by date (XIRR) or over
// the money paid in, or how far the picks are ahead of each index at the portfolio's risk.
const PERF_METHODS = ["twr", "xirr", "paid", "ahead"];
let perfMethod = "twr";

let perfRisk = "SMH";         // the index beta and alpha are measured against

if (typeof document !== "undefined") {
  perfRisk = localStorage.getItem("perfRisk") || perfRisk;
  if (![...$("perf-risk").options].some(o => o.value === perfRisk)) perfRisk = "SMH";
  $("perf-risk").value = perfRisk;
  $("perf-risk").addEventListener("change", (e) => {
    perfRisk = e.target.value;
    localStorage.setItem("perfRisk", perfRisk);
    if (perfData) renderPerformance();
  });
  $("risk-if").addEventListener("input", () => { if (perfData) renderBar(); });
  perfMethod = PERF_METHODS.find(m => m === localStorage.getItem("perfMethod")) || perfMethod;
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
  const rates = {}, worth = {}, held = {};      // held: what each was worth on every day
  const curve = (name, valueAt) => {
    const flows = [];
    held[name] = [];
    const line = days.map((day, i) => {
      if (Math.abs(paid[i]) > 0.005) flows.push([day, paid[i]]);
      const v = valueAt(i);
      held[name].push(v);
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
  return { portfolio: curve("portfolio", (i) => d.value[i]), benchmarks, rates, worth, held };
}

/* The straight line y = alpha + beta * x through paired daily returns (least
   squares), with the standard error of alpha. Null when there is too little to fit. */
function fitLine(pairs) {
  const n = pairs.length;
  if (n < 3) return null;
  const mx = pairs.reduce((s, [x]) => s + x, 0) / n, my = pairs.reduce((s, [, y]) => s + y, 0) / n;
  let sxx = 0, sxy = 0;
  for (const [x, y] of pairs) { sxx += (x - mx) ** 2; sxy += (x - mx) * (y - my); }
  if (!(sxx > 0)) return null;
  const beta = sxy / sxx, alpha = my - beta * mx;
  const left = pairs.reduce((s, [x, y]) => s + (y - alpha - beta * x) ** 2, 0) / (n - 2);
  return { n, beta, alpha, error: Math.sqrt(left * (1 / n + mx * mx / sxx)),
           mx, my, cov: sxy / (n - 1), var: sxx / (n - 1), spread: Math.sqrt(left) };     // the parts, for performance-how.js
}

/* The portfolio against one index, by risk. Beta: how far the portfolio moved, on
   average, for each 1% the index moved. Alpha: what its daily returns had beyond
   that and beyond the risk-free rate, in points a year, with its standard error.
   Both are fitted to the daily time-weighted returns over the risk-free rate; a
   day that began with nothing held says nothing and is skipped. It is the past,
   sold companies included; the risk held now is betaToday().
   `mix` is the index at the portfolio's risk: beta of the money in the index and
   the rest in cash at the risk-free rate (borrowed at it, above 1), set back to
   those shares every day. */
function riskAgainst(d, name) {
  const b = d.benchmarks[name], n = d.dates.length;
  if (!b) return null;
  const day = d.dates.map(x => Date.parse(x) / 864e5);
  const free = (i) => (1 + RISK_FREE / 100) ** ((day[i] - day[i - 1]) / 365) - 1;
  const step = (line, i) => line[i] === null || line[i - 1] === null ? null : (1 + line[i] / 100) / (1 + line[i - 1] / 100) - 1;
  const past = [];
  for (let i = 1; i < n; i++) {
    const x = step(b, i), f = free(i);
    if (x === null) continue;
    const y = step(d.portfolio, i);
    if (d.value[i - 1] > 0 && y !== null) past.push([x - f, y - f]);
  }
  const fit = past.length < RISK_DAYS ? null : fitLine(past);
  if (!fit) return { n: past.length, beta: null };
  let level = 1;
  const mix = b.map((v, i) => {
    if (v === null) return null;
    const x = i ? step(b, i) : v / 100, f = i ? free(i) : 0;    // day one is measured from the close before it
    if (x !== null) level *= 1 + f + fit.beta * (x - f);
    return (level - 1) * 100;
  });
  return { ...fit, alpha: fit.alpha * 252 * 100, error: fit.error * 252 * 100, mix };
}

/* The beta of what is held today: each company's own beta (two years of closes,
   app/history.py) averaged by its weight now, so a company bought yesterday
   counts in full. One without a beta is left out of the average and named. */
function betaToday(d, name) {
  const own = (d.betas || {})[name] || {}, last = d.dates.length - 1;
  const rows = Object.entries(d.holdings || {}).map(([ticker, h]) =>
    ({ ticker, worth: h.close[last] * h.shares[last], beta: null, days: 0, ...own[ticker] }));
  const known = rows.filter(r => r.beta !== null), total = known.reduce((s, r) => s + r.worth, 0);
  if (!(total > 0)) return null;
  for (const r of known) { r.weight = r.worth / total; r.adds = r.weight * r.beta; }
  known.sort((a, b) => b.weight - a.weight);
  return { beta: known.reduce((s, r) => s + r.adds, 0), rows: known, missing: rows.filter(r => r.beta === null).map(r => r.ticker) };
}

/* One result three ways, for the portfolio and each line beside it: profit over
   the money paid in, the yearly rate by payment dates (XIRR) and the picks alone
   (TWR). `same` is samePayments() of the same `d`. Paid in is the most that was
   ever in at once: money from a sale that went into the next buy counts once. */
function threeWays(d, same) {
  const last = d.dates.length - 1, net = d.invested[last], paid = Math.max(...d.invested);
  const one = (name, line) => {
    const worth = same.worth[name];
    return { paid: worth === null || worth === undefined || !(paid > 0) ? null : (worth - net) / paid * 100,
             xirr: same.rates[name] ?? null, twr: line ? line[last] : null };
  };
  return Object.fromEntries([["portfolio", one("portfolio", d.portfolio)],
    ...Object.entries(d.benchmarks).map(([name, line]) => [name, one(name, line)])]);
}

/* Day by day, profit over the most ever paid in until then: the "money paid in"
   row of threeWays() as a line. `held` is samePayments().held. */
function paidLines(d, held) {
  let most = 0;
  const top = d.invested.map(v => (most = Math.max(most, v)));
  const line = (worth) => worth.map((v, i) => v === null || !(top[i] > 0) ? null : (v - d.invested[i]) / top[i] * 100);
  const { portfolio, ...rest } = held;
  return { portfolio: line(portfolio), benchmarks: Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, line(v)])) };
}

/* How far the picks alone are ahead of an index at the portfolio's risk, in %:
   zero is what the risk by itself would have paid. Null without that index line. */
function aheadOfRisk(d, name) {
  const risk = riskAgainst(d, name);
  return risk && risk.mix ? d.portfolio.map((v, i) => risk.mix[i] === null ? null : ((1 + v / 100) / (1 + risk.mix[i] / 100) - 1) * 100) : null;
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
    b.innerHTML = `<i style="background:${l.dash ? `repeating-linear-gradient(90deg, ${l.color} 0 5px, transparent 5px 7px)` : l.color}"></i>`;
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

/* What the portfolio should return if the index does what is typed, at today's beta. */
function renderBar() {
  const today = betaToday(perfData, perfRisk), typed = $("risk-if").value.trim(), index = Number(typed);
  const ok = today && typed !== "" && Number.isFinite(index);
  $("risk-bar").textContent = ok ? pct(RISK_FREE + today.beta * (index - RISK_FREE), 1) : "—";
  $("risk-bar-sub").textContent = ok ? `is your bar: ${RISK_FREE}% + ${today.beta.toFixed(2)} × (${String(index).replace("-", "−")}% − ${RISK_FREE}%)`
    : today ? "type a yearly return" : "needs today's beta";
}

/* The card under the first chart: one result three ways, then the risk. */
function renderRisk(d, risk, label, ways) {
  const ok = risk && risk.beta !== null, today = betaToday(d, perfRisk);
  const cell = (name, key) => `<td class="num">${ways[name] ? pct(ways[name][key], 1) : "—"}</td>`;
  $("ways-index").textContent = perfRisk;
  $("ways-risk").textContent = label;
  for (const key of ["paid", "xirr", "twr"]) {
    const row = $("ways-" + key);
    row.querySelectorAll("td").forEach(td => td.remove());
    row.insertAdjacentHTML("beforeend", ["portfolio", perfRisk, label].map(name => cell(name, key)).join(""));
  }
  const share = ok ? Math.round(risk.beta * 100) : 0;
  $("ways-note").textContent = !risk ? `${perfRisk} is unavailable right now.`
    : !ok ? `${label} needs at least ${RISK_DAYS} trading days with something held; there are ${risk.n} so far.`
    : `The first two rows put your payments, on your days, into each column. ${label}: ${share}% in ${perfRisk}, ` +
      (share > 100 ? `the extra ${share - 100}% borrowed` : `${100 - share}% in cash`) + ` at ${RISK_FREE}% a year, so it swings with ${perfRisk} as much as you did.`;

  $("risk-beta").textContent = today ? today.beta.toFixed(2) : "—";
  $("risk-beta-sub").textContent = (today ? `when ${perfRisk} moves 1%, what you hold moves about ${today.beta.toFixed(2)}%` : "no company here has enough price history") +
    (ok ? ` · as you really held it since ${d.dates[0]}: ${risk.beta.toFixed(2)}` : "");

  const signed = (v) => (v < 0 ? "\u2212" : "+") + Math.abs(v).toFixed(0);
  const clear = ok && Math.abs(risk.alpha) > 2 * risk.error;      // twice the error: the usual bar for "not just chance"
  $("risk-alpha").textContent = ok ? pct(risk.alpha, 1) : "—";
  $("risk-alpha").className = "kpi-value" + (clear ? risk.alpha > 0 ? " gain" : " loss" : "");
  $("risk-alpha-sub").textContent = !ok ? "not enough history yet"
    : `likely between ${signed(risk.alpha - 2 * risk.error)}% and ${signed(risk.alpha + 2 * risk.error)}% · ` +
      (clear ? "more than chance explains" : "too uncertain to tell skill from luck");
  $("risk-if-index").textContent = `If ${perfRisk} returns`;
  renderBar();

  $("beta-wrap").hidden = !today;
  if (today) {
    const top = Math.max(1, ...today.rows.map(r => Math.abs(r.beta)));
    $("beta-rows").innerHTML = today.rows.map(r => `<tr><th scope="row">${r.ticker.replace(/[^\w.-]/g, "")}</th>` +
      `<td class="num">${(r.weight * 100).toFixed(1)}%</td><td class="num">${r.beta.toFixed(2)}</td>` +
      `<td class="beta-bar" aria-hidden="true"><span><i style="width:${Math.abs(r.beta) / top * 100}%"></i><b style="left:${100 / top}%"></b></span></td>` +
      `<td class="num">${r.adds.toFixed(2)}</td></tr>`).join("");
    $("beta-sum").textContent = today.beta.toFixed(2);
  }
  const days = today ? Math.min(...today.rows.map(r => r.days)) : 0;
  $("risk-note").textContent = (today ? `Company betas come from up to two years of daily closes (${days} days for the shortest). The mark on each bar is ${perfRisk} itself, 1.00. ` : "") +
    (today && today.missing.length ? `${today.missing.join(", ")} left out of the average: too little price history. ` : "") +
    `Beta sees only what moves with ${perfRisk}: a fall of one company on its own is not in it. The ${RISK_FREE}% a year without risk is an assumption.` +
    (perfRisk === "SMH" ? "" : ` ${perfRisk} is without dividends, which flatters alpha.`);
}

function renderPerformance() {
  const d = perfData, note = [];
  if (!d.dates.length) {
    for (const id of ["perf", "val", "pl"]) { $(id + "-chart").textContent = ""; $(id + "-legend").textContent = ""; }
    $("risk-card").hidden = true;
    $("perf-note").textContent = "Nothing to chart yet: it needs a purchase of a listed company.";
    return;
  }
  const t0 = Date.parse(d.dates[0]);
  const rate = d.dates.map(x => ((1 + PERF_RATE / 100) ** ((Date.parse(x) - t0) / 864e5 / 365) - 1) * 100);
  const risk = riskAgainst(d, perfRisk), atRisk = `${perfRisk} at your risk`;
  const lines = risk && risk.mix ? { ...d.benchmarks, [atRisk]: risk.mix } : d.benchmarks;
  const paidSame = samePayments({ ...d, benchmarks: lines }), same = perfMethod === "xirr" ? paidSame : null;
  const ahead = perfMethod === "ahead", paid = perfMethod === "paid";
  const from = same || (paid ? paidLines(d, paidSame.held) : { portfolio: d.portfolio, benchmarks: lines });
  $("risk-card").hidden = false;
  renderRisk(d, risk, atRisk, threeWays({ ...d, benchmarks: lines }, paidSame));
  $("perf-hint").textContent = same
    ? "as if every payment, in or out, had gone into each index on the same day"
    : paid ? "profit over the money you had paid in by then, with the same payments put into each index"
    : ahead ? "above zero, your picks made more than an index with cash or debt that swings as much as you did"
    : "how good the picks were, whatever you paid in and when; with your dividends and interest";
  const returns = ahead ? [["SMH", "#E08A00"], ["NASDAQ 100", RED], ["S&P 500", TEAL]]
    .map(([key, color]) => ({ key, label: `Against ${key} at your risk`, color, width: 2, values: aheadOfRisk(d, key) })).filter(l => l.values) : [
    { key: "portfolio", label: "Your portfolio", color: "var(--blue)", width: 2.6, values: from.portfolio },
    { key: "SMH", label: "SMH", color: "#E08A00" },
    { key: "NASDAQ 100", label: "NASDAQ 100", color: RED },
    { key: "S&P 500", label: "S&P 500", color: TEAL },
    { key: "mix", label: atRisk, color: { SMH: "#E08A00", "NASDAQ 100": RED, "S&P 500": TEAL }[perfRisk], dash: "7 4", values: from.benchmarks[atRisk] },
    { key: "rate", label: "Flat " + PERF_RATE + "% a year", color: "var(--muted)", dash: "5 4", values: paid ? null : rate },
  ].map(l => ({ ...l, values: l.values || from.benchmarks[l.key] })).filter(l => l.values);

  drawChart({ id: "perf", dates: d.dates, lines: returns, floor: ahead ? [0, 1] : 0, fmt: (v) => pct(v), end: (v) => v.toFixed(2) });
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
      [say("portfolio", "your portfolio"), ...Object.keys(lines).map(k => say(k, k))].join(" · ") + ".");
    note.push("The lines show the return over the whole stretch; the yearly rate in brackets is XIRR, as on the Overview's CAGR card. The S&P 500 and NASDAQ 100 are price indices, without dividends.");
  } else if (paid) {
    note.push("Money from a sale that went into the next buy is counted once. The line knows nothing of time: money paid in last week counts like money paid in at the start, so a big payment pulls it towards zero. The S&P 500 and NASDAQ 100 are price indices, without dividends.");
  } else if (ahead) {
    note.push(returns.length ? "This is time-weighted, so your payments do not matter. It is the gap that built up since the first purchase; alpha in the card below is the same idea as a yearly rate, with its margin of error. One beta, from the whole history, is used for every day."
      : `It needs at least ${RISK_DAYS} trading days with something held.`);
  } else note.push("Benchmarks start from the close before your first purchase. Your line includes dividends and interest; the S&P 500 and NASDAQ 100 are price indices, without theirs. The TWR choice on the Overview's CAGR card is this line carried to a year.");
  $("perf-note").textContent = note.join(" ");
}

if (typeof module !== "undefined") module.exports = { PERF_RATE, RISK_FREE, RISK_DAYS, moneyGrowth, samePayments, fitLine, riskAgainst, betaToday, threeWays, paidLines, aheadOfRisk };
