"use strict";

/* Overview chart: portfolio value against the money paid in, drawn from the
   same /api/history curves the Performance tab uses. Plain SVG, no library.
   The CAGR card's TWR (app.js) is read from the same curves.
   Loaded after app.js, which calls renderOverview(state) after every render. */

const OV = { W: 760, H: 280, L: 56, R: 14, T: 14, B: 28 };
let ovData = null, ovStamp = "", ovBusy = false, ovError = "";
let ovOwner = null, ovVersion = 0;      // whose prices ovData holds, and a number that changes with every delivery

function renderOverview() {
  if (!SERVER) return;
  const stamp = [SERVER.active, SERVER.transactions.length, SERVER.snapshot.fetched_at].join("|");
  if (stamp !== ovStamp && !ovBusy) {
    ovBusy = true;
    ovStamp = stamp;
    const owner = SERVER.active;
    api("/api/history").then(d => { ovData = d; ovOwner = owner; ovVersion++; ovError = ""; })
      .catch(err => { ovData = null; ovError = err.message || "unavailable"; })
      .finally(() => { ovBusy = false; render({ keepInputs: true }); });   // redraws all that uses the daily prices, and asks again if the portfolio changed meanwhile
  }
  drawOverview();
  if (cagrMethod === "twr") renderReturns();
}

/* The time-weighted return line carried to a year. `from` is the start of a
   window inside the history; null means the whole line. */
function twrYearly(d, from) {
  const n = d.dates.length;
  let at = -1;
  if (from) while (at + 1 < n && d.dates[at + 1] <= from) at++;
  const since = d.dates[Math.max(at, 0)], base = at < 0 ? 1 : 1 + d.portfolio[at] / 100;
  const days = n ? Math.round((Date.parse(d.dates[n - 1]) - Date.parse(since)) / 864e5) : 0;
  const pct = days < 30 || base <= 0 ? null
    : (((1 + d.portfolio[n - 1] / 100) / base) ** (365 / days) - 1) * 100;
  return { since, days, pct };
}

function ovNiceStep(span) {
  const raw = span / 4, mag = 10 ** Math.floor(Math.log10(raw || 1)), n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
}
const ovCompact = (v) => Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(1) + "M" : Math.abs(v) >= 1e3 ? (v / 1e3).toFixed(0) + "k" : String(Math.round(v));

function drawOverview() {
  const svg = $("ov-chart");
  if (!svg) return;
  const d = ovData, hint = $("ov-chart-hint"), legend = $("ov-legend"), tip = $("ov-tip");
  tip.dataset.on = "0";
  if (!d || !d.dates || !d.dates.length) {
    svg.setAttribute("viewBox", `0 0 ${OV.W} 120`);
    svg.innerHTML = `<text class="ov-empty" x="${OV.W / 2}" y="60" text-anchor="middle">${
      ovBusy || (!ovData && !ovError) ? "Loading price history…" :
      ovError ? "Price history is not available right now." : "Nothing to chart yet — it needs a purchase of a listed company."}</text>`;
    legend.textContent = "";
    return;
  }
  const { W, H, L, R, T, B } = OV, n = d.dates.length;
  const all = d.value.concat(d.invested).filter(v => v !== null);
  const step = ovNiceStep(Math.max(...all, 1));
  const hi = Math.ceil(Math.max(...all) / step) * step, lo = 0;
  const x = (i) => L + (W - L - R) * (n > 1 ? i / (n - 1) : 0);
  const y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const line = (vals) => vals.map((v, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1)).join("");

  let out = "";
  for (let v = lo; v <= hi + step / 2; v += step)
    out += `<line class="ov-gridline" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>` +
           `<text class="ov-tick" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${ovCompact(v)}</text>`;
  const every = Math.ceil(n / 7);
  for (let i = 0; i < n; i += every)
    out += `<text class="ov-tick" x="${x(i)}" y="${H - 8}" text-anchor="middle">${d.dates[i].slice(2, 7)}</text>`;
  out += `<path class="ov-area" d="${line(d.value)}L${x(n - 1)} ${y(0)}L${x(0)} ${y(0)}Z"/>` +
         `<path class="ov-paid" d="${line(d.invested)}"/>` +
         `<path class="ov-value" d="${line(d.value)}"/>` +
         `<line class="ov-cursor" id="ov-cursor" y1="${T}" y2="${H - B}" visibility="hidden"/>` +
         `<circle class="ov-dot" id="ov-dot" r="4" visibility="hidden"/>`;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = out;
  reveal(svg, SERVER.active + d.dates[0]);

  const last = n - 1, gain = d.value[last] - d.invested[last];
  legend.innerHTML = `<span><i class="ov-k-value"></i>Value <b class="num">${money(d.value[last])}</b></span>` +
    `<span><i class="ov-k-paid"></i>Paid in <b class="num">${money(d.invested[last])}</b></span>` +
    `<span class="${gain >= 0 ? "gain" : "loss"}">Difference <b class="num">${money(gain, true)}</b></span>`;
  const notes = [];
  if (d.parked && d.parked.length) notes.push(d.parked.join(", ") + " left out (a bond has no price history)");
  if (d.left_out && d.left_out.length) notes.push(d.left_out.join(", ") + " left out (no price history)");
  hint.textContent = "since " + d.dates[0] + (notes.length ? " · " + notes.join(" · ") : "");

  const cursor = $("ov-cursor"), dot = $("ov-dot"), wrap = svg.parentElement;
  const leave = () => { cursor.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); tip.dataset.on = "0"; };
  svg.onmouseleave = leave;
  svg.onmousemove = (ev) => {
    const box = svg.getBoundingClientRect();
    const px = (ev.clientX - box.left) / box.width * W;
    if (px < L || px > W - R) return leave();
    const i = Math.max(0, Math.min(n - 1, Math.round((px - L) / (W - L - R) * (n - 1))));
    cursor.setAttribute("x1", x(i)); cursor.setAttribute("x2", x(i)); cursor.setAttribute("visibility", "visible");
    dot.setAttribute("cx", x(i)); dot.setAttribute("cy", y(d.value[i])); dot.setAttribute("visibility", "visible");
    const diff = d.value[i] - d.invested[i];
    tip.innerHTML = `<b>${d.dates[i]}</b><div><span>Value</span><span class="num">${money(d.value[i])}</span></div>` +
      `<div><span>Paid in</span><span class="num">${money(d.invested[i])}</span></div>` +
      `<div><span>Difference</span><span class="num">${money(diff, true)}</span></div>`;
    const at = wrap.getBoundingClientRect(), left = ev.clientX - at.left;
    tip.style.left = left + "px";
    tip.style.top = (ev.clientY - at.top) + "px";
    tip.style.transform = left > at.width / 2 ? "translate(calc(-100% - 14px), 14px)" : "translate(14px, 14px)";
    tip.dataset.on = "1";
  };
}

if (typeof module !== "undefined") module.exports = { twrYearly };
