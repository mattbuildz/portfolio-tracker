"use strict";

/* Rebalance tab, the pictures around the plan: a track per company (dot = where
   it is, marker = target, drag the marker to change it) and the circle that a
   balanced portfolio fills exactly. app.js owns the targets, the plan and saving;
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

if (typeof document !== "undefined") {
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

if (typeof module !== "undefined") module.exports = { onTarget, noSaleAmount, sliderTop, sliceRadius, slicePath, RING };
