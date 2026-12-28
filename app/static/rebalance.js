"use strict";

/* Rebalance tab: one question to a tile, each answered from the same plan. Two
   tiles grow where they stand: the score, into the circle that a balanced
   portfolio fills exactly, and the companies, into the targets with their orders.
   The last one, how large one company may be, is always open. app.js owns the
   targets, the plan and saving; it calls renderRebalance(plan) with what
   currentPlan() worked out. */

/* How much of the money is already in the right place: 100 minus half of all the
   gaps, because every misplaced point is counted once as too much and once as too little. */
const onTarget = (weights, targets) => 100 - weights.reduce((a, w, i) => a + Math.abs(w - targets[i]), 0) / 2;

/* New money that puts every company on target without a sale; null when no amount
   can, because something is held at a 0% target. Targets are read as proportions. */
function noSaleAmount(values, targets) {
  const held = values.reduce((a, v) => a + v, 0), sum = targets.reduce((a, t) => a + t, 0);
  if (!held || !sum || values.some((v, i) => v > 0 && !targets[i])) return null;
  return Math.max(0, ...values.map((v, i) => (v > 0 ? v / (targets[i] / sum) - held : 0)));
}

/* The right end of the new-money slider: past the no-sale amount when that is
   within reach, half of the portfolio otherwise, rounded up to a round number. */
function sliderTop(held, need) {
  const top = Math.max(need === null ? 0 : Math.min(need * 1.1, held / 2), need === null ? held / 2 : 0, 1000);
  const mag = 10 ** Math.floor(Math.log10(top)), n = top / mag;
  return [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(q => n <= q + 1e-9) * mag;
}

/* ---------- sizing: how large one company may be ----------
   Two ceilings, and the lower one decides. The loss limit divides what you accept
   losing on one company by how far it can fall. Equal risk is the weight at which
   every company adds the same share of the portfolio's swings, so one that moves
   more, or moves with the rest, gets less. Neither says anything about the price. */
const SIZE_DAYS = 120;           // fewer shared days than this say too little about how companies move together

/* The deepest fall from a high, in %, with the days it began and ended. */
function worstDrop(bars) {
  let peak = bars[0], worst = { drop: 0, from: null, to: null };
  for (const b of bars) {
    if (b[1] >= peak[1]) peak = b;
    else if ((1 - b[1] / peak[1]) * 100 > worst.drop) worst = { drop: (1 - b[1] / peak[1]) * 100, from: peak[0], to: b[0] };
  }
  return worst;
}

/* Daily returns of every company over the days all of them have a close. */
function sharedReturns(bars) {
  const maps = bars.map(b => new Map(b)), days = bars[0].map(b => b[0]).filter(d => maps.every(m => m.get(d) > 0));
  return { days, returns: maps.map(m => days.slice(1).map((d, i) => m.get(d) / m.get(days[i]) - 1)) };
}

function covariance(returns) {
  const n = returns[0].length, mean = returns.map(r => r.reduce((a, x) => a + x, 0) / n);
  return returns.map((a, i) => returns.map((b, j) => a.reduce((sum, x, k) => sum + (x - mean[i]) * (b[k] - mean[j]), 0) / (n - 1)));
}

/* What makes each company's part of the variance the same, 1/n. For company i it
   solves x (V x + B) = 1/n, a quadratic, where V is its own variance and B what it
   shares with the others at their x; one company after another until none moves.
   `weights` are the x scaled to add up to 1. */
function riskParts(cov) {
  const n = cov.length, x = cov.map((row, i) => 1 / Math.sqrt(row[i]));
  for (let round = 0; round < 500; round++) {
    let moved = 0;
    for (let i = 0; i < n; i++) {
      const b = cov[i].reduce((a, c, j) => (j === i ? a : a + c * x[j]), 0);
      const next = (-b + Math.sqrt(b * b + 4 * cov[i][i] / n)) / (2 * cov[i][i]);
      moved = Math.max(moved, Math.abs(next / x[i] - 1));
      x[i] = next;
    }
    if (moved < 1e-10) break;
  }
  const sum = x.reduce((a, v) => a + v, 0);
  return { x, sum, weights: x.map(v => v / sum) };
}
const equalRisk = (cov) => riskParts(cov).weights;

/* The part of the sizing that only depends on the prices of `rows`, so one answer
   serves every company in it. Null when there is too little data. */
function sizeBase(rows) {
  const { days, returns } = sharedReturns(rows.map(r => r.bars));
  if (days.length < SIZE_DAYS) return null;
  const cov = covariance(returns);
  return cov.some((row, i) => !(row[i] > 0)) ? null : { days, returns, cov, risk: riskParts(cov) };
}

/* How company `at` moves with the others mixed in the proportions `mix` (0 at `at`). */
function withRest(cov, at, mix) {
  const into = cov[at].reduce((a, c, j) => a + c * mix[j], 0), rest = mix.reduce((a, q, i) => a + q * cov[i].reduce((b, c, j) => b + c * mix[j], 0), 0);
  return { into, rest, corr: into / Math.sqrt(cov[at][at] * rest) };
}

/* `rows` are {t, v, bars} with the company being sized among them, `t` is that
   company, `loss` the accepted loss in % of the portfolio, `drop` the assumed fall
   in % or null for the worst one in the prices. Null when there is too little data. */
function sizeCompany(rows, t, loss, drop, base = sizeBase(rows)) {
  const at = rows.findIndex(r => r.t === t);
  if (at < 0 || !base) return null;
  const { days, returns, cov, risk } = base, n = rows.length, month = (i) => Math.sqrt(cov[i][i] * 21) * 100;
  const held = rows.reduce((a, r) => a + r.v, 0), rest = held - rows[at].v;
  /* The company at weight w, the others keeping their proportions to one another. */
  const mix = (w) => rows.map((r, i) => (i === at ? w : rest > 0 ? r.v / rest * (1 - w) : (1 - w) / (n - 1)));
  const fall = (w) => {
    const m = mix(w);
    let value = 1;
    return worstDrop([[days[0], 1], ...days.slice(1).map((d, k) => [d, value *= 1 + m.reduce((a, q, i) => a + q * returns[i][k], 0)])]).drop;
  };
  const pair = n > 1 ? withRest(cov, at, mix(0)) : null;
  const worst = worstDrop(rows[at].bars), fallBy = drop || worst.drop;
  const byLoss = fallBy > 0 ? Math.min(100, loss / fallBy * 100) : 100, byRisk = risk.weights[at] * 100;
  const weight = Math.round(Math.min(byLoss, byRisk) * 10) / 10, now = held > 0 ? rows[at].v / held * 100 : 0;
  const swings = rows.map((_, i) => month(i)).filter((_, i) => i !== at);
  /* Its part of the variance at weight w (0 to 1), the others at their equal-risk proportions. */
  const partAt = (w) => {
    const own = risk.weights[at], m = risk.weights.map((q, i) => (i === at ? w : own < 1 ? q / (1 - own) * (1 - w) : 0));
    const each = m.map((q, i) => q * cov[i].reduce((a, c, j) => a + c * m[j], 0));
    return each[at] / each.reduce((a, q) => a + q, 0) * 100;
  };
  return { weight, now, byLoss, byRisk, decides: byLoss <= byRisk ? "loss" : "risk", worst, fallBy, corr: pair && pair.corr, n, from: days[0], to: days.at(-1), since: rows[at].bars[0][0], until: rows[at].bars.at(-1)[0],
           month: month(at), monthRest: swings.length ? swings.reduce((a, v) => a + v, 0) / swings.length : null,
           lossTop: byRisk * fallBy / 100, lossNow: now * fallBy / 100, lossThen: weight * fallBy / 100, fallNow: fall(now / 100), fallThen: fall(weight / 100), move: (weight - now) / 100 * held,
           partAtLoss: partAt(byLoss / 100),
           /* What the formulas are filled in with; moves in %, so variances in % squared. */
           parts: { loss, drop, closes: rows[at].bars.length, high: new Map(rows[at].bars).get(worst.from), low: new Map(rows[at].bars).get(worst.to), count: returns[at].length,
                    v: cov[at][at] * 1e4, into: pair && pair.into * 1e4, rest: pair && Math.sqrt(pair.rest) * 100, x: risk.x[at] / 100, sum: risk.sum / 100,
                    b: cov[at].reduce((a, c, j) => (j === at ? a : a + c * risk.x[j]), 0) * 100 } };
}

/* The same company under other conditions, one changed at a time, each with its two
   limits and the ceiling: half the accepted loss, a fall a quarter deeper, daily
   moves a quarter smaller, and a correlation half way from today's to 1. */
function sizeChanges(rows, t, loss, drop, base = sizeBase(rows)) {
  const s = sizeCompany(rows, t, loss, drop, base), at = rows.findIndex(r => r.t === t);
  if (!s) return [];
  const { cov } = base, limits = (byLoss, byRisk) => ({ byLoss, byRisk, weight: Math.round(Math.min(byLoss, byRisk) * 10) / 10 });
  const risk = (edit) => equalRisk(cov.map((row, i) => row.map((c, j) => (i === at || j === at ? edit(i === at ? j : i, c) : c))))[at] * 100;
  const out = [{ id: "loss", to: loss / 2, ...limits(s.fallBy > 0 ? Math.min(100, loss / 2 / s.fallBy * 100) : 100, s.byRisk) }];
  if (s.fallBy > 0 && s.fallBy < 99) { const deeper = Math.min(99, s.fallBy * 1.25); out.push({ id: "fall", to: deeper, ...limits(Math.min(100, loss / deeper * 100), s.byRisk) }); }
  if (s.n < 2) return out;
  out.push({ id: "calm", ...limits(s.byLoss, risk((j, c) => c * (j === at ? .5625 : .75))) });
  if (s.corr < .98) {
    const others = rows.reduce((a, r, i) => (i === at ? a : a + r.v), 0), mix = rows.map((r, i) => (i === at ? 0 : others > 0 ? r.v / others : 1 / (s.n - 1)));
    const { rest, corr } = withRest(cov, at, mix), to = (1 + corr) / 2, k = Math.sqrt((1 - to * to) / (1 - corr * corr));
    /* Its days are redrawn as `to` parts of the rest and the remainder of its own, at the same size of move. */
    const own = Math.sqrt(cov[at][at]), into = (j) => cov[j].reduce((a, c, i) => a + c * mix[i], 0);
    out.push({ id: "corr", to, ...limits(s.byLoss, risk((j, c) => (j === at ? c : own * (to - k * corr) * into(j) / Math.sqrt(rest) + k * c))) });
  }
  return out;
}

/* ---------- sizing, step by step ----------
   Every step of sizeCompany() as {title, means, lines, symbols}: a plain sentence,
   then lines with the rule in symbols, the same with this company's numbers and the
   result, then what the symbols stand for. The numbers have enough digits to be
   worked out again by hand: scripts/test_rebalance.js does. */
const sizeNum = (v, digits = 5) => v.toLocaleString("en-US", { maximumSignificantDigits: digits }).replace("-", "\u2212");
const size2 = (v) => v.toFixed(2) + "%";
const sizePrice = (v) => "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const sizeDay = (d) => new Date(d + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
function sizeSteps(s) {
  const q = s.parts, sd = Math.sqrt(q.v), out = [], add = (title, means, symbols, ...lines) => out.push({ title, means, symbols, lines: lines.map(([rule, put, res, unit]) => ({ rule, put, res, unit: unit || "" })) });
  const B = q.b < 0 ? `(${sizeNum(q.b)})` : sizeNum(q.b), V = sizeNum(q.v), X = sizeNum(q.x);
  if (s.worst.drop > 0) add("Worst fall, D", `The deepest the price has gone below an earlier high: from ${sizeDay(s.worst.from)} to ${sizeDay(s.worst.to)}.` + (q.drop ? ` You typed ${size2(q.drop)}, so the next step uses that as <i>D</i> instead.` : ""),
    "<i>high</i> is the highest close up to that day, <i>low</i> the close on it. The app works this out for every day and keeps the deepest.",
    ["D = 1 − <i>low</i> ÷ <i>high</i>", `1 − ${sizePrice(q.low)} ÷ ${sizePrice(q.high)}`, size2(s.worst.drop)]);
  else add("Worst fall, D", "In these prices the close never fell below an earlier one, so there is no fall to work with." + (q.drop ? ` The next step uses the ${size2(q.drop)} you typed.` : ""), "");
  if (s.fallBy > 0) add("Loss limit, L", "The weight at which that fall takes exactly the loss you accept from the whole portfolio.", "<i>A</i> is the portfolio loss you accept, <i>D</i> the fall from step 1. A weight cannot pass 100%.",
    ["L = min(100%, A ÷ D)", `min(100%, ${size2(q.loss)} ÷ ${size2(s.fallBy)})`, size2(s.byLoss)]);
  else add("Loss limit, L", "Without a fall there is nothing to divide by, so this limit stays at 100%. Type a fall above to use it.", "");
  add("Monthly volatility, σ", "How far the price usually moves in a month, up or down.",
    `<i>r</i> is the change of the close from one day to the next in %, <i>mean</i> the average of them, <i>N</i> = ${q.count} their number. A month has about 21 trading days, and swings grow with the square root of time.`,
    ["σ<sub>day</sub> = √(Σ(r − mean)² ÷ (N − 1))", `√(${sizeNum(q.v * (q.count - 1))} ÷ ${q.count - 1})`, sizeNum(sd), "% a day"], ["σ<sub>month</sub> = σ<sub>day</sub> × √21", `${sizeNum(sd)} × √21`, sizeNum(s.month, 4), "% a month"]);
  if (s.n < 2) add("Equal risk, E", "There is no other company to share the swings with: all of them are this one's, and the limit is 100%.", "");
  else {
    add("Correlation with the rest, ρ", "How closely it moves with your other companies: 1 is moving as one, 0 is no link. It is here to explain the next step, which works with each pair of companies and not with this one number.",
      "<i>C</i> is the covariance: how far both move the same way on the same days. σ<sub>rest</sub> is the daily volatility of your other companies, in the proportions you hold today.",
      ["ρ = C ÷ (σ<sub>day</sub> × σ<sub>rest</sub>)", `${sizeNum(q.into)} ÷ (${sizeNum(sd)} × ${sizeNum(q.rest)})`, s.corr.toFixed(2)]);
    add("Equal risk, E", `The weight at which this company causes 1/${s.n} of the portfolio's swings, when all ${s.n} are sized so that each causes the same. What you hold today does not change it, only which companies there are.`,
      `<i>x</i> is the company's size before all sizes are scaled to add up to 100%. V = σ<sub>day</sub>² is its own variance. B adds up its covariance with each other company times that company's <i>x</i>. <i>n</i> is the number of companies. ` +
      "Every <i>x</i> depends on the others, so the app starts each at 1 ÷ σ<sub>day</sub> and works out the first line for one company after another, again and again, until no <i>x</i> moves. The last line checks it: the company's part of the swings is 1 ÷ n.",
      ["x = (−B + √(B² + 4 × V ÷ n)) ÷ (2 × V)", `(−${B} + √(${B}² + 4 × ${V} ÷ ${s.n})) ÷ (2 × ${V})`, X], ["E = x ÷ (sum of every x)", `${X} ÷ ${sizeNum(q.sum)}`, size2(s.byRisk)], ["x × (V × x + B) = 1 ÷ n", `${X} × (${V} × ${X} + ${B})`, sizeNum(1 / s.n, 4), `which is 1 ÷ ${s.n}`]);
  }
  add("The ceiling", "The lower of the two, because only that weight is within both. It is rounded to a tenth of a percent.", "", ["ceiling = min(L, E)", `min(${size2(s.byLoss)}, ${size2(s.byRisk)})`, s.weight.toFixed(1) + "%"]);
  return out;
}

/* The sizing charts. `s` is what sizeCompany() returned plus {t, loss}, `W` the
   width in px, so the text keeps its size at any width. The scale depends on the
   company, not on the typed numbers: it does not jump while they are being typed.
   {max, step, xm} on `s` set it instead, for a scale that is on its way to another. */
const sizeTop = (s) => { if (s.max) return s; const top = Math.max(s.now, s.byRisk) * 1.15, step = top > 50 ? 20 : 10; return { step, max: Math.min(100, Math.max(40, Math.ceil(top / step) * step)) }; };
const sizeText = (x, y, text, anchor = "start", cls = "") => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" class="${cls}">${text}</text>`;
const sizeLine = (x1, y1, x2, y2, cls) => `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="${cls}"/>`;
const sizeSvg = (W, H, label, body) => `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}">${body}</svg>`;
/* The middle of a centred label, moved so that the label stays inside the drawing. */
const sizeMid = (x, text, W, px) => { const half = text.length * px / 2; return Math.max(half, Math.min(W - half, x)); };
const sizeWords = (s) => `${s.t}: ceiling ${s.weight.toFixed(1)}%, loss limit ${s.byLoss.toFixed(1)}%, equal risk ${s.byRisk.toFixed(1)}%, today ${s.now.toFixed(1)}%`;

/* Both limits and today's weight on one line. */
function sizeAxis(s, W) {
  const { max, step } = sizeTop(s), X = (v) => 8 + Math.min(v, max) / max * (W - 16), byLoss = s.decides === "loss";
  const top = (byLoss ? "Loss limit " : "Equal risk ") + s.weight.toFixed(1) + "% = ceiling", v = byLoss ? s.byRisk : s.byLoss;
  const other = (byLoss ? "Equal risk " : "Loss limit ") + v.toFixed(1) + "%" + (v > max ? " →" : ""), wide = other.length * 6.6;
  const fits = X(v) + wide < W, today = "today " + s.now.toFixed(1) + "%", x = X(s.weight), ticks = [];
  for (let q = 0; q <= max; q += step) ticks.push(sizeText(X(q), 118, q + "%", q === 0 ? "start" : q > max - 1 ? "end" : "middle"));
  return sizeSvg(W, 124, sizeWords(s), `<rect x="8" y="52" width="${W - 16}" height="16" rx="4" class="sz-track"/><rect x="8" y="52" width="${(x - 8).toFixed(1)}" height="16" rx="4" class="sz-room"/>` +
    sizeLine(X(v), 42, X(v), 76, "sz-other") + sizeLine(x, fits || x < W - wide - 8 ? 22 : 42, x, 76, "sz-limit") + `<circle cx="${X(s.now).toFixed(1)}" cy="60" r="7" class="sz-now"/>` +
    sizeText(sizeMid(x, top, W, 7.6), 16, top, "middle", "sz-strong") + (fits ? sizeText(X(v) + 1, 36, other) : sizeText(W, 36, other, "end")) + sizeText(sizeMid(X(s.now), today, W, 6.6), 92, today, "middle") + ticks.join(""));
}

/* The same three numbers as bars: the shorter limit is the ceiling. */
function sizeBarsChart(s, W) {
  const { max } = sizeTop(s), left = 84, len = (v) => Math.min(v, max) / max * (W - left - 64), end = left + len(s.weight);
  const bar = (y, name, v, cls) => sizeText(0, y + 15, name) + `<rect x="${left}" y="${y}" width="${len(v).toFixed(1)}" height="20" rx="3" class="${cls}"/>` +
    sizeText(name === "Today" && v < s.weight ? Math.max(left + len(v), end) + 8 : left + len(v) + 8, y + 15, v.toFixed(1) + "%" + (v > max ? " →" : ""), "start", cls === "sz-win" ? "sz-strong" : "");
  return sizeSvg(W, 116, sizeWords(s), bar(8, "Loss limit", s.byLoss, s.decides === "loss" ? "sz-win" : "sz-lose") + bar(38, "Equal risk", s.byRisk, s.decides === "risk" ? "sz-win" : "sz-lose") +
    bar(80, "Today", s.now, "sz-day") + sizeLine(end, 2, end, 108, "sz-dash"));
}

const sizeWide = (s) => Math.max(20, Math.ceil(s.loss / 20) * 20);
/* Every accepted loss against every weight: what fits, and which limit the rest breaks. */
function sizeMap(s, W) {
  const { max, step } = sizeTop(s), H = 288, low = H - 44, high = 34, left = 40, xm = s.xm || sizeWide(s);
  const X = (v) => left + v / xm * (W - left - 16), Y = (v) => low - Math.min(v, max) / max * (low - high), at = (l) => l / s.fallBy * 100;
  const knee = Math.min(s.lossTop, xm), out = Math.min(xm, max * s.fallBy / 100), end = Math.min(s.byRisk, at(xm)), gap = s.now - s.weight;
  const P = (...q) => q.map(([l, w]) => X(l).toFixed(1) + "," + Y(w).toFixed(1)).join(" "), grid = [];
  for (let q = 0; q <= max; q += step) grid.push(sizeLine(left, Y(q), W - 16, Y(q), "sz-grid") + sizeText(left - 6, Y(q) + 4, q + "%", "end"));
  for (let i = 0; i <= 4; i++) grid.push(sizeText(X(xm * i / 4), low + 17, Math.round(xm * i / 4) + "%", "middle"));
  return sizeSvg(W, H, sizeWords(s), `<polygon points="${P([0, 0], [knee, at(knee)], [out, at(out)], [out, max], [0, max])}" class="sz-loss"/>` +
    `<polygon points="${P([knee, at(knee)], [out, at(out)], [xm, at(out)], [xm, end])}" class="sz-risk"/><polygon points="${P([0, 0], [knee, at(knee)], [xm, end], [xm, 0])}" class="sz-fits"/>` + grid.join("") +
    `<polyline points="${P([0, 0], [knee, at(knee)], [xm, end])}" class="sz-edge"/>` + sizeText(left + 8, high + 17, "loses too much") +
    (Y(end) - Y(at(out)) > 26 ? sizeText(W - 22, (Y(end) + Y(at(out))) / 2 + 4, "swings too much", "end") : "") + (low - Y(end) > 26 ? sizeText(W - 22, low - 8, "fits", "end") : "") +
    (Math.abs(gap) > .3 ? sizeLine(X(s.loss), Y(s.now), X(s.loss), Y(s.weight), "sz-gap") : "") + `<circle cx="${X(s.loss).toFixed(1)}" cy="${Y(s.now).toFixed(1)}" r="7" class="sz-now"/>` +
    sizeText(W - 16, 16, Math.abs(gap) < .05 ? "today is at the ceiling" : `today ${s.now.toFixed(1)}%, ${Math.abs(gap).toFixed(1)} pp ${gap > 0 ? "over" : "of room"}`, "end", "sz-strong") + sizeText(0, 16, "Weight") +
    sizeText((left + W - 16) / 2, H - 6, "Portfolio loss you accept", "middle"));
}

/* ---------- the tiles ---------- */
let rebView = "after";           // or "now": what the dots and slices show
let rebPlan = null, rebDrag = null, rebPicked = null, rebMax = 10, rebOpen = null;
let rebStage = -1;               // the entrance: -1 not seen yet, 0 dots at zero, 1 dots at today's weights, 2 over

/* Writes only what changed, so a quiet redraw leaves focus, selection and scroll alone. */
function rebFill(el, html) { if (el.rebHtml !== html) { el.rebHtml = html; el.innerHTML = html; } }
const rebText = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };

/* One entry per company the plan covers, with its weight before and after. */
function rebRows(plan) {
  const sum = plan.rows.reduce((a, r) => a + r.target, 0), byT = new Map((plan.trades || []).map(t => [t.t, t]));
  const out = plan.rows.map(r => {
    const t = byT.get(r.t), move = t ? t.buyAmt - t.sellAmt : 0;
    return { t: r.t, col: r.col, v: r.v, now: plan.held ? r.v / plan.held * 100 : 0, move, shares: t ? t.buySh + t.sellSh : 0, end: r.v + move,
             goal: r.target, share: sum > 0 ? r.target / sum * 100 : 0 };
  });
  const total = out.reduce((a, r) => a + r.end, 0);
  out.forEach(r => { r.after = total ? r.end / total * 100 : 0; });
  return out;
}

function renderRebalance(plan) {
  rebPlan = plan;
  const rows = rebRows(plan), after = rebView === "after", shares100 = rows.map(r => r.share), C = plan.C || 0;
  for (const b of document.querySelectorAll(".reb-view button")) b.setAttribute("aria-pressed", String(b.dataset.v === rebView));

  const usable = rows.length > 0 && plan.stop !== "targets", grown = rebStage > 0;
  const s0 = usable ? onTarget(rows.map(r => r.now), shares100) : null, s1 = usable ? onTarget(rows.map(r => r.after), shares100) : null;
  tickTo($("reb-score-now"), s0, v => v.toFixed(1) + "%");
  tickTo($("reb-score-after"), s1, v => v.toFixed(1) + "%");
  const wide = (id, a, b) => { const [x, y] = $(id).children; x.style.width = (grown ? a : 0) + "%"; y.style.width = (grown ? b : 0) + "%"; };
  wide("reb-meter", Math.min(s0 || 0, s1 || 0), Math.max(0, (s1 || 0) - (s0 || 0)));

  const need = noSaleAmount(rows.map(r => r.v), shares100), range = $("contrib-range"), top = sliderTop(plan.held, need);
  range.max = top;
  range.step = top / 200;
  range.value = C;
  range.style.setProperty("--k", Math.min(1, C / top) * 100 + "%");
  range.setAttribute("aria-valuetext", money(C));
  rebText("contrib-need", !usable ? "" : need === null ? "Something you hold has a 0% target, so new money alone cannot put everything on target."
    : need < 1 ? "Everything is on target already."
    : moneyShort(need) + " of new money would put everything on target without a sale.");
  wide("reb-sum", plan.held / (plan.held + top) * 100, Math.min(C, top) / (plan.held + top) * 100);

  drawSold(plan, rows);
  drawSplit(rows, C);
  drawTracks(rows, after);
  drawCircle(usable ? rows : [], after, after ? s1 : s0);
  drawSizing();
  rebEnter();
}

/* What the plan sells, and what Full would sell for the same amount. */
function drawSold(plan, rows) {
  const sells = rows.filter(r => r.move < 0).sort((a, b) => a.move - b.move), list = sells.slice(0, 3).map(r => r.t + " " + money(-r.move)).join(", ");
  tickTo($("reb-sold"), sells.reduce((a, r) => a - r.move, 0), money);
  rebText("reb-tax", !plan.rows.length ? "" : sells.length ? "taxable: " + list + (sells.length > 3 ? " and " + (sells.length - 3) + " more" : "") : "No sale, no taxable event.");
  const full = plan.C !== null && plan.sum > 0 && plan.rows.length ? makeTrades(plan.rows, plan.sum, plan.C, "full").trades.reduce((a, t) => a + t.sellAmt, 0) : null;
  rebText("reb-would", full === null ? "" : plan.kind === "full" ? "Every sale is a taxable event and fixes part of your realised profit for the year."
    : full < .005 ? "Full would not sell anything either." : "Full would sell " + money(full) + " to put everything on target now.");
}

/* Where the money comes from (above) and where it goes (below), on one scale. */
function drawSplit(rows, C) {
  const box = $("reb-split"), sold = rows.reduce((a, r) => a + Math.max(0, -r.move), 0), all = C + sold, key = rows.map(r => r.t + r.col).join();
  box.hidden = !rows.some(r => r.move);
  if (box.dataset.key !== key) {
    box.dataset.key = key;
    box.children[0].innerHTML = '<i class="buy"></i>' + rows.map(() => '<i class="sell"></i>').join("");
    box.children[1].innerHTML = rows.map(r => `<i style="background:${r.col}"></i>`).join("");
  }
  const set = (el, v, name) => { const k = all > 0 ? v / all : 0; el.style.width = (rebStage > 0 ? k * 100 : 0) + "%"; el.textContent = k > .13 ? name : ""; };
  set(box.children[0].children[0], C, "new money");
  rows.forEach((r, i) => { set(box.children[0].children[i + 1], Math.max(0, -r.move), r.t); set(box.children[1].children[i], Math.max(0, r.move), r.t); });
}

function drawTracks(rows, after) {
  const byT = new Map(rows.map(r => [r.t, r])), all = POSITIONS.filter(p => !p.parked);
  if (!rebDrag) rebMax = trackMax([...rows.flatMap(r => [r.now, r.after]), ...all.map(p => p.target)]);
  const step = rebMax > 60 ? 20 : 10, ticks = [];
  for (let v = 0; v <= rebMax; v += step) ticks.push('<span style="left:' + v / rebMax * 100 + '%">' + v + "%</span>");
  rebFill($("track-axis"), ticks.join(""));
  $("targets-list").style.setProperty("--grid", step / rebMax * 100 + "%");
  rebText("key-dot", after ? "after the plan" : "today");
  $("key-ring").hidden = !after;

  for (const el of document.querySelectorAll("#targets-list .rb-row")) {
    const p = POSITIONS.find(x => x.t === el.dataset.t), r = byT.get(el.dataset.t);
    if (!p) continue;
    const end = r ? (after ? r.after : r.now) : null, now = !r ? null : rebStage < 1 ? 0 : rebStage === 1 ? r.now : end, off = r ? end - p.target : null;
    moveTrack(el.querySelector(".track"), { now, goal: p.target, ghost: after && r && Math.abs(r.after - r.now) > .3 ? r.now : null,
      max: rebMax, tone: r ? driftTone(off) : "none" });
    const grab = el.querySelector(".rb-grab"), goal = p.target.toFixed(1) + "%";
    grab.style.left = Math.min(100, p.target / rebMax * 100) + "%";
    grab.dataset.v = goal;
    grab.setAttribute("aria-valuenow", p.target);
    grab.setAttribute("aria-valuetext", goal + (r ? ", weight today " + r.now.toFixed(1) + "%" : ""));
    el.querySelector(".rb-pp").textContent = !r ? "no price" : Math.abs(off) < .05 ? "on target" : Math.abs(off).toFixed(1) + " pp " + (off > 0 ? "over" : "short");
    const order = el.querySelector(".tr-order"), hold = !r || !(r.shares > 0);
    order.dataset.kind = hold ? "hold" : r.move > 0 ? "buy" : "sell";
    rebFill(order, !r ? "<b>Left out</b>" : hold ? "<b>Hold</b>"
      : "<b>" + (r.move > 0 ? "Buy " : "Sell ") + money(Math.abs(r.move)) + '</b><small class="num">' + shares(r.shares) + " sh</small>");
    rebFill(el.querySelector(".tgt-now"), !r ? "" : "<b>" + r.now.toFixed(1) + "% → " + r.after.toFixed(1) + '%</b><span class="tgt-val num">' +
      moneyShort(r.v) + " → " + moneyShort(r.end) + "</span>");
  }
}

/* ---------- circle ----------
   A slice is as wide as its target and its area is its weight, so the slice of
   a company on target ends exactly on the dashed ring. One unit is one pixel, so
   the text keeps its size on a phone; fitRing() makes the ring smaller there. */
const RING = { cx: 280, cy: 235, R: 150, hole: 60, far: 200 };
function fitRing(W) {
  const R = Math.min(150, W * (W < 470 ? .25 : .29));
  Object.assign(RING, { R, hole: R * .4, far: R * 4 / 3, cx: W / 2, cy: R * 4 / 3 + 35 });
}
const sliceRadius = (weight, target) =>
  Math.min(RING.far, Math.sqrt(RING.hole ** 2 + (RING.R ** 2 - RING.hole ** 2) * (target > 0 ? weight / target : 0)));
function slicePath(r, a0, a1) {
  const at = (q, a) => (RING.cx + q * Math.cos(a)).toFixed(2) + " " + (RING.cy + q * Math.sin(a)).toFixed(2);
  const gap = Math.min(1.4 / RING.R, (a1 - a0) / 5), big = a1 - a0 - 2 * gap > Math.PI ? 1 : 0, h = RING.hole, rr = Math.max(r, h);
  return `M${at(h, a0 + gap * 2)}L${at(rr, a0 + gap)}A${rr.toFixed(2)} ${rr.toFixed(2)} 0 ${big} 1 ${at(rr, a1 - gap)}L${at(h, a1 - gap * 2)}A${h} ${h} 0 ${big} 0 ${at(h, a0 + gap * 2)}Z`;
}

function drawCircle(rows, after, score) {
  const svg = $("reb-circle"), n = rows.length;
  $("reb-circle-box").hidden = !n;
  if (!n) { svg.dataset.key = ""; $("circle-note").textContent = "The circle appears once a company has a price and a target."; return; }
  const W = Math.round($("reb-circle-box").clientWidth);
  if (!W) return;                          // the tile is closed; opening it draws
  const key = W + rows.map(r => r.t).join();
  if (svg.dataset.key !== key) {
    svg.dataset.key = key;
    fitRing(W);
    svg.setAttribute("viewBox", `0 0 ${W} ${RING.cy * 2}`);
    svg.style.height = RING.cy * 2 + "px";
    svg.innerHTML = `<circle class="rc-base" cx="${RING.cx}" cy="${RING.cy}" r="${RING.R}"/>` +
      rows.map(r => `<path class="rc-slice" data-t="${esc(r.t)}"/>`).join("") +
      `<circle class="rc-ring" cx="${RING.cx}" cy="${RING.cy}" r="${RING.R}"/><circle class="rc-hole" cx="${RING.cx}" cy="${RING.cy}" r="${RING.hole - 3}"/>` +
      rows.map(r => `<text class="rc-label"><tspan class="rc-t">${esc(r.t)}</tspan><tspan class="rc-w"></tspan></text>`).join("") +
      `<text class="rc-big num" x="${RING.cx}" y="${RING.cy + 4}"></text><text class="rc-small" x="${RING.cx}" y="${RING.cy + 21}"></text>`;
  }
  const slices = [...svg.querySelectorAll(".rc-slice")], labels = [...svg.querySelectorAll(".rc-label")];
  const w = (r) => (after ? r.after : r.now), pick = rows.findIndex(r => r.t === rebPicked);
  rows.forEach((r, i) => {
    slices[i].dataset.tone = driftTone(w(r) - r.share);
    slices[i].classList.toggle("off", pick >= 0 && pick !== i);
  });
  glide(svg, [...rows.map(r => r.share), ...rows.map(w), score], (v) => {
    let a = -Math.PI / 2;
    for (let i = 0; i < n; i++) {
      const wide = v[i] / 100 * 2 * Math.PI, mid = a + wide / 2, r = sliceRadius(v[n + i], v[i]), out = Math.max(RING.R, r) + 15;
      slices[i].setAttribute("d", v[i] > .01 ? slicePath(r, a, a + wide) : "");
      a += wide;
      // A label needs room along the ring: a line of text beside it, a whole word above and below it.
      const room = wide * out, fits = i === pick || room > 15 + 28 * Math.abs(Math.sin(mid)), two = i === pick || room > 58;
      const [t, s] = labels[i].children, x = RING.cx + out * Math.cos(mid), y = RING.cy + out * Math.sin(mid) + (two ? Math.sin(mid) * 8 - 2 : 4);
      labels[i].style.opacity = fits && v[i] > .01 ? "" : "0";
      labels[i].setAttribute("text-anchor", Math.cos(mid) > .25 ? "start" : Math.cos(mid) < -.25 ? "end" : "middle");
      t.setAttribute("x", x); t.setAttribute("y", y); s.setAttribute("x", x); s.setAttribute("y", y + 15);
      s.textContent = !two ? "" : v[n + i].toFixed(1) + "%" + (W < 470 ? "" : " of " + v[i].toFixed(1) + "%");
    }
    svg.querySelector(".rc-big").style.fontSize = Math.min(21, RING.hole * .4) + "px";
    svg.querySelector(".rc-big").textContent = pick >= 0 ? v[n + pick].toFixed(1) + "%" : v[2 * n].toFixed(1) + "%";
    svg.querySelector(".rc-small").textContent = pick >= 0 ? rows[pick].t : "on target";
  }, rebDrag ? 160 : 500);

  const zero = rows.filter(r => !(r.share > 0) && r.v > 0).map(r => r.t), cut = rows.filter(r => r.share > 0 && sliceRadius(w(r), r.share) >= RING.far).map(r => r.t);
  svg.setAttribute("aria-label", "Weights against targets: " + rows.map(r => r.t + " " + w(r).toFixed(1) + "% of " + r.share.toFixed(1) + "%").join(", "));
  rebText("circle-note", "A slice is as wide as its target, its area is the weight." +
    (cut.length ? " " + cut.join(", ") + (cut.length === 1 ? " sticks" : " stick") + " out further than there is room to draw." : "") +
    (zero.length ? " " + zero.join(", ") + (zero.length === 1 ? " has" : " have") + " a 0% target, so no slice." : ""));
}

/* ---------- sizing, the open tile ---------- */
const sizeBars = new Map();      // ticker -> its daily closes, as /api/prices sent them
const sizeAsked = new Set(), sizeFailed = new Set();
const sizeKept = new Map();      // answers by everything they depend on: a dragged target redraws the page many times a second
let sizeShown = null;            // the result on screen, for a redraw at another width
const sizePct = (n) => n.toFixed(1) + "%";
/* A typed percentage, or null. */
function sizeNumber(text) {
  const n = parseFloat(String(text).replace(",", ".").replace("%", ""));
  return n > 0 && n <= 100 ? n : null;
}
function sizeKeep(key, work) {
  if (!sizeKept.has(key)) { if (sizeKept.size > 400) sizeKept.clear(); sizeKept.set(key, work()); }
  return sizeKept.get(key);
}

/* The companies the risk is shared between: what is held or has a target, and the one asked about. */
const sizeSet = (all, t) => all.filter(r => r.v > 0 || r.target > 0 || r.t === t);
const sizeEnough = (r) => sizeBars.get(r.t).length >= SIZE_DAYS;

/* One company's answer: {s, changes, left out}, or {why} there is none. */
function sizeAnswer(all, t, loss, drop) {
  const set = sizeSet(all, t);
  if (!set.some(r => r.t === t)) return { why: "no price" };
  if (set.some(r => !sizeBars.has(r.t))) return { why: sizeFailed.has(t) ? "not loaded" : "…" };
  const rows = set.filter(sizeEnough).map(r => ({ t: r.t, v: r.v, bars: sizeBars.get(r.t) })), short = set.filter(r => !sizeEnough(r)).map(r => r.t);
  if (short.includes(t)) return { why: "too few prices" };
  const names = rows.map(r => r.t).join(), base = sizeKeep(names, () => sizeBase(rows));
  const s = sizeKeep([t, loss, drop, ...rows.map(r => r.t + r.v)].join(), () => sizeCompany(rows, t, loss, drop, base));
  return s ? { s, rows, base, short } : { why: "too few prices" };
}

/* Asks once for the prices this portfolio needs; a company that failed waits for Try again or the next visit. */
async function loadSizing(names) {
  names.forEach(t => { sizeAsked.add(t); sizeFailed.delete(t); });
  await Promise.all(names.map(async (t) => {
    try { sizeBars.set(t, (await api("/api/prices?ticker=" + encodeURIComponent(t))).bars); } catch (e) { sizeFailed.add(t); }
  }));
  drawSizing();
}
/* Lets go of what did not load, so that it is asked for again. */
function sizeForget() {
  for (const t of [...sizeAsked]) if (!sizeBars.has(t) ? sizeFailed.has(t) : !sizeBars.get(t).length) { sizeAsked.delete(t); sizeBars.delete(t); sizeFailed.delete(t); }
}

function drawSizing() {
  if (!SERVER || $("panel-rebalance").hidden) return;       // opening the tab draws it
  const mine = POSITIONS.filter(p => p.t && !p.parked), names = mine.map(p => p.t).sort(), key = names.join(), pick = $("size-pick");
  const all = computed().rows.filter(r => !r.parked && r.priced);
  if (pick.dataset.key !== key) {
    const was = pick.value, first = all.reduce((a, r) => (!a || r.v > a.v ? r : a), null);
    pick.dataset.key = key;
    pick.innerHTML = names.map(t => `<option>${esc(t)}</option>`).join("");
    pick.value = names.includes(was) ? was : first ? first.t : names[0] || "";
    $("size-all").innerHTML = names.map(t => { const p = mine.find(x => x.t === t);
      return `<button type="button" data-size-of="${esc(t)}">${rebTicker(p)}<span class="size-bar" aria-hidden="true"><i class="in"></i><i class="out"></i><i class="lid"></i></span><b class="num"></b><span class="num"></span></button>`; }).join("");
  }
  pick.disabled = !names.length;
  const ask = all.map(r => r.t).filter(t => !sizeAsked.has(t));
  if (ask.length) loadSizing(ask);

  const t = pick.value, loss = sizeNumber($("size-loss").value), typed = $("size-drop").value.trim(), drop = sizeNumber(typed);
  const failed = all.map(r => r.t).filter(x => sizeFailed.has(x)), waiting = all.some(r => !sizeBars.has(r.t) && !sizeFailed.has(r.t));
  const got = names.map(x => (loss ? sizeAnswer(all, x, loss, x === t ? drop : null) : { why: "—" })), me = got[names.indexOf(t)];
  drawSizeList(names, got, all, t, loss);

  const message = !names.length ? "Once a company has a price, its ceiling stands here with the reasons."
    : !loss || (typed && !drop) ? "Both limits are percentages between 0 and 100."
    : failed.length && !waiting ? "The daily prices of " + failed.join(", ") + " did not load."
    : me.s ? "" : me.why === "no price" ? t + " has no price yet." : me.why === "…" ? "Reading the daily prices…"
    : "Not enough daily prices of " + t + " to work this out: it takes " + SIZE_DAYS + " days that all the companies share.";
  rebText("size-msg", message);
  $("size-msg").hidden = !message;
  $("size-again").hidden = !(failed.length && !waiting);
  $("size-out").hidden = $("size-more").hidden = $("size-means").hidden = Boolean(message);
  if (message) return;
  // Under the shorter of the two columns; where there is one, below the company it is about.
  const under = $(names.length > 8 || window.matchMedia("(max-width: 1100px)").matches ? "size-out" : "size-all").parentElement;
  if ($("size-means").parentElement !== under) under.append($("size-means"));
  drawSizeAnswer(me, mine.find(p => p.t === t), loss, drop);
}

function drawSizeList(names, got, all, t, loss) {
  rebText("size-all-hint", !names.length ? "No companies yet." : loss ? `At a loss of ${sizePct(loss)} of the portfolio on one company. Choose one to see why.` : "");
  const most = Math.max(1, ...got.filter(a => a.s).map(a => Math.max(a.s.now, a.s.weight))) * 1.05;
  got.forEach((a, i) => {
    const b = $("size-all").children[i], s = a.s, [inside, out, lid] = b.children[1].children, at = (v) => v / most * 100 + "%", held = all.find(r => r.t === names[i]);
    inside.style.width = s ? at(Math.min(s.now, s.weight)) : "0";
    out.style.left = lid.style.left = s ? at(s.weight) : "0";
    out.style.width = s ? at(Math.max(0, s.now - s.weight)) : "0";
    lid.style.opacity = s ? "" : "0";
    b.children[2].textContent = s ? "at most " + sizePct(s.weight) : a.why;
    b.children[3].textContent = s ? "today " + sizePct(s.now) : held && held.wEq !== null ? "today " + sizePct(held.wEq) : "";
    b.setAttribute("aria-pressed", String(names[i] === t));
  });
}

function drawSizeAnswer({ s, rows, base, short }, p, loss, drop) {
  const name = esc(p.t), byLoss = s.decides === "loss", near = Math.abs(s.weight - s.now) < .05, put = (id, html) => rebFill($(id), html);
  $("size-drop").placeholder = s.worst.drop.toFixed(1);
  put("size-name", name + ", at most");
  tickTo($("size-big"), s.weight, sizePct);
  put("size-lead", (near ? "That is where the company is today." : s.move > 0 ? `Today it is ${sizePct(s.now)}, ${(s.weight - s.now).toFixed(1)} pp under the ceiling. That is room, not a reason to buy.`
    : `Today it is ${sizePct(s.now)}, ${(s.now - s.weight).toFixed(1)} pp over. Coming down to it means selling about ${shares(-s.move / p.price)} shares (${money(-s.move)}) and moving the money into the other companies.`) +
    ` Your target is ${sizePct(p.target)}.`);
  rebText("size-use", `Use ${sizePct(s.weight)} as the target`);

  const limit = (id, on, title, value, ask, text) => { $(id).classList.toggle("on", on); put(id, `<b>${title}${on ? " <em>decides</em>" : ""}<span class="num">${sizePct(value)}</span></b><q>${ask}</q><p>${text}</p>`); };
  limit("size-loss-why", byLoss, "Loss limit", s.byLoss, `If ${name} falls as far as it once did, how much of the whole portfolio goes with it?`,
    s.fallBy > 0 ? (drop ? `You assume a fall of ${sizePct(drop)}; the worst in these prices was ${sizePct(s.worst.drop)}. ` : `${name} once fell ${sizePct(s.worst.drop)}, from ${sizeDay(s.worst.from)} to ${sizeDay(s.worst.to)}. `) +
      `Today that would take ${sizePct(s.lossNow)} of the portfolio, and you accept ${sizePct(loss)}. ` + (s.byLoss < 100 ? `At ${sizePct(s.byLoss)} it takes exactly that much.` : "Even with everything in it, it takes no more than that.")
      : `${name} has not fallen in these prices, so there is nothing to limit it by. Type a fall above.`);
  limit("size-risk-why", !byLoss, "Equal risk", s.byRisk, `How large may ${name} be and not cause more than its share of the portfolio's swings?`,
    s.n < 2 ? "There is no other company to share the swings with, so this limit does not hold it back."
      : `With ${s.n} companies an equal share is 1/${s.n} of the swings. ${name} typically moves ${sizePct(s.month)} in a month, the others ${sizePct(s.monthRest)} on average, and its correlation with them is ${s.corr.toFixed(2)} (1 is moving as one, 0 is no link). ` +
        `The more it moves, and the more it moves with the rest, the less room it gets.`);
  put("size-wins", "The two limits guard against different things: one bad fall, and everyday swings. A weight is only within both if it is within the lower one. " + (byLoss
    ? (s.n < 2 ? "With one company there are no swings to share, so only the loss limit holds it back." : `Equal risk alone would allow ${sizePct(s.byRisk)}, but there the same fall takes ${sizePct(s.lossTop)} of the portfolio, more than the ${sizePct(loss)} you accept. So the loss limit decides.`)
    : `The loss limit alone would allow ${sizePct(s.byLoss)}, but there ${name} causes ${sizePct(s.partAtLoss)} of the swings instead of ${sizePct(100 / s.n)}. So equal risk decides, and accepting a loss above ${sizePct(s.lossTop)} no longer raises the result.`));

  const changes = sizeKeep(["changes", p.t, loss, drop, ...rows.map(r => r.t + r.v)].join(), () => sizeChanges(rows, p.t, loss, drop, base));
  const words = { loss: (c) => `You accept ${sizePct(c.to)} instead of ${sizePct(loss)}`, fall: (c) => `It can fall ${sizePct(c.to)} instead of ${sizePct(s.fallBy)}`,
                  calm: () => "It moves a quarter less each day", corr: (c) => `It moves more with the rest: correlation ${c.to.toFixed(2)} instead of ${s.corr.toFixed(2)}` };
  const change = (text, c) => `<tr><td>${text}</td><td${c.byLoss <= c.byRisk ? ' class="low"' : ""}>${sizePct(c.byLoss)}</td><td${c.byLoss > c.byRisk ? ' class="low"' : ""}>${sizePct(c.byRisk)}</td><td><b>${sizePct(c.weight)}</b></td></tr>`;
  put("size-change", "<thead><tr><th>If…</th><th>Loss limit</th><th>Equal risk</th><th>Ceiling</th></tr></thead><tbody>" + change("As it is now", s) + changes.map(c => change(words[c.id](c), c)).join("") + "</tbody>");
  put("size-table", `<thead><tr><th></th><th>Today, ${sizePct(s.now)}</th><th>At ${sizePct(s.weight)}</th></tr></thead><tbody>` +
    `<tr><td>Lost if ${name} alone falls ${sizePct(s.fallBy)}</td><td>${sizePct(s.lossNow)}</td><td>${sizePct(s.lossThen)}</td></tr>` +
    `<tr><td>Worst fall of the whole portfolio since ${sizeDay(s.from)}, had it held these weights</td><td>${sizePct(s.fallNow)}</td><td>${sizePct(s.fallThen)}</td></tr></tbody>`);
  put("size-basis", `<li>The worst fall: ${s.parts.closes} daily closes of ${name} from ${sizeDay(s.since)} to ${sizeDay(s.until)}, from CNBC. If you know of a deeper fall before that, type it above.</li>` +
    `<li>The swings: ${s.parts.count} daily changes that ${s.n < 2 ? name + " has" : "all " + s.n + " companies share"}, from ${sizeDay(s.from)} to ${sizeDay(s.to)}. ${s.n < 2 ? "" : "The company with the shortest history sets the start."}</li>` +
    `<li>Today's weights: what you hold at the latest prices, without parked bonds.</li>` +
    (short.length ? `<li>Left out for too few daily prices: ${short.map(esc).join(", ")}. The weights here are among the other ${s.n}.</li>` : ""));
  put("size-unknown", `<li>The worst fall so far is not the worst possible. A company can fall further than it ever has.</li>` +
    "<li>Correlation changes, and it often rises when everything falls at once, which is when it matters.</li>" +
    `<li>Whether ${name} is a good company, or its price fair. The limits only read past prices and the loss you typed.</li>` +
    "<li>This is a ceiling, not advice, and not a size to buy up to.</li>");
  put("size-steps", sizeSteps(s).map(q => `<li><h5>${q.title}</h5><p>${q.means}</p>` + q.lines.map(l =>
    `<div class="size-f"><span>${l.rule}</span><span class="num">${l.put}</span><b class="num">= ${l.res}<small> ${l.unit}</small></b></div>`).join("") + (q.symbols ? `<p class="viz-note">${q.symbols}</p>` : "") + "</li>").join(""));
  sizeShown = { ...s, t: name, loss };
  drawSizeCharts();
}

/* Drawn at the width they have on screen, and moved from one company to the next. */
function drawSizeCharts() {
  const s = sizeShown, box = $("size-charts");
  if (!s || !box.clientWidth) return;
  const { step, max } = sizeTop(s), moving = ["weight", "now", "byLoss", "byRisk", "fallBy", "loss"];
  glide(box, [...moving.map(k => s[k]), max, sizeWide(s)], (v) => {
    const at = { ...s, step, max: v[6], xm: v[7], ...Object.fromEntries(moving.map((k, i) => [k, v[i]])) };
    at.lossTop = at.byRisk * at.fallBy / 100;
    for (const [id, chart] of [["size-axis", sizeAxis], ["size-bars", sizeBarsChart], ["size-map", sizeMap]]) {
      const W = Math.round($(id).clientWidth);
      if (W) $(id).innerHTML = chart(at, W);
    }
  });
}

/* ---------- how the tiles open and arrive ---------- */
const rebTicker = (p) => `<span class="rb-tkr"><i style="background:${p.col}" aria-hidden="true"></i><span class="tkr" title="${esc(p.name)}">${esc(p.t)}</span></span>`;

/* The frame of every tile glides and stretches to its new place; the content of
   the ones that change size fades back in at its true size. */
function growTile(id, still) {
  const tiles = [...document.querySelectorAll("#panel-rebalance .rb-t")], before = tiles.map(t => t.getBoundingClientRect());
  rebOpen = rebOpen === id ? null : id;
  for (const t of tiles) {
    const on = t.dataset.tile === rebOpen, b = t.querySelector(".rb-open");
    t.classList.toggle("open", on);
    if (b) { b.textContent = on ? "Close" : "Open"; b.setAttribute("aria-expanded", String(on)); }
  }
  if (rebPlan) renderRebalance(rebPlan);
  if (still) return;
  tiles.forEach((t, i) => {
    const a = before[i], b = t.getBoundingClientRect(), same = Math.abs(a.width - b.width) < 3 && Math.abs(a.height - b.height) < 3;
    if (!b.width || (same && Math.abs(a.left - b.left) + Math.abs(a.top - b.top) < 3)) return;
    t.style.zIndex = t.dataset.tile === id ? 2 : "";
    M.play(t, [{ transformOrigin: "0 0", transform: `translate(${a.left - b.left}px,${a.top - b.top}px) scale(${a.width / b.width},${a.height / b.height})` }, { transformOrigin: "0 0", transform: "none" }],
      { duration: 600, easing: M.EASE.inout }).then(() => { t.style.zIndex = ""; });
    if (!same) M.play(t.firstElementChild, [{ opacity: 0 }, { opacity: 0, offset: .45 }, { opacity: 1 }], { duration: 700, easing: "linear" });
  });
  const top = document.querySelector(`.rb-t[data-tile="${id}"]`).getBoundingClientRect().top;
  if (rebOpen && (top < 100 || top > innerHeight * .6)) scrollBy({ top: top - 120, behavior: M.calm() ? "auto" : "smooth" });
}
/* The targets are typed in the open tile, so whoever sends you to them opens it (app.js). */
function openTargets() { if (rebOpen !== "where") growTile("where", true); }

/* Once, when the tab is first seen with data: the tiles rise, the dots run to
   today's weights and then to where the plan takes them. */
function rebEnter() {
  if (rebStage >= 0 || !SERVER || $("panel-rebalance").hidden) return;
  rebStage = M.calm() ? 2 : 0;
  const draw = (stage) => { rebStage = stage; if (rebPlan) renderRebalance(rebPlan); };
  if (rebStage === 2) return draw(2);
  M.enter(document.querySelectorAll("#panel-rebalance .rb-t"), { gap: 70, y: 16 });
  draw(0);
  setTimeout(draw, 60, 1);
  setTimeout(draw, 700, 2);
}

if (typeof document !== "undefined") {
  const panel = $("panel-rebalance");
  window.addEventListener("tabshown", (e) => { if (e.detail !== "rebalance") return; sizeForget(); if (rebPlan) renderRebalance(rebPlan); });
  panel.addEventListener("click", (e) => { const b = e.target.closest("[data-grow]"); if (b) growTile(b.dataset.grow); });
  panel.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !rebOpen || rebDrag) return;
    const b = panel.querySelector(`[data-grow="${rebOpen}"]`);
    growTile(rebOpen);
    b.focus({ preventScroll: true });
  });

  try { $("size-loss").value = sizeNumber(localStorage.getItem("sizeLoss")) || 8; } catch (e) { /* the default in the page */ }
  const choose = () => { $("size-drop").value = ""; $("size-drop").placeholder = "worst seen"; drawSizing(); };
  $("size-pick").addEventListener("change", choose);
  $("size-all").addEventListener("click", (e) => { const b = e.target.closest("[data-size-of]"); if (b && $("size-pick").value !== b.dataset.sizeOf) { $("size-pick").value = b.dataset.sizeOf; choose(); } });
  $("size-loss").addEventListener("input", (e) => {
    if (sizeNumber(e.target.value)) try { localStorage.setItem("sizeLoss", sizeNumber(e.target.value)); } catch (err) { /* only for this visit */ }
    drawSizing();
  });
  $("size-drop").addEventListener("input", drawSizing);
  $("size-again").addEventListener("click", () => { sizeForget(); drawSizing(); });
  $("size-use").addEventListener("click", () => {
    const p = POSITIONS.find(x => x.t === $("size-pick").value);
    if (!p || !sizeShown) return;
    p.target = sizeShown.weight;
    balanceAround(p);
    render({ keepInputs: true });
    queueSave();
  });
  let wide = 0;
  new ResizeObserver(([e]) => { if (e.contentRect.width !== wide) { wide = e.contentRect.width; drawSizeCharts(); if (rebOpen === "score" && rebPlan) renderRebalance(rebPlan); } }).observe(panel);

  panel.querySelectorAll(".reb-view").forEach(g => g.addEventListener("click", (e) => {
    if (!e.target.dataset.v) return;
    rebView = e.target.dataset.v;
    if (rebPlan) renderRebalance(rebPlan);
  }));

  $("contrib-range").addEventListener("input", (e) => {
    $("contrib").value = money(+e.target.value);
    refreshRebalance();
  });

  $("reb-circle").addEventListener("pointerover", (e) => {
    const s = e.target.closest(".rc-slice"), t = s ? s.dataset.t : null;
    if (t !== rebPicked) { rebPicked = t; if (rebPlan) renderRebalance(rebPlan); }
  });
  $("reb-circle").addEventListener("pointerleave", () => { rebPicked = null; if (rebPlan) renderRebalance(rebPlan); });

  /* Moving a target, with the pointer or the arrow keys. Every step starts again
     from the targets as they were when the move began: balanceAround() scales the
     others, and scaling a scaled value over and over would lose their proportions.
     The row is found by ticker, since a save that lands meanwhile may move it. */
  const targetsWere = () => new Map(POSITIONS.map(p => [p.t, p.target]));
  const putBack = (was) => POSITIONS.forEach(p => { if (was.has(p.t)) p.target = was.get(p.t); });
  const moveTo = (t, v, was) => {
    const p = POSITIONS.find(x => x.t === t);
    putBack(was);
    p.target = Math.max(0, Math.min(100, v));
    balanceAround(p);
  };
  let keys = null;                       // {t, was} of a run of arrow keys on one marker
  $("targets-list").addEventListener("pointerdown", (e) => {
    const goal = e.target.closest(".rb-grab");
    if (!goal || e.button) return;
    e.preventDefault();
    goal.focus({ preventScroll: true });
    keys = null;
    rebDrag = { t: goal.closest(".rb-row").dataset.t, was: targetsWere(), v: null };
    $("targets-list").classList.add("dragging");
  });
  document.addEventListener("pointermove", (e) => {
    if (!rebDrag) return;
    const row = [...document.querySelectorAll("#targets-list .rb-row")].find(r => r.dataset.t === rebDrag.t);
    if (!row || !POSITIONS.some(p => p.t === rebDrag.t)) return;
    const b = row.querySelector(".track").getBoundingClientRect();
    const v = Math.round(Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)) * rebMax * 2) / 2;
    if (v === rebDrag.v) return;
    rebDrag.v = v;
    moveTo(rebDrag.t, v, rebDrag.was);
    refreshRebalance();
  });
  const drop = (keep) => {
    if (!rebDrag) return;
    const moved = rebDrag.v !== null;
    if (!keep) putBack(rebDrag.was);
    rebDrag = null;
    $("targets-list").classList.remove("dragging");
    if (!moved) return;
    render({ keepInputs: true });
    if (keep) queueSave();
  };
  document.addEventListener("pointerup", () => drop(true));
  document.addEventListener("pointercancel", () => drop(false));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && rebDrag) { e.stopPropagation(); drop(false); } }, true);
  $("targets-list").addEventListener("keydown", (e) => {
    const goal = e.target.closest(".rb-grab"), by = { ArrowRight: .5, ArrowUp: .5, ArrowLeft: -.5, ArrowDown: -.5, PageUp: 5, PageDown: -5, Home: -100, End: 100 }[e.key];
    if (!goal || !by || rebDrag || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    const t = goal.closest(".rb-row").dataset.t, now = POSITIONS.find(p => p.t === t).target;
    if (!keys || keys.t !== t) keys = { t, was: targetsWere() };
    moveTo(t, Math.round((now + by) * 2) / 2, keys.was);
    render({ keepInputs: true });
    queueSave();
  });
  $("targets-list").addEventListener("focusout", () => { keys = null; refreshTargets(); });   // a half-typed number becomes the target it stands for
}

if (typeof module !== "undefined") module.exports = { onTarget, noSaleAmount, sliderTop, sliceRadius, slicePath, RING, fitRing, worstDrop, covariance, equalRisk, sizeBase, sizeCompany, sizeChanges, sizeSteps, sizeAxis, sizeBarsChart, sizeMap };
