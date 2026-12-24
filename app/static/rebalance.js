"use strict";

/* Rebalance tab, the pictures around the plan: a track per company (dot = where
   it is, marker = target, drag the marker to change it) and the circle that a
   balanced portfolio fills exactly, and the card that works out how large one
   company may be. app.js owns the targets, the plan and saving;
   it calls renderRebalance(plan) with what currentPlan() worked out. */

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

/* Weights (they add up to 1) at which each company's part of the variance is the
   same. Solved one company at a time; each step is the root of a quadratic. */
function equalRisk(cov) {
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
  return x.map(v => v / sum);
}

/* `rows` are {t, v, bars} with the company being sized among them, `t` is that
   company, `loss` the accepted loss in % of the portfolio, `drop` the assumed fall
   in % or null for the worst one in the prices. Null when there is too little data. */
function sizeCompany(rows, t, loss, drop) {
  const at = rows.findIndex(r => r.t === t), { days, returns } = sharedReturns(rows.map(r => r.bars));
  if (at < 0 || days.length < SIZE_DAYS) return null;
  const cov = covariance(returns), n = rows.length, month = (i) => Math.sqrt(cov[i][i] * 21) * 100;
  if (cov.some((row, i) => !(row[i] > 0))) return null;
  const held = rows.reduce((a, r) => a + r.v, 0), rest = held - rows[at].v;
  /* The company at weight w, the others keeping their proportions to one another. */
  const mix = (w) => rows.map((r, i) => (i === at ? w : rest > 0 ? r.v / rest * (1 - w) : (1 - w) / (n - 1)));
  const fall = (w) => {
    const m = mix(w);
    let value = 1;
    return worstDrop([[days[0], 1], ...days.slice(1).map((d, k) => [d, value *= 1 + m.reduce((a, q, i) => a + q * returns[i][k], 0)])]).drop;
  };
  let corr = null;
  if (n > 1) {
    const m = mix(0), into = cov[at].reduce((a, c, j) => a + c * m[j], 0), others = m.reduce((a, q, i) => a + q * cov[i].reduce((b, c, j) => b + c * m[j], 0), 0);
    corr = into / Math.sqrt(cov[at][at] * others);
  }
  const worst = worstDrop(rows[at].bars), fallBy = drop || worst.drop;
  const byLoss = fallBy > 0 ? Math.min(100, loss / fallBy * 100) : 100, byRisk = equalRisk(cov)[at] * 100;
  const weight = Math.round(Math.min(byLoss, byRisk) * 10) / 10, now = held > 0 ? rows[at].v / held * 100 : 0;
  const swings = rows.map((_, i) => month(i)).filter((_, i) => i !== at);
  return { weight, now, byLoss, byRisk, decides: byLoss <= byRisk ? "loss" : "risk", worst, fallBy, corr, n, from: days[0], since: rows[at].bars[0][0],
           month: month(at), monthRest: swings.length ? swings.reduce((a, v) => a + v, 0) / swings.length : null,
           lossTop: byRisk * fallBy / 100, lossNow: now * fallBy / 100, lossThen: weight * fallBy / 100, fallNow: fall(now / 100), fallThen: fall(weight / 100), move: (weight - now) / 100 * held };
}

/* The sizing charts. `s` is what sizeCompany() returned plus {t, loss}, `W` the
   width in px, so the text keeps its size at any width. The scale depends on the
   company, not on the typed numbers: it does not jump while they are being typed. */
const sizeTop = (s) => { const top = Math.max(s.now, s.byRisk) * 1.15, step = top > 50 ? 20 : 10; return { step, max: Math.min(100, Math.max(40, Math.ceil(top / step) * step)) }; };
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
  for (let q = 0; q <= max; q += step) ticks.push(sizeText(X(q), 118, q + "%", q === 0 ? "start" : q === max ? "end" : "middle"));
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

/* Every accepted loss against every weight: what fits, and which limit the rest breaks. */
function sizeMap(s, W) {
  const { max, step } = sizeTop(s), H = 288, low = H - 44, high = 34, left = 40, xm = Math.max(20, Math.ceil(s.loss / 20) * 20);
  const X = (v) => left + v / xm * (W - left - 16), Y = (v) => low - Math.min(v, max) / max * (low - high), at = (l) => l / s.fallBy * 100;
  const knee = Math.min(s.lossTop, xm), out = Math.min(xm, max * s.fallBy / 100), end = Math.min(s.byRisk, at(xm)), gap = s.now - s.weight;
  const P = (...q) => q.map(([l, w]) => X(l).toFixed(1) + "," + Y(w).toFixed(1)).join(" "), grid = [];
  for (let q = 0; q <= max; q += step) grid.push(sizeLine(left, Y(q), W - 16, Y(q), "sz-grid") + sizeText(left - 6, Y(q) + 4, q + "%", "end"));
  for (let i = 0; i <= 4; i++) grid.push(sizeText(X(xm * i / 4), low + 17, xm * i / 4 + "%", "middle"));
  return sizeSvg(W, H, sizeWords(s), `<polygon points="${P([0, 0], [knee, at(knee)], [out, at(out)], [out, max], [0, max])}" class="sz-loss"/>` +
    `<polygon points="${P([knee, at(knee)], [out, at(out)], [xm, at(out)], [xm, end])}" class="sz-risk"/><polygon points="${P([0, 0], [knee, at(knee)], [xm, end], [xm, 0])}" class="sz-fits"/>` + grid.join("") +
    `<polyline points="${P([0, 0], [knee, at(knee)], [xm, end])}" class="sz-edge"/>` + sizeText(left + 8, high + 17, "loses too much") +
    (Y(end) - Y(at(out)) > 26 ? sizeText(W - 22, (Y(end) + Y(at(out))) / 2 + 4, "swings too much", "end") : "") + (low - Y(end) > 26 ? sizeText(W - 22, low - 8, "fits", "end") : "") +
    (Math.abs(gap) > .3 ? sizeLine(X(s.loss), Y(s.now), X(s.loss), Y(s.weight), "sz-gap") : "") + `<circle cx="${X(s.loss).toFixed(1)}" cy="${Y(s.now).toFixed(1)}" r="7" class="sz-now"/>` +
    sizeText(W - 16, 16, Math.abs(gap) < .05 ? "today is at the ceiling" : `today ${s.now.toFixed(1)}%, ${Math.abs(gap).toFixed(1)} pp ${gap > 0 ? "over" : "of room"}`, "end", "sz-strong") + sizeText(0, 16, "Weight") +
    sizeText((left + W - 16) / 2, H - 6, "Portfolio loss you accept", "middle"));
}

let rebView = "now";             // or "after": the dots and slices show the portfolio after the plan
let rebPlan = null, rebDrag = null, rebPicked = null, rebMax = 10;

/* One entry per company the plan covers, with its weight before and after. */
function rebRows(plan) {
  const sum = plan.rows.reduce((a, r) => a + r.target, 0), byT = new Map((plan.trades || []).map(t => [t.t, t]));
  const out = plan.rows.map(r => {
    const t = byT.get(r.t), move = t ? t.buyAmt - t.sellAmt : 0;
    return { t: r.t, v: r.v, now: plan.held ? r.v / plan.held * 100 : 0, move, shares: t ? t.buySh + t.sellSh : 0, end: r.v + move,
             goal: r.target, share: sum > 0 ? r.target / sum * 100 : 0 };
  });
  const total = out.reduce((a, r) => a + r.end, 0);
  out.forEach(r => { r.after = total ? r.end / total * 100 : 0; });
  return out;
}

function renderRebalance(plan) {
  rebPlan = plan;
  const rows = rebRows(plan), after = rebView === "after", shares100 = rows.map(r => r.share);
  for (const b of document.querySelectorAll(".reb-view button")) b.setAttribute("aria-pressed", String(b.dataset.v === rebView));

  const usable = rows.length > 0 && plan.stop !== "targets";
  const s0 = usable ? onTarget(rows.map(r => r.now), shares100) : null, s1 = usable ? onTarget(rows.map(r => r.after), shares100) : null;
  tickTo($("reb-score-now"), s0, v => v.toFixed(1) + "%");
  tickTo($("reb-score-after"), s1, v => v.toFixed(1) + "%");
  tickTo($("reb-sold"), rows.reduce((a, r) => a + Math.max(0, -r.move), 0), money);

  const need = noSaleAmount(rows.map(r => r.v), shares100), range = $("contrib-range"), top = sliderTop(plan.held, need);
  range.max = top;
  range.step = top / 200;
  range.value = plan.C || 0;
  range.style.setProperty("--k", Math.min(1, (plan.C || 0) / top) * 100 + "%");
  $("contrib-need").textContent = !usable ? "" : need === null ? "Something you hold has a 0% target, so new money alone cannot put everything on target."
    : need < 1 ? "Everything is on target already."
    : moneyShort(need) + " of new money would put everything on target without a sale.";

  drawTracks(rows, after);
  drawCircle(usable ? rows : [], after, after ? s1 : s0);
  drawSizing();
}

function drawTracks(rows, after) {
  const byT = new Map(rows.map(r => [r.t, r])), all = POSITIONS.filter(p => !p.parked);
  if (!rebDrag) rebMax = trackMax([...rows.flatMap(r => [r.now, r.after]), ...all.map(p => p.target)]);
  const step = rebMax > 60 ? 20 : rebMax > 20 ? 10 : 5, ticks = [];
  for (let v = 0; v <= rebMax; v += step) ticks.push('<span style="left:' + v / rebMax * 100 + '%">' + v + "%</span>");
  $("track-axis").innerHTML = ticks.join("");
  $("targets-list").style.setProperty("--grid", step / rebMax * 100 + "%");

  for (const el of document.querySelectorAll("#targets-list .tr-row")) {
    const p = POSITIONS.find(x => x.t === el.dataset.t), r = byT.get(el.dataset.t);
    if (!p) continue;
    const now = r ? (after ? r.after : r.now) : null;
    moveTrack(el.querySelector(".track"), { now, goal: p.target, ghost: after && r && Math.abs(r.after - r.now) > .05 ? r.now : null,
      max: rebMax, tone: r ? driftTone(now - p.target) : "none" });
    el.querySelector(".tk-goal").dataset.v = p.target.toFixed(1) + "%";
    const order = el.querySelector(".tr-order"), hold = !r || !(r.shares > 0);
    order.dataset.kind = hold ? "hold" : r.move > 0 ? "buy" : "sell";
    order.innerHTML = !r ? "<b>no price</b>" : hold ? "<b>Hold</b>"
      : "<b>" + (r.move > 0 ? "Buy " : "Sell ") + money(Math.abs(r.move)) + '</b><small class="num">' + shares(r.shares) + " sh</small>";
    el.querySelector(".tgt-now").innerHTML = !r ? "" : "<b>" + r.now.toFixed(1) + "% → " + r.after.toFixed(1) + '%</b><span class="tgt-val num">' +
      moneyShort(r.v) + " → " + moneyShort(r.end) + "</span>";
  }
}

/* ---------- circle ----------
   A slice is as wide as its target and its area is its weight, so the slice of
   a company on target ends exactly on the dashed ring. */
const RING = { cx: 280, cy: 235, R: 150, hole: 60, far: 200 };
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
  const key = rows.map(r => r.t).join();
  if (svg.dataset.key !== key) {
    svg.dataset.key = key;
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
      s.textContent = two ? v[n + i].toFixed(1) + "% of " + v[i].toFixed(1) + "%" : "";
    }
    svg.querySelector(".rc-big").textContent = pick >= 0 ? v[n + pick].toFixed(1) + "%" : v[2 * n].toFixed(1) + "%";
    svg.querySelector(".rc-small").textContent = pick >= 0 ? rows[pick].t : "on target";
  }, rebDrag ? 160 : 500);

  const zero = rows.filter(r => !(r.share > 0) && r.v > 0).map(r => r.t), cut = rows.filter(r => r.share > 0 && sliceRadius(w(r), r.share) >= RING.far).map(r => r.t);
  svg.setAttribute("aria-label", "Weights against targets: " + rows.map(r => r.t + " " + w(r).toFixed(1) + "% of " + r.share.toFixed(1) + "%").join(", "));
  $("circle-note").textContent = "A slice is as wide as its target, its area is the weight." +
    (cut.length ? " " + cut.join(", ") + (cut.length === 1 ? " sticks" : " stick") + " out further than there is room to draw." : "") +
    (zero.length ? " " + zero.join(", ") + (zero.length === 1 ? " has" : " have") + " a 0% target, so no slice." : "");
}

/* ---------- sizing, the card ---------- */
const sizeBars = new Map();      // ticker -> its daily closes, as /api/prices sent them
let sizeAsk = 0, sizeShown = null;   // the last result, for a redraw at another width

const sizeDay = (d) => new Date(d + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const sizePct = (n) => n.toFixed(1) + "%";
/* A typed percentage, or null. */
function sizeNumber(text) {
  const n = parseFloat(String(text).replace(",", ".").replace("%", ""));
  return n > 0 && n <= 100 ? n : null;
}

/* The companies the risk is shared between: what is held or has a target, and the one picked. */
const sizeSet = (t) => computed().rows.filter(r => !r.parked && r.priced && (r.v > 0 || r.target > 0 || r.t === t));

async function loadSizing() {
  const t = $("size-pick").value, ask = ++sizeAsk, missing = t ? sizeSet(t).map(r => r.t).filter(x => !sizeBars.has(x)) : [];
  if (missing.length) {
    $("size-out").innerHTML = '<p class="viz-note">Reading the daily prices…</p>';
    await Promise.all(missing.map(async (x) => {
      try { sizeBars.set(x, (await api("/api/prices?ticker=" + encodeURIComponent(x))).bars); } catch (e) { /* asked for again next time */ }
    }));
  }
  if (ask === sizeAsk) drawSizing();
}

function drawSizing() {
  const pick = $("size-pick"), names = POSITIONS.filter(p => !p.parked).map(p => p.t).sort(), key = names.join();
  if (pick.dataset.key !== key) {
    const was = pick.value;
    pick.dataset.key = key;
    pick.innerHTML = '<option value="">Choose…</option>' + names.map(t => `<option>${esc(t)}</option>`).join("");
    pick.value = names.includes(was) ? was : "";
  }
  const t = pick.value, out = $("size-out");
  if (!t) { out.innerHTML = '<p class="viz-note">Choose a company to see how large it may be, and why.</p>'; return; }
  const p = POSITIONS.find(x => x.t === t), set = sizeSet(t);
  if (!set.some(r => r.t === t)) { out.innerHTML = '<p class="viz-note">' + esc(t) + " has no price yet.</p>"; return; }
  if (set.some(r => !sizeBars.has(r.t))) return;                     // still on its way: loadSizing() draws again
  const loss = sizeNumber($("size-loss").value), typed = $("size-drop").value.trim(), drop = sizeNumber(typed);
  if (!loss || (typed && !drop)) { out.innerHTML = '<p class="viz-note">Both limits are percentages between 0 and 100.</p>'; return; }
  const enough = (r) => sizeBars.get(r.t).length >= SIZE_DAYS, short = set.filter(r => !enough(r)).map(r => r.t);
  const s = short.includes(t) ? null : sizeCompany(set.filter(enough).map(r => ({ t: r.t, v: r.v, bars: sizeBars.get(r.t) })), t, loss, drop);
  if (!s) { out.innerHTML = '<p class="viz-note">Not enough daily prices of ' + esc(t) + " to work this out.</p>"; return; }

  $("size-drop").placeholder = s.worst.drop.toFixed(1);
  const name = esc(t), near = Math.abs(s.weight - s.now) < .05;
  sizeShown = { ...s, t: name, loss };
  const why = [
    ["loss", "Loss limit", s.byLoss, `You accept losing ${sizePct(loss)} of the portfolio on one company. ` +
      (drop ? `You assume ${name} can fall ${sizePct(drop)}; its worst fall in these prices was ${sizePct(s.worst.drop)}. ` : `${name}'s worst fall since ${sizeDay(s.since)} was ${sizePct(s.worst.drop)}, from ${sizeDay(s.worst.from)} to ${sizeDay(s.worst.to)}. `) +
      `${sizePct(loss)} ÷ ${sizePct(s.fallBy)} = ${sizePct(s.byLoss)}.`],
    ["risk", "Equal risk", s.byRisk, s.n < 2 ? "There is no other company to share the risk with, so this limit does not hold it back."
      : `${name} typically moves ${sizePct(s.month)} in a month, your other companies ${sizePct(s.monthRest)} on average. Its correlation with the rest of the portfolio is ${s.corr.toFixed(2)} ` +
        `(1 is moving as one, 0 is no link). With all ${s.n} companies sized this way, each would cause 1/${s.n} of the portfolio's swings.`],
  ];
  out.innerHTML = `<div class="size-top"><div><div class="bl">${name}, at most</div><div class="size-big num">${sizePct(s.weight)}</div></div>` +
    `<p>${s.decides === "loss" ? "The loss limit is the lower of the two, so it decides."
      : `Equal risk is the lower of the two, so it decides. Accepting a loss above ${sizePct(s.lossTop)} no longer raises the result.`} ` +
    (near ? "That is where the company is today." : s.move > 0 ? `Today it is ${sizePct(s.now)}, ${(s.weight - s.now).toFixed(1)} pp under the ceiling. That is room, not a reason to buy.`
      : `Today it is ${sizePct(s.now)}, ${(s.now - s.weight).toFixed(1)} pp over. Coming down to it means selling about ${shares(-s.move / p.price)} shares (${money(-s.move)}) and moving the money into the other companies.`) +
    ` Your target is ${sizePct(p.target)}.</p><button type="button" class="btn" id="size-use">Use ${sizePct(s.weight)} as the target</button></div>` +
    '<ol class="size-why">' + why.map(([k, h, w, text]) => `<li${k === s.decides ? ' class="on"' : ""}><b>${h}<span class="num">${sizePct(w)}</span></b><p>${text}</p></li>`).join("") + "</ol>" +
    '<div class="size-charts"><div><h4>1. Two limits on one line</h4><div id="size-axis"></div><h4>1B. The shorter bar wins</h4><div id="size-bars"></div></div>' +
    '<div><h4>2A. What fits</h4><div id="size-map"></div></div></div>' +
    `<table class="size-table"><thead><tr><th></th><th>Today, ${sizePct(s.now)}</th><th>At ${sizePct(s.weight)}</th></tr></thead><tbody>` +
    `<tr><td>Lost if ${name} alone falls ${sizePct(s.fallBy)}</td><td>${sizePct(s.lossNow)}</td><td>${sizePct(s.lossThen)}</td></tr>` +
    `<tr><td>Worst fall of the whole portfolio since ${sizeDay(s.from)}, had it held these weights</td><td>${sizePct(s.fallNow)}</td><td>${sizePct(s.fallThen)}</td></tr></tbody></table>` +
    `<p class="viz-note">The prices start on ${sizeDay(s.since)}; if you know of a deeper fall before that, type it above.` +
    (short.length ? " Left out for too few prices: " + short.map(esc).join(", ") + "." : "") +
    " This is arithmetic on past prices and on the loss you chose. It does not know whether the company is good or its price fair, and it is not advice.</p>";
  drawSizeCharts();
}

/* Drawn at the width they have on screen; a hidden tab has none and is drawn when it opens. */
function drawSizeCharts() {
  for (const [id, chart] of [["size-axis", sizeAxis], ["size-bars", sizeBarsChart], ["size-map", sizeMap]]) {
    const box = $(id), W = box ? Math.round(box.clientWidth) : 0;
    if (W && sizeShown) box.innerHTML = chart(sizeShown, W);
  }
}

if (typeof document !== "undefined") {
  try { $("size-loss").value = sizeNumber(localStorage.getItem("sizeLoss")) || 8; } catch (e) { /* the default in the page */ }
  $("size-pick").addEventListener("change", () => { $("size-drop").value = ""; $("size-drop").placeholder = "worst seen"; loadSizing(); });
  $("size-loss").addEventListener("input", (e) => {
    if (sizeNumber(e.target.value)) try { localStorage.setItem("sizeLoss", sizeNumber(e.target.value)); } catch (err) { /* only for this visit */ }
    loadSizing();
  });
  $("size-drop").addEventListener("input", loadSizing);
  let sizeWide = 0;
  new ResizeObserver(([e]) => { if (e.contentRect.width !== sizeWide) { sizeWide = e.contentRect.width; drawSizeCharts(); } }).observe($("size-out"));
  $("size-out").addEventListener("click", (e) => {
    const p = e.target.id === "size-use" && POSITIONS.find(x => x.t === $("size-pick").value);
    if (!p) return;
    p.target = parseFloat(e.target.textContent.replace("Use ", ""));
    balanceAround(p);
    render({ keepInputs: true });
    queueSave();
  });

  document.querySelectorAll(".reb-view").forEach(g => g.addEventListener("click", (e) => {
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

  /* Dragging a target. Every step starts again from the targets as they were when
     the drag began: balanceAround() scales the others, and scaling a scaled value
     over and over would lose their proportions. The row is found by ticker, since
     a save that lands meanwhile rebuilds the list. */
  const targetsWere = () => new Map(POSITIONS.map(p => [p.t, p.target]));
  const putBack = () => POSITIONS.forEach(p => { if (rebDrag.was.has(p.t)) p.target = rebDrag.was.get(p.t); });
  $("targets-list").addEventListener("pointerdown", (e) => {
    const goal = e.target.closest(".tk-goal");
    if (!goal || e.button) return;
    e.preventDefault();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    rebDrag = { t: goal.closest(".tr-row").dataset.t, was: targetsWere(), v: null };
    $("targets-list").classList.add("dragging");
  });
  document.addEventListener("pointermove", (e) => {
    if (!rebDrag) return;
    const row = [...document.querySelectorAll("#targets-list .tr-row")].find(r => r.dataset.t === rebDrag.t), p = POSITIONS.find(x => x.t === rebDrag.t);
    if (!row || !p) return;
    const b = row.querySelector(".track").getBoundingClientRect();
    const v = Math.round(Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)) * rebMax * 2) / 2;
    if (v === rebDrag.v) return;
    rebDrag.v = v;
    putBack();
    p.target = v;
    balanceAround(p);
    refreshRebalance();
  });
  const drop = (keep) => {
    if (!rebDrag) return;
    const moved = rebDrag.v !== null;
    if (!keep) putBack();
    rebDrag = null;
    $("targets-list").classList.remove("dragging");
    if (!moved) return;
    render({ keepInputs: true });
    if (keep) queueSave();
  };
  document.addEventListener("pointerup", () => drop(true));
  document.addEventListener("pointercancel", () => drop(false));
}

if (typeof module !== "undefined") module.exports = { onTarget, noSaleAmount, sliderTop, sliceRadius, slicePath, RING, worstDrop, covariance, equalRisk, sizeCompany, sizeAxis, sizeBarsChart, sizeMap };
