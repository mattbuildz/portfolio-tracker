"use strict";

/* The Financials tab of a company: filed numbers from SEC EDGAR (app/sec.py,
   GET /api/financials), six small charts on one time axis, and a drawer that
   lists every filed fact behind every number — form, date, accession number,
   link. Plain SVG, no library. company.js calls renderFinancials(body) when the
   tab is open.

   The top half of this file is pure (numbers in, text or geometry out) and is
   what scripts/test_financials.js checks; the bottom half touches the page. */

const FIN_METRICS = ["revenue", "gross_margin", "operating_margin", "eps", "fcf", "net_debt", "shares"];
const FIN_NAMES = {
  revenue: "Revenue", gross_margin: "Gross margin", operating_margin: "Operating margin",
  eps: "Diluted EPS", fcf: "Free cash flow", net_debt: "Net debt", shares: "Diluted shares",
};
const FIN_ROLE = { "3M": "three months", "6M": "six months", "9M": "nine months", FY: "year", "balance sheet": "balance sheet" };
const FIN_DEBT_TAGS = /Debt|Borrowings|CommercialPaper/;
const FIN_GEO = { W: 400, H: 240, L: 8, R: 8, T: 26, B: 34 };

/* ------------------------------------------------------------- pure half */

const finMinus = (s) => s.replace(/^-/, "\u2212");

/* The unit a series is shown in: billions, or millions for a company too small
   for that (below `floor`; dollar amounts wait for 3B so that 1.44B reads as
   1,437M, share counts switch at 0.95B). */
function finMoneyUnit(values, floor) {
  const peak = Math.max(0, ...values.filter(v => v !== null && v !== undefined).map(Math.abs));
  return peak >= (floor || 3e9) ? { div: 1e9, sym: "B" } : { div: 1e6, sym: "M" };
}

/* One value as it is printed on a bar, a label or a tooltip. `unit` is what
   finMoneyUnit returned for the same series. */
function finFmt(metric, v, unit) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "\u2013";
  if (metric === "gross_margin" || metric === "operating_margin") return finMinus(v.toFixed(1) + "%");
  if (metric === "eps") return finMinus(v.toFixed(2));
  const u = unit || finMoneyUnit([v]);
  const x = v / u.div, a = Math.abs(x);
  if (metric === "shares") return (x < 0 ? "\u2212" : "") + (u.sym === "B" ? a.toFixed(2) : a.toFixed(1));
  const dp = a >= (u.sym === "M" ? 100 : 1000) ? 0 : a >= 1 ? 1 : 2;
  return finMinus(dp === 0 && a >= 1000 ? Math.round(x).toLocaleString("en-US") : x.toFixed(dp));
}

/* An exact filed figure, for derivations and the sources table. */
function finRaw(v, unit) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "\u2013";
  const a = Math.abs(v), sign = v < 0 ? "\u2212" : "";
  if (unit === "USD/shares") return sign + "$" + a.toFixed(2);
  const pre = unit === "USD" ? "$" : "";
  if (a >= 1e9) return sign + pre + finTrim((a / 1e9).toFixed(3)) + "B";
  if (a >= 1e6) return sign + pre + finTrim((a / 1e6).toFixed(2)) + "M";
  return sign + pre + a.toLocaleString("en-US");
}
function finTrim(s) { return s.indexOf(".") < 0 ? s : s.replace(/0+$/, "").replace(/\.$/, ""); }

function finUnitOf(metric) { return metric === "eps" ? "USD/shares" : metric === "shares" ? "shares" : "USD"; }

/* Change of the last point against the one `back` periods earlier. */
function finChange(points, back, pct) {
  const n = points.length, last = points[n - 1], then = points[n - 1 - back];
  if (!last || !then || last.v === null || then.v === null) return null;
  if (pct) return then.v ? (last.v - then.v) / Math.abs(then.v) * 100 : null;
  return last.v - then.v;
}

/* Bars: one slot per period, a zero line, bars up for positive and down for
   negative values. Missing values leave an empty slot. */
function finBars(values, geo) {
  const { W, H, L, R, T, B } = geo, n = values.length;
  const nums = values.filter(v => v !== null && v !== undefined);
  let lo = Math.min(0, ...nums), hi = Math.max(0, ...nums);
  if (hi === lo) hi = lo + 1;
  const y = (v) => T + (H - T - B) * (hi - v) / (hi - lo);
  const slot = (W - L - R) / Math.max(1, n), w = slot * 0.68, zero = y(0);
  const bars = values.map((v, i) => {
    const x = L + slot * i + (slot - w) / 2;
    if (v === null || v === undefined) return { i, x, w, v: null };
    const top = Math.min(y(v), zero), h = Math.max(Math.abs(y(v) - zero), v === 0 ? 0 : 1);
    return { i, x, w, v, y: top, h, neg: v < 0, cx: x + w / 2, labelY: v < 0 ? top + h + 11 : top - 5 };
  });
  return { bars, zero, slot, y };
}

/* Lines on a shared scale. Gaps (null) break a line instead of dropping to zero. */
function finLines(lists, geo) {
  const { W, H, L, R, T, B } = geo, n = lists[0].length;
  const nums = lists.flat().filter(v => v !== null && v !== undefined);
  let lo = Math.min(...nums), hi = Math.max(...nums);
  const pad = (hi - lo) * 0.18 || 1;
  lo -= pad; hi += pad;
  const slot = (W - L - R) / Math.max(1, n);
  const x = (i) => L + slot * i + slot / 2;
  const y = (v) => T + 6 + (H - T - B - 12) * (hi - v) / (hi - lo);
  const paths = lists.map(vals => {
    let d = "", pen = false;
    vals.forEach((v, i) => {
      if (v === null || v === undefined) { pen = false; return; }
      d += (pen ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1);
      pen = true;
    });
    return d;
  });
  return { paths, x, y, slot, lo, hi };
}

/* Which slot is under a horizontal position (in viewBox units). */
function finSlot(px, geo, n) {
  const { W, L, R } = geo;
  if (px < L || px > W - R || n < 1) return -1;
  return Math.min(n - 1, Math.floor((px - L) / ((W - L - R) / n)));
}

/* Axis labels: every slot when there is room, otherwise every second, counted
   from the newest so the last one always shows. */
function finLabelIdx(n) {
  const step = n > 8 ? 2 : 1, out = [];
  for (let i = n - 1; i >= 0; i -= step) out.unshift(i);
  return out;
}

/* How a number was obtained, in a sentence. */
function finDerivation(metric, p) {
  if (!p) return "";
  const src = p.src || [];
  const byRole = {};
  for (const s of src) if (!(s.role in byRole)) byRole[s.role] = s;
  if (metric === "net_debt") {
    const debt = src.filter(s => FIN_DEBT_TAGS.test(s.tag)).reduce((a, s) => a + s.val, 0);
    const cash = src.filter(s => !FIN_DEBT_TAGS.test(s.tag)).reduce((a, s) => a + s.val, 0);
    return src.some(s => FIN_DEBT_TAGS.test(s.tag))
      ? "Debt " + finRaw(debt, "USD") + " minus cash and short-term investments " + finRaw(cash, "USD")
      : "No debt filed; cash and short-term investments " + finRaw(cash, "USD");
  }
  if (metric === "gross_margin") return "Gross profit divided by revenue, both from the filings";
  if (metric === "operating_margin") return "Operating income divided by revenue, both from the filings";
  if (metric === "fcf") return "Operating cash flow minus capital expenditure, both from the filings";
  const roles = Object.keys(byRole);
  if (p.chip === "calculated" && roles.length === 2) {
    const [a, b] = roles;               // the longer period is listed first
    const unit = finUnitOf(metric);
    return finCap(FIN_ROLE[a]) + " " + finRaw(byRole[a].val, unit) + " minus " + FIN_ROLE[b] + " " + finRaw(byRole[b].val, unit);
  }
  if (p.chip === "calculated") return p.note || "Calculated from filed numbers";
  const s = src[0];
  return s ? "Reported in the " + s.form + " filed " + s.filed : "";
}
function finCap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

/* One row per filed fact behind the charts, merged across the metrics that use it. */
function finSourceRows(block) {
  const rows = new Map();
  block.periods.forEach((per, i) => {
    for (const metric of FIN_METRICS) {
      const p = (block.series[metric] || [])[i];
      if (!p) continue;
      for (const s of p.src) {
        const key = [per.end, s.tag, s.start, s.end, s.accn].join("|");
        let row = rows.get(key);
        if (!row) { row = { period: per.label, periodEnd: per.end, ...s, used: [] }; rows.set(key, row); }
        if (!row.used.includes(metric)) row.used.push(metric);
      }
    }
  });
  return [...rows.values()].sort((a, b) => (a.periodEnd < b.periodEnd ? 1 : a.periodEnd > b.periodEnd ? -1 : a.tag < b.tag ? -1 : 1));
}

function finFactUnit(tag, used) {
  return /PerShare|EarningsPerShare/.test(tag) ? "USD/shares" : /Shares/.test(tag) ? "shares" : "USD";
}

/* ------------------------------------------------------------ page half */

const FIN = { cache: new Map(), mode: "quarterly", filter: "all", focus: null };
const FIN_TTL = 10 * 60 * 1000;

const finChip = (chip) => '<span class="fin-chip ' + (chip === "sec" ? "sec" : "calc") + '">' + (chip === "sec" ? "SEC" : "Calculated") + "</span>";
const finSafeUrl = (u) => (typeof u === "string" && u.startsWith("https://www.sec.gov/") ? u : "");

function renderFinancials(body) {
  const ticker = COMPANY;
  body.innerHTML = '<div class="fin" id="fin-root"></div>';
  const hit = FIN.cache.get(ticker);
  if (hit && Date.now() - hit.at < FIN_TTL) return drawFinancials(ticker, hit.data);
  $("fin-root").innerHTML = '<section class="card fin-note"><p class="fin-msg">Loading filed numbers from the SEC\u2026</p></section>';
  api("/api/financials?ticker=" + encodeURIComponent(ticker)).then(data => {
    FIN.cache.set(ticker, { at: Date.now(), data });
    if (COMPANY === ticker && COMPANY_TAB === "financials" && $("fin-root")) drawFinancials(ticker, data);
  }).catch(err => {
    if (COMPANY === ticker && COMPANY_TAB === "financials" && $("fin-root"))
      $("fin-root").innerHTML = '<section class="card fin-note"><p class="fin-msg">The SEC data could not be loaded: ' + esc(err.message || "unavailable") + "</p></section>";
  });
}

function finCardSpec(metric, block, unit) {
  const periods = block.periods, S = block.series, yearly = FIN.mode === "yearly";
  const back = yearly ? 1 : 4, span = yearly ? "on the year before" : "on the year before";
  const last = periods[periods.length - 1] || {};
  const name = yearly ? last.label : "Q" + last.q;
  const sign = (x) => (x >= 0 ? "up" : "down");
  const chipsOf = (...names) => {
    const set = new Set();
    names.forEach(n => (S[n] || []).forEach(p => p && set.add(p.chip)));
    return ["sec", "calculated"].filter(c => set.has(c));
  };
  switch (metric) {
    case "revenue": {
      const ch = finChange(S.revenue, back, true);
      return { title: "Revenue, $" + unit.revenue.sym, chips: chipsOf("revenue"),
        sub: ch === null ? "Total revenue as filed" : name + " " + sign(ch) + " " + Math.abs(ch).toFixed(1) + "% " + span };
    }
    case "margins": {
      const g = finChange(S.operating_margin, back, false);
      return { title: "Margins", chips: chipsOf("gross_margin", "operating_margin"),
        sub: g === null ? "Gross and operating margin" : "Operating margin " + sign(g) + " " + Math.abs(g).toFixed(1) + " pp in a year" };
    }
    case "eps": {
      const q4 = !yearly && (S.eps || []).some(p => p && p.chip === "calculated");
      return { title: "Diluted EPS, $", chips: chipsOf("eps"),
        sub: (q4 ? "Q4 is the year minus nine months" : "Earnings per diluted share, as filed") + finSplitHint(S.eps) };
    }
    case "fcf":
      return { title: "Free cash flow, $" + unit.fcf.sym, chips: chipsOf("fcf"), sub: "Operating cash flow minus capex" };
    case "net_debt": {
      const ch = finChange(S.net_debt, back, false), lastv = ((S.net_debt || []).slice(-1)[0] || {}).v;
      const word = lastv !== undefined && lastv < 0 ? "net cash" : "net debt";
      return { title: "Net debt, $" + unit.net_debt.sym, chips: chipsOf("net_debt"),
        sub: "Debt minus cash and short-term investments" + (ch === null ? "" : ", " + (ch <= 0 ? "down $" : "up $") + finFmt("net_debt", Math.abs(ch), unit.net_debt) + unit.net_debt.sym + " in a year") + (word === "net cash" ? " (net cash)" : "") };
    }
    default: {
      const avg = (S.shares || []).some(p => p && /Full-year average/.test(p.note));
      return { title: "Diluted shares, " + unit.shares.sym, chips: chipsOf("shares"),
        sub: (avg ? "Q4 bars show the full-year average" : "Weighted-average diluted shares") + finSplitHint(S.shares) };
    }
  }
}

const finSplitHint = (points) => ((points || []).some(p => p && /split/.test(p.note)) ? ". Dashed bars: before a stock split, not adjusted" : "");

function drawFinancials(ticker, data) {
  const root = $("fin-root");
  if (!root) return;
  if (!data || !data.available) {
    root.innerHTML = '<section class="card fin-note"><p class="fin-msg"><b>No SEC filings to show.</b> ' +
      esc((data && data.message) || "Nothing came back from the SEC.") + "</p>" +
      (data && data.cik ? '<p class="hint">CIK ' + esc(data.cik) + "</p>" : "") + "</section>";
    return;
  }
  const block = data[FIN.mode === "yearly" ? "annual" : "quarterly"];
  if (!block || !block.periods.length) {
    const missing = FIN.mode;
    FIN.mode = "quarterly";
    root.innerHTML = '<section class="card fin-note"><p class="fin-msg">The SEC file has no ' + esc(missing) + " figures for this company.</p></section>";
    return;
  }
  const S = block.series;
  const unit = {
    revenue: finMoneyUnit(S.revenue.map(p => p && p.v)),
    fcf: finMoneyUnit(S.fcf.map(p => p && p.v)),
    net_debt: finMoneyUnit(S.net_debt.map(p => p && p.v)),
    shares: finMoneyUnit(S.shares.map(p => p && p.v), 0.95e9),
  };
  const cards = ["revenue", "margins", "eps", "fcf", "net_debt", "shares"].map(m => {
    const spec = finCardSpec(m, block, unit);
    return '<section class="card fin-card" data-m="' + m + '"><div class="fin-head"><div><h3 class="fin-title">' + esc(spec.title) +
      '</h3><div class="fin-sub">' + esc(spec.sub) + '</div></div><div class="fin-chips">' + spec.chips.map(finChip).join("") +
      '</div></div><div class="fin-plot"><svg role="img" aria-label="' + esc(spec.title) + '"></svg><div class="ov-tip fin-tip"></div></div></section>';
  }).join("");

  const asOf = data.as_of ? "latest period ends " + data.as_of : "";
  root.innerHTML =
    '<div class="fin-key"><span>' + finChip("sec") + ' taken straight from a filing</span><span>' + finChip("calculated") +
      ' our arithmetic on filed numbers, lighter bars</span>' +
      '<div class="fin-seg" role="group" aria-label="Period">' +
      ["quarterly", "yearly"].map(k => '<button type="button" data-mode="' + k + '" aria-pressed="' + (k === FIN.mode) + '">' + finCap(k) + "</button>").join("") +
      '</div><button type="button" class="btn fin-refresh" id="fin-refresh" title="Download the SEC file again now instead of waiting for the 24-hour cache">Refresh from SEC</button></div>' +
    (data.stale ? '<div class="fin-stale"><b>Offline copy.</b> The SEC could not be reached, so this is the file downloaded on ' +
      esc((data.fetched_at || "").slice(0, 10)) + ".</div>" : "") +
    '<div class="fin-grid">' + cards + "</div>" +
    finSummary(data, block) +
    '<details class="card fin-sources" id="fin-sources"' + (FIN.focus ? " open" : "") + "><summary><span class=\"fin-title\">Sources</span>" +
      '<span class="hint" id="fin-src-count"></span></summary><div id="fin-src-body"></div></details>' +
    '<p class="fin-foot">' + esc(data.entity || ticker) + " \u00b7 SEC EDGAR company facts \u00b7 " + esc(asOf) +
      (data.latest_filed ? " \u00b7 last filing " + esc(data.latest_filed) : "") +
      (data.fetched_at ? " \u00b7 downloaded " + esc(data.fetched_at.replace("T", " ").replace(/:\d\d\+00:00$/, " UTC")) : "") +
      ' \u00b7 <a href="https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&amp;CIK=' + encodeURIComponent(data.cik) +
      '&amp;type=10-&amp;dateb=&amp;owner=include&amp;count=40" target="_blank" rel="noopener noreferrer">All filings on EDGAR</a></p>';

  $("fin-refresh").addEventListener("click", () => {
    const btn = $("fin-refresh");
    btn.disabled = true; btn.textContent = "Checking the SEC\u2026";
    api("/api/financials?refresh=1&ticker=" + encodeURIComponent(ticker)).then(fresh => {
      FIN.cache.set(ticker, { at: Date.now(), data: fresh });
      if (COMPANY === ticker && COMPANY_TAB === "financials" && $("fin-root")) drawFinancials(ticker, fresh);
    }).catch(err => { btn.disabled = false; btn.textContent = "Refresh failed: " + (err.message || "unavailable"); });
  });
  root.querySelectorAll(".fin-seg button").forEach(b => b.addEventListener("click", () => {
    if (FIN.mode === b.dataset.mode) return;
    FIN.mode = b.dataset.mode; FIN.focus = null;
    drawFinancials(ticker, data);
  }));
  for (const card of root.querySelectorAll(".fin-card")) drawFinChart(card, card.dataset.m, block, unit);
  drawFinSources(block);
}

/* The bar at the bottom: where the newest figure comes from, and the fiscal year. */
function finSummary(data, block) {
  const rev = block.series.revenue, last = rev.length - 1;
  const p = rev[last], per = block.periods[last];
  const links = (pt) => {
    const seen = new Set(), out = [];
    for (const s of pt.src) {
      if (seen.has(s.accn)) continue;
      seen.add(s.accn);
      const url = finSafeUrl(s.url);
      out.push(url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(s.form) + " " + esc(s.accn) + "</a>" : esc(s.form + " " + s.accn));
    }
    return out.join("");
  };
  const unit = finMoneyUnit(rev.map(x => x && x.v));
  const newest = p ? '<div class="fin-sum-row"><b class="num">Revenue, ' + esc(per.label) + ": $" + finFmt("revenue", p.v, unit) + unit.sym + "</b>" +
    finChip(p.chip) + '<span class="fin-sum-how">' + esc(finDerivation("revenue", p)) + '</span><span class="fin-sum-links">' + links(p) + "</span></div>" : "";

  // The latest complete fiscal year, whichever view is open.
  const ann = data.annual, ai = ann && ann.periods.length ? ann.periods.length - 1 : -1;
  let tiles = "";
  if (ai >= 0) {
    const a = ann.series, name = ann.periods[ai].label;
    const prior = a.revenue[ai - 1];
    const yoy = a.revenue[ai] && prior ? (a.revenue[ai].v / prior.v - 1) * 100 : null;
    const aUnit = finMoneyUnit(a.revenue.map(x => x && x.v)), fUnit = finMoneyUnit(a.fcf.map(x => x && x.v));
    const t = (label, pt, text, extra) => pt ? '<div class="fin-tile"><div class="fin-tile-l">' + esc(label) + '</div><div class="fin-tile-v num">' + text +
      '</div><div class="fin-tile-s">' + (extra ? '<span class="num">' + esc(extra) + "</span> " : "") + finChip(pt.chip) + "</div><div class=\"fin-tile-src\">" + links(pt) + "</div></div>" : "";
    tiles = '<div class="fin-year"><div class="fin-year-h">Fiscal year ' + esc(name) + "</div><div class=\"fin-tiles\">" +
      t("Revenue", a.revenue[ai], "$" + finFmt("revenue", a.revenue[ai] && a.revenue[ai].v, aUnit) + aUnit.sym, yoy === null ? "" : (yoy >= 0 ? "+" : "\u2212") + Math.abs(yoy).toFixed(1) + "% y/y") +
      t("Gross margin", a.gross_margin[ai], a.gross_margin[ai] ? finFmt("gross_margin", a.gross_margin[ai].v) : "", "") +
      t("Operating margin", a.operating_margin[ai], a.operating_margin[ai] ? finFmt("operating_margin", a.operating_margin[ai].v) : "", "") +
      t("Diluted EPS", a.eps[ai], a.eps[ai] ? "$" + finFmt("eps", a.eps[ai].v) : "", "") +
      t("Free cash flow", a.fcf[ai], a.fcf[ai] ? "$" + finFmt("fcf", a.fcf[ai].v, fUnit) + fUnit.sym : "", "") +
      "</div></div>";
  }
  return '<section class="card fin-summary">' + newest + tiles + "</section>";
}

function drawFinChart(card, metric, block, unit) {
  const svg = card.querySelector("svg"), tip = card.querySelector(".fin-tip"), wrap = card.querySelector(".fin-plot");
  const G = FIN_GEO, n = block.periods.length, S = block.series;
  svg.setAttribute("viewBox", `0 0 ${G.W} ${G.H}`);
  let out = "";
  const axis = (zeroY, xOf) => {
    let s = `<line class="ov-gridline" x1="${G.L}" x2="${G.W - G.R}" y1="${zeroY}" y2="${zeroY}"/>`;
    for (const i of finLabelIdx(n)) s += `<text class="ov-tick fin-x" x="${xOf(i)}" y="${G.H - 8}" text-anchor="middle">${esc(block.periods[i].label)}</text>`;
    return s;
  };
  let tipFor;
  if (metric === "margins") {
    const gm = S.gross_margin.map(p => p && p.v), om = S.operating_margin.map(p => p && p.v);
    const L = finLines([gm, om], G);
    const bottom = G.H - G.B;
    out += axis(bottom, L.x);
    for (const f of [0.25, 0.5, 0.75]) out += `<line class="ov-gridline" x1="${G.L}" x2="${G.W - G.R}" y1="${(G.T + (bottom - G.T) * f).toFixed(1)}" y2="${(G.T + (bottom - G.T) * f).toFixed(1)}" opacity=".6"/>`;
    [["gross", gm, "fin-line-a"], ["operating", om, "fin-line-b"]].forEach(([name, vals, cls], k) => {
      out += `<path class="fin-line ${cls}" d="${L.paths[k]}"/>`;
      vals.forEach((v, i) => { if (v !== null) out += `<circle class="fin-dot ${cls}" cx="${L.x(i).toFixed(1)}" cy="${L.y(v).toFixed(1)}" r="2.6"/>`; });
      const first = vals.findIndex(v => v !== null), end = vals.length - 1 - [...vals].reverse().findIndex(v => v !== null);
      if (first >= 0) {
        out += `<text class="fin-endlab ${cls}" x="${(L.x(first) - 4).toFixed(1)}" y="${(L.y(vals[first]) + (k ? 17 : -8)).toFixed(1)}" text-anchor="start">${finFmt("gross_margin", vals[first])}</text>`;
        out += `<text class="fin-endlab ${cls}" x="${(L.x(end) + 4).toFixed(1)}" y="${(L.y(vals[end]) - 8).toFixed(1)}" text-anchor="end">${finFmt("gross_margin", vals[end])}</text>`;
        out += `<text class="fin-serlab ${cls}" x="${L.x(Math.floor((first + end) / 2)).toFixed(1)}" y="${(L.y(vals[Math.floor((first + end) / 2)] ?? vals[end]) + (k ? 16 : -9)).toFixed(1)}" text-anchor="middle">${name}</text>`;
      }
    });
    out += '<line class="ov-cursor fin-cursor" y1="' + G.T + '" y2="' + bottom + '" visibility="hidden"/>';
    tipFor = (i) => {
      const a = S.gross_margin[i], b = S.operating_margin[i];
      return { x: L.x(i), html: "<b>" + esc(block.periods[i].label) + " \u00b7 period ended " + esc(block.periods[i].end) + "</b>" +
        `<div><span>Gross margin</span><span class="num">${finFmt("gross_margin", a && a.v)}</span></div>` +
        `<div><span>Operating margin</span><span class="num">${finFmt("operating_margin", b && b.v)}</span></div>` +
        '<div class="fin-tip-how">' + finChip("calculated") + " Divided from filed revenue, gross profit and operating income</div>" +
        '<div class="fin-tip-src">' + finTipSource(b || a) + "</div>" };
    };
    svg._metric = "operating_margin";
  } else {
    const key = metric, pts = S[key], vals = pts.map(p => p && p.v);
    const u = unit[key] || null;
    const B = finBars(vals, G);
    out += axis(B.zero, (i) => B.bars[i].x + B.bars[i].w / 2);
    for (const b of B.bars) {
      if (b.v === null) continue;
      const cls = "fin-bar " + (pts[b.i].chip === "sec" ? "sec" : "calc") + (/split/.test(pts[b.i].note) ? " unadj" : "") + (b.v < 0 ? " neg" : "");
      out += `<rect class="${cls}" x="${b.x.toFixed(1)}" y="${b.y.toFixed(1)}" width="${b.w.toFixed(1)}" height="${b.h.toFixed(1)}" rx="2" data-i="${b.i}"/>`;
      out += `<text class="fin-val num" x="${b.cx.toFixed(1)}" y="${b.labelY.toFixed(1)}" text-anchor="middle">${finFmt(key, b.v, u)}</text>`;
    }
    tipFor = (i) => {
      const p = pts[i];
      return { x: B.bars[i].x + B.bars[i].w / 2, html: "<b>" + esc(block.periods[i].label) + " \u00b7 period ended " + esc(block.periods[i].end) + "</b>" +
        (p ? `<div><span>${FIN_NAMES[key]}</span><span class="num">${finTipValue(key, p.v, u)}</span></div>` +
          '<div class="fin-tip-how">' + finChip(p.chip) + " " + esc(finDerivation(key, p)) + "</div>" +
          finTipNotes(p) +
          '<div class="fin-tip-src">' + finTipSource(p) + "</div>"
          : '<div class="fin-tip-how">Not in the SEC file for this period</div>') };
    };
    svg._metric = key;
  }
  // One transparent slot per period catches the mouse, so thin bars are easy to hit.
  const slot = (G.W - G.L - G.R) / n;
  for (let i = 0; i < n; i++) out += `<rect class="fin-hit" x="${(G.L + slot * i).toFixed(1)}" y="0" width="${slot.toFixed(1)}" height="${G.H}" data-i="${i}"/>`;
  svg.innerHTML = out;
  const cursor = svg.querySelector(".fin-cursor");

  const leave = () => { tip.dataset.on = "0"; svg.querySelectorAll(".fin-bar.on").forEach(e => e.classList.remove("on")); if (cursor) cursor.setAttribute("visibility", "hidden"); };
  svg.addEventListener("mouseleave", leave);
  svg.addEventListener("mousemove", (ev) => {
    const hit = ev.target.closest ? ev.target.closest(".fin-hit") : null;
    if (!hit) return leave();
    const i = +hit.dataset.i, t = tipFor(i);
    svg.querySelectorAll(".fin-bar.on").forEach(e => e.classList.remove("on"));
    const bar = svg.querySelector('.fin-bar[data-i="' + i + '"]');
    if (bar) bar.classList.add("on");
    if (cursor) { cursor.setAttribute("x1", t.x); cursor.setAttribute("x2", t.x); cursor.setAttribute("visibility", "visible"); }
    tip.innerHTML = t.html;
    const at = wrap.getBoundingClientRect(), left = ev.clientX - at.left;
    tip.style.left = left + "px"; tip.style.top = (ev.clientY - at.top) + "px";
    tip.style.transform = left > at.width / 2 ? "translate(calc(-100% - 14px), 14px)" : "translate(14px, 14px)";
    tip.dataset.on = "1";
  });
  svg.addEventListener("click", (ev) => {
    const hit = ev.target.closest ? ev.target.closest(".fin-hit") : null;
    if (!hit) return;
    FIN.filter = svg._metric;
    FIN.focus = { metric: svg._metric, end: block.periods[+hit.dataset.i].end };
    drawFinSources(block);
    const box = $("fin-sources");
    box.open = true;
    box.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
  });
}

function finTipValue(metric, v, u) {
  if (v === null || v === undefined) return "\u2013";
  if (metric === "eps") return "$" + finFmt("eps", v);
  if (metric === "shares") return finFmt("shares", v, u) + u.sym;
  return (v < 0 ? "\u2212" : "") + "$" + finFmt(metric, Math.abs(v), u) + u.sym;
}

/* Notes worth a line of their own: a figure that is not a quarter's own (the
   year's average) and a per-share figure from before a split. The derivation of
   a calculated figure is already said in its sentence. */
function finTipNotes(p) {
  return (p.note || "").split("; ").filter(part => part && (p.chip === "sec" || /split/.test(part)))
    .map(part => '<div class="fin-tip-how">' + esc(part) + "</div>").join("");
}

function finTipSource(p) {
  const s = p && p.src && p.src[0];
  if (!s) return "";
  return esc(s.form + " " + s.accn + " \u00b7 filed " + s.filed) + '<span class="fin-tip-click">Click for all filings</span>';
}

function drawFinSources(block) {
  const body = $("fin-src-body"), count = $("fin-src-count");
  if (!body) return;
  const all = finSourceRows(block);
  const rows = all.filter(r => FIN.filter === "all" || r.used.includes(FIN.filter));
  count.textContent = rows.length + " filed facts" + (FIN.filter === "all" ? "" : " for " + FIN_NAMES[FIN.filter].toLowerCase());
  body.innerHTML =
    '<div class="fin-src-tools"><label>Show <select id="fin-src-filter"><option value="all">all metrics</option>' +
    FIN_METRICS.map(m => '<option value="' + m + '"' + (m === FIN.filter ? " selected" : "") + ">" + esc(FIN_NAMES[m]) + "</option>").join("") +
    '</select></label><span class="hint">Every figure above is one of these facts or arithmetic on them. The accession number opens the filing on sec.gov.</span></div>' +
    '<div class="fin-src-scroll"><table class="fin-table"><thead><tr><th>Period</th><th>Used for</th><th>Fact</th><th class="r">Value</th><th>XBRL tag</th><th>Form</th><th>Filed</th><th>Accession</th></tr></thead><tbody>' +
    rows.map(r => {
      const url = finSafeUrl(r.url), hl = FIN.focus && FIN.focus.end === r.periodEnd ? " class=\"hl\"" : "";
      const unit = finFactUnit(r.tag);
      return "<tr" + hl + "><td>" + esc(r.period) + "</td><td>" + r.used.map(m => esc(FIN_NAMES[m])).join(", ") + "</td><td>" +
        esc(r.role === "balance sheet" ? "balance sheet at " + r.end : finCap(FIN_ROLE[r.role] || r.role) + " " + r.start + " \u2192 " + r.end) +
        '</td><td class="r num">' + esc(finRaw(r.val, unit)) + '</td><td class="tag">' + esc(r.tag) + "</td><td>" + esc(r.form) + "</td><td class=\"num\">" + esc(r.filed) + "</td><td class=\"num\">" +
        (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(r.accn) + "</a>" : esc(r.accn)) + "</td></tr>";
    }).join("") + "</tbody></table></div>";
  $("fin-src-filter").addEventListener("change", (e) => { FIN.filter = e.target.value; FIN.focus = null; drawFinSources(block); });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { finMoneyUnit, finFmt, finRaw, finChange, finBars, finLines, finSlot, finLabelIdx, finDerivation, finSourceRows, FIN_GEO };
}
